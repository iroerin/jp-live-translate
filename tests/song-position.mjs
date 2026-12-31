// Artificial station announcements, silent buffers and synthetic tag scores.
import assert from 'node:assert/strict'
import {setTimeout as wait} from 'node:timers/promises'
import {SongSession} from '../song-session.js'
import {parseLrc} from '../song-lines.js'
import {verifyCover} from '../cover-match.js'

const first='お降りの際はお忘れ物にご注意ください', second='まもなく電車が到着します'
const lineA='この列車は普通電車です', lineB='出口は左側になります'
const fixture={title:'案内放送',lrc:'[00:00]次の停車駅をご案内します\n[01:33]'+lineA+'\n[01:38]'+first+'\n[01:42]'+second+'\n[01:47]'+lineB+'\n[02:30]本日の案内は終了です'}
const alternate={title:'別の案内',lrc:'[00:12]'+first+'\n[00:16]バスが発車しました\n[00:21]扉が閉まります'}
const track=parseLrc(fixture), other=parseLrc(alternate)
const loud={singing:.8,music:.7,speech:.01}, quiet={singing:.023,music:.08,speech:.06}
const pause={singing:0,music:0,speech:0}, music={singing:.002,music:.78,speech:.13}
const chat={singing:.002,speech:.89,music:.52}
const sample=(text,at,duration=2000)=>({text,at,duration})
const setup=(opts={})=>{
  const lines=[],fallback=[]
  const s=new SongSession({changed(){},display:(t,l)=>lines.push([t.title,l.at]),onUnaligned:text=>fallback.push(text),
    recognize:async()=>null,findWords:async()=>[alternate,fixture],...opts})
  s.setMode('netease-cover')
  s.clock=1000
  s.updateTags(loud)
  s.analyze=()=>{}
  s.lines=lines;s.fallbacks=fallback
  return s
}
const hear=(s,text,clock,duration=2)=>{
  s.clock=clock;s.updateTags(loud)
  return s.transcript(text,duration)
}

// The words heard before a manual correction should not be discarded.
const selected=setup()
hear(selected,first,10000)
selected.results=[other,track]
selected.select(1)
assert.ok(selected.info().synced)
assert.equal(selected.info().elapsed,100)
assert.equal(selected.info().lineNumber,3)
assert.deepEqual(selected.lines,[[fixture.title,98000]])
selected.feed(Buffer.alloc(32000*2))
assert.deepEqual(selected.lines.at(-1),[fixture.title,102000])
assert.equal(selected.info().lineNumber,4)
selected.setMode('off')

// The first candidate is wrong. The second fragment proves the correct
// version, even if the user has not touched the results menu.
const auto=setup()
hear(auto,first,10000)
await auto.query({},auto.clock)
assert.ok(auto.info().synced && auto.info().reviewSeconds && !auto.current)
assert.deepEqual(auto.lines,[[alternate.title,12000]])
assert.ok(hear(auto,second,14000))
assert.equal(auto.info().title,fixture.title)
assert.equal(auto.info().reviewSeconds,0)
assert.equal(auto.playbackId,2)
assert.ok(auto.info().synced && !auto.info().locating)
assert.equal(auto.lines.at(-1)[1],102000)
auto.setMode('off')
const fuzzy=setup()
hear(fuzzy,'お降りの際はお忘れ物にご注意くだい',8000)
fuzzy.results=[track];fuzzy.select(0)
assert.ok(fuzzy.info().synced)
assert.equal(fuzzy.info().lineNumber,3)
fuzzy.setMode('off')

// A recurring phrase alone is ambiguous. Neighbouring evidence resolves it.
const repeat=parseLrc({title:'繰り返し',lrc:'[00:02]'+first+'\n[00:12]次の駅はどこですか\n[01:33]'+lineA+'\n[01:38]'+first})
assert.equal(verifyCover([repeat],[sample(first,10000)],10000,{trusted:true}),null)
assert.equal(verifyCover([repeat],[sample(lineA,5000),sample(first,10000)],10000,{trusted:true}).index,3)

