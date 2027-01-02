import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { freemem } from 'node:os'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'

const executable = fileURLToPath(new URL('./runtime/ResourceWatch.exe', import.meta.url))
const fallback = () => ({ commit: -1, ram: Math.floor(freemem() / 1048576), vram: -1 })

// All values are available MiB. Commit headroom matters independently of
// physical RAM: the CUDA process on this PC reserves ~4.6 GiB of commit.
export function chooseDevice(stats, cpuOnly = false, profile = 'sakura') {
  const { commit, ram, vram } = stats
  if (profile === 'hy') {
    return (commit >= 0 && commit < 2560) || ram < 1536 ? 'paused' : 'cpu'
  }
  if (profile==='qwen') {
    if (cpuOnly || (commit>=0 && commit<4608) || ram<1536 || (vram>=0 && vram<3200)) return 'paused'
    return 'cuda'
  }
  if ((commit >= 0 && commit < 3072) || ram < 1536) return 'paused'
  if (cpuOnly || (commit >= 0 && commit < 7168) || (vram >= 0 && vram < 4864)) {
    return ram < 2560 ? 'paused' : 'cpu'
  }
  return 'cuda'
}

export function memoryPressure({ commit, ram, vram }, device) {
  // File-backed CPU weights are reclaimable. Don't thrash on short dips during mmap.
  if ((commit >= 0 && commit < 2048) || ram < (device === 'cpu' ? 896 : 1024)) return 'paused'
  if (device === 'cuda' && ((commit >= 0 && commit < 3584) ||
      (vram >= 0 && vram < 1024))) return 'cpu'
  return ''
}

export class ResourceMonitor {
  constructor(onSample) {
    this.onSample = onSample
    this.child = null
    this.latest = null
  }

  async sample(engine, cpu) {
    if (this.child && this.latest) return this.latest
    if (process.platform !== 'win32' || !existsSync(executable)) return fallback()
    if (this.child) return this.first
    const child = spawn(executable, [engine, cpu || ''], {
      windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
    })
    this.child = child
    child.stdin.on('error', () => {})
    this.first = new Promise((resolve) => {
      const timeout = setTimeout(() => resolve(fallback()), 2500)
      const finish = () => {
        if (this.child === child) { this.child = null; this.latest = null }
        clearTimeout(timeout)
        resolve(fallback())
      }
      child.once('error', finish)
      child.once('close', finish)
      const lines = createInterface({ input: child.stdout })
      lines.on('line', (line) => {
        if (this.child !== child) return
        const [commit, ram, vram] = line.split(' ').map(Number)
        if (![commit, ram, vram].every(Number.isFinite)) return
        clearTimeout(timeout)
        this.latest = { commit, ram, vram }
        resolve(this.latest)
        this.onSample(this.latest)
      })
    })
    return this.first
  }

  watch(pid) {
    if (this.child?.stdin.writable && pid) this.child.stdin.write(String(pid) + '\n')
  }

  close() {
    if (this.child) {
      const child = this.child
      this.child = null
      child.stdin.end()
      const kill = setTimeout(() => { if (child.exitCode === null) child.kill() }, 3000)
      kill.unref()
      child.once('close', () => clearTimeout(kill))
    }
    this.latest = null
  }
}
