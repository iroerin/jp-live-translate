// Only the native launcher's stdin can start this worker. The HTTP service
// intentionally has no endpoint that can turn on system capture.
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
const tapExe = fileURLToPath(new URL('../runtime/wasapi/SystemAudio.exe', import.meta.url))

export class SystemAudio {
  constructor({ post, snapshot, accept, show }) {
    Object.assign(this, { post, snapshot, accept, show })
    this.session = ''
    this.serial = 0
  }
  async start(options) {
    if (this.session || this.snapshot().capture.active) return
    const sid = this.session = randomUUID()
    this.options = options
    this.failed = 0
    try {
      await this.post('/capture/register', {sessionId:sid, label:'系统播放声', ...options})
      if (sid !== this.session) return
      this.open(sid)
    } catch (e) {
      if (this.session === sid) await this.stop()
      throw e
    }
  }
  open(sid) {
    if (!sid || this.session !== sid) return
    const child = this.child = spawn(tapExe,['--capture'],{
      windowsHide:true,stdio:['pipe','pipe','pipe'],
    })
    this.ready = false
    const started = Date.now()
    let gap = this.failed > 0
    let prev = Buffer.alloc(0)
    const fail = () => {
      if (this.child !== child || sid !== this.session) return
      this.child = null
      clearTimeout(this.timeout)
      try { child.kill() } catch {}
      if (Date.now() - started > 16000) this.failed = 0
      if (++this.failed > 3) {
        this.show('无法读取默认播放设备，请接好耳机或扬声器再试。')
        void this.stop()
        return
      }
      this.show('播放设备已改变，正在重新连接…')
      this.retry = setTimeout(() => this.open(sid), this.failed * 600)
    }
    this.timeout = setTimeout(fail,6500)
    child.on('exit',fail)
    child.on('error',fail)
    child.stdin.on('error',fail)
    child.stderr.on('data', data => {
      if (this.child === child && data.toString().includes('READY')) {
        this.ready = true
        clearTimeout(this.timeout)
        this.show('')
      }
    })
    child.stdout.on('data', data => {
      if (this.session !== sid || child !== this.child) return
      if (prev.length) data = Buffer.concat([prev,data])
      prev = data.length % 2 ? data.subarray(-1) : Buffer.alloc(0)
      data = data.subarray(0, data.length - prev.length)
      if (!data.length) return
      if (!this.accept(sid, data, gap)) { void this.stop(); return }
      gap = false
    })
  }
  async stop() {
    const sid = this.session
    this.session = ''
    this.ready = false
    clearTimeout(this.timeout)
    clearTimeout(this.retry)
    const child = this.child
    this.child = null
    if (child) {
      try { child.stdin.end('stop\n') } catch {}
      const guard = setTimeout(() => { try { child.kill() } catch {} }, 900)
      guard.unref()
      child.once('exit', () => clearTimeout(guard))
    }
    if (sid && this.snapshot().capture.sessionId === sid) {
      await this.post('/capture/stop', {sessionId:sid}).catch(() => {})
    }
  }
}
