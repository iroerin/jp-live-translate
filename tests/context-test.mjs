// Context analysis settings, prompt boundaries, budgets and API wiring.
// Runs without models or paid endpoints; the host part only reads local state.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { setTimeout as pause } from 'node:timers/promises'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  CONTEXT_MIN, CONTEXT_MAX, CONTEXT_DEFAULT, CONTEXT_GUIDE,
  normalizeContextLines, historyLines, buildSakuraMessages, buildDshPrompt,
  buildHyPrompt, SakuraService,
} from '../translator.js'
import { Cloud, cloudSettings } from '../desktop/cloud.js'

assert.equal(CONTEXT_MIN, 2)
assert.equal(CONTEXT_MAX, 6)
assert.equal(CONTEXT_DEFAULT, 3)
for (const good of [2, 3, 4, 5, 6]) {
  assert.equal(normalizeContextLines(good), good)
  assert.equal(normalizeContextLines(String(good)), good)
}
for (const bad of [undefined, null, '', ' ', 0, 1, 7, -1, 2.5, '3.5', 'many', {}, true]) {
  assert.equal(normalizeContextLines(bad), CONTEXT_DEFAULT)
  assert.equal(normalizeContextLines(bad, 5), 5)
}

const history = Array.from({ length: 9 }, (_, i) => ({
  source: `前の台詞${i + 1}。`, translation: `前一句译文${i + 1}。`,
}))
history.splice(2, 0, { source: '', translation: '没有原文' }, { source: '原文だけ', translation: '' }, null)
for (const n of [2, 3, 4, 5, 6]) {
  const lines = historyLines(history, n)
  const ids = [...lines.matchAll(/前の台詞(\d+)/g)].map(m => Number(m[1]))
  assert.deepEqual(ids, Array.from({ length: n }, (_, i) => 9 - n + 1 + i), 'only the latest N complete pairs')
  assert.ok(!lines.includes('原文だけ') && !lines.includes('没有原文'))
}
assert.equal([...historyLines(history, 1).matchAll(/前の台詞(\d+)/g)].length, 6, 'invalid limits fall back to the safe maximum')
assert.equal(historyLines(null, 3), '')
const long = [{ source: 'あ'.repeat(500), translation: '中'.repeat(500) }, { source: '短い。', translation: '短。' }]
const clipped = historyLines(long, 6, 240)
assert.ok(clipped.includes('…') && clipped.length < 300, 'budget clips unusually long lines')
assert.ok(clipped.includes('短い。') && clipped.includes('短。'), 'short pairs stay intact')
assert.equal(historyLines(history, 6, 30), '', 'no history when the budget cannot fit even one short pair')

const noContext = buildSakuraMessages('そうだね。', [])
assert.ok(noContext.every(m => !m.content.includes('历史对话')))
assert.ok(noContext[0].content.includes('只输出当前一句译文'))
const sakura = buildSakuraMessages('そうだね。', history)
assert.ok(sakura[0].content.includes('先在心里分析'))
assert.ok(sakura[1].content.includes('历史对话'))
assert.ok(sakura[1].content.includes('前の台詞9。') && sakura[1].content.includes('前一句译文9。'))
assert.ok(!sakura[1].content.includes('前の台詞3。'), 'Sakura receives at most six reference pairs')
assert.ok(sakura[1].content.trim().endsWith('そうだね。'))
assert.equal(buildDshPrompt('そうだね。', []).includes('最近对话'), false)
const dsh = buildDshPrompt('そうだね。', history)
assert.ok(dsh.includes('最近对话') && dsh.includes('前の台詞9。') && dsh.includes('只输出译文'))
assert.ok(!dsh.includes('前の台詞3。'))
const hyPlain = buildHyPrompt('そうだね。', [])
assert.ok(!hyPlain.includes('最近对话') && !hyPlain.includes(CONTEXT_GUIDE))
assert.ok(hyPlain.includes('将以下文本翻译为简体中文'))
const hy = buildHyPrompt('そうだね。', history, '')
assert.ok(hy.includes('最近对话') && hy.includes(CONTEXT_GUIDE) && hy.includes('前の台詞9。'))
assert.ok(!hy.includes('前の台詞3。') && hy.trim().endsWith('そうだね。'))
console.log('Context range, complete-pair selection, budgets and prompt boundaries PASS')

