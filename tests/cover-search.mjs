// Simulated announcements and a loopback ASR check. No music or live network.
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { searchPhrases,verifyCover } from '../cover-match.js'
import { SongSession } from '../song-session.js'
import { parseLrc } from '../song-lines.js'
import { findByPhrases } from '../song-catalog.js'
import { Recognition } from '../recognition.js'

const q1='ここは東京駅です', q2='電車を待っています', q3='お降りの際には忘れ物にご注意ください'
const item={title:'駅内放送',lrc:'[00:00]'+q1+'\n[00:04]'+q2+'\n[00:09]'+q3+'\n[00:18]次は終点です',
  translationLrc:'[00:00]这里是东京站\n[00:04]正在等电车\n[00:09]下车时请带好物品\n[00:18]下一站是终点'}
const track=parseLrc(item)
const unrelated={title:'別の案内',lrc:'[00:05]入口は左側にあります\n[00:12]自動販売機はこちらです'}
const samples=[{text:q1,at:6000,duration:2000},{text:q2,at:10000,duration:2000}]
assert.deepEqual(searchPhrases(samples,11000,0),[q2,q1])
assert.deepEqual(searchPhrases(samples,11000,8000),[q2])
assert.deepEqual(searchPhrases(samples,44000,0),[])
for (const text of ['電話番号は何番ですか','こちらのパスワードを入力','次の曲を歌います','今日もありがとうございます','abcd@example.com','１２３４５６７８９','ああああああああああ'])
  assert.deepEqual(searchPhrases([{text,at:11000}],12000,0),[])
