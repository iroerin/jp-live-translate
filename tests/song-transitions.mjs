// Simulate a stream changing from conversation to vocals and back.
// No music or external requests. Only the tagger scores and catalog are mocked.
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { SongSession } from '../song-session.js'

const chat = { speech:.93, singing:.005, music:.61 }
const music = { speech:.06, singing:.21, music:.72 }
const file = {title:'時刻表', artist:'テスト', lrc:'[00:00]ここは東京駅です\n[00:04]電車を待っています\n[00:08]次は品川です\n[00:12]荷物を確認してください'}
const second = Buffer.alloc(32000)
function scenario(config = {}) {
  let calls=0, sample, tags=chat, outputs=[]
  const session = new SongSession({
    display:(_,line)=>outputs.push(line.at), changed:()=>{},
    recognize:async print=>{calls++;sample=print;return {title:file.title,artist:file.artist,position:4300}},
    lookup:async()=>[file], ...config,
  })
  session.setMode('netease-cover')
  session.analyze = job => {
    session.updateTags(tags)
    if (job.signature && session.singing && !session.request && !session.current) void session.query(job.pcm.length,session.clock)
  }
  return {session, outputs, info:()=>({calls,sample}),
    async feed(scores,seconds) {
      tags=scores
      for(let i=0;i<seconds;i++){session.feed(second);await delay(0)}
    }}
}
const s=scenario()
await s.feed(chat,20)
assert.equal(s.info().calls,0)
assert.equal(s.session.transcript('次の曲を歌います',2),false)
await s.feed(music,5)
assert.ok(s.session.singing)
assert.equal(s.info().calls,1)
await s.feed(music,7)
assert.ok(s.session.mode !== 'off' && s.session.info().synced)
assert.equal(s.info().calls,1)
assert.ok(s.info().sample<=12*32000 && s.info().sample>=6*32000)
assert.ok(s.outputs.length>0)
// A late alignment should not show the preceding caption again.
s.session.clock += 2000
s.session.tick()
const shown = s.outputs.length
s.session.start += 4000
s.session.tick()
assert.equal(s.outputs.length,shown)
await s.feed(chat,5)
assert.ok(s.session.current)
await s.feed(chat,5)
assert.equal(s.session.info().synced,false)
assert.equal(s.session.singing,false)
assert.equal(s.session.transcript('今日の配信はどうでしたか',2),false)
const domestic=scenario()
domestic.session.setMode('netease-cover')
await domestic.feed(chat,12)
assert.equal(domestic.info().calls,0)
await domestic.feed(music,14)
assert.ok(domestic.session.info().synced)
assert.equal(domestic.info().calls,1)
await domestic.feed(chat,10)
assert.ok(!domestic.session.info().synced && !domestic.session.singing)
const offline=scenario()
offline.session.setMode('local')
await offline.feed(chat,9)
await offline.feed(music,20)
assert.ok(offline.session.singing)
assert.equal(offline.info().calls,0)
assert.equal(offline.session.transcript('ありがとうございました',2),false)
assert.equal(offline.session.singing,false)
const cover=scenario({lookup:async(_,artist)=>artist?[]:[{...file,artist:'別の人'}]})
await cover.feed(music,15)
assert.ok(cover.info().calls>=1)
if(!cover.session.current) assert.equal(cover.session.transcript('ここは東京駅です',1),true)
assert.ok(cover.session.current)
assert.equal(cover.session.selected.artist,'別の人')
const miss=scenario({recognize:async()=>null})
await miss.feed(music,17)
assert.ok(miss.session.info().singing && !miss.session.current)
assert.equal(miss.session.transcript('字幕の確認です',2),false)
await miss.feed(chat,4)
assert.equal(miss.session.singing,false)
const intro=scenario({recognize:async()=>null})
await intro.feed(chat,5)
intro.session.transcript('次の曲は時刻表です。',2)
await intro.feed(music,7)
intro.session.transcript('ここは東京駅です',1)
await intro.feed(music,7)
assert.ok(intro.session.info().synced)
intro.session.setMode('off')

// Short gaps between sung lines should not suppress the next fingerprint.
const gap=scenario({recognize:async()=>null})
await gap.feed(music,7)
await gap.feed({music:.75,speech:.1,singing:0},6)
assert.equal(gap.session.info().attempts,1)
gap.session.setMode('off')
console.log('Conversation + BGM → singing → matching, cover, network miss → chat PASS')
