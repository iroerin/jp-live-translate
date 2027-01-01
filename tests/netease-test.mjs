// Only random noise and made-up station announcements. Pass --probe to
// send a random-noise fingerprint once, without any user's audio or text.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { identify, findNetEaseLyrics } from '../song-catalog.js'
import { parseLrc } from '../song-lines.js'
import { SongSession } from '../song-session.js'

const signal = new AbortController().signal
const callbacks = { changed() {}, display() {} }
const prints = []
const encoder = new SongSession({ ...callbacks, recognize: async print => { prints.push(print); return null } })
try {
  encoder.setMode('netease-cover')
  for (let n = 0; n < 12; n++) {
    encoder.requestMatch()
    encoder.feed(randomBytes(32000*8))
    for (let i = 0; i < 250 && (encoder.working || encoder.info().busy); i++) await delay(35)
    assert.equal(prints.length, n+1, encoder.info().message)
    assert.deepEqual(Object.keys(prints[n]).sort(), ['provider','rawdata'])
    assert.equal(prints[n].provider, 'netease')
    assert.match(prints[n].rawdata, /^[a-zA-Z0-9+/]{64,65536}={0,2}$/)
    assert.equal(encoder.ring.length, 32000*12)
    assert.ok(!encoder.highMemory)
  }
  assert.equal(new Set(prints.map(p=>p.rawdata)).size, prints.length)
} finally { encoder.setMode('off') }
const print = prints[0]
console.log('Local NetEase encoder, 12 noise samples, bounded audio ring PASS')
if (process.argv.includes('--probe')) {
  assert.equal(await identify(print, signal), null)
  console.log('Live anonymous endpoint returned no match for random noise PASS')
}

const song = { name:'列車の案内', id:777, dt:30000, artists:[{ name:'テスト' }] }
const lrc = '[00:00]ここは東京駅です\n[00:04]電車を待っています\n[00:08]次は品川です'
const zh = '[00:00]这里是东京站\n[00:04.15]我在等电车\n[00:08]下一站是品川\n[00:11]额外行'
// Also exercise the actual automatic path with a prepared singing state,
// the native tagger, fingerprint worker and a completely local mock hit.
if (existsSync(new URL('../models/song-tags/model.int8.onnx', import.meta.url))) {
  let fingerprint
  const auto = new SongSession({
    ...callbacks,
    recognize: async result => {
      fingerprint = result
      return {title:song.name,artist:'テスト',position:null}
    },
    lookup:async()=>[{title:song.name,lrc,translationLrc:zh}],
  })
  try {
    auto.setMode('netease-cover')
    auto.updateTags({speech:.06,singing:.8,music:.64})
    auto.transcript('ここは東京駅です',1)
    auto.feed(randomBytes(8*32000))
    for (let i=0; i<250 && (auto.working || auto.info().busy); i++) await delay(40)
    assert.equal(fingerprint?.provider,'netease')
    assert.ok(auto.info().synced && auto.current.bilingual)
    console.log('Automatic NetEase request, native tagger and simulated timing PASS')
  } finally { auto.setMode('off') }
}

const original = globalThis.fetch
const json = data => Response.json({code:200, ...data})
const calls = []
let answer = {data:{result:[{song}]}}
const mock = async (url, init) => {
  const path = new URL(url).pathname
  calls.push(path)
  assert.equal(init.redirect,'error')
  assert.equal(init.credentials,'omit')
  assert.equal(init.method,'POST')
  assert.equal(init.headers.Cookie,undefined)
  assert.equal(init.headers.Authorization,undefined)
  const form = Object.fromEntries(init.body)
  if (path === '/api/search/get/web') {
    assert.equal(url, 'https://music.163.com'+path)
    assert.equal(form.s, song.name)
    return json({result:{songs:[{name:'不相关',id:123},song,{...song,id:'bad/id'}]}})
  }
  assert.equal(url, 'https://interface.music.163.com'+path)
  if (path === '/api/music/audio/match') {
    assert.match(form.sessionId,/^[a-f0-9-]{36}$/)
    assert.deepEqual(form, {sessionId:form.sessionId,algorithmCode:'shazam_v2',duration:'6',times:'1',rawdata:print.rawdata})
    return json(answer)
  }
  assert.equal(path, '/api/song/lyric')
  assert.equal(form.id,'777')
  return json({lrc:{lyric:lrc},tlyric:{lyric:zh}})
}
const displayed = []
const s = new SongSession({ ...callbacks, display:(_,line)=>displayed.push(line) })
try {
  globalThis.fetch=mock
  const hit = await identify(print, signal)
  assert.deepEqual(hit,{title:song.name,artist:'テスト',id:'777',durationMs:30000,provider:'netease',position:null})
  const [result]=await findNetEaseLyrics(hit.title,hit.artist,signal,hit)
  assert.deepEqual(calls, ['/api/music/audio/match','/api/song/lyric'])
  const track=parseLrc(result)
  assert.ok(track.bilingual)
  assert.equal(track.durationMs,30000)
  assert.deepEqual(track.lines.map(l=>l.chinese),['这里是东京站','我在等电车','下一站是品川'])
  assert.equal(parseLrc({...result,translationLrc:'[00:01]不对应'}).bilingual,false)
  s.setMode('netease-cover')
  s.updateTags({speech:.04,singing:.8,music:.5})
  s.clock=8000
  s.transcript('ここは東京駅です',1)
  await s.query(print,s.clock)
  assert.ok(s.info().synced)
  assert.equal(displayed[0].chinese,'这里是东京站')
  s.clock+=4000
  s.tick()
  assert.equal(displayed[1].text,'電車を待っています')
  s.transcript('ありがとうございました',1)
  assert.ok(s.info().synced)
  for (let i=0;i<2;i++) {
    s.clock+=2000
    s.updateTags({music:.04,speech:.91,singing:.003})
  }
  assert.ok(!s.info().synced && !s.singing)
  s.setMode('off')
  s.setMode('netease-cover')
  await s.query(print,s.clock,true)
  assert.ok(s.info().synced && !s.info().locating && !s.info().canStart)
  assert.equal(s.info().title,song.name)
  assert.ok(s.transcript('ここは東京駅です',1))
  assert.ok(s.info().synced)
  s.setMode('off')
  s.setMode('netease-cover')
  await s.search(song.name)
  assert.equal(s.info().results.length,1)
  assert.deepEqual(calls.slice(-2),['/api/search/get/web','/api/song/lyric'])
  answer={data:{result:null}}
  await s.query(print,0)
  assert.equal(s.info().stage,'指纹未命中')
  answer={code:429}
  await s.query(print,0)
  assert.match(s.info().stage,/429/)
  assert.ok(s.nextLookup>=s.clock+60000)
  await assert.rejects(identify({...print,rawdata:'invalid'},signal),/fingerprint/)
  answer={data:{}}
  await assert.rejects(identify(print,signal),/Missing recognition/)
  s.setMode('local')
  await assert.rejects(s.search(song.name))
  assert.throws(()=>s.requestMatch())
  console.log('NetEase routing, bilingual timestamps, title search, ASR sync, no match and rate limit PASS')
} finally {
  globalThis.fetch=original
  s.setMode('off')
}
