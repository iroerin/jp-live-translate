// Windows app's private loopback host. Control commands use the parent pipe.
import { createServer } from 'node:http'
import { createInterface } from 'node:readline'
import { existsSync } from 'node:fs'
import { mount } from '../index.js'
import { DEFAULT_SAKURA_MODEL, DEFAULT_SAKURA_ENGINE, CPU_SAKURA_ENGINE } from '../translator.js'
import { missing, install } from './models.js'

const api = '/api/jp-live-translate'
let route, dispose, snapshot, closing = false, installing = false, progress = '', notice = '', last = ''
const abort = new AbortController()
let shell = 'idle', detachTimer, launchTimer
const windows = new Set()
function attach(res) {
  clearTimeout(detachTimer)
  clearTimeout(launchTimer)
  shell = 'connected'
  windows.add(res)
  res.writeHead(200, { 'Content-Type':'text/event-stream', 'Cache-Control':'no-store' })
  res.write(': connected\n\n')
  status()
  res.on('close', () => {
    windows.delete(res)
    if (windows.size || closing) return
    detachTimer = setTimeout(() => { shell = 'ended'; status() }, 3200)
  })
}
const server = createServer((req, res) => {
  const source = req.headers['sec-fetch-site']
  if (!route || req.headers.host !== host || (source && !['none', 'same-origin'].includes(source)) ||
      (req.headers.origin && req.headers.origin !== origin) || !req.url.startsWith(api + '/')) {
    res.writeHead(403).end()
    return
  }
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Content-Security-Policy', "frame-ancestors 'none'; object-src 'none'; base-uri 'none'")
  if (req.url === api + '/desktop/window' && req.method === 'GET' && req.headers.accept === 'text/event-stream') {
    attach(res)
    return
  }
  void route.handler(req, res)
})
server.requestTimeout = 20000
server.headersTimeout = 10000
server.maxConnections = 64
await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', resolve).once('error', reject))
const host = '127.0.0.1:' + server.address().port
const origin = 'http://' + host
const localInstalled = existsSync(process.env.JP_TRANSLATE_SAKURA_MODEL || DEFAULT_SAKURA_MODEL) &&
  (existsSync(process.env.JP_TRANSLATE_SAKURA_ENGINE || DEFAULT_SAKURA_ENGINE) ||
   existsSync(process.env.JP_TRANSLATE_SAKURA_CPU_ENGINE || CPU_SAKURA_ENGINE))
mount({
  localInstalled, connect: get => { snapshot = get },
  webServer: { getOrigin: () => origin, register(spec) { route = spec; return () => { route = null } } },
  effect(fn) { dispose = fn() },
}, true)
let needed = missing()
function status() {
  if (closing || process.stdout.writableNeedDrain) return
  const s = snapshot()
  const e = s.entries[0], local = s.translation.local
  const asrOK = !needed.some(([p]) => !p.startsWith('song-tags/'))
  const detail = {
    shell, base: origin, active: s.capture.active, asr: s.asr.phase, ready: asrOK, missing: needed.length,
    installed: localInstalled, local: local.phase, device: local.device, installing, progress, notice,
    translation: s.settings.translate ? s.settings.engine : 'source',
    mode: s.settings.captionMode, overlay: s.lyrics.running, song: s.song.mode, synced: s.song.synced,
    title: s.song.title, message: s.song.message, level: s.capture.level,
    text: e?.translation || e?.source || '', sub: e?.translation ? e.source : '', draft: !!e?.draft,
    error: s.asr.phase === 'error' ? s.asr.message : local.phase === 'error' ? local.message : s.translation.lastError,
  }
  const next = JSON.stringify(detail)
  if (next !== last) { process.stdout.write(next + '\n'); last = next }
}
async function post(path, data = {}) {
  const response = await fetch(origin + api + path, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data), signal: AbortSignal.timeout(5000) })
  const answer = await response.json()
  if (!response.ok || !answer.ok) throw Error(answer.message || answer.error || '操作失败')
}
async function command(cmd) {
  if (cmd === 'quit') return close()
  if (installing || closing) return
  notice = ''
  const s = snapshot()
  if (cmd === 'main' || cmd === 'helper') {
    if (windows.size || shell === 'opening') return
    if (cmd === 'main' && needed.length) { shell = 'setup'; status(); return }
    shell = 'opening'
    status()
    clearTimeout(launchTimer)
    launchTimer = setTimeout(() => {
      shell = 'setup'
      notice = '未连接到主窗口，请检查 Chrome 后再试。'
      status()
    }, 20000)
    try { await post('/open-helper') }
    catch (err) { clearTimeout(launchTimer); shell = 'setup'; throw err }
  }
  if (cmd === 'overlay') await post(s.lyrics.running ? '/lyrics/stop' : '/lyrics/start')
  if (cmd === 'mode') await post('/settings', { captionMode: s.settings.captionMode === 'live' ? 'final' : 'live' })
  if (cmd === 'clear') await post('/clear')
  if (cmd === 'install' && !s.capture.active) {
    installing = true
    try {
      await install(line => { progress = line; status() }, abort.signal)
      notice = '模型已就绪，打开主窗口即可开始翻译。'
      if (s.asr.phase === 'error') await post('/asr/restart')
    } finally { needed = missing(); installing = false; progress = '' }
  }
  status()
}
const timer = setInterval(status, 350)
function close() {
  if (closing) return
  closing = true
  clearInterval(timer)
  clearTimeout(detachTimer)
  clearTimeout(launchTimer)
  abort.abort()
  dispose?.()
  server.closeAllConnections()
  server.close()
  setTimeout(() => process.exit(0), 850)
}
process.on('SIGTERM', close)
process.on('SIGINT', close)
process.stdout.on('error', close)
createInterface({ input: process.stdin }).on('close', close).on('line', line => {
  command(line.trim()).catch(error => { notice = String(error.message).slice(0, 155); status() })
})
status()
