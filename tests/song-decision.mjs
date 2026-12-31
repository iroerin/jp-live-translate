// Synthetic classifier scores, test signals and invented station notices.
// No playback, third-party content or outgoing network traffic.
import assert from 'node:assert/strict'
import {setImmediate as flush} from 'node:timers/promises'
import {readFileSync} from 'node:fs'
import {SongSession} from '../song-session.js'
import {findByPhrases} from '../song-catalog.js'
import {parseLrc} from '../song-lines.js'
import {independentPhrases} from '../cover-match.js'
import {liftSoftClip,onsetWindow} from '../sound-events.js'
import {sustainedVoicing} from '../song-backing.js'

const title='運転情報',a='次の発車は南口です',fuzzy='次の発車は西口です'
const b='列車の前から離れてください',x='お知らせを聞いてください',y='時刻表が変更になります'
const notice={title,artist:'係員',lrc:'[00:07]'+a+'\n[00:14]'+b+'\n[02:23]案内を終了します'}
const wrong={title:'交通案内',artist:'担当',lrc:'[00:12]入口はこちらです\n[02:10]本日は運休です'}
const song={singing:.64,speech:.04,music:.89,rms:.06}
const soft={singing:.017,speech:.08,music:.31,rms:.0012}
const dim={singing:.008,speech:.09,music:.16,rms:.00028,sustain:.26}
const talk={singing:.001,speech:.9,music:.51,rms:.09}
const bgm={singing:.002,speech:.02,music:.44,rms:.0009,sustain:.8}
const second=Buffer.alloc(32000)
function session(opts={},start=true) {
  const shown=[],sent=[]
  const s=new SongSession({changed(){},display:(t,l)=>shown.push([t.title,l.at]),
    recognize:async p=>p==='hit' ? notice : null,lookup:async()=>[notice],
    findWords:async words=>{sent.push(words);return [notice]},...opts})
  s.setMode('netease-cover')
  s.analyze=()=>{}
  const at=(ms,tags=song)=>{s.clock=ms;s.updateTags(tags);s.checkPosition()}
  if(start){at(0);at(8500)}
  return {s,at,shown,sent}
}

// A small ASR error, then an unrelated candidate midway through validation.
const quick=session()
quick.s.transcript(fuzzy,2)
await quick.s.wordsAfterMiss()
assert.equal(quick.s.info().reviewSeconds,24)
assert.ok(quick.s.info().synced && !quick.s.current)
assert.deepEqual(quick.shown,[[title,7000]])
quick.s.feed(second)
quick.s.offer([parseLrc(wrong)],{source:'backing'})
assert.equal(quick.s.info().reviewSeconds,23)
assert.equal(quick.s.info().title,title)
quick.s.feed(second)
assert.equal(quick.s.playing.title,title)
assert.equal(quick.s.position,11000)
assert.equal(quick.s.playbackId,1)
assert.deepEqual(quick.shown,[[title,7000]])
quick.s.feed(Buffer.alloc(4*32000))
assert.deepEqual(quick.shown.at(-1),[title,14000])
quick.s.select(1)
assert.equal(quick.s.current.title,wrong.title)
assert.equal(quick.s.playbackId,2)
quick.s.finish()
assert.ok(!quick.s.signals.length && !quick.s.seeking && !quick.s.singing)

// A tied line can start a provisional clock. The following line settles it.
const tie=session({findWords:async()=>[notice,{...wrong,lrc:'[00:02]'+a+'\n[01:05]明日は運休です'}]})
tie.s.transcript(fuzzy,2)
await tie.s.wordsAfterMiss()
tie.at(13000)
assert.ok(tie.s.info().synced && tie.s.info().reviewSeconds && !tie.s.current)
tie.s.transcript(b,2)
assert.equal(tie.s.current.title,title)
const interrupted=session()
interrupted.s.transcript(fuzzy,2)
await interrupted.s.wordsAfterMiss()
for (const ts of [9600,11600,13600,15600,17600]) interrupted.at(ts,talk)
assert.ok(!interrupted.s.singing && !interrupted.s.current)
const manual=session({findWords:async()=>[notice,wrong]})
manual.s.transcript(fuzzy,2)
await manual.s.wordsAfterMiss()
manual.s.select(1)
manual.at(13000)
assert.equal(manual.s.current.title,wrong.title)
assert.equal(manual.s.info().reviewSeconds,0)
const repeat=session({findWords:async()=>[notice,{...notice,title:title+' (cover)',artist:'別の担当',
  lrc:notice.lrc.replace('[00:07]','[01:07]')}]})
repeat.s.transcript(a,1.5)
await repeat.s.wordsAfterMiss()
assert.equal(repeat.s.current.title,title)
assert.equal(repeat.s.position,8500)
console.log('Trial playback, rivals, version aliases, chat, manual override and subtitle progression PASS')

