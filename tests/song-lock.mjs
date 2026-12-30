// No music or online traffic. Station notices stand in for timestamped
// phrases, with controlled detector scores and mocked catalog responses.
import assert from 'node:assert/strict'
import {setTimeout as wait} from 'node:timers/promises'
import {SongSession} from '../song-session.js'
import {parseLrc} from '../song-lines.js'

const a='まもなく一番線に到着します', b='ホームの端から離れてください'
const item={title:'駅の案内',durationMs:185000,lrc:'[00:05]'+a+'\n[00:10]'+b+
  '\n[00:17]乗り換えのご案内です\n[01:37]'+a+'\n[01:42]'+b+'\n[02:20]出口は左側です\n[02:52]本日の放送は終了です'}
const alt={title:'運行情報',lrc:'[00:01]バスは本日運休です\n[00:52]次のバスは明日です\n[02:30]ご利用ありがとうございます'}
const track=parseLrc(item), other=parseLrc(alt)
const song={singing:.73,music:.66,speech:.03,rms:.08}
const soft={singing:.022,music:.12,speech:.1,rms:.003}
const talk={singing:.001,music:.04,speech:.96,rms:.056}
const silence={singing:0,music:0,speech:.01,rms:0}
const backing={singing:.002,music:.79,speech:.1,rms:.06}
const second=Buffer.alloc(32000)
function session(overrides={}) {
  const log=[],jobs=[]
  const s=new SongSession({changed(){},display:(t,l)=>log.push([t.title,l.at]),...overrides})
  s.setMode('netease-cover')
  s.analyze=job=>jobs.push(job.signature)
  s.step=(n,scores)=>{
    for (let i=0;i<n;i++) {
      s.feed(second)
      if (i%2===1 && scores) s.updateTags(scores)
    }
  }
  s.log=log
  s.jobs=jobs
  s.updateTags(song)
  return s
}

// Singer is already in the first repeated passage. Pick the clear title
// even when its two timestamps tie. Never infer a rival title from timing.
let probes=0
const s=session({readSong:async()=>{probes++;return ''}})
s.clock=3000
s.transcript(a,2)
s.results=[other,track]
s.locate(s.results)
assert.equal(s.current,track)
assert.equal(s.info().currentIndex,1)
assert.equal(s.info().elapsed,7)
assert.equal(s.info().duration,185)
const start=s.start
for (let i=0;i<30;i++){
  s.step(2,i<15?soft:silence)
  assert.ok(s.transcript(i%3===0?b:'信号を確認中です',2))
  assert.equal(s.start,start)
  assert.ok(s.info().synced && !s.info().locating)
}
s.step(34,backing)
s.step(6,song)
assert.ok(s.transcript('ありがとうございました',1))
assert.ok(s.current)
s.step(4,song)
s.step(4,talk)
assert.ok(s.current)
s.step(2,song)
s.step(8,{...talk,rms:.006})
assert.ok(s.current)
s.step(2,song)
s.feed(second,true)
s.step(48,backing)
assert.equal(s.start,start)
assert.ok(s.current && !s.info().locating && !s.probe)
assert.equal(s.position,176000)
assert.deepEqual(s.log.map(x=>x[1]),track.lines.map(l=>l.at))
assert.equal(probes,0)
assert.ok(!s.jobs.some(Boolean))
s.step(8,silence)
assert.ok(s.info().synced)
s.step(1,silence)
assert.ok(!s.current && !s.singing && !s.selected && !s.info().results.length)
assert.equal(s.transcript(a,1),false)
s.step(6,song)
assert.ok(s.singing && !s.current)
s.setMode('off')

const rival=parseLrc({...item,title:'同じ言葉の別の案内',lrc:item.lrc.replace('[00:05]','[00:25]')})
const tie=session()
tie.clock=3000
tie.transcript(a,2)
tie.results=[track,rival]
tie.locate(tie.results)
assert.ok(!tie.current && tie.info().tentative)
tie.select(0)
assert.equal(tie.current,track)
tie.finish()
assert.ok(!tie.singing && !tie.info().canStart && !tie.current)

// An early stop with and without a spoken end cue, including conversation
// over backing music. Termination must not disable future recognition.
for (const [scores,cue,n] of [[talk,false,8],[{...talk,music:.65},false,10],[talk,true,4]]) {
  const resumed=[]
  const chat=session({onChat:text=>resumed.push(text)})
  chat.lock(track,-52000)
  chat.step(2,scores)
  const spoken=cue ? '今日はワンコーラスだけです' : '今日のお知らせを確認しましょう'
  assert.ok(chat.current)
  chat.step(n-4,scores)
  assert.ok(chat.transcript(spoken,2))
  chat.step(2,scores)
  assert.deepEqual(resumed,[spoken])
  assert.ok(!chat.current && !chat.singing && !chat.info().title)
  assert.equal(chat.transcript('次のお知らせを読みます',2),false)
  assert.equal(chat.mode,'netease-cover')
}

// Failed correction searches never clear playback. Picking a different
// candidate reuses recent local evidence once, then resumes forward progress.
const correction=session({lookup:async title=>{
  if(title==='未登録')return []
  if(title==='失敗')throw Error('offline')
  return [alt,item]
}})
correction.results=[track,other]
correction.select(0)
const old=correction.start
for(const q of ['未登録','失敗',alt.title]){
  await correction.search(q)
  assert.equal(correction.current,track)
  assert.equal(correction.start,old)
}
correction.step(10,song)
correction.transcript(other.lines[1].text,2)
correction.select(0)
assert.equal(correction.current.title,alt.title)
assert.equal(correction.position,54000)
assert.equal(correction.info().results.length,2)
correction.adjust(-2000)
assert.equal(correction.position,52000)
correction.startSelected()
assert.equal(correction.position,1000)
correction.finish()
assert.equal(correction.transcript(other.lines[1].text,2),false)

let release
const pending=session({lookup:()=>new Promise(resolve=>{release=resolve})})
pending.lock(track,-5000)
const search=pending.search('運行情報')
pending.finish()
release([alt])
await search
assert.ok(!pending.current && !pending.results.length && !pending.info().busy)

// A known fingerprint without offset or usable ASR must not ask the user
// for a second confirmation. A blocked probe cannot later move the clock.
for (const manual of [false,true]){
  let respond,calls=0
  const initial=session({
    recognize:async()=>({title:item.title,artist:'駅員',position:null}),
    lookup:async()=>[item],
    readSong:()=>{calls++;return new Promise(resolve=>{respond=resolve})},
  })
  initial.step(12,song)
  if (manual) {initial.results=[other,track];initial.select(1)}
  else await initial.query({},initial.clock)
  assert.ok(initial.info().locating)
  initial.step(4,soft)
  assert.ok(initial.current && !initial.info().locating)
  assert.equal(initial.position,21000)
  const base=initial.start
  respond(b)
  await wait(0)
  initial.step(60,backing)
  assert.equal(initial.start,base)
  assert.ok(initial.current)
  assert.equal(calls,1)
}

const rows='[00:05]乗車のご案内です\n[00:20]次は終点です'
assert.equal(parseLrc({lrc:rows}).durationMs,28000)
assert.equal(parseLrc({lrc:'[length:00:42.5]\n'+rows}).durationMs,42500)
assert.equal(parseLrc({lrc:rows+'\n[00:35.50]'}).durationMs,35500)
for (const durationMs of [500,NaN,Infinity,-5,3600000,'30000'])
  assert.equal(parseLrc({lrc:rows,durationMs}).durationMs,28000)
console.log('Single lock, repeated passage, 185s timeline, no re-probe, chat, correction and full ending PASS')
