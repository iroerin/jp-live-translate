// Offline tests. No stream, music recordings, credentials or network required.
import assert from 'node:assert/strict'
import { parseLrc, matchLine, lineAt } from '../song-lines.js'
import { SongSession, singingTag, songModes } from '../song-session.js'
import * as catalog from '../song-catalog.js'

const { identify } = catalog
assert.deepEqual(songModes, ['off', 'local', 'netease-cover'])
assert.equal('findLyrics' in catalog, false, 'LRCLIB lookup is retired')

const singing = { speech: .01, singing: .45, music: .72 }
const speech = { speech: .97, singing: .02, music: .1 }
const bgm = { speech: .7, singing: .1, music: .8 }
assert.equal(singingTag(singing), true)
assert.equal(singingTag(speech), false)
assert.equal(singingTag(bgm), false)

// LRC parsing stays because NetEase timed lyrics use the same parser.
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

const print = { provider: 'netease', rawdata: 'A'.repeat(128) }
const hit = { title: track.title, artist: track.artist, position: 2000 }
const displayed = []
const callbacks = {
  changed() {}, display: (t, line) => displayed.push(line.at),
  recognize: async () => hit, lookup: async () => [file],
}
const session = new SongSession(callbacks)
assert.equal(session.mode, 'off')
assert.equal(typeof session.load, 'undefined', 'manual LRC import is retired')
assert.throws(() => session.requestMatch(), /网易云/)
session.feed(Buffer.alloc(16000))
assert.equal(session.clock, 0)

// Local mode only detects singing; identification and title lookup are unavailable.
session.setMode('local')
assert.throws(() => session.requestMatch(), /网易云/)
await assert.rejects(session.search('テスト'), /网易云/)
assert.equal(session.singing, false)

// NetEase cover is the only online mode.
session.setMode('netease-cover')
assert.equal(session.online, true)
assert.equal(session.domestic, true)
assert.equal(session.byWords, true)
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
  s.setMode('netease-cover')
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
unavailable.setMode('netease-cover')
await unavailable.query(print, 0)
assert.equal(unavailable.info().synced, false)
assert.equal(unavailable.transcript('マイクテスト', 1), false)
assert.equal(unavailable.info().busy, false)

// Retired Shazam prints must not trigger any network request.
const original = globalThis.fetch
let sent = 0
try {
  globalThis.fetch = async () => { sent++; throw Error('unexpected network request') }
  const signal = new AbortController().signal
  assert.equal(await identify({ uri: 'data:audio/vnd.shazam.sig;base64,AAAA', samplems: 10000 }, signal), null)
  assert.equal(await identify({ uri: 'data:audio/wav;base64,AA', samplems: 10 }, signal), null)
  assert.equal(sent, 0)
} finally { globalThis.fetch = original }
console.log('Only NetEase cover online mode, retired import/legacy services, LRC parsing, timing, chat recovery and cancellation PASS')
