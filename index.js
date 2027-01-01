/**
 * Host half of @local/jp-live-translate.
 * Serves the external Chrome capture assistant, receives 16 kHz PCM over loopback,
 * runs a local Japanese speech worker, and translates completed utterances.
 */
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CompactTranslator, hasCompact } from './compact.js'
import { SoundEvents } from './sound-events.js'
import { SpeechContext } from './speech-context.js'
import { Recognition } from './recognition.js'
import { SongSession, songModes } from './song-session.js'
import { ENGINES, LLAMA_ENGINES, ENGINE_LABELS, ENGINE_SHORT, CONTEXT_MIN, CONTEXT_MAX, CONTEXT_DEFAULT, SakuraService, DshTranslator, translateBing, untilCancelled } from './translator.js'
import { normalizeCaptionText, normalizeJapaneseSource, splitCaptionBeats } from './captioning.js'
import { checkedTranslation, liveReply, straySyllable } from './translation-quality.js'
import { exportableEntries } from './subtitle-export.js'

export const inject = ['webServer']

const HERE = dirname(fileURLToPath(import.meta.url))
const API = '/api/jp-live-translate'
const MAX_ITEMS = 500
const MAX_BODY = 256 * 1024
const CAPTION_MODES = ['live', 'final']
const VERSION = '1.0.1'
// These limits fit the widest subtitle surfaces without soft-wrapping a beat:
// the desktop lyrics use 30px type, the helper 28px, the DSH panel 14px/320px.
const CAPTION_MAX = 22
const SOURCE_CAPTION_MAX = 28
const MAX_WAITING = 2
const MAX_LIVE_WAITING = 10
const draftKey=text=>text.replace(/[。.\s]+$/u,'')
function usefulDraft(before,text){
  const next=draftKey(text)
  if(!before)return next.length>=3 && !/[0-9]$/u.test(next)
  const prev=draftKey(before)
  if(prev===next || prev.startsWith(next))return false
  let same=0
  while(same<prev.length && prev[same]===next[same])same++
  // Avoid paying for another translation just to append a particle.
  // Do let a corrected number, negation or question change the meaning.
  const extra=next.slice(same)
  return extra.length>=5 || (same<prev.length && extra.length>=3) ||
    /(?:ない|ません|なかった|[？?!！]|[0-9]+(?:人|個|円|時|分|年))$/u.test(extra)
}
const MAX_CAPTURE_GAP_MS = 35000
const DEMO_WAV = join(HERE, 'tests', 'ja-sample.wav')
const LYRICS_EXE = process.env.JP_TRANSLATE_OVERLAY_EXE || join(HERE, '日语同传.exe')
const LYRICS_NATIVE = process.platform === 'win32' && existsSync(LYRICS_EXE)
const LYRICS_SCRIPT = join(HERE, 'lyrics-overlay.ps1')
const LYRICS_POWERSHELL = process.env.JP_TRANSLATE_POWERSHELL
  || (process.platform === 'win32' ? join(process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : '')
// The native WPF overlay is the product implementation. The old PowerShell
// window remains a compatibility fallback for unpacked/older desktop builds.
const LYRICS_LEGACY = Boolean(LYRICS_POWERSHELL && existsSync(LYRICS_POWERSHELL) && existsSync(LYRICS_SCRIPT))
const LYRICS_SUPPORTED = LYRICS_NATIVE || LYRICS_LEGACY

function sendJson(res, status, value) {
  if (res.writableEnded || res.destroyed) return
  const body = JSON.stringify(value)
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.end(body)
}
function sendFile(res, file, type) {
  let body
  try { body = readFileSync(file) } catch { sendJson(res, 404, { error: 'not_found' }); return }
  res.statusCode = 200
  res.setHeader('Content-Type', type)
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.end(body)
}
function httpError(status, text) { return Object.assign(new Error(text), { status }) }
async function readBody(req, limit = MAX_BODY) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    let settled = false
    req.on('data', (chunk) => {
      if (settled) return
      total += chunk.length
      if (total > limit) {
        settled = true
        reject(httpError(413, 'payload_too_large'))
        req.resume()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => { if (!settled) { settled = true; resolve(Buffer.concat(chunks, total)) } })
    req.on('error', (error) => { if (!settled) { settled = true; reject(error) } })
  })
}
async function readJson(req, limit = 32 * 1024) {
  const buf = await readBody(req, limit)
  if (!buf.length) return {}
  try {
    const value = JSON.parse(buf.toString('utf8'))
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('not object')
    return value
  } catch { throw httpError(400, 'invalid_json') }
}
function cleanText(value, max = 2000) {
  return typeof value === 'string' ? value.replace(/\u0000/g, '').trim().slice(0, max) : ''
}
function shapeSource(value) {
  const source = normalizeJapaneseSource(cleanText(value))
  return {
    source,
    sourceCaptions: source ? splitCaptionBeats(source, { maxLength: SOURCE_CAPTION_MAX, locale: 'ja' }) : [],
  }
}
function shapeTranslation(value) {
  const translation = normalizeCaptionText(cleanText(value))
  return {
    translation,
    captions: translation ? splitCaptionBeats(translation, { maxLength: CAPTION_MAX }) : [],
  }
}
function cleanSession(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{8,80}$/.test(value) ? value : ''
}
export function chromePath() {
  const env = process.env
  const candidates = [
    env.JP_TRANSLATE_CHROME,
    env.PROGRAMFILES && join(env.PROGRAMFILES, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    env['PROGRAMFILES(X86)'] && join(env['PROGRAMFILES(X86)'], 'Google', 'Chrome', 'Application', 'chrome.exe'),
    env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    env['PROGRAMFILES(X86)'] && join(env['PROGRAMFILES(X86)'], 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    env.PROGRAMFILES && join(env.PROGRAMFILES, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean)
  return candidates.find((p) => existsSync(p)) || null
}

export function apply(ctx) { return mount(ctx) }

export function mount(ctx, desktop = false) {
  const webServer = ctx.webServer
  const origin = String(webServer.getOrigin()).replace(/\/$/, '')
  let disposed = false
  let revision = 0
  let entrySeq = 0
  let entries = []
  const translationCache = new Map()
  const requestedEngine = process.env.JP_TRANSLATE_ENGINE
  const requestedCaptionMode = process.env.JP_TRANSLATE_CAPTION_MODE
  const hasDemo = existsSync(DEMO_WAV)
  const settings = {
    translate: !desktop || ctx.localInstalled || hasCompact(),
    engine: !desktop && requestedEngine!=='cloud' && ENGINES.includes(requestedEngine) ? requestedEngine :
      hasCompact() ? 'compact' : desktop ? 'sakura' : 'auto',
    captionMode: CAPTION_MODES.includes(requestedCaptionMode) ? requestedCaptionMode : 'final',
    contextLines: CONTEXT_DEFAULT,
  }
  let managedOverlay = false
  const lyricsSettings = { backgroundOpacity:55, backgroundColor:'#0D1322', fontSize:28, sourceSize:17,
    fontColor:'#FFFFFF', sourceColor:'#D4E8FF', clickThrough:false, lines:2, showSource:true }
  const cloud=desktop ? ctx.cloud : null
  const personal=desktop ? ctx.personal : null
  const scenes=desktop ? ctx.scenes : null
  const learningEpoch=new WeakMap()
  const sakura = new SakuraService()
  sakura.select(settings.engine)
  const getLlm = () => {
    try { return (typeof ctx.get === 'function' ? ctx.get('llm') : null) || ctx.llm || null } catch { return null }
  }
  const dsh = new DshTranslator({
    getLlm,
    provider: process.env.JP_TRANSLATE_LLM_PROVIDER,
    model: process.env.JP_TRANSLATE_LLM_MODEL,
  })
  let translationQueue = []
  const queuedEntries = new Set()
  const entryVersions = new WeakMap()
  const draftEntries = new Map() // ASR worker utterance id → provisional entry
  let queueRunning = false
  let activeAbort = null
  let activeEntryId = 0
  let translationHistory = []
  let idleTimer = null
  let asrLastUse = 0
  let lastSpeech = 0
  let skipped = 0
  const translationStatus = { active: '', activeLabel: '', lastError: '' }
  const capture = {
    connected: false, active: false, sessionId: null, label: '', startedAt: 0, lastSeen: 0,
    lastAudioAt: 0, bytes: 0, chunks: 0, level: 0,
  }
  const bump = () => { revision++ }
  const compact = new CompactTranslator(bump)
  // A stable line is published only once. Hold consecutive short lines for
  // readability, with a finite catch-up window so latency cannot accumulate.
  const timedCues=new WeakMap()
  // A generated preview and the exact Japanese prefix used for it are an
  // inseparable pair. Keep it while the next revision or final is pending.
  const previews=new WeakMap()
  const draftRequests=new WeakMap()
  const draftTranslations=new WeakMap()
  let runningDraft
  function displayRows(){
    const rows=visible(true)
    if(!settings.translate)return rows
    const result=[]
    for(const entry of rows){
      if(entry.sound || (entry.status==='done' && entry.translation?.trim()))result.push(entry)
      else if(settings.captionMode==='live' && entry.status==='translating'){
        const previous=previews.get(entry)
        if(previous)result.push(previous)
      }
    }
    return result
  }
  function visible(compact=false) {
    // The locked track already has a clock. A chat hold timer would add
    // 0.8-1.15 s of lag and even show future lines after a backwards seek.
    if (song.playing) {
      const past=[], timed=[]
      for(const entry of entries){
        const cue=timedCues.get(entry)
        if(cue?.run!==song.playbackId){ if(!compact && !entry.draft) past.push(entry); continue }
        if(cue.filler && (cue.index!==song.index || !song.betweenLines)) continue
        if(cue.index<=song.index && entry.status!=='translating') timed.push(entry)
      }
      timed.sort((a,b)=>timedCues.get(a).index-timedCues.get(b).index)
      return compact ? timed : past.concat(timed)
    }
    if (settings.captionMode === 'live') return entries
    const now = Date.now()
    let next = 0
    const ready = []
    for (const entry of entries) {
      if (entry.draft || entry.status === 'translating') continue
      const due = entry.showAt ??= Math.max(entry.updatedAt, Math.min(entry.updatedAt + 1150, next))
      next = due + (entry.songTitle ? 800 : 1200)
      if (now >= due) ready.push(entry)
    }
    return ready
  }

  // Optional native Windows desktop lyrics (WPF). The child is a single managed
  // process: it polls the same loopback Host, never touches user files, and is
  // terminated on plugin disposal. Text leaves the UI only for its existing
  // translation conditions; this window itself makes no network requests.
  const lyrics = {
    phase: LYRICS_SUPPORTED ? 'stopped' : 'unavailable',
    message: LYRICS_SUPPORTED ? '' : '悬浮字幕需要 Windows 桌面环境。',
    lastError: '', child: null, pid: 0, hwnd: '', stderr: '', stdoutBuffer: '', readyTimer: null,
    info() {
      return {
        supported: LYRICS_SUPPORTED, phase: this.phase, running: this.phase === 'running',
        message: this.message, lastError: this.lastError, pid: this.pid, windowHandle: this.hwnd,
        ...lyricsSettings,
      }
    },
    start() {
      if (disposed || !LYRICS_SUPPORTED) return false
      if (this.child) return true
      clearTimeout(this.readyTimer); this.readyTimer = null
      this.phase = 'starting'; this.message = ''; this.lastError = ''; this.stderr = ''; this.stdoutBuffer = ''; this.hwnd = ''; this.pid = 0
      let child
      try {
        const program = LYRICS_NATIVE ? LYRICS_EXE : LYRICS_POWERSHELL
        const args = LYRICS_NATIVE
          ? ['--overlay', origin]
          : ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-STA', '-File', LYRICS_SCRIPT, '-Origin', origin]
        child = spawn(program, args, { env: { ...process.env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
      } catch (error) {
        this.phase = 'error'; this.lastError = cleanText(error.message || String(error), 400)
        this.message = '无法启动悬浮字幕窗口。'; bump(); return false
      }
      child.intentionalStop = false
      this.child = child; this.pid = child.pid || 0
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (chunk) => {
        if (this.child !== child) return
        this.stdoutBuffer = (this.stdoutBuffer + chunk).slice(-4096)
        let nl
        while ((nl = this.stdoutBuffer.indexOf('\n')) >= 0) {
          const line = this.stdoutBuffer.slice(0, nl).trim(); this.stdoutBuffer = this.stdoutBuffer.slice(nl + 1)
          if (this.child !== child) continue
          if (line.startsWith('READY ')) {
            clearTimeout(this.readyTimer); this.readyTimer = null
            this.hwnd = cleanText(line.slice(6), 40)
            this.phase = 'running'; this.message = ''; this.lastError = ''; bump()
          }
        }
      })
      child.stderr.setEncoding('utf8')
      child.stderr.on('data', (chunk) => { this.stderr = (this.stderr + chunk).slice(-3000) })
      child.on('error', (error) => { this.stderr = (this.stderr + `\n${error.message}`).slice(-3000) })
      child.on('close', (code, signal) => {
        if (this.child !== child) return
        this.child = null
        clearTimeout(this.readyTimer); this.readyTimer = null
        if (disposed || child.intentionalStop) return
        const detail = cleanText(this.stderr.trim().split(/\r?\n/).filter(Boolean).slice(-1)[0] || '', 260)
        this.phase = 'error'; this.pid = 0; this.hwnd = ''
        this.lastError = detail || `进程${signal ? `被信号 ${signal} 终止` : `退出（代码 ${code}）`}`
        this.message = this.lastError && this.lastError !== ''
          ? `悬浮字幕窗口已关闭。${detail ? `（${detail}）` : ''}` : '悬浮字幕窗口已关闭。'
        bump()
      })
      this.readyTimer = setTimeout(() => {
        this.readyTimer = null
        if (this.child !== child || this.phase !== 'starting') return
        child.intentionalStop = true; this.child = null
        try { child.kill() } catch {}
        this.phase = 'error'; this.pid = 0; this.hwnd = ''
        this.lastError = 'startup_timeout'; this.message = '悬浮字幕启动超时，请点击重试。'; bump()
      }, 15000)
      bump(); return true
    },
    stop() {
      clearTimeout(this.readyTimer); this.readyTimer = null
      const child = this.child
      this.child = null
      if (child) {
        child.intentionalStop = true
        try { child.kill() } catch {}
      }
      const was = this.phase
      this.phase = LYRICS_SUPPORTED ? 'stopped' : 'unavailable'
      this.message = LYRICS_SUPPORTED ? '' : '悬浮字幕需要 Windows 桌面环境。'
      this.lastError = ''; this.pid = 0; this.hwnd = ''
      if (!disposed && (child || was !== this.phase)) bump()
    },
  }

  function discardDraft(id) {
    const entry = draftEntries.get(id)
    if (!entry) return
    draftEntries.delete(id)
    entries = entries.filter((item) => item !== entry)
    translationQueue = translationQueue.filter((item) => item !== entry)
    queuedEntries.delete(entry)
    if (activeEntryId === entry.id) activeAbort?.abort(new Error('draft_discarded'))
    bump()
  }

  function clearDrafts() {
    for (const id of draftEntries.keys()) discardDraft(id)
  }

  const sounds=new SoundEvents()
  const conversation=new SpeechContext()
  const useContext=()=>settings.translate && !song.playing && !song.singing && !song.seeking
  function laughOnce() {
    if (disposed || !capture.active || song.playing || song.singing) return
    const now=Date.now()
    conversation.reset()
    const cue={ id:++entrySeq, createdAt:now, updatedAt:now, draft:false, sound:true,
      ...shapeSource('（笑）'), translation:'', captions:[], status:'source', engine:'', error:'' }
    entryVersions.set(cue,1)
    entries.push(cue);trimEntries();bump()
  }
  const allowDrafts = () => settings.captionMode === 'live' && !song.playing && !song.singing
  let songSuppressing = false
  let readingBilingual = false
  const song = new SongSession({
    readSong:(pcm,signal,timed)=>asr.readSong(pcm,signal,timed),
    onLaugh() {
      if (sounds.process('',{event:'Laughter'}).kind==='laugh') laughOnce()
    },
    onChat(text) {
      if (disposed || !capture.active) return
      lastSpeech=Date.now()
      onFinal({id:-1,learnable:false},text)
    },
    onUnaligned(text) {
      if (disposed || !capture.active || !text) return
      lastSpeech = Date.now()
      clearDrafts()
      const timed=song.playing ? {run:song.playbackId,index:song.index,filler:true} : null
      onFinal({id:-1,songTitle:'歌声转写',timed},text)
    },
    changed() {
      const suppress = Boolean(song.playing || song.singing)
      if (suppress !== songSuppressing) {
        songSuppressing = suppress
        conversation.reset()
        if (suppress) clearDrafts()
        asr.configure()
      }
      // A bilingual track needs no translation worker during playback.
      const direct = !!song.playing?.bilingual
      if (direct !== readingBilingual) {
        readingBilingual = direct
        if (direct) scheduleLocalStop()
        else if (!disposed && capture.active && wantsLocal()) ensureLocalIfWanted()
      }
      bump()
    },
    display(track, line) {
      if (disposed || !capture.active) return
      lastSpeech = Date.now()
      clearDrafts()
      const run=song.playbackId, index=song.index
      if (entries.some(entry=>{
        const cue=timedCues.get(entry)
        return !cue?.filler && cue?.run===run && cue.index===index
      })) { bump();return }
      onFinal({ id: -1, songTitle: track.title, chinese: line.chinese, timed:{run,index} }, line.text)
    },
  })
  let preferredSong='off'
  function applySpeaker() {
    if (!scenes?.personalized || !capture.active) return
    bump()
  }
  const asr = new Recognition({
    live: allowDrafts,
    onChange: bump, onGap() { clearDrafts();conversation.reset();translationHistory=[] },
    onResult(msg) {
      if (msg.type === 'discard') { discardDraft(utteranceId(msg)); return }
      const decision=sounds.process(cleanText(msg.text),msg)
      if (decision.kind!=='speech') {
        discardDraft(utteranceId(msg))
        if (decision.kind==='laugh') laughOnce()
        return
      }
      const text=normalizeJapaneseSource(decision.text)
      lastSpeech = Date.now()
      const draft=msg.type==='draft'
      if (draft && !allowDrafts()) return
      if (!draft && capture.active && !song.playing && !song.singing && scenes?.observe?.(text)) applySpeaker()
      if (!draft && song.transcript(text,msg.seconds,msg)) { conversation.reset();return }
      let line={source:text}
      const specified=!draft && msg.learnable && personal?.enabled && !scenes?.quiet && personal.plan(text)?.manual
      if(useContext() && !specified){
        if(!scenes?.quiet && straySyllable(text) && !scenes?.prepare(text,null,false)?.direct){
          discardDraft(utteranceId(msg));return
        }
        line=conversation.accept(text,{...msg,local:['compact','sakura','qwen','hy'].includes(settings.engine)})
        if(!line){discardDraft(utteranceId(msg));return}
      } else conversation.reset()
      msg.learnable=decision.learnable && !line.contextual && !msg.uncertain
      if (draft) onDraft(msg,line.source)
      else onFinal(song.singing ? { ...msg, songTitle:'歌声转写' } : msg,line.source)
    },
  })
  function wakeAsr() {
    asrLastUse = Date.now()
    asr.start()
  }

  function publicState(brief = false, full = false) {
    // `full` is for exporting the session record: caption pacing hides newly
    // finalized lines from the display queue for a moment, but they are final.
    const shown = full ? entries : brief ? displayRows() : visible(false)
    return {
      revision, now: Date.now(), api: API,
      helperUrl: `${origin}${API}/helper`,
      demoUrl: hasDemo ? `${origin}${API}/demo` : null,
      desktop, localInstalled: !desktop || ctx.localInstalled || Boolean(ctx.packs?.().includes('sakura')),
      defaultSong:desktop ? ctx.defaultSong?.() : null,
      offlinePacks: ctx.packs ? ctx.packs() : [
        ...(existsSync(join(HERE,'models','llm','Hy-MT3-1.8B-Q4_K_M.gguf')) && existsSync(join(HERE,'runtime','llama','cpu','llama-server.exe')) ? ['hy'] : []),
        ...(existsSync(join(HERE,'models','llm','Qwen3-4B-Instruct-2507-IQ4_XS.gguf')) && existsSync(join(HERE,'runtime','llama','cuda','llama-server.exe')) ? ['qwen'] : []),
      ],
      asr: {
        backend:asr.backend,lastSource:asr.lastSource,
        phase: asr.phase, message: asr.message, lastError: asr.lastWorkerError || '',
        model: asr.model || '', draftModel: asr.draftModel || '',
        draftEveryMs: asr.draftEveryMs || 0, endSilenceMs: asr.endSilenceMs || 0,
        liveDrafts: allowDrafts(), restarts: asr.restarts,
        backlogMs: Math.round(asr.bytes / 32), droppedMs: Math.round(asr.dropped / 32),
        memoryMiB: Math.round((asr.rss || 0) / 1048576),
      },
      capture: { ...capture },
      settings: { ...settings },
      lyrics: lyrics.info(), song: song.info(),
      translation: {
        requested: settings.engine, requestedLabel: ENGINE_LABELS[settings.engine],
        active: translationStatus.active, activeLabel: translationStatus.activeLabel,
        lastError: translationStatus.lastError, local: sakura.info(), compact: compact.info(), dsh: dsh.info(),
        history: translationHistory.length, contextLines: settings.contextLines, skipped, pending: translationQueue.length + (activeAbort ? 1 : 0),
      },
      entries: brief ? shown.slice(-1) : shown,
      finalCount: exportableEntries(entries).length,
      liveCaption: !brief && settings.captionMode==='live' && settings.translate
        ? displayRows().at(-1) || null : undefined,
    }
  }

  function latestLyric() {
    const confirmed = displayRows()
    if (!confirmed.length) return null
    const shown = confirmed.at(-1)
    const translated = settings.translate && shown.status === 'done' && Boolean(shown.translation)
    const primary = translated ? shown.translation : shown.source
    const secondary = translated ? shown.source : ''
    const sourceLines = Array.isArray(shown.sourceCaptions) && shown.sourceCaptions.length
      ? shown.sourceCaptions
      : (shown.source ? splitCaptionBeats(shown.source, { maxLength: SOURCE_CAPTION_MAX, locale: 'ja' }) : [])
    const translationLines = Array.isArray(shown.captions) && shown.captions.length
      ? shown.captions
      : (translated ? splitCaptionBeats(shown.translation, { maxLength: CAPTION_MAX }) : [])
    // Keep an utterance together when older rows scroll off the overlay.
    const flags = entry => entry.sound ? {sound:true} :
      entry.engine==='scene' || entry.engine==='personal' ? {literal:true} : {}
    const pairs = [{ id: shown.id, primary, secondary, ...flags(shown) }]
    let cue=timedCues.get(shown)
    for (let i = confirmed.indexOf(shown) - 1; i >= 0 && pairs.length < lyricsSettings.lines; i--) {
      const e = confirmed[i]
      if (e.songTitle!==shown.songTitle) break
      if (e.draft || e.status === 'translating') continue
      // After a forward seek, don't pair the current line with a distant
      // line from the old section of the same track.
      const earlier=timedCues.get(e)
      if (cue && earlier && (earlier.run!==cue.run || earlier.index<cue.index-1)) break
      cue=earlier
      const done = settings.translate && e.status === 'done' && !!e.translation
      pairs.unshift({ id: e.id, primary: done ? e.translation : e.source, secondary: done ? e.source : '',
        ...flags(e) })
    }
    return {
      pairs, previous: pairs.slice(0, -1).map(row => row.primary),
      id: shown.id, updatedAt: shown.updatedAt, status: shown.status,
      primary, secondary,
      captions: translated ? translationLines : sourceLines,
      sourceCaptions: translated ? sourceLines : [],
      engineLabel: shown.songTitle ? '♫ ' + shown.songTitle.slice(0, 22) : translated ? (ENGINE_SHORT[shown.engine] || '') : '',
      draft: shown.draft === true,
    }
  }

  const wantsLocal = () => settings.translate && ['compact',...LLAMA_ENGINES].includes(settings.engine)
    && ((capture.active && !readingBilingual) || queueRunning || translationQueue.length > 0)
  const cacheKey = (text, engine = settings.engine, draft = false, title = '') => {
    // A translation depends on the exact recent pairs that were visible to the
    // model, not just on the current sentence. Song lyrics never use dialogue.
    const recent = title ? [] : translationHistory.slice(-settings.contextLines).map((item) => [item.source, item.translation])
    return JSON.stringify([engine, engine==='cloud'?cloud?.version:0, personal?.generation, scenes?.revision,
      settings.contextLines, recent, draft, title, text])
  }
  const remember = (source, translation, engine, addHistory = true, title = '') => {
    // Build the key before adding this pair: the request saw the older window.
    const key = cacheKey(source, settings.engine, !addHistory, title)
    if (addHistory && !title) {
      translationHistory.push({ source, translation })
      if (translationHistory.length > CONTEXT_MAX) translationHistory = translationHistory.slice(-CONTEXT_MAX)
    }
    translationCache.set(key, { translation, engine })
    if (translationCache.size > 160) translationCache.delete(translationCache.keys().next().value)
  }
  function bumpEntry(entry) {
    entryVersions.set(entry, (entryVersions.get(entry) || 0) + 1)
    entry.updatedAt = Date.now()
  }
  function trimEntries() {
    while (entries.length > MAX_ITEMS) {
      const removed = entries.shift()
      for (const [workerId, entry] of draftEntries) {
        if (entry === removed) draftEntries.delete(workerId)
      }
    }
  }
  function keepSource(entry) {
    entry.status = 'source'
    entry.translation = ''; entry.captions = []; entry.engine = ''; entry.error = ''
    bumpEntry(entry)
  }
  function queueEntry(entry) {
    if (!settings.translate || disposed || entry.sound) return
    // Coalesce partials by utterance. A newer draft must never evict
    // a completed sentence or spend the CPU budget of a pending final.
    const limit=settings.captionMode==='live' && !entry.songTitle ? MAX_LIVE_WAITING : MAX_WAITING
    if(entry.draft && translationQueue.length>=limit && !queuedEntries.has(entry))return
    if (!queuedEntries.has(entry)) {
      queuedEntries.add(entry)
      const firstDraft=entry.draft ? -1 : translationQueue.findIndex(e=>e.draft)
      if(firstDraft>=0)translationQueue.splice(firstDraft,0,entry)
      else translationQueue.push(entry)
    }
    // Keep finals in chronological order. A draft that just became final
    // retains its position, ahead of future drafts.
    while (translationQueue.length > limit) {
      const index=translationQueue.findIndex(e=>e.draft)
      const stale = translationQueue.splice(index<0?0:index,1)[0]
      queuedEntries.delete(stale)
      keepSource(stale)
      if(!stale.draft){
        skipped++
        translationStatus.lastError='翻译积压，已跳过较早的句子。可切换到轻量模型。'
      }
    }
    ensureLocalIfWanted()
    void runQueue()
  }

  function releaseOtherEngines() {
    if (!settings.translate || settings.engine !== 'compact') {
      if (compact.child) compact.stop()
    }
    if (!settings.translate || !LLAMA_ENGINES.includes(settings.engine)) {
      if (sakura.child || sakura.startPromise || sakura.monitor.child) sakura.stop()
    }
  }
  function scheduleLocalStop() {
    clearTimeout(idleTimer); idleTimer = null
    releaseOtherEngines()
    if (disposed || wantsLocal()) return
    idleTimer = setTimeout(() => {
      idleTimer = null
      if (!disposed && !wantsLocal() && !queueRunning && !activeAbort) {
        if (compact.child) compact.stop()
        sakura.stop(); bump()
      }
    }, readingBilingual ? 4500 : 1800)
  }
  function ensureLocalIfWanted() {
    if (disposed) return
    clearTimeout(idleTimer); idleTimer = null
    releaseOtherEngines()
    if (!wantsLocal()) { scheduleLocalStop(); return }
    if (settings.engine === 'compact') { void compact.start(); return }
    if (sakura.phase === 'ready' || sakura.startPromise || Date.now() < sakura.retryAt) return
    sakura.start().then(() => { if (!disposed) bump() })
    bump()
  }
  // Only an explicit request may warm an idle host. Opening the UI stays cheap.
  function prewarmLocal() {
    if (disposed || readingBilingual) return false
    wakeAsr()
    if (!settings.translate || !['compact',...LLAMA_ENGINES].includes(settings.engine)) return false
    if (wantsLocal()) { ensureLocalIfWanted(); return true }
    clearTimeout(idleTimer)
    const service = settings.engine === 'compact' ? compact : sakura
    service.start().then(() => { if (!disposed) { bump(); scheduleLocalStop() } }).catch(() => {})
    return true
  }
  function resetTranslationFlow() {
    runningDraft=null
    conversation.reset()
    translationQueue = []
    queuedEntries.clear()
    draftEntries.clear()
    translationHistory = []
    skipped = 0
    translationCache.clear()
    translationStatus.active = ''
    translationStatus.activeLabel = ''
    translationStatus.lastError = ''
    if (activeAbort) { try { activeAbort.abort(new Error('session_changed')) } catch {} }
    for (const entry of entries) {
      if (entry.status === 'translating') { entry.status = 'source'; bumpEntry(entry) }
    }
  }

  async function translateEntry(text, history, signal, desired = settings.engine, lyric = false, tone = '', repair = false) {
    const scene=lyric?'':scenes?.id
    if(scenes?.meeting && !['compact','hy','sakura','qwen'].includes(desired))throw Error('日企会议只使用离线模型。')
    const local = async () => {
      if (!(await untilCancelled(sakura.start(), signal))) throw new Error(sakura.message || '本地翻译模型暂不可用')
      if (signal.aborted) throw signal.reason
      return { translation: await sakura.translate(text, { history, signal, lyric, tone, scene, repair }), engine: sakura.profile }
    }
    const remoteDsh = async () => {
      if (!dsh.info().available) throw new Error('DSH 当前模型服务不可用')
      return { translation: await dsh.translate(text, { history, signal, lyric }), engine: 'dsh' }
    }
    if (desired === 'compact') return { translation: await compact.translate(text, {signal, lyric:lyric || scenes?.quiet,repair}), engine: 'compact' }
    if (desired==='cloud' && cloud) return {translation:await cloud.translate(text,signal,scene,{history}),engine:'cloud'}
    if (['hy','qwen','sakura'].includes(desired)) return local()
    if (desired === 'dsh') return remoteDsh()
    if (desired === 'bing') return { translation: await translateBing(text, signal), engine: 'bing' }
    const failures = []
    try { return await local() } catch (error) {
      if (signal.aborted || sakura.phase === 'paused' || sakura.phase === 'idle') throw error
      failures.push(`Sakura: ${error.message || error}`)
    }
    try { return await remoteDsh() } catch (error) {
      if (signal.aborted) throw error
      failures.push(`DSH: ${error.message || error}`)
    }
    try { return { translation: await translateBing(text, signal), engine: 'bing' } } catch (error) {
      if (signal.aborted) throw error
      failures.push(`Bing: ${error.message || error}`)
    }
    throw new Error(failures.join('；'))
  }

  async function runQueue() {
    if (queueRunning || disposed) return
    queueRunning = true
    try {
      while (translationQueue.length && settings.translate && !disposed) {
        const entry = translationQueue.shift()
        queuedEntries.delete(entry)
        if (!entries.includes(entry)) continue
        const source = entry.source
        const desired = settings.engine
        const contextLines = settings.contextLines
        const context = entry.songTitle ? [] : translationHistory.slice(-contextLines)
        const version = entryVersions.get(entry) || 0
        const isDraft = entry.draft === true
        if(isDraft)draftRequests.set(entry,source)
        const eligible=personal && !isDraft && !entry.songTitle && !scenes?.quiet && learningEpoch.get(entry)===personal.generation
        let plan=eligible?personal.plan(source):null
        if(plan?.exact && !plan.manual && !checkedTranslation(source,plan.exact))plan={...plan,exact:''}
        const terms=!entry.songTitle && scenes?.prepare(source,eligible?personal:null,!isDraft && capture.active)
        const override=plan?.exact && (plan.manual || !terms)
        const reply=!isDraft && !entry.songTitle && !terms && !scenes?.quiet && !plan?.tone && liveReply(source)
        const personalize=value=>{
          if(override)return personal.finish(plan,value)
          if(terms){
            if(eligible)personal.noteNames(terms.known,plan?.generation)
            return value
          }
          return plan?personal.finish(plan,value):value
        }
        const reuseKey=!terms && !plan?.tone && !plan?.exact && !entry.songTitle
          ? cacheKey(draftKey(source),desired) : ''
        const earlier=reuseKey && !isDraft && draftTranslations.get(entry)
        const matching=earlier && earlier.key===reuseKey
        const cached=override ? {translation:plan.exact,engine:'personal'} :
          terms?.direct ? {translation:terms.direct,engine:'scene'} :
          reply ? {translation:reply,engine:'context'} :
          matching && earlier.translation ? earlier :
          (!terms && translationCache.get(cacheKey(source, desired, isDraft, entry.songTitle)))
        if (cached) {
          const shaped = shapeTranslation(personalize(cached.translation))
          entry.translation = shaped.translation; entry.captions = shaped.captions; entry.engine = cached.engine; entry.status = 'done'
          entry.error = ''; bumpEntry(entry)
          if(isDraft){
            previews.set(entry,{...entry})
            if(reuseKey)draftTranslations.set(entry,{key:reuseKey,translation:entry.translation,engine:entry.engine})
          }
          translationStatus.lastError = ''
          translationStatus.active = cached.engine; translationStatus.activeLabel = ENGINE_LABELS[cached.engine] || ''
          // Overrides belong to the private profile, never to general cache/history.
          if (!terms && !plan?.exact && !plan?.tone) remember(source, shaped.translation, cached.engine, !isDraft, entry.songTitle)
          bump(); continue
        }
        const controller = new AbortController()
        runningDraft=isDraft && reuseKey ? {entry,key:reuseKey} : null
        activeAbort = controller; activeEntryId = entry.id
        entry.error = ''
        try {
          const input=terms?.input||source, lyric=!!entry.songTitle
          const ask=async(engine,repair=false)=>{
            try{
              const answer=await translateEntry(input,repair?[]:context,controller.signal,engine,lyric,repair?'':plan?.tone,repair)
              answer.translation=checkedTranslation(input,answer.translation,context)
              return answer
            }catch(error){
              if(!['empty_translation','template_echo','translation_too_long'].includes(error.message))throw error
              return null
            }
          }
          // No extra pass for normal captions. Never publish, reuse or learn a
          // Japanese echo. One local retry at most, and only for a current final.
          let result=matching && earlier.invalid ? null : await ask(desired)
          if (disposed) continue
          if(isDraft && reuseKey && !controller.signal.aborted)
            draftTranslations.set(entry,result?.translation ? {key:reuseKey,...result} : {key:reuseKey,invalid:true})
          if(!result?.translation && !controller.signal.aborted){
            if(isDraft){
              draftRequests.delete(entry)
              continue
            }
            if(settings.translate && settings.engine===desired && entries.includes(entry) && entryVersions.get(entry)===version){
              const local=LLAMA_ENGINES.includes(desired) || desired==='compact'
              if(local || hasCompact())result=await ask(local?desired:'compact',true)
            }
            if(disposed)continue
            if(!result?.translation)throw Error('本句没有收到有效中文译文，已略过。')
          }
          const stale = !entries.includes(entry) || entry.source !== source
            || settings.engine !== desired || settings.contextLines !== contextLines || (entryVersions.get(entry) || 0) !== version
          // Speech keeps arriving while Sakura is translating an earlier prefix.
          // Never throw that completed work away just because the draft grew:
          // show it as the current provisional caption, then refine it with the
          // newer draft that is already queued for this entry. Without this,
          // rapid drafts would abort every translation and live captions would
          // stay blank until the final sentence.
          const usableProgress = isDraft && entry.draft === true && settings.captionMode === 'live'
            && entry.source.startsWith(source.replace(/[。、！？!?]+$/u,''))
            && settings.translate && settings.engine === desired && settings.contextLines === contextLines
            && entries.includes(entry) && !controller.signal.aborted
          if (controller.signal.aborted || (stale && !usableProgress)) {
            if (stale && settings.translate && entries.includes(entry) && entry.status === 'translating') queueEntry(entry)
            else if (controller.signal.aborted && !settings.translate && entries.includes(entry)) {
              entry.status = 'source'; entry.translation = ''; entry.captions = []; entry.engine = ''; bumpEntry(entry)
            }
            continue
          }
          const shaped = shapeTranslation(personalize(terms?.fill?terms.fill(result.translation):result.translation))
          if (!shaped.translation) throw new Error('empty_translation')
          if(isDraft){
            previews.set(entry,{...entry,...shapeSource(source),...shaped,status:'done',engine:result.engine,updatedAt:Date.now()})
            if(stale)continue
          }
          entry.translation = shaped.translation; entry.captions = shaped.captions; entry.engine = result.engine
          entry.status = 'done'; entry.error = ''; bumpEntry(entry)
          translationStatus.active = result.engine
          translationStatus.activeLabel = ENGINE_LABELS[result.engine] || result.engine
          translationStatus.lastError = ''
          if (!terms && !plan?.tone && (!plan || plan.generation===personal.generation))
            remember(source, shaped.translation, result.engine, !isDraft, entry.songTitle)
        } catch (error) {
          if (disposed) continue
          const stale = !entries.includes(entry) || entry.source !== source
            || settings.engine !== desired || settings.contextLines !== contextLines || (entryVersions.get(entry) || 0) !== version
          if (stale) {
            if (settings.translate && entries.includes(entry) && entry.status === 'translating') queueEntry(entry)
            continue
          }
          if ((controller.signal.aborted && !settings.translate) ||
              (LLAMA_ENGINES.includes(desired) && ['paused', 'idle'].includes(sakura.phase))) {
            keepSource(entry)
            translationStatus.lastError = ''
          } else {
            entry.status = 'error'; entry.translation = ''; entry.captions = []; entry.engine = ''; entry.error = 'translation_unavailable'
            translationStatus.lastError = cleanText(error?.message || String(error), 300)
          }
          bumpEntry(entry)
        } finally {
          if (activeAbort === controller) { activeAbort = null; activeEntryId = 0; runningDraft=null }
          bump()
        }
      }
    } finally {
      queueRunning = false
      if (!disposed) { scheduleLocalStop(); bump() }
    }
  }

  function utteranceId(msg) {
    const value = Number(msg?.id)
    return Number.isSafeInteger(value) ? value : 0
  }

  // Drafts are provisional captions: same utterance id updates one entry, they never
  // enter translation history, and a final utterance for the id supersedes them.
  function onDraft(msg, text) {
    if (settings.captionMode !== 'live') return
    const shaped = shapeSource(text)
    if (!shaped.source) return
    const workerId = utteranceId(msg)
    let entry = draftEntries.get(workerId) || null
    if (entry && !entries.includes(entry)) { draftEntries.delete(workerId); entry = null }
    if (entry?.draft && entry.source === shaped.source) return
    if (entry) {
      entry.source = shaped.source; entry.sourceCaptions = shaped.sourceCaptions
      entry.draft = true; entry.error = ''
      entry.translation='';entry.captions=[];entry.engine=''
      entry.status=settings.translate?'translating':'source'
      bumpEntry(entry)
    } else {
      const now = Date.now()
      entry = {
        id: ++entrySeq, createdAt: now, updatedAt: now, draft: true,
        source: shaped.source, sourceCaptions: shaped.sourceCaptions,
        translation: '', captions: [], engine: '', status: settings.translate ? 'translating' : 'source', error: '',
      }
      entryVersions.set(entry, 1)
      entries.push(entry)
      draftEntries.set(workerId, entry)
      trimEntries()
    }
    bump()
    // Do not abort the in-flight translation when the draft grows. Let it finish
    // and serve as the next visible prefix; the new bytes are queued below.
    if (settings.translate && usefulDraft(draftRequests.get(entry),entry.source))queueEntry(entry)
  }

  function onFinal(msg, text) {
    const shaped = shapeSource(text)
    if (!shaped.source) return
    const workerId = utteranceId(msg)
    let entry = draftEntries.get(workerId) || null
    draftEntries.delete(workerId)
    if (entry && !entries.includes(entry)) entry = null
    // Only the translation that was already running for the provisional
    // caption may be cancelled here. If none is running, queueEntry starts the
    // final request synchronously, and that new request must NOT be aborted.
    const previousAbort = entry && activeEntryId === entry.id ? activeAbort : null
    if (entry) {
      entry.draft = false
      entry.source = shaped.source; entry.sourceCaptions = shaped.sourceCaptions
      entry.translation = ''; entry.captions = []; entry.engine = ''; entry.error = ''
      entry.status = settings.translate ? 'translating' : 'source'
      bumpEntry(entry)
    } else {
      const now = Date.now()
      entry = {
        id: ++entrySeq, createdAt: now, updatedAt: now, draft: false,
        source: shaped.source, sourceCaptions: shaped.sourceCaptions,
        translation: '', captions: [], engine: '', status: settings.translate ? 'translating' : 'source', error: '',
      }
      entryVersions.set(entry, 1)
      entries.push(entry)
      trimEntries()
    }
    // A finalized caption keeps its position in the broadcast timeline. Prefer
    // the ASR utterance bounds, then fall back to the caption's wall-clock span.
    // Draft timing is deliberately not exported; only this finalized value is.
    const finalNow = Date.now()
    const startAbs = Number.isFinite(msg?.startedAt) ? msg.startedAt : (entry.createdAt || finalNow)
    const endAbs = Number.isFinite(msg?.endedAt) ? msg.endedAt : finalNow
    const origin = capture.startedAt || startAbs
    entry.startedAtMs = Math.max(0, Math.round(startAbs - origin))
    entry.endedAtMs = Math.max(entry.startedAtMs, Math.round(endAbs - origin))
    if (msg.contextAnswer && settings.translate) {
      Object.assign(entry,shapeTranslation(msg.contextAnswer),{status:'done',engine:'context'})
      bumpEntry(entry);bump()
      return
    }
    if (personal?.enabled && !scenes?.quiet && capture.active && msg.learnable && !msg.songTitle && !song.singing && !song.playing && !song.seeking)
      learningEpoch.set(entry,personal.generation)
    if (msg.songTitle) {
      entry.songTitle = msg.songTitle
      if (msg.timed) timedCues.set(entry,msg.timed)
      if (msg.chinese && settings.translate) {
        Object.assign(entry, shapeTranslation(msg.chinese), { status: 'done', engine: 'lyrics' })
        bumpEntry(entry)
        bump()
        return
      }
    }
    bump()
    if (!settings.translate) return
    // Keep a matching translation in flight. The final still passes through
    // the queue to apply any new context or terminology and record it once.
    const reuseInFlight=runningDraft?.entry===entry && !entry.songTitle &&
      runningDraft.key===cacheKey(draftKey(entry.source))
    if (previousAbort && !reuseInFlight) { try { previousAbort.abort(new Error('entry_finalized')) } catch {} }
    queueEntry(entry)
  }

  function acceptPcm(id, pcm, gap = false, midSide = false) {
    if (disposed || !capture.active || !id || id !== capture.sessionId) return false
    let side=null
    if (midSide) {
      if (pcm.length%4) return false
      const mix=Buffer.allocUnsafe(pcm.length/2)
      if (song.online && !song.playing) side=Buffer.allocUnsafe(mix.length)
      for (let i=0;i<mix.length;i+=2) {
        mix.writeInt16LE(pcm.readInt16LE(i*2),i)
        if (side) side.writeInt16LE(pcm.readInt16LE(i*2+2),i)
      }
      pcm=mix
    }
    const now = Date.now()
    capture.lastSeen = now; capture.lastAudioAt = now; capture.bytes += pcm.length; capture.chunks++
    let sum = 0
    const count = pcm.length / 2
    for (let i = 0; i < pcm.length; i += 2) { const s = pcm.readInt16LE(i) / 32768; sum += s * s }
    const rms = Math.sqrt(sum / count)
    const meter = Math.min(100, Math.round(rms * 520))
    capture.level = Math.round(capture.level * 0.55 + meter * 0.45)
    song.feed(pcm, gap, side)
    if (gap || !useContext()) conversation.reset()
    else if (conversation.pending?.ask) {
      const reply=conversation.audio(rms,pcm.length/32)
      if (reply) onFinal({id:-2,contextAnswer:reply.translation},reply.source)
    }
    return asr.feed(pcm, gap, song.singing || song.seeking ? song.clock : undefined)
  }

  async function handleApi(req, res) {
    if (!req.url) { sendJson(res, 400, { error: 'bad_request' }); return }
    // Same-origin browser calls only. Native clients without Origin (local diagnostics) remain usable.
    const reqOrigin = req.headers.origin
    if (reqOrigin && reqOrigin !== origin) { sendJson(res, 403, { error: 'forbidden_origin' }); return }
    const pathname = new URL(req.url, origin).pathname
    let route = pathname.startsWith(API) ? pathname.slice(API.length) : ''
    if (route.length > 1 && route.endsWith('/')) route = route.slice(0, -1)
    const method = req.method || 'GET'

    if (method === 'GET' && route === '/state') {
      const query = new URL(req.url, origin).searchParams
      sendJson(res, 200, publicState(query.has('compact'), query.has('full'))); return
    }
    if (method === 'GET' && route === '/health') { sendJson(res, 200, { ok: true, version: VERSION, api: API, origin, asr: asr.phase, capture: capture.active, lyrics: lyrics.phase }); return }
    if (method === 'GET' && route === '/icon.svg') { sendFile(res, join(HERE, 'icon.svg'), 'image/svg+xml'); return }
    if (method === 'GET' && route === '/helper') { sendFile(res, join(HERE, 'helper.html'), 'text/html; charset=utf-8'); return }
    if (method === 'GET' && route === '/audio-worklet.js') { sendFile(res, join(HERE, 'audio-worklet.js'), 'application/javascript; charset=utf-8'); return }
    if (method === 'GET' && route === '/helper.js') { sendFile(res, join(HERE, 'helper.js'), 'application/javascript; charset=utf-8'); return }
    if (method === 'GET' && route === '/helper.css') { sendFile(res, join(HERE, 'helper.css'), 'text/css; charset=utf-8'); return }
    if (method === 'GET' && route === '/demo') { sendFile(res, join(HERE, 'demo.html'), 'text/html; charset=utf-8'); return }
    if (method === 'GET' && route === '/demo.wav') { sendFile(res, DEMO_WAV, 'audio/wav'); return }
    if (method === 'GET' && route === '/lyrics/live') {
      sendJson(res, 200, {
        revision, now: Date.now(), title: '悬浮字幕',
        translate:settings.translate, settings: { ...lyricsSettings }, latest: latestLyric(),
        menu: {fontSize:'译文字号',sourceSize:'原文字号',fontColor:'译文颜色',sourceColor:'原文颜色',
          backgroundColor:'背景颜色',backgroundOpacity:'背景不透明度',lines:'字幕组数',showSource:'显示日文原文',
          original:'原文',lock:'锁定',unlock:'解锁',through:'穿透',back:'底色',groups:'组',size:'字号',opacity:'背景',colorsLabel:'配色',
          toolbar:'点按展开工具栏，拖动可移动字幕',resize:'左右拖动调整宽度',collapse:'收起工具栏',
          clickThrough:'开启鼠标穿透（在主窗口关闭）',failed:'修改失败，请在主窗口重试。',
          colors:[['#FFFFFF','白色'],['#D4E8FF','浅蓝'],['#82F0D4','薄荷'],['#FFE89C','淡黄'],['#FFC9DA','浅粉'],
            ['#C8BCFF','薰衣草'],['#0D1322','墨蓝'],['#000000','黑色']]},
        idleText: capture.active ? '正在聆听，等待第一句字幕…' : '悬浮字幕待命 · 开始采集后显示字幕',
      })
      return
    }

    if (method === 'POST' && route === '/lyrics/settings') {
      const body = await readJson(req)
      if (body.backgroundOpacity !== undefined
        && (typeof body.backgroundOpacity !== 'number' || !Number.isFinite(body.backgroundOpacity) || body.backgroundOpacity < 0 || body.backgroundOpacity > 100)) {
        sendJson(res, 400, { error: 'invalid_background_opacity' }); return
      }
      if ((body.lines!==undefined && (!Number.isInteger(body.lines) || body.lines<1 || body.lines>6)) ||
          (body.showSource!==undefined && typeof body.showSource!=='boolean')) {
        sendJson(res,400,{error:'invalid_caption_lines'});return
      }
      if (body.clickThrough !== undefined && typeof body.clickThrough !== 'boolean') {
        sendJson(res, 400, { error: 'invalid_click_through' }); return
      }
      for (const [key,min,max] of [['fontSize',16,52],['sourceSize',12,36]]) {
        const size=body[key]
        if (size!==undefined && (!Number.isInteger(size) || size<min || size>max)) {
          sendJson(res,400,{error:'invalid_caption_size'});return
        }
      }
      for (const key of ['fontColor','sourceColor','backgroundColor']) {
        const value=body[key]
        if (value!==undefined && (typeof value!=='string' || !/^#[0-9A-Fa-f]{6}$/.test(value))) {
          sendJson(res,400,{error:'invalid_caption_color'});return
        }
      }
      let changed = false
      if (body.backgroundOpacity !== undefined && body.backgroundOpacity !== lyricsSettings.backgroundOpacity) {
        lyricsSettings.backgroundOpacity = body.backgroundOpacity; changed = true
      }
      if (body.clickThrough !== undefined && body.clickThrough !== lyricsSettings.clickThrough) {
        lyricsSettings.clickThrough = body.clickThrough; changed = true
      }
      for(const key of ['lines','showSource','fontSize','sourceSize','fontColor','sourceColor','backgroundColor']) {
        if(body[key]!==undefined && body[key]!==lyricsSettings[key]) {lyricsSettings[key]=body[key];changed=true}
      }
      if (changed) bump()
      sendJson(res, 200, { ok: true, lyrics: lyrics.info() }); return
    }
    if (method === 'POST' && route === '/lyrics/start') {
      const started = lyrics.start()
      sendJson(res, started ? 200 : 503, { ok: started, lyrics: lyrics.info(), message: started ? '' : lyrics.message }); return
    }
    if (method === 'POST' && route === '/lyrics/stop') {
      lyrics.stop()
      sendJson(res, 200, { ok: true, lyrics: lyrics.info() }); return
    }

    if (method === 'POST' && route === '/song') {
      if(desktop && ctx.songReady?.()===false){sendJson(res,400,{error:'请先下载歌回所需模型。'});return}
      if(scenes?.songDisabled){sendJson(res,400,{error:'该场景已关闭歌回辅助。'});return}
      const body = await readJson(req, 1024 * 1024)
      if (!capture.active || cleanSession(body.sessionId) !== capture.sessionId || disposed) {
        sendJson(res, 409, { error: '请先在本窗口开始采集。' }); return
      }
      try {
        switch (body.action) {
          case 'mode': song.setMode(body.mode); break
          case 'identify': song.requestMatch(); break
          case 'startSelected': song.startSelected(); break
          case 'finish': song.finish(); break
          case 'search': await song.search(cleanText(body.title, 120)); break
          case 'select':
            if (!Number.isInteger(body.index)) throw new Error('无效的歌词选择。')
            song.select(body.index)
            break
          case 'adjust':
            if (![0,500,-500,1000,-1000,2000,-2000].includes(body.delta)) throw new Error('无效的时间调整。')
            song.adjust(body.delta,body.playbackId)
            break
          default: throw new Error('无效的歌回操作。')
        }
      } catch (error) { sendJson(res, 400, { error: cleanText(error.message, 180) }); return }
      sendJson(res, 200, { ok: true, song: song.info() }); return
    }
    if (method === 'POST' && route === '/settings') {
      const body = await readJson(req)
      if (body.engine !== undefined && ((scenes?.meeting && !['compact','sakura','hy','qwen'].includes(body.engine)) || !ENGINES.includes(body.engine) || (body.engine==='cloud' && (!cloud?.enabled || !ctx.trusted?.(req)))
          || (desktop && !['compact','sakura','hy','qwen','cloud','bing'].includes(body.engine)))) {
        sendJson(res, 400, { error: 'invalid_engine', allowed: ENGINES }); return
      }
      if (body.captionMode !== undefined && !CAPTION_MODES.includes(body.captionMode)) {
        sendJson(res, 400, { error: 'invalid_caption_mode', allowed: CAPTION_MODES }); return
      }
      if (body.contextLines !== undefined && (!Number.isInteger(body.contextLines) || body.contextLines < CONTEXT_MIN || body.contextLines > CONTEXT_MAX)) {
        sendJson(res, 400, { error: 'invalid_context_lines', allowed: [CONTEXT_MIN, CONTEXT_MAX] }); return
      }
      let changed = false
      if (typeof body.translate === 'boolean' && body.translate !== settings.translate) {
        conversation.reset()
        settings.translate = body.translate; changed = true
        if (!settings.translate) {
          for (const entry of translationQueue) { entry.status = 'source'; bumpEntry(entry) }
          translationQueue = []; queuedEntries.clear()
          for (const entry of entries) {
            if (entry.status === 'translating' && entry.id !== activeEntryId) { entry.status = 'source'; bumpEntry(entry) }
          }
          if (activeAbort) { try { activeAbort.abort(new Error('translation_disabled')) } catch {} }
          translationStatus.lastError = ''
          scheduleLocalStop()
        }
      }
      if (typeof body.engine === 'string' && body.engine !== settings.engine) {
        conversation.reset()
        settings.engine = body.engine; changed = true
        sakura.select(body.engine)
        translationHistory=[]
        activeAbort?.abort(new Error('engine_changed'))
        translationStatus.lastError = ''
        if (wantsLocal()) ensureLocalIfWanted(); else scheduleLocalStop()
      } else if (settings.translate && wantsLocal()) ensureLocalIfWanted()
      if (Number.isInteger(body.contextLines) && body.contextLines !== settings.contextLines) {
        settings.contextLines = body.contextLines; changed = true
        translationStatus.lastError = ''
        // Retranslate the active line with the newly chosen window. Changing
        // its version makes the old response stale; the queue then picks it up.
        if (activeAbort && settings.translate) {
          const active = entries.find((item) => item.id === activeEntryId)
          if (active) { bumpEntry(active); activeAbort.abort(new Error('context_changed')) }
        }
      }
      if (typeof body.captionMode === 'string' && body.captionMode !== settings.captionMode) {
        settings.captionMode = body.captionMode; changed = true
        if (settings.captionMode === 'final') clearDrafts()
        asr.configure()
      }
      if (changed) bump()
      sendJson(res, 200, { ok: true, settings: publicState().settings }); return
    }
    if (method === 'POST' && route === '/translation/warm') {
      const started = prewarmLocal()
      sendJson(res, 200, { ok: true, warming: started, local: sakura.info().phase })
      return
    }
    if (method === 'POST' && route === '/clear') {
      entries = []; resetTranslationFlow()
      if (song.playing) { song.history=[]; song.lastTalk=null; song.stopAlignment() }
      else song.reset()
      song.changed(); asr.reset(); bump(); sendJson(res, 200, { ok: true }); return
    }
    if (method === 'POST' && route === '/open-helper') {
      const url = `${origin}${API}/helper`
      const exe = chromePath()
      if (!exe) { sendJson(res, 200, { ok: false, launched: false, url, message: '未找到 Google Chrome，请手动用 Chrome 打开右侧地址。' }); return }
      try {
        const child = spawn(exe, [`--app=${url}`, '--window-size=1080,820'], { detached: true, stdio: 'ignore', windowsHide: false })
        child.on('error', () => {})
        child.unref()
        sendJson(res, 200, { ok: true, launched: true, url, message: '采集助手已在 Chrome 中打开。' })
      } catch (error) {
        sendJson(res, 200, { ok: false, launched: false, url, message: `无法启动 Chrome：${error.message}` })
      }
      return
    }
    if (method === 'POST' && route === '/asr/restart') {
      asr.stop(); asr.restarts = 0; asr.lastWorkerError = ''
      clearDrafts()
      wakeAsr()
      sendJson(res, 202, { ok: true }); return
    }
    if (method === 'POST' && route === '/capture/register') {
      const body = await readJson(req)
      const sessionId = cleanSession(body.sessionId)
      if (!sessionId) { sendJson(res, 400, { error: 'invalid_session' }); return }
      const changed = capture.sessionId !== sessionId
      if (desktop && changed && capture.active) {
        sendJson(res, 409, { error: '请先停止当前采集再切换音源。' }); return
      }
      if (body.resume && changed && capture.sessionId) {
        sendJson(res, 409, { error: 'capture_replaced' }); return
      }
      if (!changed && capture.active) {
        capture.lastSeen = Date.now()
        sendJson(res, 200, { ok: true, asr: asr.phase, revision, sessionId }); return
      }
      capture.connected = true; capture.active = true; capture.sessionId = sessionId
      capture.label = cleanText(body.label, 100) || 'Chrome 标签页'
      capture.startedAt = Date.now(); capture.lastSeen = Date.now(); capture.lastAudioAt = 0
      capture.bytes = 0; capture.chunks = 0; capture.level = 0
      if (changed) {
        song.setMode('off')
        sounds.reset()
        entries = []
        resetTranslationFlow()
        asr.reset()
      }
      conversation.reset()
      if(!scenes?.quiet)personal?.begin(sessionId)
      preferredSong=(!desktop || ctx.songReady?.()!==false) && songModes.includes(body.songMode)?body.songMode:'off'
      song.setMode(scenes?.songDisabled?'off':preferredSong)
      if (desktop && body.autoOverlay === true && !lyrics.child) managedOverlay = lyrics.start()
      lastSpeech = Date.now()
      wakeAsr()
      if (settings.translate && wantsLocal()) ensureLocalIfWanted()
      bump()
      sendJson(res, 200, { ok: true, asr: asr.phase, revision, sessionId })
      return
    }
    if (method === 'POST' && route === '/capture/heartbeat') {
      const body = await readJson(req)
      const sessionId = cleanSession(body.sessionId)
      if (!sessionId || sessionId !== capture.sessionId) { sendJson(res, 409, { error: 'stale_session' }); return }
      capture.lastSeen = Date.now()
      sendJson(res, 200, { ok: true, active: capture.active, asr: asr.phase, error: asr.lastWorkerError || '' })
      return
    }
    if (method === 'POST' && route === '/capture/stop') {
      const body = await readJson(req)
      const sessionId = cleanSession(body.sessionId)
      if (sessionId && sessionId === capture.sessionId && capture.active) {
        capture.connected = false; capture.active = false; capture.level = 0; capture.lastSeen = asrLastUse = Date.now()
        if (scenes) { scenes.resetSpeaker(); scenes.revision++ }
        conversation.reset()
        personal?.begin('')
        if (song.playing) asr.reset()
        else asr.flush()
        song.setMode('off')
        if (managedOverlay) { managedOverlay = false; lyrics.stop() }
        scheduleLocalStop()
        bump()
      }
      sendJson(res, 200, { ok: true })
      return
    }
    if (method === 'POST' && route === '/audio') {
      const sessionId = cleanSession(req.headers['x-jp-session'])
      if (!sessionId || sessionId !== capture.sessionId) { req.resume(); sendJson(res, 409, { error: 'stale_session' }); return }
      const pcm = await readBody(req, 192 * 1024)
      if (!capture.active || sessionId !== capture.sessionId) { req.resume(); sendJson(res, 409, { error: 'not_capturing' }); return }
      if (pcm.length === 0 || pcm.length % 2 !== 0) { sendJson(res, 400, { error: 'invalid_pcm' }); return }
      if (pcm.length > 128 * 1024) { sendJson(res, 413, { error: 'chunk_too_large' }); return }
      if (Number(req.headers['x-jp-sample-rate']) !== 16000) { sendJson(res, 415, { error: 'sample_rate_must_be_16000' }); return }
      const layout=req.headers['x-jp-layout'] || 'mono'
      if (!['ms16','mono'].includes(layout) || (layout==='ms16' && pcm.length%4)) {
        sendJson(res,400,{error:'invalid_pcm_layout'}); return
      }
      const accepted = acceptPcm(sessionId, pcm, req.headers['x-jp-gap'] === '1',layout==='ms16')
      sendJson(res, 200, { ok: accepted, asr: asr.phase })
      return
    }
    sendJson(res, 404, { error: 'not_found' })
  }

  async function guarded(req, res) {
    try { if (!disposed) await handleApi(req, res); else sendJson(res, 503, { error: 'stopped' }) }
    catch (error) {
      const status = Number(error?.status) || 500
      if (!res.headersSent) sendJson(res, status, { error: status === 500 ? 'internal_error' : error.message })
      else try { res.end() } catch {}
    }
  }

  ctx.effect(() => {
    disposed = false
    if (desktop) ctx.connect(() => publicState(true), acceptPcm, applySpeaker)
    const disposeRoute = webServer.register({ kind: 'prefix', path: API, handler: guarded, auth: 'anonymous' })
    const reaper = setInterval(() => {
      const now = Date.now()
      if (capture.connected && now - capture.lastSeen > MAX_CAPTURE_GAP_MS) {
        // Remember the ID so the same helper can resume without erasing its history.
        capture.connected = false; capture.active = false; capture.level = 0
        if (scenes) { scenes.resetSpeaker(); scenes.revision++ }
        asrLastUse = now
        conversation.reset()
        personal?.begin('')
        if (song.playing) asr.reset()
        else asr.flush()
        song.setMode('off')
        if (managedOverlay) { managedOverlay = false; lyrics.stop() }
        scheduleLocalStop()
        bump()
      }
      if (capture.active) asrLastUse = now
      if (asr.phase !== 'idle' && now - asrLastUse > 5000) {
        asr.stop()
        clearDrafts()
        bump()
      } else asr.tick(now)
      if (capture.active && now - lastSpeech > 30000 && !queueRunning && !translationQueue.length &&
          (sakura.child || sakura.monitor.child)) {
        sakura.stop()
        bump()
      }
    }, 1000)
    return () => {
      disposed = true
      clearInterval(reaper)
      clearTimeout(idleTimer); idleTimer = null
      if (activeAbort) { try { activeAbort.abort(new Error('disposed')) } catch {} }
      disposeRoute()
      song.setMode('off')
      asr.stop()
      compact.stop()
      sakura.dispose()
      lyrics.stop()
    }
  })
}
