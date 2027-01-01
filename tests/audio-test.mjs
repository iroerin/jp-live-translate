// Native render-device enumeration, argument validation, and browser fallback.
import assert from 'node:assert/strict'
import { execFile as run, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { listAudioDevices } from '../desktop/system-audio.js'
import { chromePath } from '../index.js'
const execFile=promisify(run)
const exe=fileURLToPath(new URL('../runtime/wasapi/SystemAudio.exe',import.meta.url))
// Decode strictly as UTF-8: the native helper must not emit names in the
// console code page (which produced mojibake for Chinese devices).
const deviceBytes=execFileSync(exe,['--list-devices'],{windowsHide:true})
const raw=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(deviceBytes))
assert.ok(Array.isArray(raw))
for(const row of raw) {
  assert.deepEqual(Object.keys(row).sort(),['id','isDefault','name'])
  assert.equal(typeof row.id,'string');assert.ok(row.id.length>0)
  assert.equal(typeof row.name,'string');assert.ok(row.name.length>0)
  assert.ok(!row.name.includes('\uFFFD'))
  assert.equal(typeof row.isDefault,'boolean')
}
assert.ok(raw.filter(row=>row.isDefault).length<=1)
const list=await listAudioDevices()
assert.deepEqual(list,raw)
assert.equal(list.filter(row=>row.isDefault).length,raw.filter(row=>row.isDefault).length)
for(const bad of [['--device'],['--list-devices','--probe'],['--capture-ms','--probe'],['--unknown']]) {
  await assert.rejects(execFile(exe,bad,{windowsHide:true}),error=>error.code===2)
}
await assert.rejects(execFile(exe,['--device','{0.0.0.00000000}.{00000000-0000-0000-0000-000000000000}','--probe'],{windowsHide:true}),error=>error.code===1)

const root=await mkdtemp(join(tmpdir(),'jp-browser-test-'))
const saved={PROGRAMFILES:process.env.PROGRAMFILES,'PROGRAMFILES(X86)':process.env['PROGRAMFILES(X86)'],LOCALAPPDATA:process.env.LOCALAPPDATA,JP_TRANSLATE_CHROME:process.env.JP_TRANSLATE_CHROME}
try {
  const pf=join(root,'pf'),pf86=join(root,'pf86'),local=join(root,'local')
  const edge=join(pf86,'Microsoft','Edge','Application','msedge.exe')
  await mkdir(join(pf86,'Microsoft','Edge','Application'),{recursive:true})
  await writeFile(edge,'fixture')
  delete process.env.JP_TRANSLATE_CHROME
  process.env.PROGRAMFILES=pf
  process.env['PROGRAMFILES(X86)']=pf86
  process.env.LOCALAPPDATA=local
  assert.equal(chromePath(),edge)
  const chrome=join(pf,'Google','Chrome','Application','chrome.exe')
  await mkdir(join(pf,'Google','Chrome','Application'),{recursive:true})
  await writeFile(chrome,'fixture')
  assert.equal(chromePath(),chrome)
  console.log('AUDIO devices JSON, selected-device errors and Chrome/Edge fallback PASS')
} finally {
  for(const [key,value] of Object.entries(saved)) {
    if(value===undefined)delete process.env[key];else process.env[key]=value
  }
  await rm(root,{recursive:true,force:true})
}
