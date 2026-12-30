// Exercise host IPC against a local mock service without opening any windows.
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createInterface} from 'node:readline'
import {setTimeout as pause} from 'node:timers/promises'
import {createServer} from 'node:http'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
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
const child=spawn(resolve(root,'runtime/node.exe'),['--max-old-space-size=144','desktop/host.js'],{
  cwd:root,windowsHide:true,env:{...process.env,JP_TRANSLATE_TEST_OFFSCREEN:'1'},stdio:['pipe','pipe','inherit']})
const closed=once(child,'exit')
let last
const send=line=>child.stdin.write(line+'\n')
const data=obj=>send('data '+Buffer.from(JSON.stringify(obj)).toString('base64'))
const wait=async(fn)=>{
  for(let i=0;i<175;i++){if(last&&fn(last))return;await pause(50)}
  throw Error('Host state timed out: '+last?.notice+' / '+last?.error)
}
const control=createInterface({input:child.stdout})
control.on('line',line=>{if(line.includes(key))leak=true;last=JSON.parse(line)})
try {
  await wait(s=>s.ready)
  const api=last.base+'/api/jp-live-translate'
  const get=async path=>(await fetch(api+path)).text()
  const sendJson=async(path,obj)=>fetch(api+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(obj)})
  const conf={url:'http://127.0.0.1:'+mock.address().port+'/v1',model:'fixture',key}
  data({action:'preferences',song:'auto',lines:5,showSource:false,engine:'compact',api:conf})
  await wait(s=>s.lines===5 && !s.showSource && s.song==='auto' && s.cloudReady)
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
  const sessionId='fixturedesktopinterface92'
  await sendJson('/capture/register',{sessionId,songMode:'off'})
  await wait(s=>s.asr==='ready')
  const wav=readFileSync(process.env.JP_TEST_WAV||'tests/ja-sample.wav')
  const pcm=Buffer.concat([wav.subarray(wav.indexOf(Buffer.from('data'))+8),Buffer.alloc(40000)])
  for(let i=0;i<pcm.length;i+=16000) {
    const response=await fetch(api+'/audio',{method:'POST',headers:{'x-jp-session':sessionId,'x-jp-sample-rate':'16000'},body:pcm.subarray(i,i+16000)})
    assert.equal(response.status,200);await response.body.cancel();await pause(110)
  }
  await wait(s=>s.text==='测试。')
  const state=await get('/state')
  assert.ok(!state.includes(key) && !state.includes(conf.url) && !leak && touched>=2)
  await sendJson('/capture/stop',{sessionId})
  data({action:'cloudClear'})
  await wait(s=>!s.cloudReady && s.translation==='compact')
  assert.equal(last.song,'auto')
  console.log('Desktop settings, profile switching, API through private pipe, row bounds and mock translation PASS')
}finally{
  child.stdin.end('quit\n');await closed
  mock.closeAllConnections();mock.close()
}
