// Native WPF floating subtitles: the desktop host must start the packaged exe,
// keep the settings round-trip alive, and close the overlay process on stop.
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const exe = join(root, '日语同传.exe')
if (process.platform !== 'win32' || !existsSync(exe)) {
  console.log('Native overlay host integration skipped: Windows build not present')
  process.exit(0)
}

const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const child = spawn(process.execPath, ['--max-old-space-size=160', 'desktop/host.js'], {
  cwd: root,
  env: { ...process.env, JP_TRANSLATE_TEST_OFFSCREEN: '1', JP_ASR_MODE: 'windows' },
  stdio: ['pipe', 'pipe', 'pipe'],
})
let last = null
let buffer = ''
child.stdout.on('data', chunk => {
  buffer += chunk.toString('utf8')
  let end
  while ((end = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, end).trim()
    buffer = buffer.slice(end + 1)
    if (line) { try { last = JSON.parse(line) } catch {} }
  }
})
const wait = async (predicate, label, timeout = 20000) => {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (last && predicate(last)) return last
    await pause(80)
  }
  throw new Error(`Timed out waiting for ${label}: ${JSON.stringify(last).slice(0, 500)}`)
}

try {
  await wait(state => state.ready, 'host ready')
  const origin = 'http://127.0.0.1:' + last.base.split(':').pop()
  const api = origin + '/api/jp-live-translate'
  let response = await fetch(api + '/lyrics/start', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
  })
  if (!response.ok) throw new Error('lyrics/start ' + response.status + ' ' + await response.text())
  await wait(state => state.overlay === true, 'overlay running')
  await pause(800)
  const commandLine = execFileSync('powershell.exe', ['-NoProfile', '-Command',
    "Get-CimInstance Win32_Process -Filter \"Name='日语同传.exe'\" | Where-Object {$_.CommandLine -like '*--overlay*'} | Select-Object -ExpandProperty CommandLine",
  ], { encoding: 'utf8' }).trim()
  if (!commandLine.includes('--overlay ' + origin)) throw new Error('Native overlay process not found: ' + commandLine)

  response = await fetch(api + '/lyrics/settings', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ clickThrough: true, lines: 4, backgroundOpacity: 70 }),
  })
  if (!response.ok) throw new Error('lyrics/settings ' + response.status)
  await pause(400)
  const live = await (await fetch(api + '/lyrics/live')).json()
  if (!live.settings.clickThrough || live.settings.lines !== 4 || live.settings.backgroundOpacity !== 70) {
    throw new Error('Overlay settings did not round-trip')
  }
  response = await fetch(api + '/lyrics/stop', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
  })
  if (!response.ok) throw new Error('lyrics/stop ' + response.status)
  await wait(state => state.overlay === false, 'overlay stopped')
  console.log('NATIVE OVERLAY HOST INTEGRATION PASS')
} finally {
  try { child.stdin.write('quit\n') } catch {}
  await Promise.race([once(child, 'exit'), pause(5000).then(() => child.kill())])
}
