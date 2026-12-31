// Synthetic station notices with known timing. No songs, playback, API
// requests or microphone. Optional Japanese speech exercises actual ASR.
import assert from 'node:assert/strict'
import {setImmediate as flush,setTimeout as wait} from 'node:timers/promises'
import {readFileSync,existsSync} from 'node:fs'
import {SongSession} from '../song-session.js'
import {parseLrc,soundText} from '../song-lines.js'
import {Recognition} from '../recognition.js'

const a='二番線の電車が到着します', b='乗車の際は足元にご注意ください'
const c='出口は進行方向の右側です', d='この区間は運転を見合わせます'
const track=parseLrc({title:'車内案内',lrc:'[00:02]発車までお待ちください\n[00:10]'+a+
  '\n[00:14]'+b+'\n[00:18]'+c+'\n[00:22]'+d+'\n[02:00]放送は終了しました'})
const repeat=parseLrc({title:'案内の再放送',lrc:'[00:10]'+a+'\n[00:14]'+b+
  '\n[00:18]前の案内を繰り返します\n[01:10]'+a+'\n[01:14]'+b+'\n[01:18]'+c+'\n[02:00]以上です'})
const voice={singing:.8,music:.67,speech:.03,rms:.04}
const backing={singing:0,music:.84,speech:.01,rms:.06}
const timed=(text,first,step=120)=>{
  const key=soundText(text)
  return {key,times:Array.from({length:key.length},(_,i)=>first+i*step)}
}
function make({readSong,clock=10000}={}) {
  const shown=[],remote=[]
  const fail=async()=>{remote.push(true);throw Error('unexpected lookup')}
  const s=new SongSession({readSong,display:(t,l)=>shown.push(l.at),changed(){},
    recognize:fail,findWords:fail,lookup:fail,suggest:fail})
  s.setMode('netease-cover')
  s.clock=clock
  s.updateTags(voice)
  s.analyze=job=>{if(job.signature)remote.push(true)}
  const step=(n,tags=voice)=>{
    for(let i=0;i<n;i++){s.feed(Buffer.alloc(32000));s.updateTags(tags)}
  }
  return {s,shown,remote,step}
}

// A 700 ms worker delay, early and late provisional clocks, including
// wrong sections. The second match moves back as well as forward.
for(const error of [-7000,-1700,180,2300,11500,55000]) {
  const {s,step,shown,remote}=make()
  s.lock(track,-error)
  const id=s.playbackId
  assert.match(s.info().stage,/校时中/)
  step(3)
  s.transcript(a,2.5,{songEnd:12300,timing:timed(a,200)})
  assert.equal(s.start,-error)
  step(4)
  s.transcript(b,2.5,{songEnd:16300,timing:timed(b,200)})
  assert.ok(!s.alignment && s.info().synced && !s.info().locating)
  assert.equal(s.playbackId,id)
  assert.equal(s.current,track)
  assert.equal(s.adjustment,0)
  assert.ok(Math.abs(s.start)<=200)
  assert.equal(s.index,2)
  assert.equal(shown.at(-1),14000)
  assert.match(s.info().stage,/已对齐/)
  const corrected=s.start
  step(2)
  s.transcript(d,1.5,{songEnd:19000,timing:timed(d,240,70)})
  assert.equal(s.start,corrected)
  assert.equal(s.index,3)
  s.adjust(500,id);s.adjust(1000,id);s.adjust(0,id)
  assert.equal(s.start,corrected)
  assert.equal(s.position,19000-corrected)
  assert.deepEqual(remote,[])
}
console.log('Once-only correction in both directions, lag, deadband, manual reset and local isolation PASS')

// A repeated pair is not proof. A third unique cue identifies the second
// section without letting the old estimate bias the choice of refrain.
const chorus=make()
chorus.s.lock(repeat,750,true)
for(const text of [a,b,c]) {
  chorus.step(text===a?2:4)
  chorus.s.transcript(text,2)
  if(text!==c)assert.equal(chorus.s.start,750)
}
assert.equal(chorus.s.position,80000)
assert.equal(chorus.s.index,5)
assert.ok(!chorus.s.alignment)

// One arbitrary five-second clip starts with unrelated syllables.
// Use the first matched token at 2.2 seconds, not the window boundary.
let reads=0
const clip=make({readSong:async(pcm,signal,timing)=>{
  reads++
  assert.equal(pcm.length,160000)
  assert.ok(timing && !signal.aborted)
  const text='えっと'+a
  return {text,timing:timed(text,1840)}
}})
clip.s.lock(track,-1300,true)
clip.step(5)
await flush()
assert.equal(clip.s.start,2200)
assert.equal(clip.s.position,12800)
clip.step(26)
assert.equal(reads,1)
assert.deepEqual(clip.remote,[])