// Exercise the real SakuraService request builder without launching llama-server.
const requests = []
const realFetch = globalThis.fetch
globalThis.fetch = async (url, options) => {
  requests.push({ url: String(url), body: JSON.parse(options.body) })
  return new Response(JSON.stringify({ choices: [{ message: { content: '好的。' }, finish_reason: 'stop' }] }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  })
}
function fakeSakura(profile) {
  return Object.assign(Object.create(SakuraService.prototype), {
    profile, phase: 'ready', child: {}, port: 18080, apiKey: 'fixture', device: 'cpu', lastError: '',
  })
}
try {
  const s = fakeSakura('hy')
  assert.equal(await s.translate('そうだね。', { history }), '好的。')
  let body = requests.at(-1).body
  assert.equal(body.messages.length, 1, 'Hy-MT3 uses the official user-only template')
  assert.equal(body.messages[0].role, 'user')
  assert.ok(body.messages[0].content.includes('前の台詞9。') && !body.messages[0].content.includes('前の台詞3。'))
  assert.equal(body.temperature, 0.7)
  assert.equal(body.top_p, 0.6)
  assert.equal(body.top_k, 20)
  assert.equal(body.repeat_penalty, 1.05)
  assert.equal(body.max_tokens, 384)

  assert.equal(await s.translate('そうだね。', { history: [] }), '好的。')
  body = requests.at(-1).body
  assert.ok(!body.messages[0].content.includes(CONTEXT_GUIDE) && !body.messages[0].content.includes('最近对话'))

  assert.equal(await s.translate('そうだね。', { history, lyric: true }), '好的。')
  body = requests.at(-1).body
  assert.equal(body.messages.length, 2)
  assert.ok(body.messages[0].content.includes('歌词'))
  assert.ok(!JSON.stringify(body.messages).includes('前の台詞') && !JSON.stringify(body.messages).includes(CONTEXT_GUIDE))

  const q = fakeSakura('qwen')
  assert.equal(await q.translate('そうだね。', { history }), '好的。')
  body = requests.at(-1).body
  assert.equal(body.messages[0].role, 'system')
  assert.ok(body.messages[0].content.includes(CONTEXT_GUIDE))
  assert.ok(body.messages[1].content.includes('前の台詞9。') && body.messages[1].content.trim().endsWith('そうだね。'))
  assert.equal(await q.translate('そうだね。', { history: [], scene: 'study' }), '好的。')
  body = requests.at(-1).body
  assert.ok(!body.messages[0].content.includes(CONTEXT_GUIDE) && !body.messages[1].content.includes('最近对话'))

  const k = fakeSakura('sakura')
  assert.equal(await k.translate('そうだね。', { history }), '好的。')
  body = requests.at(-1).body
  assert.ok(body.messages[0].content.includes('先在心里分析'))
  assert.ok(body.messages[1].content.includes('前の台詞9。'))
  assert.equal(await k.translate('そうだね。', { history, scene: 'meeting' }), '好的。')
  body = requests.at(-1).body
  assert.ok(body.messages[0].content.includes('日企会议') && body.messages[0].content.includes(CONTEXT_GUIDE))
  assert.ok(body.messages[1].content.includes('前の台詞9。') && body.messages[1].content.trim().endsWith('そうだね。'))
  assert.equal(await k.translate('そうだね。', { history, lyric: true }), '好的。')
  body = requests.at(-1).body
  assert.ok(!JSON.stringify(body.messages).includes('前の台詞'))
} finally {
  globalThis.fetch = realFetch
}
console.log('Hy-MT3, Qwen3 and Sakura request context while lyrics stay isolated PASS')

