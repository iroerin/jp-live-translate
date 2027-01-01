// Controlled detector outputs, delayed mock catalog and artificial station
// announcements. No music, live capture or requests to external services.
import assert from 'node:assert/strict'
import {setImmediate as flush, setTimeout as wait} from 'node:timers/promises'
import {existsSync} from 'node:fs'
import {SongSession} from '../song-session.js'
import {backingClip} from '../song-backing.js'
import {findByPhrases} from '../song-catalog.js'

const song={singing:.74,music:.83,speech:.02,rms:.07}
const chat={singing:.002,music:.78,speech:.93,rms:.08}
const music={singing:.001,music:.88,speech:.04,rms:.06}
const correct={title:'時刻表',artist:'駅員',id:'117',provider:'netease'}
const unrelated={title:'別の案内',artist:'職員',id:'28',provider:'netease'}
const short='次は上野です', long='お降りの際はお忘れ物にご注意ください'
const lines={...correct,lrc:'[00:03]'+short+'\n[00:08]'+long+'\n[02:41]本日の案内は終了です'}
const wrong={...unrelated,lrc:'[00:00]バスは運休中です\n[01:50]ご利用ありがとうございました'}
let seed=68
const noise=()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/2**32-.5)
const samples=n=>Buffer.alloc(2*n)
const mix=samples(96000),side=samples(96000),repeat=samples(8192)
for (let i=0;i<repeat.length;i+=2) repeat.writeInt16LE(Math.round(noise()*14000),i)
for (let i=0;i<mix.length;i+=2) {
  mix.writeInt16LE(Math.round(noise()*5000)+repeat.readInt16LE(i%repeat.length),i)
  side.writeInt16LE(Math.round(noise()*8000),i)
}
const sClip=backingClip(mix,side)
assert.equal(sClip.kind,'stereo')
assert.equal(sClip.pcm.length,192000)
assert.equal(backingClip(mix,mix).kind,'mono')
assert.equal(backingClip(mix,Buffer.alloc(mix.length)).kind,'mono')
assert.equal(backingClip(mix,side,mix).kind,'intro')
assert.equal(backingClip(Buffer.alloc(192000)),null)
assert.equal(backingClip(Buffer.alloc(32),side),null)
assert.ok(sClip.pcm.every((v,i)=>i%2 || Math.sign(sClip.pcm.readInt16LE(i))===Math.sign(side.readInt16LE(i))))
console.log('Stereo differences, mono recurrence, prelude and silence PASS')

// Run the browser's actual downmix with synthetic L/R buffers.
let processor
globalThis.AudioWorkletProcessor=class {constructor(){this.port={postMessage:data=>{this.out=data}}}}
globalThis.registerProcessor=(_,type)=>{processor=type}
await import('../audio-worklet.js')
const worklet=new processor()
const channel=v=>new Float32Array(128).fill(v)
for(let i=0;i<16;i++) worklet.process([[channel(.5),channel(.25)]])
assert.ok(worklet.out.midSide && worklet.out.pcm.length===4096)
assert.equal(worklet.out.pcm[0],12288)
assert.equal(worklet.out.pcm[1],4096)
assert.equal(worklet.out.rms,.375)
for(let i=0;i<16;i++) worklet.process([[channel(-.25)]])
assert.equal(worklet.out.pcm[0],-8192)
assert.equal(worklet.out.pcm[1],0)
delete globalThis.AudioWorkletProcessor
delete globalThis.registerProcessor