const split=make()
split.s.lock(track,-2600,true)
split.step(1)
split.s.transcript(a.slice(0,5),1,{songEnd:11000,timing:timed(a.slice(0,5),260)})
assert.ok(split.s.alignment)
split.step(1)
split.s.transcript(a.slice(5),1,{songEnd:12000,timing:timed(a.slice(5),100)})
assert.equal(split.s.start,260)
assert.ok(!split.s.alignment)

// End of trial for the same edition keeps its identity but uses the new
// start, even if the timing error used to fall in the three-second gap.
const trial=make()
trial.s.offer([track],{leaders:[{track,phrase:'お知らせの時間です'}]})
assert.ok(trial.s.trial)
const prior=trial.s.start, id=trial.s.playbackId
trial.s.lock(track,prior+1800)
assert.equal(trial.s.start,prior+1800)
assert.equal(trial.s.playbackId,id)
assert.ok(trial.s.alignment)
console.log('Ambiguous refrain, unique adjacent cue, timestamp inside a clip and same-edition lock PASS')

for(const action of ['adjust','first','finish','gap','mode','switch','timeout']) {
  let done,signal
  const {s,step}=make({readSong:(_,sig)=>{signal=sig;return new Promise(resolve=>{done=resolve})}})
  s.lock(track,-2400,true)
  step(5)
  if(action==='adjust')s.adjust(500,s.playbackId)
  if(action==='first')s.startSelected()
  if(action==='finish')s.finish()
  if(action==='gap')s.feed(Buffer.alloc(32000),true)
  if(action==='mode')s.setMode('off')
  if(action==='switch')s.lock(repeat,0)
  if(action==='timeout')step(15,backing)
  assert.ok(signal.aborted)
  const start=s.start
  done({text:a,timing:timed(a,500)})
  await flush()
  assert.equal(s.start,start)
  if (action!=='switch')assert.ok(!s.alignment)
  if (action==='adjust')assert.equal(s.adjustment,500)
}
let count=0
const missing=make({readSong:async()=>{count++;return ''}})
missing.s.lock(track,1200,true)
for(let i=0;i<35;i++){missing.step(1);await flush()}
assert.equal(count,3)
assert.equal(missing.s.start,1200)
assert.ok(!missing.s.alignment && missing.s.current===track)
assert.doesNotMatch(missing.s.info().stage,/已对齐/)
assert.deepEqual(missing.remote,[])
console.log('Late results, track switch, stop, gap, manual priority, timeout and probe budget PASS')

const wav=process.env.JP_TEST_WAV||'tests/ja-sample.wav'
if (existsSync(wav)) {
  const segments=[]
  const asr=new Recognition({live:()=>false,onChange(){},onGap(){},onResult:m=>{
    if(m.type==='segment' && m.timing) segments.push(m)
  }})
  try {
    asr.start()
    for(let i=0;i<300 && asr.phase==='starting';i++)await wait(50)
    assert.equal(asr.phase,'ready')
    const pid=asr.child.pid
    const file=readFileSync(wav),pcm=file.subarray(file.indexOf(Buffer.from('data'))+8)
    const probe=async ms=>asr.readSong(Buffer.concat([Buffer.alloc(ms*32),pcm.subarray(0,4*32000),
      Buffer.alloc((2000-ms)*32)]),new AbortController().signal,true)
    const ref=await probe(0),shifted=await probe(900)
    const onset=ref.timing.times[0]
    const difference=shifted.timing.times[0]-onset
    assert.ok(Math.abs(difference-900)<180)
    assert.equal(segments.length,0)
    const audio=Buffer.concat([Buffer.alloc(32000),pcm,Buffer.alloc(32000)])
    // Feed non-frame-aligned chunks and keep a queue, without playing it.
    for (let p=0;p<audio.length;) {
      const chunk=audio.subarray(p,p+31732)
      p+=chunk.length
      asr.feed(chunk,false,20000+p/32)
      for(let i=0;i<300 && asr.bytes>37000;i++)await wait(10)
    }
    asr.flush()
    for(let i=0;i<200 && (!segments.length || asr.inFlight);i++)await wait(30)
    const first=segments[0]
    const captured=first.songEnd-Math.round(first.seconds*1000)+first.timing.times[0]
    const error=captured-(21000+onset)
    assert.ok(Math.abs(error)<280)
    assert.equal(asr.child.pid,pid)
    assert.equal(asr.dropped,0)
    // The same recognizer output must correct a two-second offset when
    // passed through the real SongSession. No sample text leaves memory.
    const row=parseLrc({title:'案内',lrc:'[00:10]'+first.timing.key+'\n[00:40]次の停車駅です'})
    const {s}=make({clock:20000})
    s.lock(row,9000,true)
    s.clock=first.songEnd+600
    s.transcript(first.text,first.seconds,first)
    assert.ok(!s.alignment && Math.abs(s.start-(11000+onset))<280)
    console.log('Native local speech, 900 ms shift measured',difference,'ms, queued chunk onset difference',error,'ms PASS')
  } finally { asr.stop() }
}
