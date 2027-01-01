// The OS only sees the application's existing mono PCM stream. No system
// caption window, microphone, speech service URL or user profile is needed.
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {existsSync} from 'node:fs'
import {fileURLToPath} from 'node:url'

const binary=fileURLToPath(new URL('./runtime/WindowsSpeech.exe',import.meta.url))
export const speechModes=['auto','windows','local']
export const speechMode=id=>speechModes.includes(id)?id:'auto'

// The recognizer receives one bounded utterance at a time while VAD is
// still collecting it. Only the end-of-utterance barrier waits for a result.
export class WindowsSpeech {
  async open(probe=false){
    if(process.platform!=='win32' || !existsSync(binary))return false
    const child=this.child=spawn(binary,probe?['--probe']:[],{windowsHide:true,stdio:['pipe','pipe','ignore']})
    const close=()=>this.close()
    child.on('error',close)
    child.on('close',close)
    child.stdin.on('error',close)
    child.stdout.on('error',close)
    const lines=createInterface({input:child.stdout,crlfDelay:Infinity})
    lines.on('error',close)
    lines.on('line',line=>{
      if(this.child!==child)return
      let value
      try{value=JSON.parse(line)}catch{return close()}
      if(value.type==='ready' && value.language==='ja-JP' && this.starting){
        this.id=value.recognizer
        this.available=true
        this.starting(true)
      }else if(value.type==='draft' && this.busy){
        if(typeof value.text==='string' && value.text.length<=180)this.draft?.(value.text)
      }else if(value.type==='final' && this.complete && typeof value.text==='string' && value.text.length<=180){
        this.complete({text:value.text.trim(),confidence:Number(value.confidence)||0,rejected:!!value.rejected,weak:!!value.weak})
      }else close()
    })
    return new Promise(resolve=>{
      const timer=setTimeout(close,2450)
      this.starting=ok=>{clearTimeout(timer);this.starting=null;resolve(ok)}
    })
  }
  write(line){
    if(!this.available)return
    try{
      if(!this.child.stdin.writable || this.child.stdin.writableLength>400000)return this.close()
      this.child.stdin.write(line+'\n')
    }catch{this.close()}
  }
  begin(draft){
    if(this.busy||!this.available)return this.close()
    this.busy=true
    this.draft=draft
    this.write(draft?'live':'final')
  }
  push(samples){
    if(!this.busy || !samples.length)return
    const pcm=Buffer.allocUnsafe(samples.length*2)
    for(let i=0;i<samples.length;i++)
      pcm.writeInt16LE(Math.max(-32768,Math.min(32767,Math.round(samples[i]*32768))),i*2)
    this.write(pcm.toString('base64'))
  }
  finish(){
    if(!this.busy)return null
    this.draft=null
    return new Promise(resolve=>{
      const timer=setTimeout(()=>this.close(),1750)
      this.complete=result=>{
        clearTimeout(timer)
        this.busy=false;this.complete=null
        resolve(result)
      }
      this.write('.')
    })
  }
  close(){
    this.available=this.busy=false
    this.starting?.(false)
    this.complete?.(null)
    this.draft=null
    const child=this.child
    this.child=null
    if(child){
      try{child.stdin.end()}catch{}
      if(child.exitCode===null)try{child.kill()}catch{}
    }
  }
}

export async function probeWindowsSpeech(){
  const client=new WindowsSpeech()
  try{return await client.open(true)}catch{return false}finally{client.close()}
}

// Classic Windows dictation scores can be low on casual Japanese, music
// and competing voices. A second opinion must precede the single final.
export function needsReview(result,mode,partial=''){
  if(!result)return true
  if(mode==='windows')return false
  // A preview already exists in live mode. Compare only complete runs of
  // digits with a unit, or a substantial prefix of a borderline result.
  // No additional speech pass is needed to make this comparison.
  if(partial && result.confidence<.65){
    const letters=s=>s.normalize('NFKC').replace(/[\s\p{P}]/gu,'')
    const early=letters(partial),final=letters(result.text||'')
    const amount=s=>s.match(/[0-9]+(?:円|年|人|回|分|秒|時|個|日)/u)?.[0]
    if(amount(early)&&amount(final)&&amount(early)!==amount(final))return true
    if(early.length>=9&&final.length>=7&&result.confidence<.56){
      let shared=0
      for(let i=0;i<early.length-1;i++)if(final.includes(early.slice(i,i+2)))shared++
      if(shared<2)return true
    }
  }
  // These are recognizer scores, not calibrated probabilities. Even clear
  // spoken greetings from the Japanese desktop engine score around 0.5.
  return !result.text || result.rejected || result.weak || result.confidence<.45 ||
    (result.text.length<3 && result.confidence<.49) || !/[ぁ-ヿ一-龯]/u.test(result.text) ||
    (result.text.length<=6 && /[一-龯][はにをのがとで]$/u.test(result.text))
}
