// Only the native launcher's stdin can start this worker. The HTTP service
// intentionally has no endpoint that can turn on system capture.
import { spawn, execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
const tapExe = fileURLToPath(new URL('../runtime/wasapi/SystemAudio.exe', import.meta.url))

export function listAudioDevices() {
  return new Promise((resolve,reject)=>{
    execFile(tapExe,['--list-devices'],{windowsHide:true,timeout:5000},(error,stdout)=>{
      if(error){reject(Error('无法读取播放设备列表。'));return}
      try{
        const list=JSON.parse(String(stdout).trim())
        if(!Array.isArray(list))throw Error()
        resolve(list.filter(row=>row&&typeof row.id==='string'&&typeof row.name==='string')
          .map(row=>({id:row.id,name:row.name,isDefault:row.isDefault===true})))
      }catch{reject(Error('播放设备列表格式无效。'))}
    })
  })
}

export class SystemAudio {
  constructor({ post, snapshot, accept, show }) {
    Object.assign(this, { post, snapshot, accept, show })
    this.session = ''
    this.serial = 0
    this.deviceId = ''
  }
  async start(options) {
    if (this.session || this.snapshot().capture.active) return
    const sid = this.session = randomUUID()
    this.options = options
    this.deviceId = typeof options?.deviceId==='string' ? options.deviceId.trim().slice(0,300) : ''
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
    const args = ['--capture-ms']
    if (this.deviceId) args.push('--device', this.deviceId)
    const child = this.child = spawn(tapExe,args,{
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
        this.show(this.deviceId?'无法读取所选播放设备，请检查连接或改用其他设备。':'无法读取默认播放设备，请接好耳机或扬声器再试。')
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
      const whole=data.length-data.length%4
      prev=data.subarray(whole)
      if (!whole) return
      if (!this.accept(sid, data.subarray(0,whole), gap, true)) { void this.stop(); return }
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
