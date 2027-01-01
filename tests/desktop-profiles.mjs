// Exercise host IPC against a local mock service without opening any windows.
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createInterface} from 'node:readline'
import {setTimeout as pause} from 'node:timers/promises'
import {createServer} from 'node:http'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
const root=resolve(process.env.JP_APP_ROOT||'.')
const key='fixture-only-x170'
let touched=0,leak=false
const mock=createServer((req,res)=>{
  if(req.headers.authorization==='Bearer '+key)touched++
  req.resume()
  res.end(JSON.stringify({choices:[{message:{content:'测试。'}}]}))
})
mock.listen(0,'127.0.0.1');await once(mock,'listening')
const fixture=pathToFileURL(resolve(root,'tests/netease-mock.mjs')).href
const child=spawn(resolve(root,'runtime/node.exe'),['--max-old-space-size=144','--import',fixture,'desktop/host.js'],{
  cwd:root,windowsHide:true,env:{...process.env,JP_TRANSLATE_TEST_OFFSCREEN:'1'},stdio:['pipe','pipe','inherit']})
const closed=once(child,'exit')
let last,profile
const send=line=>child.stdin.write(line+'\n')
const data=obj=>send('data '+Buffer.from(JSON.stringify(obj)).toString('base64'))
const wait=async(fn)=>{
  for(let i=0;i<175;i++){if(last&&fn(last))return;await pause(50)}
  throw Error('Host state timed out: '+last?.notice+' / '+last?.error)
}
const control=createInterface({input:child.stdout})
control.on('line',line=>{if(line.includes(key))leak=true;last=JSON.parse(line);if(last.personal)profile=last.personal})
try {
  await wait(s=>s.ready)
  const api=last.base+'/api/jp-live-translate'
  const get=async path=>(await fetch(api+path)).text()
  const sendJson=async(path,obj)=>fetch(api+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(obj)})
  const conf={url:'http://127.0.0.1:'+mock.address().port+'/v1',model:'fixture',key}
  const captionStyle={fontSize:38,sourceSize:20,fontColor:'#FFE89C',sourceColor:'#82F0D4',
    backgroundColor:'#142439',backgroundOpacity:48,clickThrough:true,autoOverlay:false}
  // "auto" is a retired mode and must migrate to NetEase cover, not "off".
  data({action:'preferences',song:'auto',lines:5,showSource:false,engine:'compact',api:conf,captionStyle})
  await wait(s=>s.lines===5 && !s.showSource && s.song==='netease-cover' && s.cloudReady)
  assert.equal(last.song,'netease-cover')
  assert.deepEqual(last.captionStyle,captionStyle)
  assert.ok(!last.autoOverlay && last.through && last.opacity===48)
  data({action:'captions',lines:4,showSource:false,captionStyle:{...captionStyle,fontSize:50,autoOverlay:true,clickThrough:false}})
  await wait(s=>s.captionStyle.fontSize===50 && !s.through && s.autoOverlay && s.lines===4)
  for(const bad of [{fontSize:1},{fontSize:53},{sourceSize:37},{fontSize:17.2},{fontColor:'#ABC'},
    {sourceColor:'red'},{backgroundColor:[]},{fontColor:'123456'}]){
    assert.equal((await sendJson('/lyrics/settings',{...bad,backgroundOpacity:10})).status,400)
  }
  const styles=JSON.parse(await get('/lyrics/live'))
  assert.equal(styles.settings.backgroundOpacity,48)
  assert.equal(styles.settings.fontColor,captionStyle.fontColor)
  assert.equal(styles.title,'悬浮字幕')
  console.log('Caption preferences, style updates, validation and transparency PASS')
  assert.equal(profile.enabled,false)
  const personal=async (op,params={})=>{
    const seq=last.personalEdit
    data({action:'personal',op,...params})
    await wait(s=>s.personalEdit===seq+1)
    assert.equal(last.personalNote,'')
  }
  await personal('enabled',{value:true})
  await personal('set',{source:'この一言です',target:'保密的指定译法'})
  assert.equal(profile.rows[0].target,'保密的指定译法')
  const hidden=await get('/state')
  assert.ok(!hidden.includes('保密的指定译法') && !hidden.includes('この一言です') && !hidden.includes('personalRevision'))
  await personal('forget',{source:'この一言です'})
  assert.equal(profile.rows.length,0)
  send('song auto');await pause(160);assert.equal(last.song,'netease-cover')
  send('song netease');await pause(160);assert.equal(last.song,'netease-cover')
  send('song off');await wait(s=>s.song==='off')
  send('song local');await wait(s=>s.song==='local')
  send('song netease-cover');await wait(s=>s.song==='netease-cover' && s.wordAttempts===0)
  for (const v of [0,7,-1,1.5,'3'])assert.equal((await sendJson('/lyrics/settings',{lines:v})).status,400)
  for(const n of [1,2,3,4,5,6]){
    send('lines '+n);await wait(s=>s.lines===n)
    assert.equal(JSON.parse(await get('/lyrics/live')).settings.lines,n)
  }
  send('sourceLine');await wait(s=>s.showSource)
  assert.equal((await sendJson('/settings',{engine:'cloud'})).status,400)
  for(const id of last.packs) {
    send('engine '+id);await wait(s=>s.translation===id)
    assert.equal(last.local,'idle')
  }
  data({action:'cloudTest',...conf})
  await wait(s=>s.probeStatus.includes('成功'))
  data({action:'cloudSet',activate:true,...conf})
  await wait(s=>s.translation==='cloud')
  let sessionId='fixturedesktopinterface92'
  const wav=readFileSync(process.env.JP_TEST_WAV||'tests/ja-sample.wav')
  const pcm=Buffer.concat([wav.subarray(wav.indexOf(Buffer.from('data'))+8),Buffer.alloc(40000)])
  async function playback() {
    await sendJson('/capture/register',{sessionId,songMode:'off'})
    await wait(s=>s.asr==='ready' && s.active)
    for(let i=0;i<pcm.length;i+=16000) {
      const response=await fetch(api+'/audio',{method:'POST',headers:{'x-jp-session':sessionId,'x-jp-sample-rate':'16000'},body:pcm.subarray(i,i+16000)})
      assert.equal(response.status,200);await response.body.cancel();await pause(110)
    }
    await wait(s=>s.text==='测试。' || s.text==='优先采用这句')
    await pause(700)
    return JSON.parse(await get('/state')).entries
  }
  const first=await playback()
  const state=await get('/state')
  assert.ok(!state.includes(key) && !state.includes(conf.url) && !leak && touched>=2)
  assert.equal(profile.sessions,1)
  const source=first[0].source
  if(source.length<=32 && !/[0-9a-zA-Z]/.test(source)){
    await sendJson('/capture/stop',{sessionId})
    await personal('set',{source,target:'优先采用这句'})
    const before=touched
    sessionId+='a'
    const next=await playback()
    assert.equal(profile.uses,1)
    assert.equal(next[0].translation,'优先采用这句')
    assert.equal(next[0].engine,'personal')
    assert.equal(touched-before,next.length-1)
    await personal('enabled',{value:false})
    assert.equal(profile.enabled,false)
    await sendJson('/capture/stop',{sessionId})
    sessionId+='b'
    const paused=await playback()
    assert.equal(paused[0].translation,'测试。')
    assert.equal(profile.uses,1)
    assert.equal(profile.sessions,2)
    await personal('enabled',{value:true})
    console.log('Actual ASR replay: manual override, one less API request and normal translation on pause PASS')
  }
  const saved=JSON.stringify(profile)
  // Six distinct bilingual test notices. Step the local timeline without
  // playing audio, sending lyrics to an API, or relying on ASR accuracy.
  const action = async (action, params={})=>{
    const res=await sendJson('/song',{sessionId,action,...params})
    assert.equal(res.status,200)
    return (await res.json()).song
  }
  assert.equal((await action('mode',{mode:'netease-cover'})).mode,'netease-cover')
  const found=await action('search',{title:'テスト案内'})
  assert.equal(found.results.length,1)
  assert.equal(found.results[0].title,'テスト案内')
  const initial=await action('select',{index:0})
  const requests=touched
  assert.ok(initial.synced && initial.lineNumber===1 && initial.lineCount===6)
  for (let i=1;i<=5;i++) {
    const updated=await action('adjust',{delta:2000})
    assert.equal(updated.elapsed,2*i)
    assert.equal(updated.lineNumber,i+1)
  }
  await wait(s=>s.synced && s.elapsed===10 && s.lineNumber===6 && s.lineCount===6)
  await pause(1320)
  const live=JSON.parse(await get('/lyrics/live'))
  const recent=JSON.parse(await get('/state')).entries.slice(-6)
  assert.ok(recent.every(e=>e.engine==='lyrics' && e.source && e.translation))
  assert.equal(touched,requests)
  assert.equal(live.latest.pairs.length,6)
  assert.deepEqual(live.latest.pairs,recent.map(e=>({id:e.id,primary:e.translation,secondary:e.source})))
  await sendJson('/lyrics/settings',{lines:2})
  assert.deepEqual(JSON.parse(await get('/lyrics/live')).latest.pairs,live.latest.pairs.slice(-2))
  assert.equal(JSON.stringify(profile),saved)
  const nudges=[-500,-500,-1000,-500,500,500,-500,1000,-1000]
  let offset=10000
  for (const delta of nudges) {
    const adjusted=await action('adjust',{delta,playbackId:initial.playbackId})
    offset+=delta
    assert.equal(adjusted.adjustment,offset)
    assert.equal(adjusted.lineNumber,1+Math.floor(offset/2000))
    const now=JSON.parse(await get('/lyrics/live')).latest
    assert.equal(now.primary,recent[adjusted.lineNumber-1].translation)
    assert.equal(now.pairs.length,2)
    assert.equal(now.pairs[0].primary,recent[adjusted.lineNumber-2].translation)
  }
  assert.equal((await action('adjust',{delta:0})).adjustment,0)
  assert.equal(JSON.parse(await get('/lyrics/live')).latest.primary,recent[0].translation)
  assert.equal((await action('adjust',{delta:-500})).lineNumber,0)
  assert.equal(JSON.parse(await get('/lyrics/live')).latest,null)
  assert.equal((await action('adjust',{delta:500})).lineNumber,1)
  assert.equal((await action('adjust',{delta:1000,playbackId:initial.playbackId+1})).adjustment,0)
  assert.equal((await sendJson('/song',{action:'adjust',sessionId,delta:123})).status,400)
  console.log('Half-second, one-second, reverse, immediate overlay and stale correction isolation PASS')
  const again=await action('startSelected')
  assert.ok(again.synced && again.elapsed===0 && again.lineNumber===1 && again.duration===18)
  const second=await action('search',{title:'別のテスト'})
  assert.equal(second.results.length,1)
  const swapped=await action('select',{index:0})
  assert.ok(swapped.synced && swapped.title==='別のテスト')
  await pause(1350)
  assert.equal(JSON.parse(await get('/lyrics/live')).latest.pairs.length,1)
  assert.equal((await sendJson('/clear',{})).status,200)
  const cleared=JSON.parse(await get('/state'))
  assert.equal(cleared.entries.length,0)
  assert.ok(cleared.song.synced && cleared.song.title==='別のテスト')
  const ended=await action('finish')
  assert.ok(!ended.synced && !ended.singing && !ended.title && !ended.locating && ended.mode==='netease-cover')
  await wait(s=>!s.synced && !s.singing && s.active)
  assert.equal(touched,requests)
  await personal('clear')
  assert.deepEqual(profile,{enabled:false,uses:0,sessions:0,rows:[]})
  await sendJson('/capture/stop',{sessionId})
  // Repeat a short sentence across four distinct captures without a manual
  // translation. Reusing an entry must survive the regular cache reset.
  if(source.replace(/[。！]+$/u,'').length<=12 && /[ぁ-ん]/u.test(source)){
    await personal('enabled',{value:true})
    for(let round=1; round<=4; round++){
      sessionId+='r'
      const replay=await playback()
      assert.equal(profile.sessions,round)
      assert.equal(replay[0].engine,round===4?'personal':'cloud')
      if(round===1) assert.equal(profile.rows.filter(r=>!r.tone).length,0)
      if(round===3) assert.ok(profile.rows.some(r=>!r.manual && r.ready))
      await sendJson('/capture/stop',{sessionId})
    }
    assert.ok(profile.uses>0)
    await personal('clear')
    console.log('Actual speech, four captures: automatic phrase reuse after three confirmations PASS')
  }
  data({action:'cloudClear'})
  await wait(s=>!s.cloudReady && s.translation==='compact')
  assert.equal(last.song,'netease-cover')
  // Low-level speech through the actual local translator and overlay.
  const weak=Buffer.from(pcm)
  let total=0
  for(let i=0;i<weak.length;i+=2)total+=(weak.readInt16LE(i)/32768)**2
  const gain=.0012/Math.sqrt(total/(weak.length/2))
  for(let i=0;i<weak.length;i+=2)weak.writeInt16LE(Math.round(weak.readInt16LE(i)*gain),i)
  sessionId+='soft'
  await sendJson('/capture/register',{sessionId,songMode:'local'})
  await wait(s=>s.asr==='ready' && s.active)
  for(let i=0;i<weak.length;i+=16000){
    const response=await fetch(api+'/audio',{method:'POST',headers:{'x-jp-session':sessionId,'x-jp-sample-rate':'16000'},body:weak.subarray(i,i+16000)})
    assert.equal(response.status,200);await response.body.cancel();await pause(100)
  }
  await wait(s=>s.text && s.sub && s.translation==='compact' && s.text!=='测试。')
  const overlay=JSON.parse(await get('/lyrics/live'))
  assert.ok(overlay.latest.primary && overlay.latest.secondary)
  assert.ok(JSON.parse(await get('/state')).entries.some(e=>e.engine==='compact' && e.translation))
  await sendJson('/capture/stop',{sessionId})
  console.log('Quiet native speech to local translation and bilingual overlay PASS')
  console.log('Desktop settings, profile switching, API through private pipe, six bilingual pairs and mock translation PASS')
}finally{
  child.stdin.end('quit\n');await closed
  mock.closeAllConnections();mock.close()
}

