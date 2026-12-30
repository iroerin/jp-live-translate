// Explicit local hardware QA. Run only on a quiet device with --play-sample.
// The only durable log is timing and process statistics. No audio is saved.
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'
const root = resolve(process.env.JP_APP_ROOT || '.')
const wav = resolve(process.env.JP_TEST_WAV || 'tests/ja-sample.wav')
const sample = readFileSync(wav)
const i = sample.indexOf(Buffer.from('data'))
const duration = Math.round(1000 * sample.readUInt32LE(i+4)/sample.readUInt32LE(28))
assert.ok(process.argv.includes('--play-sample') && i > 0 && duration < 25000)
const probe=execFileSync(resolve(root,'runtime/wasapi/SystemAudio.exe'),['--probe'],{encoding:'utf8',windowsHide:true})
if (!probe.includes('Active=False Muted=False')) throw Error('Playback endpoint busy or muted, test cancelled')
const host = spawn(resolve(root,'runtime/node.exe'), ['--max-old-space-size=160','desktop/host.js'], {
  cwd:root,env:{...process.env,JP_TRANSLATE_TEST_OFFSCREEN:'1'},windowsHide:true,stdio:['pipe','pipe','inherit']
})
const closed = once(host,'exit')
const send = cmd => host.stdin.write(cmd+'\n')
let s, phase, t, first, final, previous, peak=0
const lines = createInterface({input:host.stdout})
lines.on('line',line=>{
  s=JSON.parse(line)
  const current=[s.asr,s.light,s.inputReady,s.overlay,s.singing].join(' ')
  if(phase!==current) console.log('State',current,s.error||s.notice)
  phase=current
  if(t && s.text && s.sub && !s.draft && previous!==s.text) {
    first ||= Date.now()-t
    final=Date.now()-t
    console.log('New committed caption (ms)',final,'translation (ms)',s.lastMs,'length',s.text.length)
    previous=s.text
  }
})
async function wait(f,ms=12000) {
  const end=Date.now()+ms
  while(Date.now()<end) { if(s && f())return;await delay(80) }
  throw Error('Timed out '+phase+' '+s?.error+' '+s?.notice)
}
const summary = () => {
  const ps = '$p=Get-CimInstance Win32_Process; $ids=@('+host.pid+');for($i=0;$i -lt 2;$i++){$ids+=@($p|Where-Object {$_.ParentProcessId -in $ids}|ForEach-Object {$_.ProcessId})}; $p|Where-Object {$_.ProcessId -in $ids}|ForEach-Object {[PSCustomObject]@{id=$_.ProcessId;app=$_.Name;ws=[int]($_.WorkingSetSize/1MB);commit=[int]($_.PrivatePageCount/1MB)}}|ConvertTo-Json -Compress'
  const data=[JSON.parse(execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',ps],{windowsHide:true, encoding:'utf8'}))].flat()
  peak=Math.max(peak,data.reduce((sum,r)=>sum+r.commit,0))
  console.log('Engine memory (MiB)',JSON.stringify(data))
}
try {
  await wait(()=>s.ready)
  assert.equal(s.asr,'idle')
  assert.equal(s.translation,'compact')
  assert.equal(s.local,'idle')
  assert.equal(s.light,'idle')
  assert.equal(s.mode,'final')
  assert.equal(s.deviceMode,'system')
  assert.equal(s.song,'local')
  send('capture')
  await wait(()=>s.inputReady && s.overlay && s.light==='ready' && s.asr==='ready')
  const uri=s.base+'/api/jp-live-translate'
  const ids=new Map()
  let changed=false
  const watch=setInterval(async ()=>{
    try {
      const snap=await (await fetch(uri+'/state')).json()
      for (const e of snap.entries) {
        const text = [e.source,e.translation,e.status].join('|')
        if(e.draft || e.status==='translating' || ids.has(e.id) && ids.get(e.id)!==text) changed=true
        ids.set(e.id,text)
      }
    }catch{}
  },95)
  try {
    const player=spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command',
      '$w=New-Object System.Media.SoundPlayer($env:JP_TEST_WAV);$w.Load();[Console]::Out.WriteLine("start");$w.PlaySync()'],
      {windowsHide:true,env:{...process.env,JP_TEST_WAV:wav},stdio:['ignore','pipe','inherit']})
    player.stdout.once('data',()=>{t=Date.now()})
    const [code]=await once(player,'exit')
    assert.equal(code,0)
    await delay(1550)
    summary()
    const snap=await (await fetch(uri+'/state')).json()
    assert.ok(snap.entries.length && snap.entries.every(e=>e.engine==='compact' && !e.draft && e.translation))
    assert.equal(changed,false)
    assert.ok(!snap.song.singing)
    assert.equal(snap.asr.droppedMs,0)
    console.log('Duration',duration,'first',first,'last',final,'after sample',final-duration,'estimated total commit',peak,'entries',ids.size)
  } finally { clearInterval(watch) }
  send('capture')
  await wait(()=>!s.active && !s.overlay && s.asr==='idle' && s.light==='idle')
  summary()
  console.log('WASAPI, stable captions, overlay, model release PASS')
}finally{
  host.stdin.end('quit\n')
  await closed
}
