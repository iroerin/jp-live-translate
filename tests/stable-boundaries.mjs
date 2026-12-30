import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import assert from 'node:assert/strict'
import { normalizeJapaneseSource } from '../captioning.js'
const wav = readFileSync(process.env.JP_TEST_WAV || 'tests/ja-sample.wav')
const pcm = wav.subarray(wav.indexOf(Buffer.from('data')) + 8)
const child = spawn(process.execPath,['--max-old-space-size=128','asr-worker.js'],
  { windowsHide:true,stdio:['pipe','pipe','inherit'],env:{...process.env,JP_ASR_PRELOAD:'0'} })
const send = obj => child.stdin.write(JSON.stringify(obj)+'\n')
// Shift one short spoken sample across eight frame boundaries. Use the
// first pass as a baseline so this test needs no private transcript.
let rows=[], shift=0, bad=0, reference='', count=0
function edits(a,b) {
  let row=Array.from({length:b.length+1},(_,i)=>i)
  for(let i=1;i<=a.length;i++) {
    const next=[i]
    for(let j=1;j<=b.length;j++) next[j]=Math.min(
      row[j]+1,next[j-1]+1,row[j-1]+Number(a[i-1]!==b[j-1]))
    row=next
  }
  return row[b.length]
}
const guard=setTimeout(()=>child.kill(),45000)
try {
  for await (const line of createInterface({input:child.stdout})) {
    const m=JSON.parse(line)
    assert.notEqual(m.type,'draft')
    if (m.type==='segment') rows.push(normalizeJapaneseSource(m.text.replace(/<\|[^|>]*\|>/g,'')))
    if (m.type==='ready'||m.type==='flushed'&&rows.length) {
      if (shift>0) {
        const value=rows.join('').replace(/[、。！？, .]/g,'')
        if (!reference) { reference=value; count=rows.length }
        if (!value || edits(reference,value)>Math.max(2,reference.length*.08) ||
            Math.abs(count-rows.length)>1 || rows.some((row,i)=>i && row===rows[i-1])) bad++
      }
      rows=[]
      if (shift>31) break
      send({type:'reset'});send({type:'config',liveDrafts:false})
      send({type:'audio',pcm:Buffer.concat([Buffer.alloc((416+shift)*32),pcm,Buffer.alloc(32000)]).toString('base64')})
      send({type:'flush'})
      shift+=4
    }
  }
  assert.equal(shift,32)
  assert.equal(bad,0)
  console.log('Stable captions at eight different audio frame offsets PASS')
} finally { clearTimeout(guard); child.stdin.end() }
