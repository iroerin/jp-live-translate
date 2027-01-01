/**
 * Resident streaming Japanese ASR worker.
 *
 * - Silero VAD runs on 32 ms frames.
 * - Send Japanese speech to the in-process Windows dictation engine via
 *   a private helper. Keep the same VAD, finalization and audio clock.
 * - Low confidence, singing and failover use the local SenseVoice model.
 *   Only the original ASR path loads ReazonSpeech for provisional drafts.
 * - A short breath alone does not cut a short utterance; long utterances use a
 *   shorter silence threshold, and forced 7 s cuts prefer a real pause.
 * - Messages are JSON lines on stdin/stdout. Audio is base64 mono PCM16 16 kHz.
 */
import { createRequire } from 'node:module'
import { filterSound, soundShape, VoiceLevel, liftSoftClip } from './sound-events.js'
import { soundText } from './song-lines.js'
import { WindowsSpeech, needsReview, speechMode } from './windows-speech.js'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'
import readline from 'node:readline'

const HERE = dirname(fileURLToPath(import.meta.url))
const home = process.env.DSH_HOME || join(homedir(), '.dsh')
const profile = process.env.DSH_PROFILE_DIR || join(home, 'profiles', process.env.DSH_PROFILE || 'desktop')
const localModels = join(HERE, 'models')
const dshModels = join(home, 'speech-to-text', 'sensevoice', 'models')
const modelDir = process.env.JP_TRANSLATE_MODEL_DIR || join(
  existsSync(join(localModels, 'sensevoice-onnx', 'model.int8.onnx')) ? localModels : dshModels, 'sensevoice-onnx')
const model = join(modelDir, 'model.int8.onnx')
const tokens = join(modelDir, 'tokens.txt')
const vadModel = process.env.JP_TRANSLATE_VAD_MODEL || join(
  existsSync(join(localModels, 'silero', 'silero_vad.onnx')) ? localModels : dshModels, 'silero', 'silero_vad.onnx')
const reazonDir = process.env.JP_TRANSLATE_REAZON_DIR || join(HERE, 'models', 'reazon-ja')
const reazonFiles = {
  encoder: join(reazonDir, 'encoder.int8.onnx'),
  decoder: join(reazonDir, 'decoder.onnx'),
  joiner: join(reazonDir, 'joiner.int8.onnx'),
  tokens: join(reazonDir, 'tokens.txt'),
}

const SAMPLE_RATE = 16000
const WINDOW = 512
const FRAME_MS = WINDOW * 1000 / SAMPLE_RATE
// Silero takes ~0.2 s to fire on a soft initial vowel. Keep enough history to
// include the actual onset; this also gives ReazonSpeech a little leading silence.
const PRE_ROLL_FRAMES = 14 // 448 ms
const DRAFT_EVERY_MS = 700
const MIN_DRAFT_MS = 600
// Allow the VAD to confirm a soft restart before committing a breath as a cut.
const END_SILENCE_MS = 480
const LONG_END_SILENCE_MS = 384
const LONG_UTTERANCE_MS = 3000
const SHORT_FRAGMENT_MS = 380
const HOLD_SILENCE_MS = 650
const MAX_UTTERANCE_MS = 7000
const CLAUSE_MAX_MS = 4800
// A real acoustic pause can precede the VAD's end decision by several frames.
// Prefer that quiet point over a fixed-duration cut through a word.
const quietFrame = frame => {
  let power = 0
  for (let i = 0; i < frame.length; i++) power += frame[i] * frame[i]
  return power < frame.length * .0055 * .0055
}

let epoch = 0
const emit = (value) => process.stdout.write(JSON.stringify({ ...value, epoch }) + '\n')

