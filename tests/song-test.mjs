// Offline tests. No stream, music recordings, credentials or network required.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { parseLrc, matchLine, lineAt } from '../song-lines.js'
import { SongSession, singingTag } from '../song-session.js'
import { identify, findLyrics } from '../song-catalog.js'

const singing = { speech: .01, singing: .45, music: .72 }
const speech = { speech: .97, singing: .02, music: .1 }
const bgm = { speech: .7, singing: .1, music: .8 }
assert.equal(singingTag(singing), true)
assert.equal(singingTag(speech), false)
assert.equal(singingTag(bgm), false)
const file = {
  title: 'Example.lrc',
  lrc: '[ti:テスト]\n[ar:試験用]\n[offset:+100]\n[00:00.1]このバスは右に曲がります\n[00:00.10]这辆车向右转。\n[00:04.1][00:12.100]次の駅はどこですか\n[00:08.10]準備ができました',
}
const track = parseLrc(file)
assert.equal(track.title, 'テスト')
assert.equal(track.lines[0].chinese, '这辆车向右转。')
assert.deepEqual(track.lines.map(l => l.at), [0, 4000, 8000, 12000])
assert.equal(lineAt(track, 8000), 2)
assert.equal(matchLine([track], 'このばすは右に曲がります。', null, 0).index, 0)
assert.equal(matchLine([track], '次の駅はどこですか', track, 12100).index, 3)
assert.equal(matchLine([track], 'ですか', null, 0), null)
assert.equal(matchLine([track, parseLrc(file)], '次の駅はどこですか', null, 0), null)
assert.equal(parseLrc({ lrc: 'no timing' }), null)
const print = { uri: 'data:audio/vnd.shazam.sig;base64,AAAA', samplems: 10000 }
const hit = { title: track.title, artist: track.artist, position: 2000 }
const displayed = []
const callbacks = {
  changed() {}, display: (t, line) => displayed.push(line.at),
  recognize: async () => hit, lookup: async () => [file],
}
const session = new SongSession(callbacks)
assert.equal(session.mode, 'off')
assert.throws(() => session.requestMatch())
session.feed(Buffer.alloc(16000))
assert.equal(session.clock, 0)
session.setMode('local')
session.load([file])
assert.equal(session.transcript('このバスは右に曲がります', 1), true)
session.feed(Buffer.alloc(3 * 32000))
session.adjust(2000)
session.feed(Buffer.alloc(2 * 32000))
assert.deepEqual(displayed, [0, 4000, 8000])
const beforeGap=session.position
session.feed(Buffer.alloc(3200), true)
assert.equal(session.info().synced, true)
assert.equal(session.position,beforeGap+100)
assert.equal(session.info().count, 1)
assert.equal(session.used,3200)
assert.equal(session.ring?.length,12*32000)
session.setMode('off')
assert.ok(!session.ring)
session.setMode('off')
assert.equal(session.info().count, 0)
session.setMode('auto')
session.updateTags(singing)
assert.equal(session.singing, false)
session.updateTags(singing)
assert.equal(session.singing, true)
await session.query(print, 0)
assert.equal(session.info().synced, true)
assert.equal(session.position, 2000)
session.clock += 7000
session.tick()
for (let i=0;i<4;i++) {
  session.clock+=2000
  session.updateTags(speech)
}
assert.equal(session.singing, false)
assert.equal(session.info().synced, false)
assert.equal(session.transcript('いらっしゃいませ', 2), false)
await session.search('テスト')
assert.equal(session.info().results.length, 1)
session.select(0)
assert.equal(session.info().results.length, 0)
assert.equal(session.transcript('準備ができました', 1), true)
session.transcript('こんばんは！', 1)
assert.equal(session.transcript('今日は何をしますか', 2), true)
assert.ok(session.current)
session.finish()
assert.equal(session.transcript('今日は何をしますか', 2), false)
session.setMode('off')

