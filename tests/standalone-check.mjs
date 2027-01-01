// Under a hidden Chrome profile, use an explicit local recording as the only
// input. No real desktop sharing. JP_TEST_WAV is not part of the distribution.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createInterface } from 'node:readline'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
const { chromium } = createRequire(import.meta.url)(process.env.JP_TEST_PLAYWRIGHT || 'playwright')
const cwd = resolve(process.argv[2] || '.')
const local = !process.argv.includes('--source')
const sample = readFileSync(process.env.JP_TEST_WAV || new URL('./ja-sample.wav', import.meta.url))
const host = spawn(resolve(cwd, 'runtime/node.exe'), ['--max-old-space-size=160','--import',pathToFileURL(resolve(cwd,'tests/netease-mock.mjs')).href,'desktop/host.js'], {
  cwd, env: { ...process.env, JP_TRANSLATE_TEST_OFFSCREEN: '1' }, windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'],
})
const closed = once(host, 'exit')
const lines = createInterface({ input: host.stdout })
let last, browser
lines.on('line', line => {
  const next = JSON.parse(line)
  if (next.asr !== last?.asr || next.local !== last?.local)
    console.log('Host', next.asr, next.local, next.device, next.error)
  last = next
})
const waitFor = async (fn, ms) => {
  const start = Date.now()
  do { if (await fn()) return; await delay(160) } while (Date.now() - start < ms)
  throw Error('timeout: ' + JSON.stringify(last))
}
try {
  await waitFor(() => last, 10000)
  const api = last.base + '/api/jp-live-translate'
  const state = async () => (await fetch(api + '/state')).json()
  assert.equal(last.ready, true)
  assert.equal(last.compact, true)
  assert.equal(last.translation, 'compact')
  assert.equal(last.mode, 'final')
  assert.equal(last.deviceMode, 'system')
  assert.equal(last.local, 'idle')
  host.stdin.write('main\ninput\n')
  await waitFor(() => last.deviceMode==='chrome' && last.shell==='native', 4000)
  if (!local) {
    host.stdin.write('engine source\n')
    await waitFor(() => last.translation==='source', 4000)
  }
  assert.equal((await state()).settings.translate, local)
  assert.equal((await fetch(api + '/state', { headers:{ Origin:'https://example.invalid' } })).status, 403)
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] })
  const page = await browser.newPage({ viewport:{width:1080,height:820} })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.route('**/qa.wav', r => r.fulfill({contentType:'audio/wav',body:sample}))
  await page.addInitScript(() => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      const audio = new AudioContext({ sampleRate:16000 })
      const target = audio.createMediaStreamDestination()
      const player = audio.createBufferSource()
      player.buffer = await audio.decodeAudioData(await (await fetch('/qa.wav')).arrayBuffer())
      player.connect(target)
      await audio.resume()
      player.start(audio.currentTime + .45)
      window.testAudio = audio
      window.fakeTrack = target.stream.getAudioTracks()[0]
      return target.stream
    }
  })
  await page.goto(api + '/helper')
  await waitFor(() => last.shell === 'connected', 8000)
  assert.equal(last.asr, 'idle')
  assert.equal(last.light, 'idle')
  assert.equal(await page.locator('#engineSelect option[value="dsh"]').count(), 0)
  assert.equal(await page.inputValue('#engineSelect'), local ? 'compact' : 'source')
  await page.waitForFunction(() => !document.querySelector('#startBtn').disabled, null, { timeout: 6500 })
  assert.equal(await page.isChecked('#autoOverlay'), true)
  assert.equal(await page.textContent('#startBtnText'),local ? '开始翻译' : '开始识别日语')
  if (process.env.JP_TEST_PREVIEW) {
    await page.screenshot({path:process.env.JP_TEST_PREVIEW,fullPage:true})
  }
  assert.equal(await page.textContent('#lyricsBar .lyrics-title'),'悬浮字幕')
  await page.click('#lyricsBar summary')
  await page.fill('#fontSize','34')
  await page.locator('#fontSize').press('Tab')
  await waitFor(()=>last.captionStyle?.fontSize===34,4000)
  await page.locator('#backgroundColor').evaluate(el=>{
    el.value='#142536';el.dispatchEvent(new Event('change',{bubbles:true}))
  })
  await waitFor(()=>last.captionStyle?.backgroundColor==='#142536',4000)
  await page.click('#lyricsBar summary')
  assert.deepEqual(await page.locator('#songMode option').evaluateAll(options => options.map(option => option.value)), ['netease-cover','local','off'])
  await page.selectOption('#songMode','netease-cover')
  assert.match(await page.textContent('#songPrivacy'),/网易云/)
  assert.equal(await page.isVisible('#songIdentify'),true)
  assert.match(await page.textContent('#songPrivacy'),/两条/)
  assert.equal(await page.isVisible('#songToggleFind'),true)
  assert.equal(await page.getAttribute('#songToggleFind','aria-expanded'),'false')
  assert.equal(await page.isVisible('#songSearch'),false)
  await page.click('#songToggleFind')
  assert.equal(await page.isVisible('#songSearch'),true)
  assert.equal(await page.getAttribute('#songToggleFind','aria-expanded'),'true')
  assert.equal(await page.evaluate(() => document.activeElement?.id),'songQuery')
  await page.click('#songToggleFind')
  assert.equal(await page.isVisible('#songSearch'),false)
  assert.equal(await page.locator('#songFiles').count(),0)
  await page.selectOption('#songMode','local')
  // Spoken sample, automatic tagging only, without clicking manual identify.
  await page.click('#startBtn')
  await waitFor(() => last.overlay, 14000)
  console.log('Automatic overlay initialized offscreen')
  await waitFor(() => last.active && last.text && !last.draft && (!local || last.sub), 32000)
  const s = await state()
  assert.equal(s.asr.droppedMs, 0)
  assert.ok(s.entries.length > 0 && s.entries.every(e=>!e.draft && e.status !== 'translating'))
  assert.match(s.entries[0].source, /[ぁ-んァ-ヶ一-龠]/)
  assert.ok(!s.song.singing && !s.song.busy)
  assert.equal(s.entries[0].engine, local ? 'compact' : '')
  if (local) assert.match(s.entries[0].translation, /[\u4e00-\u9fff]/)
  await waitFor(async () => {
    const result = await (await fetch(api + '/lyrics/live')).json()
    return result.latest?.primary === (local ? s.entries[0].translation : s.entries[0].source)
  }, 3500)
  assert.deepEqual(errors, [])
  console.log('Standalone ASR, native state, song negative and engine selection PASS', {
    engine:s.entries[0].engine || 'source only', localDevice:s.translation.compact.device, errors:errors.length })
  await page.selectOption('#songMode','netease-cover')
  await waitFor(()=>last.song==='netease-cover',4000)
  await page.click('#songToggleFind')
  await page.fill('#songQuery','テスト案内')
  await page.press('#songQuery','Enter')
  await waitFor(()=>Array.isArray(last.results)&&last.results.length===1&&last.results[0].title==='テスト案内',6000)
  await page.click('#songStart',{timeout:5000})
  await waitFor(()=>last.synced && last.title==='テスト案内',4500)
  assert.match(await page.textContent('#songStatus'),/已锁定|轻声跟随/)
  assert.equal(await page.isVisible('#songSearch'),false)
  await page.evaluate(()=>{
    for(const id of ['songAdvance','songAdvance','songAdvanceOne','songAdvanceOne','songDelay','songDelayOne'])
      document.getElementById(id).click()
  })
  await waitFor(()=>last.adjustment===1500,4000)
  await waitFor(async()=>/提前 1\.5 秒/.test(await page.textContent('#songOffset')),4000)
  await page.click('#songReset',{timeout:4000})
  await waitFor(()=>last.adjustment===0,4000)
  console.log('Six rapid helper clicks, both intervals and restore PASS')
  await page.click('#songToggleFind')
  await page.fill('#songQuery','別のテスト')
  await page.press('#songQuery','Enter')
  await waitFor(()=>Array.isArray(last.results)&&last.results.length===1&&last.results[0].title==='別のテスト',6000)
  await page.click('#songResults button',{timeout:5000})
  await waitFor(()=>last.synced && last.title==='別のテスト',4500)
  assert.equal(await page.isVisible('#songSearch'),false)
  await page.click('#songFinish',{timeout:5000})
  await waitFor(()=>!last.synced && !last.singing && last.active,4500)
  assert.deepEqual(errors, [])
  console.log('Helper manual search fold, lock, manual swap and exit to chat PASS')
  await page.click('#stopBtn')
  await waitFor(() => !last.overlay && !last.active, 6000)
  await waitFor(() => page.evaluate(() => window.fakeTrack.readyState === 'ended'), 6000)
  await page.close()
  await waitFor(() => last.shell === 'native', 8000)
  host.stdin.end('quit\n')
  assert.equal((await closed)[0], 0)
  console.log('Managed overlay stop, share cleanup and window close PASS')
} finally {
  if (host.exitCode === null && host.stdin.writable) host.stdin.end('quit\n')
  await browser?.close()
  await closed
}
