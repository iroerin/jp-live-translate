// Native VAD/ASR test using a supplied Japanese speech fixture at several
// levels. Never plays, logs or stores the speech or the transcript.
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import assert from 'node:assert/strict'
import { normalizeJapaneseSource } from '../captioning.js'
import { filterSound } from '../sound-events.js'

const wav=readFileSync(process.env.JP_TEST_WAV || 'tests/ja-sample.wav')
const pcm=wav.subarray(wav.indexOf(Buffer.from('data'))+8)
let sum=0
for(let i=0;i<pcm.length;i+=2) sum+=(pcm.readInt16LE(i)/32768)**2
const rms=Math.sqrt(sum/(pcm.length/2))
const quiet=target=>{
  const copy=Buffer.alloc(pcm.length)
  for(let i=0;i<pcm.length;i+=2)copy.writeInt16LE(Math.round(pcm.readInt16LE(i)*Math.min(1,target/rms)),i)
  return copy
}
const hiss=Buffer.alloc(5*32000)
let state=163
for(let i=0;i<hiss.length;i+=2){
  state=(Math.imul(1664525,state)+1013904223)>>>0
  hiss.writeInt16LE(Math.round((state/2**32-.5)*82),i)
}
const tap=Buffer.alloc(4*32000)
tap.writeInt16LE(700,32000)
const cases=[['normal',pcm],['quiet',quiet(.0025)],['very quiet',quiet(.0012)],
  ['faint',quiet(.00038)],['whisper',quiet(.00024)],['noise',hiss],['tap',tap],['silence',Buffer.alloc(128000)]]
const child=spawn(process.execPath,['--max-old-space-size=144','asr-worker.js'],{
  windowsHide:true,stdio:['pipe','pipe','inherit'],env:{...process.env,JP_ASR_PRELOAD:'0'}})
const send=obj=>child.stdin.write(JSON.stringify(obj)+'\n')
const guard=setTimeout(()=>child.kill(),50000)
const outcomes=[]
let rows=[],i=0
try {
  for await(const line of createInterface({input:child.stdout})){
    const result=JSON.parse(line)
    if(result.type==='segment'){
      const clean=filterSound(result.text,result)
      if(clean.kind==='speech')rows.push(normalizeJapaneseSource(clean.text))
    }
    if(result.type==='flushed'){
      const text=rows.join('').replace(/[、。！？, .]/g,'')
      outcomes.push(text)
      console.log(cases[i-1][0],rows.length,'final segments',text.length,'characters')
      rows=[]
    }
    if(!['ready','flushed'].includes(result.type))continue
    if(i===cases.length)break
    send({type:'reset'})
    send({type:'config',liveDrafts:false})
    send({type:'audio',pcm:Buffer.concat([Buffer.alloc(16000),cases[i++][1],Buffer.alloc(32000)]).toString('base64')})
    send({type:'flush'})
  }
} finally { clearTimeout(guard);child.stdin.end() }
assert.equal(outcomes.length,cases.length)
const normal=outcomes[0]
assert.ok(normal.length>=6)
for(const t of outcomes.slice(1,5)){
  let count=0
  for(let j=0;j<normal.length-1;j++)if(t.includes(normal.slice(j,j+2)))count++
  assert.ok(count>=(normal.length-1)*.55,'Quiet speech lost too many words')
}
assert.ok(outcomes.slice(5).every(t=>!t))
console.log('Native quiet speech, steady noise, click and digital silence PASS')
