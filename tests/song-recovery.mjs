// Fictional station notices and non-tonal test signals only. Do not
// contact a music service or load an external recording in these tests.
import assert from 'node:assert/strict'
import {setImmediate as flush} from 'node:timers/promises'
import {SongSession} from '../song-session.js'
import {vocalCatalog,vocalRecord,vocalEdition,findNetEaseLyrics} from '../song-catalog.js'
import {verifyBursts} from '../cover-match.js'
import {parseLrc} from '../song-lines.js'
import {pulseEvidence} from '../song-backing.js'
import {liftSoftClip} from '../sound-events.js'

const a='次の',b='電車は',c='二番線',d='から出ます'
const rapid=[a,b,c,d]
const long='お降りの際はお忘れ物にご注意ください'
const other='車内のお客様に係員からお知らせします'
const speech={rms:.003,singing:0,music:.2,speech:.92,pulse:0}
const pulse={rms:.05,singing:.013,music:.76,speech:.81,beat:.012,pulse:.3}
const soft={rms:.0018,singing:.016,music:.34,speech:.14,beat:0,pulse:0}
const base=['いますく輪廻','Igaku','花の歌','frist love']
const time=ms=>'['+String(Math.floor(ms/60000)).padStart(2,'0')+':'+((ms%60000)/1000).toFixed(2).padStart(5,'0')+']'
function notice(rec,offset=0) {
  const i=vocalCatalog.indexOf(rec)
  const pieces=i===1?rapid:[other, '本日もお越しいただきありがとうございました','指定席は前寄りです','発車時刻が変わります']
  const rows=pieces.map((s,j)=>time(offset+1000+1000*j)+s)
  rows.push(time(offset+14000)+(i===2?long:'ご案内をお待ちください'))
  rows.push(time(rec.durationMs-13000)+'本日の営業は終了しました')
  return {title:rec.title,artist:rec.artist,durationMs:rec.durationMs,lrc:rows.join('\n')}
}
const track=parseLrc(notice(vocalCatalog[1]))
const history=rapid.map((text,i)=>({text,at:11000+i*930,duration:900}))
assert.ok(verifyBursts([track],history,14000))
assert.ok(verifyBursts([track],[{text:rapid.join(''),at:14000,duration:3900}],14000))
assert.equal(verifyBursts([track],history.slice(0,2),14000),null)
assert.equal(verifyBursts([track,{...track,title:'別の放送'}],history,14000),null)
const noisy=new Float32Array(64000), steady=new Float32Array(64000)
let seed=292
for(let i=0;i<noisy.length;i++) {
  seed=(1664525*seed+1013904223)>>>0
  steady[i]=(seed/(2**32)-.5)*.06
  noisy[i]=steady[i]*(i%6080<720?3:.09)
}
assert.ok(pulseEvidence(noisy)>.17)
assert.ok(pulseEvidence(steady)<.17)
assert.equal(pulseEvidence(new Float32Array(64000)),0)
const dim=Float32Array.from(noisy,x=>x*.06)
const original=dim.slice()
const rms=liftSoftClip(dim)
assert.ok(rms>.00035 && dim.some((x,i)=>Math.abs(x)>Math.abs(original[i])*2))
console.log('Pulse vs noise, quiet analysis and two-way fragmentation PASS')

const standard=globalThis.fetch
try{
  const requested=[]
  globalThis.fetch=async(url,opts)=>{
    assert.equal(new URL(url).hostname,'interface.music.163.com')
    assert.equal(new URL(url).pathname,'/api/song/lyric')
    const id=opts.body.get('id')
    requested.push(id)
    const item=vocalCatalog.find(t=>t.ids.includes(id))
    const lrc=item.key==='igaku' && id===item.ids[0]?'[00:01]短い案内\n[00:15]終了します':notice(item).lrc
    return Response.json({code:200,lrc:{lyric:lrc}})
  }
  for (const [i,item] of vocalCatalog.entries()){
    assert.equal(vocalRecord(base[i]),item)
    const [row]=await findNetEaseLyrics(base[i],'',new AbortController().signal)
    assert.equal(row.title,item.title)
    assert.equal(row.id,item.ids[item.key==='igaku'?1:0])
    assert.equal(row.durationMs,item.durationMs)
  }
  assert.equal(requested.length,5)
}finally{globalThis.fetch=standard}