const one=mix.subarray(0,32000)
function scenario({primary=()=>null,back=()=>null,words=()=>[],delay=1,wordDelay=2,mode='netease-cover'}={}) {
  const pending=[],asked=[],marks=[],requests=[]
  let tags=chat,locked=-1
  const later=(seconds,value,signal)=>new Promise(resolve=>{
    const end=s.clock+1000*seconds
    pending.push(()=>{if (s.clock<end && !signal.aborted)return false;resolve(value);return true})
  })
  const s=new SongSession({
    display(){},changed(){if (s.current && locked<0) locked=s.clock},
    recognize:async(p,signal)=>{
      assert.ok(['mix','side'].includes(p))
      requests.push([p,s.clock])
      const count=requests.filter(x=>x[0]===p).length
      return later(p==='mix'?delay:1,p==='mix'?primary(count):back(count),signal)
    },
    lookup:async(title,artist,signal)=>later(1,title===correct.title?[lines]:[wrong],signal),
    findWords:async(values,signal)=>{
      assert.ok(values.length<=2 && values.every(w=>w.length<=18))
      asked.push(s.clock)
      return later(wordDelay,words(),signal)
    },
  })
  s.setMode(mode)
  s.analyze=job=>{
    s.updateTags(tags)
    if (!job.signature || !s.singing || !s.canSample) return
    if (job.compare) {
      const kind=job.lead ? 'intro' : 'stereo'
      marks.push(kind)
      void s.compareBacking({kind,print:'side'},s.clock)
    }
    void s.query('mix',s.clock)
  }
  const advance=async(seconds,scores,hook=()=>{})=>{
    tags=scores
    for (let i=1;i<=seconds;i++) {
      s.feed(one,false,one)
      for (let n=pending.length-1;n>=0;n--) if(pending[n]())pending.splice(n,1)
      hook(i)
      await flush()
    }
  }
  return {s,advance,requests,marks,asked,lockTime:()=>locked}
}
const before=async sim=>{
  await sim.advance(12,chat)
  await sim.advance(8,music)
  assert.equal(sim.requests.length,0)
  assert.equal(sim.asked.length,0)
  return sim.s.clock
}
for(const [name,config,text] of [
  ['mix', {primary:()=>correct},''],
  ['prelude and short local phrase',{delay:4,back:()=>correct},short],
  ['second mix during slow lyric search',{primary:n=>n===2?correct:null,words:()=>[wrong],wordDelay:12},long],
  ['third mix with an unrelated backing candidate',{primary:n=>n===3?correct:null,back:()=>unrelated},''],
  ['late words and wrong backing',{back:()=>unrelated,words:()=>[lines]},long],
]) {
  const sim=scenario(config)
  const t=await before(sim)
  await sim.advance(30,song,i=>{if (text && i===9)sim.s.transcript(text,1.5)})
  const elapsed=(sim.lockTime()-t)/1000
  assert.ok(elapsed>0 && elapsed<=30,name+' lock at '+elapsed)
  assert.equal(sim.s.info().title,correct.title)
  assert.equal(sim.marks[0],'intro')
  assert.ok(sim.requests.every(x=>x[1]<=sim.lockTime()))
  assert.ok(sim.asked.length<=1)
  const n=sim.requests.length
  await sim.advance(12,song)
  assert.equal(sim.requests.length,n)
  sim.s.setMode('off')
  console.log(name,elapsed+'s from vocal onset')
}
const idle=scenario({back:()=>unrelated})
await idle.advance(40,chat)
assert.equal(idle.requests.length,0)
await idle.advance(30,song)
assert.ok(idle.s.singing && !idle.s.current && idle.requests.length<=7)
assert.ok(idle.s.results.some(t=>t.title===unrelated.title))
assert.ok(idle.marks.every(k=>k==='stereo'))
assert.ok(idle.s.info().searchSeconds>=28)
idle.s.select(0)
assert.equal(idle.s.current.title,unrelated.title)
idle.s.setMode('off')
const late=scenario({primary:()=>correct,back:()=>correct,delay:8})
await before(late)
await late.advance(6,song)
assert.ok(late.requests.length>0)
late.s.finish()
await late.advance(10,chat)
assert.ok(!late.s.current && !late.s.singing && !late.s.backingTask)
const privacy=scenario({mode:'netease-cover',back:()=>unrelated})
await before(privacy)
await privacy.advance(28,song,i=>{if (i%3===0) privacy.s.transcript(long,1)})
// The only online mode is NetEase cover: after a fingerprint miss it may send
// one bounded lyric lookup, and must not lock onto an unrelated backing hit.
assert.equal(privacy.asked.length,1)
assert.ok(!privacy.s.current)
privacy.s.setMode('off')

const saved=globalThis.fetch
try {
  const calls=[]
  const ctrl=new AbortController()
  globalThis.fetch=async(url,options)=>{
    const path=new URL(url).pathname
    assert.ok(new URL(url).hostname.endsWith('music.163.com'))
    const data=Object.fromEntries(options.body)
    calls.push(path)
    if(path.includes('/search/'))return Response.json({code:200,result:{songs:[1,2,3,4].map(id=>({id,name:'候補'+id}))}})
    return Response.json({code:200,lrc:{lyric:lines.lrc}})
  }
  await assert.rejects(findByPhrases([long],ctrl.signal,rows=>{
    assert.equal(rows.length,2)
    ctrl.abort()
  }),/abort/i)
  assert.equal(calls.length,3)
} finally {globalThis.fetch=saved}
console.log('Chat/BGM isolation, provider isolation, manual correction, cancellation and partial results PASS')

// Native encoders and the score worker use random buffers only.
if (existsSync(new URL('../models/song-tags/model.int8.onnx',import.meta.url))) {
  const ids=[]
  const real=new SongSession({changed(){},display(){},recognize:async p=>{ids.push(p.rawdata);return null}})
  try {
  real.setMode('netease-cover')
    real.updateTags(song)
    real.feed(mix.subarray(0,96000),false,side.subarray(0,96000))
    real.updateTags(song)
    real.feed(mix.subarray(96000),false,side.subarray(96000))
    for(let n=0;n<300 && (real.working || real.request || real.backingTask);n++)await wait(25)
    assert.equal(real.backingKind,'stereo')
    assert.equal(new Set(ids).size,2)
    assert.equal(real.sideRing.length,12*32000)
    console.log('Real encoder: two distinct fingerprints, bounded rings PASS')
  } finally {real.setMode('off')}
}