// VAD emitted no segments. Position using the recent ring and the preceding
// five seconds without uploading anything or waiting for another fingerprint.
let probes=0
const replay=setup({readSong:async pcm=>{assert.equal(pcm.length,160000);return ++probes===1?first:lineA}})
replay.feed(Buffer.alloc(12*32000))
replay.results=[repeat]
replay.select(0)
await wait(0)
assert.equal(probes,2)
assert.equal(replay.info().lineNumber,4)
assert.ok(replay.info().synced)
assert.deepEqual(replay.lines,[['繰り返し',98000]])
replay.setMode('off')

// No correct version yet: keep ordinary translation and abandon a stale
// probe when the user picks another version or stops.
let resolveOld
const stale=setup({readSong:()=>new Promise(resolve=>{resolveOld=resolve})})
stale.feed(Buffer.alloc(6*32000))
stale.results=[other,track];stale.select(0)
assert.equal(stale.transcript(second,1),false)
stale.results=[track];stale.select(0)
resolveOld(first)
await wait(0)
assert.equal(stale.current,track)
stale.setMode('off')
const noMatch=setup({readSong:async()=>'ほかの案内を確認します'})
noMatch.feed(Buffer.alloc(6*32000))
noMatch.results=[track];noMatch.locate([track])
await wait(0)
assert.deepEqual(noMatch.fallbacks,['ほかの案内を確認します'])
assert.equal(noMatch.transcript('今回の手続きについて説明します',2),false)
noMatch.feed(Buffer.alloc(27*32000))
assert.ok(!noMatch.info().locating && !noMatch.current)
assert.ok(noMatch.nextLookup<=noMatch.clock)
noMatch.setMode('off')

// Long gaps do not cancel the lock or trigger another search. A stray
// transcript in the instrumental is not a new song or sustained speech.
const gap=setup()
gap.lock(track,gap.clock)
gap.feed(Buffer.alloc(8*32000))
assert.equal(gap.transcript('ただいまの時刻をお知らせします',2),true)
assert.ok(!gap.info().locating && gap.info().singing && gap.info().synced)
gap.feed(Buffer.alloc(86*32000))
assert.equal(gap.lines.at(-1)[1],93000)
assert.ok(gap.info().synced)
gap.setMode('off')

// Hysteresis starts only after singing is detected. Muted passages, breaths
// and an instrumental interlude preserve the timebase. Chat exits promptly.
const soft=setup()
soft.lock(track,soft.clock-98000)
const move=(s,tags,seconds)=>{
  for(let i=0;i<seconds;i+=2){s.feed(Buffer.alloc(2*32000));s.updateTags(tags)}
}
move(soft,quiet,12)
assert.ok(soft.info().soft && soft.info().singing && soft.current)
assert.ok(soft.lines.some(x=>x[1]===107000))
move(soft,pause,10)
assert.ok(soft.info().singing)
move(soft,music,12)
assert.ok(soft.info().singing)
move(soft,loud,2)
assert.ok(soft.info().singing && !soft.info().soft && soft.current)
move(soft,chat,4)
assert.ok(soft.current)
move(soft,chat,6)
assert.ok(!soft.info().singing && !soft.current)
soft.setMode('off')
const dip=setup()
dip.updateTags({...loud,rms:.09})
dip.lock(track,dip.clock-98000)
move(dip,{...chat,rms:.009},8)
assert.ok(dip.singing && dip.soft && dip.current)
move(dip,{...loud,rms:.07},2)
assert.ok(dip.singing && !dip.soft && dip.current)
move(dip,{...chat,rms:.055},10)
assert.ok(!dip.singing && !dip.current && !dip.info().canStart)
dip.setMode('off')
const low=setup()
move(low,quiet,58)
assert.ok(low.info().singing)
move(low,pause,24)
assert.ok(!low.info().singing)
move(low,quiet,20)
assert.ok(!low.info().singing)
move(low,loud,2)
move(low,quiet,6)
assert.equal(low.transcript('ありがとうございました',2),false)
assert.ok(!low.info().singing)
low.setMode('off')
console.log('Automatic version selection, manual mid-song alignment, ring replay, gap recovery, soft singing and chat PASS')
