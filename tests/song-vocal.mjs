// Song metadata only. The timed text is synthetic train-station dialogue.
// Test acoustic score boundaries independently of any service or recording.
import assert from 'node:assert/strict'
import {setImmediate as flush} from 'node:timers/promises'
import {SongSession} from '../song-session.js'

const fast={speech:.65,singing:.019,music:.89,rhythmic:.009,beat:.12}
const rhythm={speech:.72,singing:.11,music:.77,rhythmic:.11,beat:.24}
const weak={speech:.48,singing:.023,music:.85,rhythmic:.012,beat:.16}
const plain={speech:.90,singing:.005,music:.72,rhythmic:.004,beat:.2}
const bgm={speech:.43,singing:.004,music:.78,rhythmic:.005,beat:.35}
const main={title:'イガク',artist:'原口沙輔'}
const second={title:'いますぐ輪廻',artist:'なきそ'}
const wrong={title:'点検中',artist:'駅員'}
const text='忘れ物は駅の窓口までお知らせください'
const sample={lrc:'[00:00]'+text+'\n[00:06]ここは東京駅です\n[02:05]乗り換えのご案内です'}
const dummy={lrc:'[00:00]バスは運休中です\n[02:30]ご利用ありがとうございました'}
function make(mode='netease-cover',opts={}) {
  const requests=[],s=new SongSession({
    display(){},changed(){},
    lookup:async title=>{
      requests.push(title)
      return title===wrong.title ? [{...dummy,...wrong}] :
        [{...dummy,...wrong},{...sample,...(title===second.title?second:main)}]
    },
    recognize:async p=>p,
    findWords:async()=>{throw Error('Unexpected lyric query')},
    ...opts,
  })
  s.setMode(mode)
  const step=(tags,n=1)=>{for(let i=0;i<n;i++){s.clock+=2000;s.updateTags(tags);s.tick()}}
  return {s,requests,step}
}

for(const [msg,track] of [
  ['次の曲はいますく輪廻です。',second],['なきそさんの今すぐりんねを歌います。',second],
  ['次の曲は「イガク」です！',main],['じゃあ、医学いきます。',main],
  ['それでは、次の曲は医学です。',main],
]) {
  const {s,step,requests}=make()
  step(plain,8)
  s.transcript(msg,1)
  assert.equal(s.intro?.title,track.title,msg)
  assert.equal(s.singing,false)
  step(fast,2)
  await flush()
  assert.ok(s.singing && !s.current,msg)
  assert.deepEqual(requests,[track.title])
  assert.equal(s.info().title,track.title)
  step(fast,2)
  await s.query(wrong,s.clock)
  assert.ok(!s.current && s.singing)
  assert.equal(s.info().wordAttempts,0)
  s.transcript(text,2)
  assert.equal(s.current?.title,track.title,msg)
  assert.equal(s.info().synced,true)
  step(fast,8)
  assert.equal(s.current.title,track.title)
  step(plain,7)
  assert.equal(s.singing,false)
  assert.equal(s.intro,null)
  s.setMode('off')
}
for(const tags of [rhythm,weak]){
  const {s,step}=make()
  step(plain,8)
  step(tags)
  assert.equal(s.singing,false)
  step(tags,3)
  assert.ok(s.singing && s.fastVocal)
  await s.query(wrong,s.clock)
  assert.equal(s.current,null)
  step(tags,3)
  await s.query(main,s.clock)
  assert.equal(s.current,null)
  step(tags,3)
  await s.query(main,s.clock)
  assert.equal(s.current.title,main.title)
  assert.equal(s.info().wordAttempts,0)
  assert.ok(s.clock-s.singingAt<30000)
  s.setMode('off')
}
const safe=make()
for(const msg of ['医学を勉強しています。','イガクは好きですか','今すぐ輪廻が好き','次の曲はどうしよう','次の曲は電話番号です。']){
  safe.s.transcript(msg,1)
  assert.equal(safe.s.intro,null,msg)
}
safe.step(plain,15)
safe.step(bgm,12)
safe.step({...bgm,laughter:.7,singing:.09},6)
assert.ok(!safe.s.singing && !safe.requests.length)
const offline=make('local')
offline.s.transcript('次の曲はイガクです。',2)
offline.step(fast,4)
assert.ok(offline.s.singing && !offline.requests.length)
offline.s.setMode('off')
const manual=make('netease-cover')
await manual.s.search('いますく輪廻')
assert.deepEqual(manual.requests,[second.title])
manual.s.setMode('off')
let done
const pending=make('netease-cover',{lookup:()=>new Promise(r=>{done=r})})
pending.s.transcript('次の曲はイガクです。',2)
pending.step(fast,3)
pending.s.finish()
done([{...main,...sample}])
await flush()
assert.ok(!pending.s.singing && !pending.s.seeking && !pending.s.results.length)

console.log('Vocal tags, no prelude, announced metadata, conflicts, two-window recovery, BGM isolation and cancellation PASS')