assert.deepEqual(searchPhrases([...samples,{text:q3+'。'+q1,at:11000}],12000,0).length,2)
assert.equal(verifyCover([track],samples.slice(0,1),11000),null)
assert.equal(verifyCover([track,{...track,title:'あいまい'}],samples,11000),null)
assert.equal(verifyCover([track],samples.map(s=>({...s,text:q1})),11000),null)
assert.equal(verifyCover([track],samples,11000).start,4000)
assert.equal(verifyCover([track],[{text:q1+q2,at:9500,duration:5500}],11000).start,4000)
assert.equal(verifyCover([track],[{text:q2,at:7000},{text:q1,at:10500}],11000),null)
assert.equal(verifyCover([track],samples,30000),null)
const signal = new AbortController().signal
const singing={music:.82,speech:.02,singing:.66}
const chat={music:.2,speech:.98,singing:.01}
let ai=0
const setup = (opts={})=>{
  const emitted=[]
  const s=new SongSession({changed(){},display:(_,line)=>emitted.push(line),assistEnabled:()=>true,
    suggest:async()=>{ai++;throw Error('Unexpected AI request')},recognize:async()=>null,...opts})
  s.setMode('netease-cover')
  s.updateTags(singing)
  s.emitted=emitted
  return s
}
const feed=(s,n=2)=>{
  for (const row of samples.slice(0,n)){
    s.clock=row.at
    s.updateTags(singing)
    s.transcript(row.text,row.duration/1000)
  }
}
const original=globalThis.fetch
const requests=[],words=[]
try{
  globalThis.fetch=async(url,init)=>{
    const path=new URL(url).pathname
    const data=Object.fromEntries(init.body)
    requests.push(path)
    assert.equal(init.method,'POST')
    assert.equal(init.credentials,'omit')
    assert.equal(init.redirect,'error')
    assert.ok(['music.163.com','interface.music.163.com'].includes(new URL(url).hostname))
    const ok=data=>Response.json({code:200,...data})
    if(path==='/api/music/audio/match') return ok({data:{result:null}})
    if(path==='/api/search/get/web'){
      assert.deepEqual(Object.keys(data).sort(),['limit','offset','s','total','type'])
      assert.equal(data.type,'1006')
      words.push(data.s)
      return ok({result:{songs:[{name:unrelated.title,id:321},{name:item.title,id:123}]}})
    }
    assert.equal(path,'/api/song/lyric')
    const file=data.id==='123'?item:unrelated
    return ok({lrc:{lyric:file.lrc},tlyric:{lyric:file.translationLrc}})
  }
  const s=setup({recognize:undefined})
  feed(s)
  await s.query({provider:'netease',rawdata:'A'.repeat(128)},s.clock)
  assert.equal(s.info().title,item.title)
  assert.ok(s.info().synced && s.current.bilingual)
  assert.equal(s.info().wordAttempts,1)
  assert.equal(s.emitted.at(-1).chinese,'正在等电车')
  assert.deepEqual(words,[q2,q1])
  assert.deepEqual(requests,['/api/music/audio/match','/api/search/get/web','/api/search/get/web','/api/song/lyric','/api/song/lyric'])
  assert.equal(ai,0)
  for (let i=0;i<4;i++){ s.clock+=2000;s.updateTags(chat) }
  assert.ok(!s.info().synced && !s.singing)
  s.setMode('off')
  await assert.rejects(findByPhrases([q1,q2,q3],signal))
  await assert.rejects(findByPhrases(['not a phrase'],signal))
  // Exercise automatic routing with chat, singing, a missed fingerprint
  // and a locally confirmed match. No manual request or catalog key.
  const stream=setup()
  stream.setMode('netease-cover')
  const sigs=[]
  let tags=chat
  stream.analyze=job=>{
    stream.updateTags(tags)
    if(job.signature){
      sigs.push([job.provider,job.force])
      void stream.query({},stream.clock)
    }
  }
  const second=Buffer.alloc(32000)
  for (let i=0;i<12;i++) stream.feed(second)
  assert.equal(sigs.length,0)
  tags=singing
  for (let i=0;i<10;i++){
    stream.feed(second)
    if(i===2)stream.transcript(q1,1.8)
    if(i===6)stream.transcript(q2,1.8)
    await sleep(0)
  }
  assert.deepEqual(sigs,[['netease',false]])
  assert.ok(stream.info().synced)
  tags=chat
  for(let i=0;i<8;i++)stream.feed(second)
  assert.ok(!stream.info().synced && !stream.singing)
  stream.setMode('off')
  const unique=setup()
  feed(unique,1)
  await unique.query({},unique.clock)
  assert.ok(unique.info().synced && unique.info().title===item.title)
  unique.setMode('off')
  const weak=setup({findWords:async()=>[item,{title:'別の駅',lrc:'[00:00]'+q1+'\n[00:04]バスは出発しました'}]})
  feed(weak,1)
  await weak.query({},weak.clock)
  assert.ok(weak.info().synced && weak.info().reviewSeconds && weak.info().results.length===2)
  weak.clock=10000;weak.updateTags(singing)
  assert.ok(weak.transcript(q2,2))
  assert.ok(weak.info().synced)
  weak.setMode('off')
  let retries=0
  const miss=setup({findWords:async()=>{retries++;return []}})
  feed(miss)
  await miss.query({},miss.clock)
  await miss.query({},miss.clock)
  assert.equal(retries,1)
  miss.clock+=22000;miss.updateTags(singing)
  await miss.query({},miss.clock)
  assert.equal(retries,1)
  assert.equal(miss.info().stage,'等待有效唱词')
  miss.setMode('off')
  const limit=setup({findWords:async()=>{throw Error('HTTP 429')}})
  feed(limit)
  await limit.query({},limit.clock)
  assert.match(limit.info().stage,/限流/)
  assert.ok(limit.nextLookup>=limit.clock+60000)
  limit.setMode('off')
  let fallback=0
  const probe=setup({readSong:async pcm=>{fallback++;assert.equal(pcm.length,160000);return q3}})
  probe.clock=9500;probe.updateTags(singing)
  probe.ring=Buffer.alloc(12*32000)
  probe.used=probe.ring.length;probe.cursor=1234
  await probe.query({},probe.clock)
  assert.ok(probe.info().synced && fallback===1)
  probe.setMode('off')
  const manual=setup({readSong:()=>{throw Error('Manual speech must not be sent')}})
  manual.singing=false
  await manual.query({},0,true)
  assert.equal(manual.info().wordAttempts,0)
  manual.setMode('off')
  for (const mode of ['local','auto','netease']){
    const safe=setup({assistEnabled:()=>false,findWords:async()=>{throw Error('Unexpected lyrics search')}})
    safe.setMode(mode);feed(safe)
    if(safe.online)await safe.query({},safe.clock)
    assert.equal(safe.info().wordAttempts,0)
    safe.setMode('off')
  }
  for(const action of ['chat','stop','switch']){
    let release,token
    const late=setup({findWords:async(q,sig)=>{token=sig;return new Promise(resolve=>{release=resolve})}})
    feed(late)
    const work=late.query({},late.clock)
    await sleep(0)
    if(action==='chat'){late.updateTags(chat);late.updateTags(chat)}
    else late.setMode(action==='switch'?'netease':'off')
    assert.ok(token.aborted)
    release([item]);await work
    assert.ok(!late.info().synced && !late.info().busy && !late.emitted.length)
  }
  assert.equal(ai,0)
  console.log('Cover fallback, ambiguity, ordered alignment, cooldown, limits, cancellation and provider isolation PASS')
}finally{globalThis.fetch=original}

const wav=process.env.JP_TEST_WAV||'tests/ja-sample.wav'
if(existsSync(wav)){
  const output=[]
  const asr=new Recognition({live:()=>false,onChange(){},onGap(){},onResult:m=>output.push(m)})
  try{
    asr.start()
    for(let i=0;i<250 && asr.phase==='starting';i++)await sleep(50)
    assert.equal(asr.phase,'ready')
    const pid=asr.child.pid
    const buf=readFileSync(wav), start=buf.indexOf(Buffer.from('data'))+8
    const clip=buf.subarray(start,start+5*32000)
    const text=await asr.readSong(clip,new AbortController().signal)
    assert.match(text,/[一-龯ぁ-んァ-ヶ]/u)
    assert.equal(asr.child.pid,pid)
    assert.deepEqual(output,[])
    const controller=new AbortController()
    const work=asr.readSong(clip,controller.signal);controller.abort()
    assert.equal(await work,'')
    assert.ok(!asr.songProbe)
    console.log('Five-second local ASR fallback, no extra ASR process, no emitted captions and cancellation PASS')
  }finally{asr.stop()}
}
