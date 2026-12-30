import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { createServer } from 'node:http'
import { filterSound, soundShape, SoundEvents } from '../sound-events.js'

const gate=new SoundEvents()
for(const s of ['あははは！','ふふふ。','ハハハ','（笑）','えへへ','んふふ','ハハ','www','うふふふ','<|Laughter|>']) assert.equal(filterSound(s).kind,'laugh',s)
assert.equal(gate.process('ふふふ。',{},1000).kind,'laugh')
assert.equal(gate.process('あはは！',{},2000).kind,'skip')
assert.equal(gate.process('',{event:'<|Laughter|>'},4300).kind,'skip')
assert.equal(gate.process('うん',{},5200).kind,'speech')
assert.equal(gate.process('ふふふ。',{},6000).kind,'laugh')
assert.equal(gate.process('ふふふ。',{type:'draft'},7000).kind,'skip')
for(const s of ['え？','へぇ','うわぁぁぁ','はぁ？','はい','うん','おはよう','今日は静かだね。','母は元気です','笑ってしまった','咳が出ました。','ちょっと待って！'])
  assert.equal(filterSound(s).text,s)
assert.equal(filterSound('あははは、今日は元気です。').text,'今日は元気です。')
assert.equal(filterSound('（笑）もう一回！').text,'もう一回！')
assert.equal(filterSound('（笑）無理').text,'無理')
assert.equal(filterSound('（笑）猫だ').learnable,false)
assert.equal(filterSound('あははは、今日は元気です。').learnable,false)
assert.equal(filterSound('あ',{event:'<|Cough|>'}).kind,'skip')
for(const s of ['（咳）','はぁ…','ふぅ','[Applause]','<|Sneeze|>','ごほごほ','♪','…','（物音）'])assert.equal(filterSound(s).kind,'skip',s)
assert.equal(filterSound('んん',{event:'<|Cough|>'}).kind,'skip')
assert.equal(filterSound('そろそろ帰ります',{event:'<|Cough|>'}).kind,'speech')
const a=new Float32Array(24000)
assert.equal(filterSound('そうですね',{shape:soundShape(a)}).kind,'skip')
for(const i of [1500,6000,16000,22000]) a[i]=.75
assert.equal(filterSound('皆さんこんにちは',{shape:soundShape(a)}).kind,'skip')
for(let i=2000;i<9600;i++)a[i]=.0015*Math.sin(i/13)
a[1500]=a[16000]=a[22000]=0
assert.equal(filterSound('おはよう',{shape:soundShape(a)}).kind,'speech')
console.log('Laugh coalescing, mixed speech, short replies, cough tags, taps and low-level speech PASS')
if(!process.env.JP_TEST_EVENTS) process.exit(0)

const root=resolve(process.env.JP_APP_ROOT||'.')
const wav=readFileSync(process.env.JP_TEST_EVENTS)
const pcm=Buffer.concat([wav.subarray(wav.indexOf(Buffer.from('data'))+8),Buffer.alloc(48000)])
let requests=0
const mock=createServer((req,res)=>{
  requests++;req.resume();res.end(JSON.stringify({choices:[{message:{content:'Unexpected translation'}}]}))
})
mock.listen(0,'127.0.0.1');await once(mock,'listening')
const child=spawn(resolve(root,'runtime/node.exe'),['--max-old-space-size=144','desktop/host.js'],{
 cwd:root,windowsHide:true,env:{...process.env,JP_TRANSLATE_TEST_OFFSCREEN:'1'},stdio:['pipe','pipe','inherit']})
const closed=once(child,'exit')
let last,personal
createInterface({input:child.stdout}).on('line',line=>{last=JSON.parse(line);if(last.personal)personal=last.personal})
async function until(fn) {
 for(let i=0;i<220;i++){if(last&&fn(last))return;await wait(50)}
 throw Error('Waiting for host timed out')
}
try{
 await until(s=>s.ready)
 const api=last.base+'/api/jp-live-translate'
 const post=async(path,data)=>{const res=await fetch(api+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})
  assert.equal(res.status,200);return res.json()}
 const settings={action:'preferences',engine:'cloud',lines:3,showSource:true,song:'local',personal:{enabled:true},
   api:{url:'http://127.0.0.1:'+mock.address().port+'/v1',model:'fixture',key:'sound-test'}}
 child.stdin.write('data '+Buffer.from(JSON.stringify(settings)).toString('base64')+'\n')
 await until(s=>s.translation==='cloud')
 for(const mode of ['local','off']){
  const sessionId='testevents123'+mode
  await post('/capture/register',{sessionId,songMode:mode})
  await until(s=>s.asr==='ready' && s.active)
  for(let i=0;i<pcm.length;i+=16000){
    const response=await fetch(api+'/audio',{method:'POST',headers:{'x-jp-session':sessionId,'x-jp-sample-rate':'16000'},body:pcm.subarray(i,i+16000)})
    assert.equal(response.status,200);await response.body.cancel();await wait(100)
  }
  await wait(1000)
  const state=await (await fetch(api+'/state')).json()
  assert.equal(requests,0)
  assert.deepEqual(state.entries.map(e=>[e.source,e.translation]),[['（笑）','']])
  assert.equal(state.translation.history,0)
  assert.deepEqual(personal.rows,[]);assert.equal(personal.uses,0)
  const live=await (await fetch(api+'/lyrics/live')).json()
  assert.equal(live.latest.primary,'（笑）');assert.equal(live.latest.secondary,'')
  await post('/capture/stop',{sessionId})
  console.log('ASR → desktop → overlay: '+mode+', one laugh, 0 translation requests PASS')
 }
}finally{
 child.stdin.end('quit\n');await closed
 mock.closeAllConnections();mock.close()
}
