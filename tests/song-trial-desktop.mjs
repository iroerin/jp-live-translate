// Drive the real desktop host and overlay endpoint with silence, a mock
// classifier and two invented notices. The test never opens an audio device.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {resolve} from 'node:path'
import {createInterface} from 'node:readline'
import {once} from 'node:events'
import {setTimeout as pause} from 'node:timers/promises'

const root=resolve(process.env.JP_APP_ROOT || '.')
const testHost=String.raw`
import {SongSession} from './song-session.js'
import {parseLrc} from './song-lines.js'
const row=(title,lrc)=>parseLrc({title,lrc})
const old=row('最初の案内','[00:01]今日は休業です\n[00:01]今天休息\n[00:07]次の窓口でお待ちください\n[00:07]请到下个窗口等候\n[00:46]本日は運休です\n[00:46]今天停运')
const next=row('新しい案内','[00:10]二番線の電車が到着します\n[00:10]二号站台列车进站\n[00:14]お足元にご注意ください\n[00:14]请注意脚下\n[00:18]出口は右側です\n[00:18]出口在右侧\n[00:56]ご利用ありがとうございました\n[00:56]感谢乘车')
SongSession.prototype.analyze=function(){
  this.updateTags({singing:.9,speech:.01,music:.95,rms:.05})
  this.readSong=undefined
  this.findWords=async()=>[]
  if(this.clock===8000)this.offer([old,next],{leaders:[{track:old,phrase:'台風のお知らせです'}]})
  if(this.clock===12000)this.transcript(next.lines[0].text,2)
  if(this.clock===16000)this.transcript(old.lines[1].text,1.5)
  if(this.clock===20000){
    const {key,text}=next.lines[1]
    this.transcript(text,2.3,{songEnd:20000,timing:{key,times:Array.from(key,(_,i)=>300+i*120)}})
  }
}
await import('./desktop/host.js')
`
const host=spawn(resolve(root,'runtime/node.exe'),['--input-type=module','--eval',testHost],{
  cwd:root,windowsHide:true,env:{...process.env,JP_TRANSLATE_TEST_OFFSCREEN:'1'},stdio:['pipe','pipe','inherit']})
const exited=once(host,'exit')
const stream=createInterface({input:host.stdout})
let last
stream.on('line',line=>last=JSON.parse(line))
const until=async predicate=>{
  for(let i=0;i<180;i++){if(last && predicate(last))return;await pause(50)}
  throw Error('Host update timed out')
}
try{
  await until(s=>s.ready)
  const api=last.base+'/api/jp-live-translate'
  const sessionId='desktopTrialFollow2026'
  const post=async(path,data)=>{
    const res=await fetch(api+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})
    assert.ok(res.ok)
    return res.json()
  }
  const live=async()=> (await (await fetch(api+'/lyrics/live')).json()).latest
  const step=async seconds=>{
    const res=await fetch(api+'/audio',{method:'POST',headers:{'x-jp-session':sessionId,'x-jp-sample-rate':'16000'},body:Buffer.alloc(32000*seconds)})
    assert.ok((await res.json()).ok)
  }
  await post('/lyrics/settings',{lines:2,showSource:true})
  await post('/capture/register',{sessionId,songMode:'netease-cover'})
  await until(s=>s.asr==='ready')
  await step(4);await step(4)
  await until(s=>s.synced && s.reviewSeconds===24 && s.text==='请到下个窗口等候')
  assert.equal((await live()).secondary,'次の窓口でお待ちください')
  await step(4)
  await until(s=>s.synced && !s.reviewSeconds && s.text==='二号站台列车进站')
  assert.equal((await live()).pairs.length,1)
  await step(4)
  await until(s=>s.text==='请注意脚下')
  const pairs=(await live()).pairs
  assert.deepEqual(pairs.map(p=>p.primary),['二号站台列车进站','请注意脚下'])
  assert.deepEqual(pairs.map(p=>p.secondary),['二番線の電車が到着します','お足元にご注意ください'])
  assert.match(last.stage,/校时中/)
  await step(4)
  await until(s=>s.synced && s.stage.includes('已对齐') && s.elapsed===16 && !s.adjustment)
  assert.deepEqual((await live()).pairs,pairs)
  await step(4)
  await until(s=>s.synced && s.text==='出口在右侧')
  assert.deepEqual((await live()).pairs.map(p=>p.primary),['请注意脚下','出口在右侧'])
  await post('/capture/stop',{sessionId})
  console.log('Desktop host and overlay: trial, title correction, automatic backward alignment, bilingual continuation PASS')
}finally{host.stdin.end('quit\n');await exited}
