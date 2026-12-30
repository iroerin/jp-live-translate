// Replay only the supplied speech sample. Kill only the decoder created here.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { Recognition } from '../recognition.js'

const wav = readFileSync(process.env.JP_TEST_WAV || new URL('./ja-sample.wav',import.meta.url))
const at = wav.indexOf(Buffer.from('data'))
assert.ok(at > 0 && wav.readUInt32LE(28) === 32000)
const pcm = Buffer.concat([wav.subarray(at+8, at+8+wav.readUInt32LE(at+4)), Buffer.alloc(32000)])
const rounds = Number(process.argv[2] || 30)
let finals=0, drafts=0, peak=0
const worker = new Recognition({
  live:()=>false, onGap(){}, onChange(){},
  onResult(m) {
    if (m.type === 'draft') drafts++
    if (m.type === 'segment') finals++
  }
})
const monitor = setInterval(() => {
  worker.tick(Date.now())
  peak = Math.max(peak, Math.round((worker.rss || 0)/1048576))
}, 800)
async function wait(check, label) {
  const end = Date.now()+20000
  while (!check()) {
    if (Date.now()>end) throw Error(label)
    await delay(4)
  }
}
try {
  worker.start()
  await wait(()=>worker.phase==='ready','Startup timeout')
  const failed = worker.child
  failed.kill()
  await wait(()=>worker.restarts===1 && worker.child!==failed && worker.phase==='ready','Restart timeout')
  const silence=Buffer.alloc(4096)
  for(let i=0;i<500;i++) worker.feed(silence)
  assert.ok(worker.dropped>0 && worker.bytes<=96000 && worker.audio.length<=96)
  worker.reset()
  const initialLoss = worker.dropped
  for(let n=1;n<=rounds;n++) {
    const before=finals
    for(let i=0;i<pcm.length;i+=16000) {
      await wait(()=>worker.bytes<=32000,'Backlog stalled')
      worker.feed(pcm.subarray(i,i+16000))
    }
    await wait(()=>!worker.inFlight && !worker.bytes && finals>before,'No final captions')
    if(n%15===0) console.log({rounds:n,finals,peakMiB:peak})
  }
  assert.equal(worker.restarts,1)
  assert.equal(worker.dropped,initialLoss)
  assert.equal(drafts,0)
  console.log('Restart, bounded backlog, stable captions PASS', {rounds,finals,peakMiB:peak})
} finally {
  clearInterval(monitor)
  worker.stop()
}
