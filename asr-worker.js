/**
 * Resident streaming Japanese ASR worker.
 *
 * - Silero VAD runs on 32 ms frames.
 * - In `live` mode a fast ReazonSpeech transducer recognizes the whole utterance
 *   so far every ~0.55 s and emits a provisional draft (never punctuated).
 * - Every utterance is finalized by SenseVoice, which is slightly more accurate
 *   and supplies punctuation / ITN for translation and caption segmentation.
 * - A short breath alone does not cut a short utterance; long utterances use a
 *   shorter silence threshold, and forced 7 s cuts prefer a real pause.
 * - Messages are JSON lines on stdin/stdout. Audio is base64 mono PCM16 16 kHz.
 */
import { createRequire } from 'node:module'
import { filterSound, soundShape, VoiceLevel, liftSoftClip } from './sound-events.js'
import { soundText } from './song-lines.js'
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
const DRAFT_EVERY_MS = 550
const MIN_DRAFT_MS = 420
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
  for (const file of [model, tokens, vadModel, ...Object.values(reazonFiles)]) {
    if (!existsSync(file)) throw new Error(`缺少语音模型文件：${file}`)
  }
  const candidates = [
    process.env.JP_TRANSLATE_NATIVE_DIR ? join(process.env.JP_TRANSLATE_NATIVE_DIR, 'sherpa-onnx-node', 'package.json') : null,
    join(HERE, 'node_modules', 'sherpa-onnx-node', 'package.json'),
    join(profile, 'node_modules', 'sherpa-onnx-node', 'package.json'),
  ].filter(Boolean)
  const nativePath = candidates.find((candidate) => existsSync(candidate))
  if (!nativePath) throw new Error('缺少 sherpa-onnx-node 本地依赖，请在插件目录执行 pnpm install')
  const sherpa = createRequire(nativePath)('sherpa-onnx-node')
  const finalRecognizer = new sherpa.OfflineRecognizer({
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

  if (process.env.JP_ASR_PRELOAD !== '0') getDraftRecognizer()
  const detector = new sherpa.Vad({
    sileroVad: {
      model: vadModel, threshold: 0.44, minSilenceDuration: 0.10, minSpeechDuration: 0.12,
      maxSpeechDuration: 12, windowSize: WINDOW,
    },
    sampleRate: SAMPLE_RATE, numThreads: 1, provider: 'cpu', debug: 0,
  }, 14)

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

  const emitDraft = () => {
    framesSinceDraft = 0
    if (!liveDrafts || !frames.length) return
    let text = ''
    try {
      draftAttempted = true
      const info={}
      const value=filterSound(decode(getDraftRecognizer(), concat(frames),info),info)
      text=value.kind==='speech'?value.text:''
    } catch (error) {
      // A failed provisional pass must never interrupt audio processing or the final.
      emit({ type: 'warning', message: `快速草稿识别失败：${error instanceof Error ? error.message : String(error)}` })
      return
    }
    if (!text) return
    if (text === lastDraftText) return
    // A growing utterance must not visibly lose its tail because a greedy pass
    // returned a shorter prefix. Corrections of the same length are still allowed.
    if (lastDraftText.startsWith(text) && text.length < lastDraftText.length) return
    lastDraftText = text
    emit({
      type: 'draft', id: utteranceId, revision: ++revision, text,
      seconds: frames.length * WINDOW / SAMPLE_RATE, startedAt, at: Date.now(), model: 'reazon',
    })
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

  const finalize = (count, continueSpeech) => {
    // A delayed VAD onset can leave the next word in the apparent silence.
    // Split the trailing silence once, never send the same samples to two finals.
    const trailing = Math.max(lowFrames, silentFrames)
    const reserve = !continueSpeech && count === frames.length && trailing >= 4
      ? Math.min(PRE_ROLL_FRAMES, Math.floor(trailing / 2)) : 0
    const part = frames.slice(0, count - reserve)
    const samples = concat(part)
    let text = ''
    const meta={}
    try {
      text = decode(finalRecognizer, samples,meta,Number.isFinite(frameEnd))
    } catch (error) {
      emit({ type: 'warning', message: `定稿识别失败：${error instanceof Error ? error.message : String(error)}` })
    }
    // If the accurate pass fails or returns empty, keep a nonempty provisional result.
    const nonverbal=meta.event && !/^(?:<\|)?(?:Speech|Unknown)(?:\|>)?$/i.test(meta.event)
    if (!text && !nonverbal && lastDraftText && count === frames.length) text = lastDraftText
    if (!text && lastDraftText) emit({ type: 'discard', id: utteranceId })
    if (text || nonverbal) {
      emit({
        ...meta, type: 'segment', id: utteranceId, revision: ++revision, text,
        seconds: part.length * WINDOW / SAMPLE_RATE, startedAt, endedAt: Date.now(),
        songEnd:Number.isFinite(frameEnd) ? frameEnd-(frames.length-part.length)*FRAME_MS : undefined,
        final: true, model: 'sensevoice',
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
    detector.acceptWaveform(frame)
    const speech = Boolean(detector.isDetected())
    // We implement the utterance state machine ourselves; free native queue entries.
    while (!detector.isEmpty()) detector.pop()

    if (!inUtterance) {
      // The detector can stay open across an early cut. Silence at the
      // tail of the last word must not start a second, empty utterance.
      if (!speech || (!liveDrafts && quietFrame(frame))) {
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
      return
    }

    const quiet = !liveDrafts && quietFrame(frame)
    lowFrames = quiet ? lowFrames + 1 : 0
    frames.push({ pcm: new Float32Array(frame), speech, quiet })
    framesSinceDraft++
    if (speech) { speechFrames++; silentFrames = 0 } else { silentFrames++ }
    const durationMs = frames.length * FRAME_MS
    const silentMs = silentFrames * FRAME_MS
    const speechMs = speechFrames * FRAME_MS
    const endSilence = durationMs >= LONG_UTTERANCE_MS ? LONG_END_SILENCE_MS : END_SILENCE_MS
    const holdingShort = speechMs < SHORT_FRAGMENT_MS && silentMs < HOLD_SILENCE_MS
    const stablePause = !liveDrafts && speechMs >= 400 && (
      lowFrames >= (durationMs >= 3200 ? 4 : durationMs >= 1500 ? 5 : 8) ||
      (silentMs >= (durationMs >= 2400 ? 256 : 320) && lowFrames >= 2))
    if (stablePause || (silentMs >= endSilence && !holdingShort)) { finalize(frames.length, false); return }
    if (durationMs >= (liveDrafts ? MAX_UTTERANCE_MS : CLAUSE_MAX_MS)) {
      const cut = chooseForcedCut()
      finalize(cut, cut < frames.length)
      return
    }
    // Emit the first draft as soon as there is enough speech, then refresh at a
    // steady cadence. Waiting DRAFT_EVERY_MS before the first pass adds needless
    // latency to the words at the start of every sentence.
    // Empty decodes used to re-run a full pass on every 32 ms frame.
    const interval = lastDraftText ? DRAFT_EVERY_MS : 192
    if (liveDrafts && speech && durationMs >= MIN_DRAFT_MS && (!draftAttempted || framesSinceDraft * FRAME_MS >= interval)) emitDraft()
  }

  const feed = (pcm, songEnd) => {
    const samples = new Float32Array(pcm.length / 2)
    for (let i = 0; i < samples.length; i++) samples[i] = pcm.readInt16LE(i * 2) / 32768
    const merged = new Float32Array(pending.length + samples.length)
    merged.set(pending); merged.set(samples, pending.length)
    let offset = 0
    for (; offset + WINDOW <= merged.length; offset += WINDOW) {
      // Subtract both unprocessed audio in this chunk and any tail held
      // over by finalize(). Worker latency is never a lyric time offset.
      frameEnd=Number.isFinite(songEnd) ? songEnd-(merged.length-offset-WINDOW)/16 : undefined
      acceptFrame(merged.subarray(offset, offset + WINDOW))
    }
    pending = merged.slice(offset)
  }

  const flush = () => {
    if (pending.length > 0) {
      const padded = new Float32Array(WINDOW)
      padded.set(pending); pending = new Float32Array(0)
      acceptFrame(padded)
    }
    if (inUtterance && frames.length) finalize(frames.length, false)
    level.reset()
    detector.reset()
    resetUtteranceState()
    emit({ type: 'flushed', utterance: utteranceId })
  }

  const reset = () => {
    frameEnd=undefined
    pending = new Float32Array(0)
    level.reset()
    detector.reset()
    detector.clear()
    resetUtteranceState()
    utteranceId = 0
    emit({ type: 'reset' })
  }

  emit({
    type: 'ready', model: 'SenseVoiceSmall int8', draftModel: 'ReazonSpeech ja-en int8',
    vad: 'Silero VAD', liveDrafts, draftEveryMs: DRAFT_EVERY_MS, endSilenceMs: END_SILENCE_MS,
  })

  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
  rl.on('line', (line) => {
    if (!line.trim()) return
    try {
      const msg = JSON.parse(line)
      if (msg.type === 'audio') {
        feed(Buffer.from(msg.pcm || '', 'base64'),msg.songEnd)
        if (msg.seq) emit({ type: 'ack', seq: msg.seq })
      }
      else if (msg.type === 'songProbe') {
        // One local pass over a short, already buffered clip. Singing can
        // bypass speech VAD entirely. Never mix this text into captions.
        let text = ''
        const info={}
        try {
          const pcm = Buffer.from(msg.pcm || '', 'base64')
          if (pcm.length >= 32000 && pcm.length <= 6*32000 && !(pcm.length % 2)) {
            const samples = new Float32Array(pcm.length/2)
            for (let i=0;i<samples.length;i++) samples[i]=pcm.readInt16LE(i*2)/32768
            liftSoftClip(samples)
            const probe=filterSound(decode(finalRecognizer,samples,info,msg.timed),info)
            text=probe.kind==='speech'?probe.text.slice(0,100):''
          }
        } catch { /* A missing word hint must not interrupt ordinary ASR. */ }
        emit({type:'songProbe',seq:msg.seq,text,timing:text ? info.timing : undefined})
      }
      else if (msg.type === 'config') {
        if (typeof msg.liveDrafts === 'boolean') liveDrafts = msg.liveDrafts
        emit({ type: 'config', liveDrafts })
      }
      else if (msg.type === 'flush') flush()
      else if (msg.type === 'reset') { epoch = msg.epoch || 0; reset() }
      else if (msg.type === 'ping') emit({ type: 'pong', pid: process.pid, rss: process.memoryUsage.rss() })
    } catch (error) {
      emit({ type: 'error', message: error instanceof Error ? error.message : String(error) })
    }
  })
  rl.on('close', () => { try { flush() } catch {} process.exit(0) })
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.stack || error.message : String(error)}\n`)
  process.exit(1)
}
