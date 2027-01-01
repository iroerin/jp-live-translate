import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { speechMode } from './windows-speech.js'

const WORKER = fileURLToPath(new URL('./asr-worker.js', import.meta.url))
const BYTES_PER_MS = 32 // mono, 16 kHz, signed 16-bit
const MAX_BACKLOG = 3000 * BYTES_PER_MS

// A single acknowledged write bounds the native decoder's stdin backlog.
// Only the newest few seconds are useful if a game stalls the CPU or disk.
export class Recognition {
  constructor({ onResult, onGap, onChange, live, worker = WORKER, mode = process.env.JP_ASR_MODE }) {
    Object.assign(this, { onResult, onGap, onChange, live, worker })
    this.mode=speechMode(mode)
    this.backend=''
    this.lastSource=''
    this.phase = 'idle'
    this.message = ''
    this.child = null
    this.retry = null
    this.failures = 0
    this.restarts = 0
    this.epoch = 0
    this.seq = 0
    this.dropped = 0
    this.lastWorkerError = ''
    this.clearAudio()
  }

  clearAudio() {
    this.songProbe?.finish('')
    this.audio = []
    this.bytes = 0
    this.inFlight = null
    this.flushPending = false
    this.gap = false
  }

  select(mode) {
    const next=speechMode(mode)
    if(this.mode===next)return
    this.stop()
    this.mode=next
    this.lastWorkerError=''
    this.onChange()
  }