// Cloud: inspect the actual request bodies for both protocols.
let mode = 'openai'
const seen = []
const mock = (await import('node:http')).createServer((req, res) => {
  const chunks = []
  req.on('data', c => chunks.push(c))
  req.on('end', () => {
    seen.push(JSON.parse(Buffer.concat(chunks).toString('utf8')))
    res.setHeader('Content-Type', 'application/json')
    if (mode === 'anthropic') res.end(JSON.stringify({ content: [{ type: 'text', text: '好的。' }] }))
    else res.end(JSON.stringify({ choices: [{ message: { content: '好的。' }, finish_reason: 'stop' }] }))
  })
})
await new Promise(resolveListen => mock.listen(0, '127.0.0.1', resolveListen))
try {
  const base = 'http://127.0.0.1:' + mock.address().port
  const cloud = new Cloud()
  cloud.set(cloudSettings({ url: base + '/v1', model: 'fixture', key: 'fixture-key' }))
  assert.equal(await cloud.translate('そうだね。', undefined, 'live'), '好的。')
  let body = seen.at(-1)
  assert.ok(!JSON.stringify(body).includes('前の台詞') && !JSON.stringify(body).includes(CONTEXT_GUIDE), 'legacy call without history unchanged')
  assert.equal(await cloud.translate('そうだね。', undefined, 'live', { history }), '好的。')
  body = seen.at(-1)
  const system = body.messages.find(m => m.role === 'system').content
  const user = body.messages.find(m => m.role === 'user').content
  assert.ok(system.includes(CONTEXT_GUIDE))
  assert.ok(user.includes('前の台詞9。') && user.includes('前一句译文9。') && !user.includes('前の台詞3。'))
  assert.ok(user.trim().endsWith('そうだね。'))
  assert.equal(await cloud.translate('そうだね。', undefined, 'study', { history: [] }), '好的。')
  body = seen.at(-1)
  assert.ok(!JSON.stringify(body).includes('前の台詞') && !JSON.stringify(body).includes(CONTEXT_GUIDE))

  mode = 'anthropic'
  cloud.set(cloudSettings({ url: base + '/v1/messages', protocol: 'anthropic', model: 'fixture', key: 'fixture-key' }))
  assert.equal(await cloud.translate('そうだね。', undefined, 'live', { history }), '好的。')
  body = seen.at(-1)
  assert.ok(body.system.includes(CONTEXT_GUIDE))
  assert.ok(body.messages[0].content.includes('前の台詞9。') && !body.messages[0].content.includes('前の台詞3。'))
  assert.equal(await cloud.translate('そうだね。', undefined, 'live'), '好的。')
  body = seen.at(-1)
  assert.ok(!body.system.includes(CONTEXT_GUIDE) && !body.messages[0].content.includes('最近对话'))
} finally {
  await new Promise(resolveClose => mock.close(resolveClose))
}
console.log('OpenAI and Anthropic requests include only configured recent pairs, with legacy calls intact PASS')

// Desktop host: defaults, validation, live command and persisted preferences.
const root = resolve(process.env.JP_APP_ROOT || '.')
const packageVersion = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).version
const child = spawn(resolve(root, 'runtime/node.exe'), ['--max-old-space-size=144', 'desktop/host.js'], {
  cwd: root, windowsHide: true, env: { ...process.env, JP_TRANSLATE_TEST_OFFSCREEN: '1' }, stdio: ['pipe', 'pipe', 'inherit'],
})
let last
const send = line => child.stdin.write(line + '\n')
const data = obj => send('data ' + Buffer.from(JSON.stringify(obj)).toString('base64'))
const wait = async fn => {
  for (let i = 0; i < 200; i++) { if (last && fn(last)) return; await pause(50) }
  throw Error('Host state timed out: ' + last?.notice + ' / ' + last?.error)
}
createInterface({ input: child.stdout }).on('line', line => { last = JSON.parse(line) })
try {
  await wait(s => s.ready)
  assert.equal(last.contextLines, 3, 'default is three reference sentences')
  const api = last.base + '/api/jp-live-translate'
  const state = async () => (await fetch(api + '/state')).json()
  assert.equal((await state()).settings.contextLines, 3)
  assert.equal((await (await fetch(api + '/health')).json()).version, packageVersion)
  const post = body => fetch(api + '/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  for (const bad of [1, 7, 0, -1, 2.5, '3', null, true]) {
    assert.equal((await post({ contextLines: bad })).status, 400)
    assert.equal((await state()).settings.contextLines, 3, 'invalid values never change the setting')
  }
  for (const n of [2, 3, 4, 5, 6]) {
    assert.equal((await post({ contextLines: n })).status, 200)
    assert.equal((await state()).settings.contextLines, n)
    await wait(s => s.contextLines === n)
  }
  send('context 2'); await wait(s => s.contextLines === 2)
  send('context 9'); send('context 2.5'); send('context nope'); await pause(350)
  assert.equal(last.contextLines, 2, 'host command ignores out-of-range values')
  assert.equal((await state()).settings.contextLines, 2)
  data({ action: 'preferences', engine: 'compact', song: 'local', contextLines: 5, captionMode: 'live' })
  await wait(s => s.contextLines === 5)
  assert.equal(last.mode, 'live', 'selected caption mode is restored')
  send('mode'); await wait(s => s.mode === 'final')
  assert.equal((await state()).settings.contextLines, 5, 'saved preferences restore the chosen count')
  data({ action: 'captions', lines: 4 })
  await pause(350)
  assert.equal((await state()).settings.contextLines, 5, 'caption settings do not overwrite translation context')
  console.log('Desktop host defaults, validation, live updates and preference restore PASS')
} finally {
  if (child.exitCode === null) { try { send('quit') } catch {} }
  await Promise.race([once(child, 'exit'), pause(5000).then(() => child.kill())])
}
