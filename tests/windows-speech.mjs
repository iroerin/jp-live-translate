// Exercise real Windows dictation with an existing 16 kHz PCM speech sample.
// Nothing is played, recorded, sent to the internet or logged as text.
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {spawn} from 'node:child_process'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {readFileSync,existsSync} from 'node:fs'
import {setTimeout as wait} from 'node:timers/promises'
import {createInterface} from 'node:readline'
const root=resolve(process.env.JP_APP_ROOT||'.')
const {WindowsSpeech,needsReview,probeWindowsSpeech,speechMode}=await import(pathToFileURL(resolve(root,'windows-speech.js')))
const strong={text:'おはようございます',confidence:.49}
assert.equal(speechMode('unknown'),'auto')
assert.equal(needsReview(strong,'auto'),false)
for(const diff of [{confidence:.31},{text:''},{weak:true},{rejected:true},{text:'12345'}])
  assert.ok(needsReview({...strong,...diff},'auto'))
assert.ok(!needsReview({...strong,confidence:.31},'windows') && needsReview(null,'windows'))
console.log('Windows priority, confidence checks and direct mode PASS')
const sample=process.env.JP_TEST_WAV||'tests/ja-sample.wav'
const supported=await probeWindowsSpeech()
if(process.argv.includes('--require-windows'))assert.ok(supported,'Install Japanese Windows dictation first')
if(process.argv.includes('--require-fallback'))assert.ok(!supported)
if(process.platform!=='win32' || !existsSync(sample) || !existsSync(resolve(root,'runtime/node.exe'))){
  console.log('Native checks skipped, supply a Windows build and JP_TEST_WAV')
  process.exit(0)
}
const wav=readFileSync(sample)
assert.equal(wav.readUInt32LE(24),16000)
assert.equal(wav.readUInt16LE(22),1)
const pos=wav.indexOf('data')
const pcm=Buffer.concat([wav.subarray(pos+8,pos+8+wav.readUInt32LE(pos+4)),Buffer.alloc(32000)])
if(supported){
  const client=new WindowsSpeech()
  try{
    assert.ok(await client.open())
    const samples=new Float32Array(Math.min(pcm.length/2,7*16000))
    for(let i=0;i<samples.length;i++)samples[i]=pcm.readInt16LE(i*2)/32768
    for(let j=0;j<2;j++){
      client.begin()
      for(let i=0;i<samples.length;i+=1856)client.push(samples.subarray(i,i+1856))
      const result=await client.finish()
      assert.ok(result?.text && Number.isFinite(result.confidence))
    }
    client.begin()
    client.push(samples.subarray(0,12000))
    const close=once(client.child,'close')
    client.child.kill()
    await close
    assert.ok(!client.available && !await client.finish())
  }finally{client.close()}
  console.log('Japanese desktop dictation, repeated streams and interrupted helper PASS')
}
const noPack=process.argv.includes('--no-speech-pack')
const child=spawn(resolve(root,'runtime/node.exe'),['desktop/host.js'],{cwd:root,windowsHide:true,stdio:['pipe','pipe','inherit'],
  env:{...process.env,JP_TRANSLATE_TEST_OFFSCREEN:'1',JP_TRANSLATE_CAPTION_MODE:'final',JP_ASR_MODE:'auto',
    JP_TRANSLATE_MODEL_DIR:resolve(root,'models/sensevoice-onnx'),JP_TRANSLATE_VAD_MODEL:resolve(root,'models/silero/silero_vad.onnx')}})
const closed=once(child,'exit')
let last
createInterface({input:child.stdout}).on('line',line=>last=JSON.parse(line))
const until=async fn=>{
  for(let i=0;i<180;i++){if(last && await fn(last))return;await wait(60)}
  throw Error('Timed out '+last?.asr+' '+last?.speechMode+' '+last?.speechBackend)
}
const send=line=>child.stdin.write(line+'\n')
try{
  await until(s=>s.ready)
  assert.equal(last.windowsReady,supported)
  assert.equal(last.localSpeech,!noPack)
  assert.ok(!last.active && !last.native)
  const api=last.base+'/api/jp-live-translate'
  const state=async()=>await (await fetch(api+'/state')).json()
  const post=async(path,obj)=>{
    const response=await fetch(api+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(obj)})
    assert.ok(response.ok)
    await response.body.cancel()
  }
  send('data '+Buffer.from(JSON.stringify({action:'preferences',engine:'source',song:'local',lines:2,showSource:true})).toString('base64'))
  await until(s=>s.receivedPreferences && s.speechMode==='auto' && s.translation==='source')
  for(const mode of ['auto',...(supported?['windows']:[]),...(noPack?[]:['local'])]){
    send('speech '+mode)
    await until(s=>s.speechMode===mode)
    const sessionId='windowsspeech_test_'+mode
    await post('/capture/register',{sessionId,songMode:noPack?'local':'off'})
    await until(s=>s.asr==='ready' && s.active)
    const backend=supported && mode!=='local'?'windows':'local'
    assert.equal(last.speechBackend,backend)
    assert.equal(last.song,'off')
    assert.ok(!last.native && !last.overlay)
    send('speech '+(mode==='local'?'windows':'local'))
    for(let i=0;i<pcm.length;i+=9600){
      const response=await fetch(api+'/audio',{method:'POST',headers:{'x-jp-session':sessionId,'x-jp-sample-rate':'16000'},body:pcm.subarray(i,i+9600)})
      assert.ok(response.ok)
      await response.body.cancel()
      await until(async()=>{const s=await state();return s.asr.backlogMs<1150})
    }
    await until(async()=>{const s=await state();return s.entries.length && !s.asr.backlogMs && s.asr.lastSource})
    // Final-only display intentionally holds adjacent lines for up to 1.15 s.
    await wait(1550)
    const s=await state()
    assert.equal(s.asr.mode,mode)
    assert.equal(s.asr.droppedMs,0)
    assert.equal(s.asr.restarts,0)
    if(mode==='windows' || noPack)assert.equal(s.asr.lastSource,'windows')
    if(backend==='local')assert.equal(s.asr.lastSource,'sensevoice')
    assert.ok(s.entries.every(e=>!e.draft && e.source))
    assert.equal(new Set(s.entries.map(e=>e.id)).size,s.entries.length)
    assert.equal(new Set(s.entries.map(e=>e.source)).size,s.entries.length)
    const saved=s.entries.map(e=>[e.id,e.source])
    await post('/capture/stop',{sessionId})
    await wait(350)
    assert.ok(JSON.stringify(saved)===JSON.stringify((await state()).entries.map(e=>[e.id,e.source])))
    console.log(mode,backend,s.entries.length,'stable final(s), no audio loss and no in-session switch PASS')
  }
}finally{
  send('quit')
  const timeout=setTimeout(()=>child.kill(),5000)
  await closed
  clearTimeout(timeout)
}