function setup(config={}) {
  const shown=[],looked=[],probe=[]
  const s=new SongSession({display:(track,line)=>shown.push(line.at),changed(){},
    lookup:async title=>{looked.push(title);return [notice(vocalRecord(title))]},
    findWords:async()=>{throw Error('Unexpected text lookup')},
    recognize:async()=>null,
    onUnaligned:t=>probe.push(t),
    ...config})
  s.setMode('netease-cover')
  function step(tags,n=1){for(let i=0;i<n;i++){s.clock+=2000;s.updateTags(tags);s.tick()}}
  return {s,shown,looked,probe,step}
}
const chatter=setup()
chatter.step({...speech,music:.80,pulse:.4},7)
await flush()
assert.equal(chatter.looked.length,0)
assert.ok(!chatter.s.singing)
const auto=setup({recognize:async()=>vocalCatalog[1]})
auto.step(pulse,4)
await flush()
assert.ok(auto.s.singing && !auto.s.current)
assert.deepEqual(auto.looked,[])
await auto.s.compareBacking({print:'mock',kind:'intro'},auto.s.clock)
assert.deepEqual(auto.looked,['イガク'])
assert.equal(auto.s.current,null)
for(const part of rapid){auto.s.clock+=920;auto.s.transcript(part,.92)}
assert.equal(auto.s.current.title,'イガク')
auto.step({...pulse,speech:.93,singing:.005},6)
assert.ok(auto.s.current)
auto.step({...speech,music:.05,rms:.09},5)
assert.ok(!auto.s.singing)
const mellow=setup({findWords:async words=>{
  assert.deepEqual(words,[long])
  return [notice(vocalCatalog[2])]
}})
mellow.step(soft,4)
await flush()
assert.ok(mellow.s.singing && !mellow.s.current)
assert.deepEqual(mellow.looked,[])
mellow.s.transcript(long,2)
await mellow.s.query({},mellow.s.clock)
assert.equal(mellow.s.info().wordAttempts,1)
assert.equal(mellow.s.current.title,'花の唄')
const offline=setup()
offline.s.setMode('local')
offline.step(soft,4)
await flush()
assert.equal(offline.looked.length,0)
await assert.rejects(offline.s.search('花の唄'))
console.log('No announced title, missed fingerprints, quick phrases, soft entry and offline isolation PASS')

const chat=setup({readSong:async()=>long})
chat.s.setMode('local')
chat.s.ring=Buffer.alloc(12*32000)
chat.s.used=6*32000
chat.step(speech,3)
await flush()
assert.deepEqual(chat.probe,[long])
assert.equal(chat.s.singing,false)
chat.step(speech,3)
await flush()
assert.deepEqual(chat.probe,[long])
const prelude=setup({lookup:async title=>[notice(vocalRecord(title),18000)]})
prelude.s.clock=6000
prelude.s.transcript('次の曲は花の唄です。',2)
prelude.step({...soft,music:.46,singing:.002},2)
await flush()
prelude.s.select(0)
assert.ok(prelude.s.current && prelude.s.index===-1)
prelude.s.updateTags(speech)
prelude.s.transcript(other,2)
assert.deepEqual(prelude.probe,[other])
prelude.s.clock+=19000;prelude.s.tick()
assert.ok(prelude.shown.length)
assert.equal(prelude.s.current.title,'花の唄')
for(const item of vocalCatalog){
  const direct=setup()
  await direct.s.search(item.title)
  direct.s.select(0)
  assert.equal(direct.s.current.title,item.title)
  if(item.soft)assert.equal(direct.s.position,0)
  assert.ok(direct.s.singing && !direct.s.seeking)
  for(let i=0;i<67;i++)direct.s.adjust(500)
  assert.equal(direct.s.adjustment,33500)
  direct.s.adjust(-1000)
  assert.equal(direct.s.adjustment,32500)
  direct.s.adjust(0)
  assert.equal(direct.s.adjustment,0)
  const prev=direct.s.playbackId
  await direct.s.search(item.key==='hana'?'First Love':'花の唄')
  direct.s.select(0)
  assert.notEqual(direct.s.current.title,item.title)
  direct.s.adjust(500,prev)
  assert.equal(direct.s.adjustment,0)
}
console.log('Quiet local recovery, intro speech pass-through, search and selection, 67 nudges and replacement PASS')