// Same leading title across two searches and across two phrases in one
// result. Never infer an extra vote from variants, retries or similar text.
const twice=session()
twice.s.transcript(x,2)
await twice.s.wordsAfterMiss()
assert.equal(twice.s.current,null)
twice.at(29500)
twice.s.transcript(y,1.5)
await twice.s.wordsAfterMiss()
assert.equal(twice.s.current.title,title)
assert.equal(twice.sent.length,2)
assert.match(twice.s.message,/估算/)
const voted=session({findWords:async()=>[{...notice,firstFor:[0,1]}]})
voted.s.transcript(x,1.5)
voted.at(12000)
voted.s.transcript(y,1.5)
await voted.s.wordsAfterMiss()
assert.equal(voted.s.current.title,title)
const local=session({findWords:async()=>[{...wrong,firstFor:[0,1]},notice]})
local.s.transcript(a,1.5)
local.at(15500)
local.s.transcript(b,1.5)
await local.s.wordsAfterMiss()
assert.equal(local.s.current.title,title)
const duplicates=session()
for(let n=0;n<20;n++) {
  const track=parseLrc(notice)
  duplicates.s.offer([track],{leaders:[{track,phrase:x},{track,phrase:x+'ね'}]})
}
assert.equal(duplicates.s.current,null)
assert.equal(duplicates.s.signals.length,2)
assert.equal(independentPhrases(a,fuzzy),false)
assert.equal(independentPhrases(x,y),true)
const saved=globalThis.fetch
try {
  globalThis.fetch=async(url,opts)=>{
    assert.equal(new URL(url).hostname.split('.').slice(-3).join('.'),'music.163.com')
    if(opts.body.get('type')==='1006')return Response.json({code:200,result:{
      songs:[{name:title,id:10},{name:wrong.title,id:20}]}})
    return Response.json({code:200,lrc:{lyric:opts.body.get('id')==='10'?notice.lrc:wrong.lrc}})
  }
  const rows=await findByPhrases([x,y],new AbortController().signal)
  assert.deepEqual(rows.map(r=>r.firstFor),[[0,1],[]])
}finally{globalThis.fetch=saved}
console.log('Two independent leading phrases, repeated searches, local precedence, duplicate and catalog guards PASS')

// A repeated accompaniment cannot prove a song or reset a running probe.
let release,calls=0
const blocked=session({readSong:()=>{calls++;return new Promise(resolve=>{release=resolve})}})
blocked.s.feed(Buffer.alloc(6*32000))
blocked.s.updateTags(song)
const backing=async s=>s.compareBacking({kind:'stereo',print:'hit'},s.clock)
await backing(blocked.s)
const original=blocked.s.seeking, deadline=original.until
blocked.at(20500)
await backing(blocked.s)
assert.equal(blocked.s.seeking,original)
assert.equal(blocked.s.seeking.until,deadline)
assert.equal(calls,1)
assert.equal(blocked.s.current,null)
blocked.s.fastVocal=true
await blocked.s.query('hit',blocked.s.clock)
assert.ok(blocked.s.seeking.confirmed && !blocked.s.canSample)
blocked.at(23900)
assert.equal(blocked.s.current.title,title)
const anchor=blocked.s.start
release(y)
await flush()
assert.equal(blocked.s.start,anchor)
assert.equal(calls,1)
const missed=session()
await backing(missed.s)
missed.at(16000)
await backing(missed.s)
missed.at(23500)
await backing(missed.s)
missed.at(27000)
assert.ok(!missed.s.current && !missed.s.seeking)
const announced=session({},false)
announced.at(3000,talk)
announced.s.transcript('次の曲は「運転情報」です。',1)
announced.at(5000)
await flush()
assert.ok(announced.s.seeking && !announced.s.current)
await backing(announced.s)
assert.equal(announced.s.current.title,title)
console.log('In-flight probe reuse, bounded agreement, pure backing isolation, announced titles and late responses PASS')

// A non-musical frequency sweep exercises the pitch stability statistic.
// No notes, song or microphone. Unchanging hum and noise are negative cases.
const sweep=new Float32Array(64000),hum=new Float32Array(64000),noise=new Float32Array(64000)
let seed=1
for(let i=0;i<sweep.length;i++){
  seed=(1664525*seed+1013904223)>>>0
  noise[i]=.0007*(seed/2**32-.5)
  hum[i]=.0008*Math.sin(i*.07)
  sweep[i]=.0008*Math.sin(i*(.052+.0000007*i))*(.65+.35*Math.cos(i*.0007))
}
const intro=new Float32Array(sweep)
for(let i=0;i<32000;i++)intro[i]*=240
const tail=onsetWindow(intro)
assert.equal(tail.length,32000)
const before=new Float32Array(noise)
liftSoftClip(noise)
assert.deepEqual(noise,before)
assert.equal(sustainedVoicing(noise),0)
assert.equal(sustainedVoicing(hum),0)
const rms=liftSoftClip(tail),sustain=sustainedVoicing(tail)
assert.ok(rms<.001 && sustain>.20 && tail.some(v=>v>.007))
for(const tags of [soft,dim,{...dim,rms,sustain}]) {
  const trial=session({},false)
  trial.at(2000,talk)
  trial.at(4000,tags)
  assert.ok(!trial.s.singing)
  trial.at(6000,tags)
  assert.ok(trial.s.singing)
  trial.at(8000,tags)
  trial.s.transcript(a,2)
  await trial.s.query('miss',8000)
  assert.equal(trial.s.current?.title,title)
  assert.deepEqual(trial.sent,[[a]])
}
for(const tag of [bgm,{...dim,sustain:0},{...soft,speech:.95},{...dim,laughter:.81},{...dim,rms:0}]){
  const test=session({},false)
  for(let i=0;i<10;i++)test.at(2000*i,tag)
  assert.ok(!test.s.singing && !test.sent.length)
}
for(const file of ['desktop/App.cs','desktop/window.xaml','desktop/host.js','helper.html','helper.js','index.js'])
  assert.doesNotMatch(readFileSync(new URL('../'+file,import.meta.url),'utf8'),/选原曲|chooseVocal|VocalMenu|songQuick/)
console.log('Low onset, quiet phrases reaching lookup, transition window, hum, noise, chat and UI cleanup PASS')
