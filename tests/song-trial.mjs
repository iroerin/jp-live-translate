// Titles are metadata only. Timed content is invented station dialogue.
// Every recognition response is local. Never fetch music or record audio.
import assert from 'node:assert/strict'
import {setImmediate as flush} from 'node:timers/promises'
import {SongSession} from '../song-session.js'
import {parseLrc} from '../song-lines.js'

const first='本日の案内を始めます',second='電車は二番線から発車します'
const filler='ご乗車の際は足元にご注意ください',other='終点まで乗り換えはありません'
const speech={singing:.79,speech:.01,music:.8,rms:.05}
const main={title:'Beautiful World',artist:'宇多田ヒカル',
  lrc:'[00:01]'+first+'\n[00:05]自動改札口は奥です\n[00:10]'+second+'\n[00:14]係員がお手伝いします\n[02:30]本日の案内は終了です'}
const comet={...main,title:'優しい彗星',artist:'YOASOBI'}
const version={...main,title:'Beautiful World (Da Capo Version)',lrc:main.lrc.replace('[00:10]','[00:09]')}
const rival={title:'別の放送',artist:'係員',
  lrc:'[00:02]駅の窓口は閉まりました\n[00:08]車内は禁煙です\n[00:13]'+other+'\n[02:35]本日は運休です'}
const one=Buffer.alloc(32000)
function make(overrides={}) {
  const shown=[],requests=[]
  const s=new SongSession({changed(){},display:(t,l)=>shown.push([t.title,l.at,s.playbackId]),
    recognize:async()=>null,lookup:async()=>[],findWords:async words=>{
      requests.push([...words]);return [{...comet,firstFor:[0]},rival]
    },...overrides})
  s.setMode('netease-cover')
  s.analyze=()=>{}
  s.updateTags(speech)
  const advance=sec=>{
    for(let i=0;i<sec;i++){s.feed(one);s.updateTags(speech)}
  }
  advance(8)
  return {s,shown,requests,advance}
}
async function offerFirst(test) {
  test.s.transcript(filler,1.5)
  await test.s.wordsAfterMiss()
  assert.ok(test.s.info().synced && !test.s.current && test.s.playing)
  assert.equal(test.s.info().reviewSeconds,24)
  assert.equal(test.shown.length,1)
}

// A high-ranked title plus a poor transcription can start right now.
// Identical responses cannot rewind it or extend the review.
const stable=make()
await offerFirst(stable)
const anchor=stable.s.start
for(let i=0;i<24;i++){
  if (i%3===0)stable.s.offer([parseLrc(comet)])
  stable.advance(1)
  assert.equal(stable.s.info().reviewSeconds,23-i)
  assert.equal(stable.s.start,anchor)
}
assert.equal(stable.s.current.title,comet.title)
assert.equal(stable.s.playbackId,1)
assert.deepEqual(stable.shown.map(row=>row[1]),[5000,10000,14000])
assert.ok(!stable.s.canSample && !stable.s.seeking)
assert.equal(stable.requests.length,1)
stable.s.transcript(other,1)
assert.equal(stable.s.current.title,comet.title)

// A main and a named version share text, a third song leads initially.
const revised=make({findWords:async()=>[{...rival,firstFor:[0]},main,version]})
await offerFirst(revised)
assert.equal(revised.s.info().title,rival.title)
revised.advance(4)
revised.s.transcript(second,2)
assert.equal(revised.s.current.title,main.title)
assert.equal(revised.s.playbackId,2)
assert.equal(revised.s.info().reviewSeconds,0)
assert.equal(revised.s.info().elapsed,12)
assert.deepEqual(revised.shown.at(-1),[main.title,10000,2])
revised.advance(2)
revised.s.transcript(other,2)
revised.s.offer([parseLrc(rival)])
assert.equal(revised.s.current.title,main.title)
assert.equal(revised.s.playbackId,2)
assert.deepEqual(revised.shown.at(-1),[main.title,14000,2])
const same=make({findWords:async()=>[main,version]})
same.s.transcript(second,2)
await same.s.wordsAfterMiss()
assert.equal(same.s.current.title,main.title)
assert.equal(same.s.results.length,2)
const distinct=make({findWords:async()=>[main,{...main,title:'Beautiful World (Part II)'}]})
distinct.s.transcript(second,2)
await distinct.s.wordsAfterMiss()
assert.ok(distinct.s.trial && !distinct.s.current)
console.log('Immediate trial display, no rewinds, named editions, once-only correction and timeout PASS')

// An adjustment, current selection, a different choice or a stream gap
// settles the clock. Stale clicks do not settle a new track.
for(const action of ['advance','pin','replace','gap','reset']){
  const test=make()
  await offerFirst(test)
  const {s}=test
  s.adjust(500,99)
  assert.ok(s.trial)
  if(action==='advance')s.adjust(500,s.playbackId)
  if(action==='reset')s.startSelected()
  if(action==='gap')s.feed(one,true)
  if(action==='pin')s.select(s.info().currentIndex)
  if(action==='replace')s.select(1)
  assert.equal(s.info().reviewSeconds,0)
  assert.equal(s.current.title,action==='replace'?rival.title:comet.title)
  assert.equal(s.adjustment,action==='advance'?500:0)
  assert.equal(s.playbackId,action==='replace'||action==='reset'?2:1)
  s.finish()
  assert.ok(!s.playing && !s.seeking && !s.info().synced)
}
let resolve,signal
const late=make({recognize:async(_,sig)=>{signal=sig;return new Promise(r=>{resolve=r})}})
await offerFirst(late)
const pending=late.s.query('mock',late.s.clock)
late.s.adjust(-500,late.s.playbackId)
resolve(rival)
await pending
assert.ok(signal.aborted)
assert.equal(late.s.current.title,comet.title)
assert.equal(late.s.adjustment,-500)
console.log('Manual controls, late lookup, reset, stream gap and end-of-song isolation PASS')

// The first search missed the correct title. A fresh phrase can add it
// after the normal cooldown, even if the voice detector did not split it.
for(const useProbe of [false,true]){
  const times=[]
  const test=make({readSong:useProbe?async()=>test.s.clock>=28000?second:'':undefined,
    findWords:async phrases=>{
      assert.ok(phrases.length<=2 && phrases.every(p=>p.length<=18))
      times.push(test.s.clock)
      return times.length===1?[{...rival,firstFor:[0]}]:[{...main,firstFor:[0]},version]
    }})
  test.s.missesOnline=1
  await offerFirst(test)
  for(let i=0;i<20;i++){test.advance(1);await flush()}
  if(!useProbe)test.s.transcript(second,2)
  await flush()
  assert.deepEqual(times,[8000,28000])
  assert.equal(test.s.current?.title,main.title)
  assert.equal(test.s.playbackId,2)
  assert.ok(!test.s.trial)
}
const unusable=make({findWords:async()=>[{...rival,firstFor:[],bestRank:2}]})
await offerFirst(unusable)
assert.equal(unusable.s.info().title,rival.title)
assert.equal(unusable.s.signals.some(x=>x.kind==='words'),false)
const capped=make()
await offerFirst(capped)
await capped.s.query('miss',capped.s.clock)
capped.advance(7)
await capped.s.query('miss',capped.s.clock)
assert.ok(!capped.s.canSample)
assert.equal(capped.s.attempts,2)
assert.equal(capped.s.wordAttempts,1)
console.log('New title via later phrase, local probe recovery, missing top timeline, lookup limits PASS')