for (const reset of ['chat', 'stop']) {
  let resolve
  const s = new SongSession({ ...callbacks, recognize: () => new Promise(r => { resolve = r }) })
  s.setMode('auto')
  s.updateTags(singing); s.updateTags(singing)
  const request = s.query(print, 0)
  if (reset === 'stop') s.setMode('off')
  else { s.updateTags(speech); s.updateTags(speech) }
  resolve(hit)
  await request
  assert.equal(s.info().busy, false)
  assert.equal(s.info().synced, false)
}
const unavailable = new SongSession({ ...callbacks, recognize: async () => { throw Error('simulated offline') } })
unavailable.setMode('auto')
await unavailable.query(print, 0)
assert.equal(unavailable.info().synced, false)
assert.equal(unavailable.transcript('マイクテスト', 1), false)
assert.equal(unavailable.info().busy, false)

// Exercise response parsing and verify the exact outgoing fields with a mock service.
const original = globalThis.fetch
let sent = 0
try {
  globalThis.fetch = async (url, options) => {
    sent++
    if (url.startsWith('https://amp.shazam.com/')) {
      const body = JSON.parse(options.body)
      assert.deepEqual(Object.keys(body).sort(), ['signature', 'timestamp', 'timezone'])
      assert.deepEqual(body.signature, print)
      return Response.json({ track: { title: track.title, subtitle: track.artist }, matches: [{ offset: 2.14 }] })
    }
    assert.equal(new URL(url).hostname, 'lrclib.net')
    return Response.json([{ trackName: 'other', artistName: 'other', syncedLyrics: file.lrc },
      { trackName: track.title, artistName: track.artist, syncedLyrics: file.lrc, duration: 23.5 }])
  }
  const signal = new AbortController().signal
  assert.equal(await identify({ uri: 'data:audio/wav;base64,AA', samplems: 10 }, signal), null)
  assert.equal((await identify(print, signal)).position, 12140)
  const rows=await findLyrics(track.title, track.artist, signal)
  assert.equal(rows.length, 1)
  assert.equal(parseLrc(rows[0]).durationMs,23500)
  assert.equal(sent, 2)
} finally { globalThis.fetch = original }
console.log('Lyrics parsing, timing, chat recovery, request cancellation and lookup routing PASS')

const sample = process.env.JP_TEST_WAV || new URL('./ja-sample.wav', import.meta.url)
if (!existsSync(sample)) {
  console.log('Optional worker test skipped. Supply a 16 kHz mono PCM16 WAV via JP_TEST_WAV.')
  process.exit(0)
}
const waitFor = async f => {
  for (let i = 0; i < 200; i++) {
    if (f()) return
    await delay(40)
  }
  assert.fail('Worker timed out')
}
let requests = 0
const worker = new SongSession({ ...callbacks, recognize: async signature => {
  requests++
  assert.ok(signature.uri.startsWith('data:audio/vnd.shazam.sig;base64,'))
  assert.ok(signature.samplems > 7500)
  return hit
} })
try {
  worker.setMode('auto')
  const pcm = (await readFile(sample)).subarray(44)
  for (let n = 0; n < 3; n++) {
    worker.feed(pcm)
    await waitFor(() => !worker.working)
    assert.equal(worker.singing, false)
    assert.ok(worker.lastSpeechTag > .5)
  }
  assert.equal(requests, 0)
  assert.equal(worker.ring.length, 12 * 32000)
  worker.requestMatch()
  worker.feed(randomBytes(12 * 32000))
  await waitFor(() => !worker.working && !worker.info().busy)
  assert.equal(requests, 1)
  assert.ok(worker.info().synced)
  console.log('Real speech detection, limited buffer and fingerprint worker with mock hit PASS')
  // Losing only the classifier must leave the timeline intact. Restart it
  // on the next samples and verify that real speech can end the lock.
  worker.load([{title:'駅の案内',lrc:'[00:00]切符を確認します\n[01:30]本日のご案内は以上です'}])
  worker.select(0)
  const base=worker.start
  worker.child.kill()
  await waitFor(()=>worker.child===null)
  assert.ok(worker.info().synced && worker.start===base)
  const audio=Buffer.concat(Array(Math.ceil(24*32000/pcm.length)).fill(pcm))
  for(let i=0;i<24 && worker.current;i++){
    worker.feed(audio.subarray(i*32000,(i+1)*32000))
    await waitFor(()=>!worker.working)
  }
  assert.ok(worker.child && !worker.current && !worker.singing && worker.clock-base<90000)
  assert.equal(requests,1)
  console.log('Classifier restart, preserved timing and real speech return to conversation PASS')
} finally { worker.setMode('off') }
assert.equal(worker.child, null)
assert.ok(!worker.ring)