// A second host process starts with the other retired value ("netease").
// Compare-with-whitelist behavior is intentional: profiles with old values
// enable NetEase cover instead of silently turning song assistance off.
async function migrates(legacy) {
  const probe=spawn(resolve(root,'runtime/node.exe'),['--max-old-space-size=144','desktop/host.js'],{
    cwd:root,windowsHide:true,env:{...process.env,JP_TRANSLATE_TEST_OFFSCREEN:'1'},stdio:['pipe','pipe','inherit']})
  const exited=once(probe,'exit')
  let state
  const lines=createInterface({input:probe.stdout})
  lines.on('line',line=>{state=JSON.parse(line)})
  const until=async fn=>{
    for(let i=0;i<175;i++){if(state&&fn(state))return;await pause(50)}
    throw Error('Legacy song preference timed out: '+legacy+' / '+state?.song)
  }
  try {
    await until(s=>s.ready)
    probe.stdin.write('data '+Buffer.from(JSON.stringify({action:'preferences',song:legacy,lines:2,showSource:true,engine:'compact'})).toString('base64')+'\n')
    await until(s=>s.receivedPreferences && s.song==='netease-cover')
    assert.equal(state.song,'netease-cover')
  } finally {
    probe.stdin.end('quit\n');await exited
  }
}
await migrates('netease')
console.log('Retired song preferences auto and netease migrate to netease-cover PASS')