  start() {
    if (this.child || this.retry) return
    this.phase = 'starting'
    this.message = ''
    this.started = Date.now()
    this.pingAt = 0
    this.lastPing = this.started
    this.highMemory = 0
    this.onChange()
    let child
    try {
      child = spawn(process.execPath, ['--max-old-space-size=160', this.worker], {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', JP_ASR_MODE:this.mode, JP_ASR_PRELOAD: this.live() ? '1' : '0' },
        stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
      })
    } catch (error) { this.failed('无法启动识别进程。' + error.message); return }
    this.child = child
    let stderr = ''
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-1500) })
    const failed = (error) => {
      if (this.child === child) this.failed(error)
    }
    child.on('error', (error) => failed('识别进程错误。' + error.message))
    child.stdin.on('error', () => failed('识别进程连接中断。'))
    child.on('close', (code) => {
      const detail = stderr.trim().split(/\r?\n/).find((line) => /Error|缺少/.test(line))
      failed('识别进程退出（' + code + '）。' + (detail || ''))
    })
    const lines = createInterface({ input: child.stdout })
    lines.on('error', () => failed('识别进程输出中断。'))
    lines.on('line', (line) => {
      if (this.child !== child) return
      let msg
      try { msg = JSON.parse(line) } catch { return }
      if (!msg || !msg.type) return
      if (msg.type === 'ready' || msg.type === 'backend') {
        this.backend=msg.backend
        this.model=msg.model
        this.draftModel=msg.draftModel
        if(msg.type==='backend'){this.onChange();return}
        this.phase = 'ready'
        this.started = Date.now()
        this.message = ''
        this.draftEveryMs = msg.draftEveryMs
        this.endSilenceMs = msg.endSilenceMs
        this.send({ type: 'reset', epoch: this.epoch })
        this.configure()
        this.pump()
        this.onChange()
      } else if (msg.type === 'pong') {
        this.pingAt = 0
        this.rss = msg.rss || 0
        this.highMemory = this.rss > 1050 * 1048576 ? this.highMemory + 1 : 0
        if (this.highMemory >= 3) failed('识别进程内存持续偏高，正在释放内存。')
      } else if (msg.epoch === this.epoch) {
        if (msg.type === 'ack') {
          if (this.inFlight?.seq === msg.seq) {
            this.inFlight = null
            this.pump()
          }
        } else if (msg.type === 'songProbe') {
          if (this.songProbe?.seq === msg.seq) this.songProbe.finish(msg.text,msg.timing)
        } else if (msg.type === 'error') {
          failed(String(msg.message || '识别失败'))
        } else if (msg.type === 'warning') {
          this.lastWorkerError = String(msg.message || '').slice(0, 240)
        } else if (['segment', 'draft', 'discard'].includes(msg.type)) {
          if(msg.type==='segment')this.lastSource=msg.model
          this.onResult(msg)
        }
      }
    })
  }

  send(message) {
    if (this.phase !== 'ready' || !this.child?.stdin.writable) return false
    try {
      this.child.stdin.write(JSON.stringify(message) + '\n')
      return true
    } catch { this.failed('无法写入识别进程。'); return false }
  }

  // Share the running recognizer. Don't load a second model or queue
  // optional analysis when ordinary captions are already behind.
  readSong(pcm, signal, timed=false) {
    if (signal.aborted || this.songProbe || this.phase !== 'ready' || this.gap ||
        this.bytes > 16000 || !Buffer.isBuffer(pcm) || pcm.length > 6*32000) return ''
    return new Promise(resolve => {
      const seq = ++this.seq
      const cancel = () => finish('')
      const finish = (text,timing) => {
        if (this.songProbe?.seq !== seq) return
        this.songProbe = null
        clearTimeout(timer)
        signal.removeEventListener('abort',cancel)
        const value=typeof text==='string' ? text.slice(0,100) : ''
        resolve(timed && value ? {text:value,timing} : value)
      }
      const timer = setTimeout(cancel,2500)
      this.songProbe={ seq,finish }
      signal.addEventListener('abort',cancel,{once:true})
      if (!this.send({type:'songProbe',seq,timed,pcm:pcm.toString('base64')})) cancel()
    })
  }

  configure() {
    this.send({ type: 'config', liveDrafts: this.live() })
  }

  feed(buffer, gap = false, songEnd) {
    this.songEnd=songEnd
    if (gap) {
      this.dropped += this.bytes
      this.audio = []; this.bytes = 0; this.gap = true
    }
    if (buffer.length > MAX_BACKLOG) {
      this.dropped += buffer.length - MAX_BACKLOG
      buffer = buffer.subarray(-MAX_BACKLOG)
      this.gap = true
    }
    this.audio.push(buffer)
    this.bytes += buffer.length
    while (this.bytes > MAX_BACKLOG || this.audio.length > 96) {
      const dropped = this.audio.shift()
      this.bytes -= dropped.length
      this.dropped += dropped.length
      this.gap = true
    }
    if (!this.child && !this.retry) this.start()
    this.pump()
    return true
  }

  pump() {
    if (this.inFlight || this.phase !== 'ready') return
    if (this.gap) {
      this.songProbe?.finish('')
      this.gap = false
      this.onGap()
      this.send({ type: 'reset', epoch: ++this.epoch })
    }
    if (this.audio.length) {
      const pcm = this.audio.shift()
      this.bytes -= pcm.length
      this.inFlight = { seq: ++this.seq, at: Date.now(), bytes: pcm.length }
      const songEnd=Number.isFinite(this.songEnd) ? this.songEnd-this.bytes/BYTES_PER_MS : undefined
      if (!this.send({ type: 'audio', seq: this.seq, songEnd, catchUp:this.bytes>=700*BYTES_PER_MS, pcm: pcm.toString('base64') }) && this.inFlight) {
        this.failed('识别器暂时无法接收音频。')
      }
    } else if (this.flushPending) {
      this.flushPending = false
      this.send({ type: 'flush' })
    }
  }

  flush() {
    this.flushPending = true
    this.pump()
  }

  reset() {
    this.clearAudio()
    this.lastSource=''
    this.dropped = 0
    this.send({ type: 'reset', epoch: ++this.epoch })
  }

  tick(now) {
    if (!this.child) return
    if (this.phase === 'starting') {
      if (now - this.started > 45000) this.failed('本地识别模型加载超时。')
      return
    }
    if (now - this.started > 30000) this.failures = 0
    if ((this.inFlight && now - this.inFlight.at > 15000) || (this.pingAt && now - this.pingAt > 15000)) {
      this.failed('识别进程未响应。')
    } else if (!this.pingAt && now - this.lastPing >= 5000) {
      this.lastPing = this.pingAt = now
      this.send({ type: 'ping' })
    }
  }

  failed(message) {
    if (this.retry) return
    this.disconnect()
    this.onGap()
    this.restarts++
    this.phase = 'error'
    this.lastWorkerError = message.slice(0, 300)
    const wait = Math.min(30, 2 ** Math.min(5, this.failures++))
    this.message = this.lastWorkerError + ' ' + wait + ' 秒后自动重试。'
    this.retry = setTimeout(() => { this.retry = null; this.start() }, wait * 1000)
    this.onChange()
  }

  disconnect() {
    this.songProbe?.finish('')
    const child = this.child
    this.child = null
    this.epoch++
    this.dropped += this.inFlight?.bytes || 0
    this.inFlight = null
    clearTimeout(this.retry)
    this.retry = null
    if (child) { try { child.kill() } catch {} }
  }

  stop() {
    this.disconnect()
    this.clearAudio()
    this.failures = 0
    this.phase = 'idle'
    this.backend=this.lastSource=this.model=this.draftModel=''
    this.message = ''
    this.rss = 0
  }
}