try {
  const canReview=existsSync(model) && existsSync(tokens)
  const canDraft=Object.values(reazonFiles).every(file=>existsSync(file))
  const candidates = [
    process.env.JP_TRANSLATE_NATIVE_DIR ? join(process.env.JP_TRANSLATE_NATIVE_DIR, 'sherpa-onnx-node', 'package.json') : null,
    join(HERE, 'node_modules', 'sherpa-onnx-node', 'package.json'),
    join(profile, 'node_modules', 'sherpa-onnx-node', 'package.json'),
  ].filter(Boolean)
  const nativePath = candidates.find((candidate) => existsSync(candidate))
  if (!nativePath) throw new Error('缺少 sherpa-onnx-node 本地依赖，请在插件目录执行 pnpm install')
  const sherpa = createRequire(nativePath)('sherpa-onnx-node')
  const mode=speechMode(process.env.JP_ASR_MODE)
  const windows=new WindowsSpeech()
  const native=mode!=='local' && await windows.open()
  // Windows hypotheses carry no confidence scores and often revise even the
  // first words. In auto mode use a single local draft source, not both.
  // The Windows stream still decides the final when its confidence is high.
  let senseDrafts=native && mode==='auto' && canReview
  if(!native && !canReview)throw new Error('缺少日语识别组件。请安装 Windows 日语语音识别或下载所需模型。')
  let reported=!!native
  const engine=()=>windows.available ?
    {backend:'windows',model:'Windows 语音识别 · ja-JP',draftModel:senseDrafts?'SenseVoiceSmall int8':'Windows 语音识别 · ja-JP'} :
    {backend:'local',model:'SenseVoiceSmall int8',draftModel:canDraft?'ReazonSpeech ja-en int8':'SenseVoiceSmall int8'}
  const checkEngine=()=>{
    if(reported && !windows.available){
      reported=false
      if(!canReview){emit({type:'error',message:'Windows 日语识别中断，正在重新连接。'});return}
      emit({type:'backend',...engine()})
    }
  }
  let finalRecognizer
  const getFinalRecognizer = () => finalRecognizer ??= new sherpa.OfflineRecognizer({
    featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
    modelConfig: { senseVoice: { model, language: 'ja', useInverseTextNormalization: 1 }, tokens, numThreads: 3, provider: 'cpu', debug: 0 },
  })
  let draftRecognizer
  const getDraftRecognizer = () => draftRecognizer ??= new sherpa.OfflineRecognizer({
    featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
    modelConfig: {
      transducer: { encoder: reazonFiles.encoder, decoder: reazonFiles.decoder, joiner: reazonFiles.joiner },
      tokens: reazonFiles.tokens, numThreads: 2, provider: 'cpu', debug: 0,
    },
  })

  if(senseDrafts && process.env.JP_ASR_PRELOAD==='1'){
    try{getFinalRecognizer()}catch{
      senseDrafts=false
      emit({type:'warning',message:'本机模型未能加载，草稿改用 Windows 听写。'})
    }
  }
  if (!native) {
    getFinalRecognizer()
    if (canDraft && process.env.JP_ASR_PRELOAD !== '0') getDraftRecognizer()
  }
  const detector = existsSync(vadModel) ? new sherpa.Vad({
    sileroVad: {
      model: vadModel, threshold: 0.44, minSilenceDuration: 0.10, minSpeechDuration: 0.12,
      maxSpeechDuration: 12, windowSize: WINDOW,
    },
    sampleRate: SAMPLE_RATE, numThreads: 1, provider: 'cpu', debug: 0,
  }, 14) : null

  let draftAttempted = false
  let pending = new Float32Array(0)
  let liveDrafts = true
  let inUtterance = false
  let frames = []
  let preRoll = []
  let utteranceId = 0
  let revision = 0
  let speechFrames = 0
  let silentFrames = 0
  let lowFrames = 0
  let framesSinceDraft = 0
  let startedAt = 0
  let lastDraftText = ''
  let catchingUp=false, lastPartial
  let sentFrames = 0
  let frameEnd

  const decode = (recognizer, samples, meta, timed=false) => {
    const stream = recognizer.createStream()
    stream.acceptWaveform({ sampleRate: SAMPLE_RATE, samples })
    recognizer.decode(stream)
    const result=recognizer.getResult(stream)
    if (meta) {meta.event=result.event||'';meta.shape=soundShape(samples)}
    // SenseVoice exposes token positions relative to the submitted PCM.
    // Ignore spaces and punctuation (the final stop may sit at clip end).
    if (timed && result.tokens?.length && result.timestamps?.length===result.tokens.length) {
      let key=''
      const times=[]
      for (let i=0;i<result.tokens.length && key.length<100;i++) {
        const token=soundText(result.tokens[i])
        if (!token) continue
        const ms=Math.round(result.timestamps[i]*1000)
        if (!Number.isFinite(ms) || ms<0 || ms>samples.length/16 || ms<(times.at(-1)??0)) break
        key+=token
        for (let j=0;j<token.length;j++) times.push(ms)
      }
      if (key) meta.timing={key,times}
    }
    return String(result.text || '').trim()
  }

  const concat = (items) => {
    const out = new Float32Array(items.length * WINDOW)
    for (let i = 0; i < items.length; i++) out.set(items[i].pcm, i * WINDOW)
    return out
  }

  const resetUtteranceState = () => {
    inUtterance = false
    frames = []
    preRoll = []
    speechFrames = 0
    lowFrames = silentFrames = 0
    framesSinceDraft = 0
    revision = 0
    draftAttempted = false
    lastDraftText = ''
  }

  const draftText = (text,model) => {
    if (!liveDrafts || !text || text===lastDraftText || lastDraftText.startsWith(text)) return
    framesSinceDraft=0
    lastDraftText=text
    emit({type:'draft',id:utteranceId,revision:++revision,text,
      seconds:frames.length*WINDOW/SAMPLE_RATE,startedAt,at:Date.now(),model})
  }
  const beginWindows = () => {
    sentFrames=0
    lastPartial=undefined
    if(!windows.available)return
    windows.begin(liveDrafts && !senseDrafts?value=>{
      if(catchingUp || !liveDrafts || !inUtterance || speechFrames*FRAME_MS<MIN_DRAFT_MS ||
          (lastDraftText && framesSinceDraft*FRAME_MS<DRAFT_EVERY_MS))return
      const item=filterSound(value)
      if(item.kind==='speech')draftText(item.text,'windows')
    }:null)
  }
  const pushWindows = count => {
    if(!windows.busy || count<=sentFrames)return
    windows.push(concat(frames.slice(sentFrames,count)))
    sentFrames=count
  }
  const emitDraft = (review=false) => {
    framesSinceDraft = 0
    if (!liveDrafts || !frames.length) return
    let text = ''
    try {
      draftAttempted = true
      const info={}
      const raw=decode(review?getFinalRecognizer():getDraftRecognizer(),concat(frames),info)
      if(review && raw)lastPartial={raw,info,count:frames.length}
      const value=filterSound(raw,info)
      text=value.kind==='speech'?value.text:''
    } catch (error) {
      // A failed provisional pass must never interrupt audio processing or the final.
      emit({ type: 'warning', message: `快速草稿识别失败：${error instanceof Error ? error.message : String(error)}` })
      return
    }
    if(review)text=text.replace(/[、。]+$/u,'')
    draftText(text,review?'sensevoice':'reazon')
  }

  const chooseForcedCut = () => {
    let bestStart = -1
    let bestLength = 0
    let i = Math.floor(frames.length / 3)
    while (i < frames.length) {
      if (frames[i].speech && !frames[i].quiet) { i++; continue }
      const start = i
      while (i < frames.length && (!frames[i].speech || frames[i].quiet)) i++
      if (i - start >= bestLength) { bestLength = i - start; bestStart = start } // ties: later pause
    }
    return bestLength >= 2 ? bestStart + Math.floor(bestLength / 2) + 1 : frames.length
  }

  const finalize = async (count, continueSpeech) => {
    // A delayed VAD onset can leave the next word in the apparent silence.
    // Split the trailing silence once, never send the same samples to two finals.
    const trailing = Math.max(lowFrames, silentFrames)
    const reserve = !continueSpeech && count === frames.length && trailing >= 4
      ? Math.min(PRE_ROLL_FRAMES, Math.floor(trailing / 2)) : 0
    const part = frames.slice(0, count - reserve)
    const samples = concat(part)
    const timed=Number.isFinite(frameEnd)
    let result=null
    if(windows.busy){
      // A forced cut may choose an earlier pause. Never publish a phrase
      // with words belonging to the following utterance.
      if(part.length<sentFrames){
        await windows.finish()
        if(!canReview || (mode==='windows' && !timed))beginWindows()
      }
      pushWindows(part.length)
      result=await windows.finish()
    }
    checkEngine()
    let text=result?.text||'',selected='windows'
    const meta={}
    // Keep the sample-relative token positions used by lyric alignment.
    // Do not run two complete speech models in parallel or revise a final.
    const recent=lastPartial && lastPartial.count<=part.length && lastPartial.count>=part.length*.65 &&
      (part.length-lastPartial.count)*FRAME_MS<=1150 ? lastPartial.raw : ''
    if(canReview && (timed || needsReview(result,mode,recent))){
      const info={}
      try {
        // A completed partial is also the final if nothing audible was
        // added to its PCM. Never substitute it for a timed song probe.
        const reuse=!timed && lastPartial && lastPartial.count<=part.length &&
          part.slice(lastPartial.count).every(f=>f.quiet && (!f.speech || f.pcm.every(s=>Math.abs(s)<.0001)))
        if(reuse)Object.assign(info,lastPartial.info)
        const fallback=reuse?lastPartial.raw:decode(getFinalRecognizer(),samples,info,timed)
        if(fallback || !text || /Laughter|Cough|Sneeze|Applause|Breath/iu.test(info.event)){
          text=fallback
          selected='sensevoice'
          Object.assign(meta,info)
        }
      }catch{emit({type:'warning',message:'本机复核暂不可用。'})}
    }
    if(!meta.shape)meta.shape=soundShape(samples)
    if(result){
      meta.windowsConfidence=result.confidence
      meta.uncertain=selected==='windows' && needsReview(result,'auto')
      meta.reviewed=selected!=='windows'
    }
    // If the accurate pass fails or returns empty, keep a nonempty provisional result.
    const nonverbal=meta.event && !/^(?:<\|)?(?:Speech|Unknown)(?:\|>)?$/i.test(meta.event)
    // A VAD tail after a word can decode into a new sentence even though
    // Windows heard nothing. Do not suppress distinct short replies.
    if(!timed && result && !result.text && !nonverbal && meta.shape.active<150 &&
        meta.shape.peak<.009 && part.length<16)text=''
    if (!text && !nonverbal && lastDraftText && count === frames.length && !result && !sentFrames) text = lastDraftText
    if (!text && lastDraftText) emit({ type: 'discard', id: utteranceId })
    if (text || nonverbal) {
      emit({
        ...meta, type: 'segment', id: utteranceId, revision: ++revision, text,
        seconds: part.length * WINDOW / SAMPLE_RATE, startedAt, endedAt: Date.now(),
        songEnd:Number.isFinite(frameEnd) ? frameEnd-(frames.length-part.length)*FRAME_MS : undefined,
        final: true, model: selected,
      })
    }
    if (continueSpeech) {
      const tail = frames.slice(count)
      if (tail.some((item) => item.speech)) {
        utteranceId++
        revision = 0
        frames = tail
        speechFrames = tail.filter((item) => item.speech).length
        lowFrames = silentFrames = 0
        for (let i = tail.length - 1; i >= 0 && tail[i].quiet; i--) lowFrames++
        for (let i = tail.length - 1; i >= 0 && !tail[i].speech; i--) silentFrames++
        draftAttempted = false
        framesSinceDraft = 0
        lastDraftText = ''
        startedAt = Date.now() - Math.round(tail.length * FRAME_MS)
        beginWindows()
        return
      }
    }
    const kept = reserve ? frames.slice(-reserve).map(frame => frame.pcm) : []
    resetUtteranceState()
    preRoll = kept
  }

  const level=new VoiceLevel()
  const acceptFrame = (frame) => {
    level.apply(frame)
    // Before downloading the optional model pack, use a simple level gate
    // for chunk boundaries. Windows dictation still decides what is speech.
    detector?.acceptWaveform(frame)
    const speech = detector ? Boolean(detector.isDetected()) : !quietFrame(frame)
    // We implement the utterance state machine ourselves; free native queue entries.
    while (detector && !detector.isEmpty()) detector.pop()

    if (!inUtterance) {
      // The detector can stay open across an early cut. Silence at the
      // tail of the last word must not start a second, empty utterance.
      if (!speech || quietFrame(frame)) {
        preRoll.push(new Float32Array(frame))
        if (preRoll.length > PRE_ROLL_FRAMES) preRoll.shift()
        return
      }
      inUtterance = true
      utteranceId++
      revision = 0
      frames = preRoll.map((pcm) => ({ pcm, speech: false }))
      preRoll = []
      frames.push({ pcm: new Float32Array(frame), speech })
      speechFrames = 1
      lowFrames = silentFrames = 0
      framesSinceDraft = 0
      lastDraftText = ''
      startedAt = Date.now() - Math.round(frames.length * FRAME_MS)
      beginWindows()
      return
    }

    const quiet = quietFrame(frame)
    lowFrames = quiet ? lowFrames + 1 : 0
    frames.push({ pcm: new Float32Array(frame), speech, quiet })
    framesSinceDraft++
    if (speech) { speechFrames++; silentFrames = 0 } else { silentFrames++ }
    const durationMs = frames.length * FRAME_MS
    const silentMs = silentFrames * FRAME_MS
    const speechMs = speechFrames * FRAME_MS
    const endSilence = durationMs >= LONG_UTTERANCE_MS ? LONG_END_SILENCE_MS : END_SILENCE_MS
    const holdingShort = speechMs < SHORT_FRAGMENT_MS && silentMs < HOLD_SILENCE_MS
    const stablePause = liveDrafts ? durationMs>=LONG_UTTERANCE_MS && speechMs>=400 && lowFrames>=6 :
      speechMs >= 400 && (
      lowFrames >= (durationMs >= 3200 ? 4 : durationMs >= 1500 ? 5 : 8) ||
      (silentMs >= (durationMs >= 2400 ? 256 : 320) && lowFrames >= 2))
    if (stablePause || (silentMs >= endSilence && !holdingShort)) return finalize(frames.length, false)
    if (durationMs >= (liveDrafts ? MAX_UTTERANCE_MS : CLAUSE_MAX_MS)) {
      const cut = chooseForcedCut()
      return finalize(cut, cut < frames.length)
    }
    if(windows.busy){
      // Keep a short tail until the VAD chooses the exact boundary.
      const until=frames.length-Math.max(4,Math.min(PRE_ROLL_FRAMES,Math.max(lowFrames,silentFrames)))
      if(until-sentFrames>=3)pushWindows(until)
      if(!senseDrafts)return
    }
    // Emit the first draft as soon as there is enough speech, then refresh at a
    // steady cadence. Waiting DRAFT_EVERY_MS before the first pass adds needless
    // latency to the words at the start of every sentence.
    // Empty decodes used to re-run a full pass on every 32 ms frame.
    const useSense=windows.busy || !canDraft
    const interval = lastDraftText ? DRAFT_EVERY_MS : useSense ? 350 : 192
    if (!catchingUp && (useSense ? canReview : canDraft) && liveDrafts && speech && !quiet && speechMs>=MIN_DRAFT_MS &&
        (!draftAttempted || framesSinceDraft * FRAME_MS >= interval))emitDraft(useSense)
  }

  const feed = async (pcm, songEnd) => {
    const samples = new Float32Array(pcm.length / 2)
    for (let i = 0; i < samples.length; i++) samples[i] = pcm.readInt16LE(i * 2) / 32768
    const merged = new Float32Array(pending.length + samples.length)
    merged.set(pending); merged.set(samples, pending.length)
    let offset = 0
    for (; offset + WINDOW <= merged.length; offset += WINDOW) {
      // Subtract both unprocessed audio in this chunk and any tail held
      // over by finalize(). Worker latency is never a lyric time offset.
      frameEnd=Number.isFinite(songEnd) ? songEnd-(merged.length-offset-WINDOW)/16 : undefined
      const finished=acceptFrame(merged.subarray(offset,offset+WINDOW))
      if(finished)await finished
    }
    pending = merged.slice(offset)
  }

  const flush = async () => {
    if (pending.length > 0) {
      const padded = new Float32Array(WINDOW)
      padded.set(pending); pending = new Float32Array(0)
      await acceptFrame(padded)
    }
    if (inUtterance && frames.length) await finalize(frames.length, false)
    level.reset()
    detector?.reset()
    resetUtteranceState()
    emit({ type: 'flushed', utterance: utteranceId })
  }

  const reset = async () => {
    if(windows.busy)await windows.finish()
    checkEngine()
    frameEnd=undefined
    pending = new Float32Array(0)
    level.reset()
    detector?.reset()
    detector?.clear()
    resetUtteranceState()
    utteranceId = 0
    emit({ type: 'reset' })
  }

  emit({
    type: 'ready', ...engine(), mode,
    vad: detector?'Silero VAD':'level', liveDrafts, draftEveryMs: DRAFT_EVERY_MS, endSilenceMs: END_SILENCE_MS,
  })

  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
  for await (const line of rl) {
    if (!line.trim()) continue
    try {
      const msg = JSON.parse(line)
      if (msg.type === 'audio') {
        catchingUp=!!msg.catchUp
        await feed(Buffer.from(msg.pcm || '', 'base64'),msg.songEnd)
        if (msg.seq) emit({ type: 'ack', seq: msg.seq })
      }
      else if (msg.type === 'songProbe') {
        // One local pass over a short, already buffered clip. Singing can
        // bypass speech VAD entirely. Never mix this text into captions.
        let text = ''
        const info={}
        try {
          const pcm = Buffer.from(msg.pcm || '', 'base64')
          if (canReview && pcm.length >= 32000 && pcm.length <= 6*32000 && !(pcm.length % 2)) {
            const samples = new Float32Array(pcm.length/2)
            for (let i=0;i<samples.length;i++) samples[i]=pcm.readInt16LE(i*2)/32768
            liftSoftClip(samples)
            const probe=filterSound(decode(getFinalRecognizer(),samples,info,msg.timed),info)
            text=probe.kind==='speech'?probe.text.slice(0,100):''
          }
        } catch { /* A missing word hint must not interrupt ordinary ASR. */ }
        emit({type:'songProbe',seq:msg.seq,text,timing:text ? info.timing : undefined})
      }
      else if (msg.type === 'config') {
        if (typeof msg.liveDrafts === 'boolean') liveDrafts = msg.liveDrafts
        emit({ type: 'config', liveDrafts })
      }
      else if (msg.type === 'flush') await flush()
      else if (msg.type === 'reset') { epoch = msg.epoch || 0; await reset() }
      else if (msg.type === 'ping') {checkEngine();emit({ type: 'pong', pid: process.pid, rss: process.memoryUsage.rss() })}
    } catch (error) {
      emit({ type: 'error', message: error instanceof Error ? error.message : String(error) })
    }
  }
  windows.close()
  process.exit(0)
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.stack || error.message : String(error)}\n`)
  process.exit(1)
}
