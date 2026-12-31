// Non-verbal captions are filtered locally, before translation or learning.
// Use both the recognizer event and short-frame activity: SenseVoice may
// label an isolated tap or even digital silence as Speech.
const laughTag=/^(?:laughter|laugh|giggle|chuckle|笑い声|笑声|笑|爆笑)$/i
const noiseTag=/^(?:cough|coughing|sneeze|sneezing|breath|breathing|sniff|applause|clapping|noise|silence|nospeech|sigh|yawn|knock|click|咳|咳払い|くしゃみ|拍手|雑音|物音|ため息|息遣い|無音|ノイズ)$/i
// Require actual repeated laugh syllables. A trailing long vowel or a
// small kana in a sigh ("はぁ") is insufficient.
const laughter=/(?:[あアわワおオうウえエひヒんン][はハふフへヘほホ]{2,}|[はハふフへヘほホ]{3,}|(?:あは|アハ|うふ|ウフ|えへ|エヘ|くす|クス){2,}|w{3,}|哈{2,})/giu
const bare=text=>text.normalize('NFKC').replace(/[\s、。,.!?！？…〜~ーッっ「」【】『』()♪♫]+/gu,'')
const interjection=/^(?:はい|うん|ええ|え|あ|ああ|お|いや|そう|へえ|何|なに|いい|ううん|ん|まじ|マジ|ほんと|やだ|やば|ほら|待って|だめ|行け|すごい)$/u

// Apply to local analysis copies only. Track the loudest recent frame,
// lower gain immediately for a loud attack, release gradually between
// words. Keep silence, tiny background levels and isolated clicks quiet.
export class VoiceLevel {
  constructor(){this.reset()}
  reset(){this.level=0;this.run=0;this.gain=1}
  apply(frame) {
    let power=0,peak=0,crossings=0,prev=0
    for(const x of frame) {
      power+=x*x;peak=Math.max(peak,Math.abs(x))
      if(x*prev<0)crossings++
      prev=x
    }
    const rms=Math.sqrt(power/Math.max(1,frame.length))
    this.level=Math.max(rms,this.level*.94)
    this.run=rms>=.00032 && peak<rms*13 ? this.run+1 : 0
    // Unvoiced hiss or a steady broadband noise floor can masquerade
    // as vowels after a gain jump. Do not raise these frames.
    if(crossings>frame.length*.37 || this.level>=.029 || peak>.15 || rms<.00022 || this.run<2) {
      if(peak>.15 || this.level>=.029)this.gain=1
      return
    }
    const target=Math.max(1,Math.min(14,.030/this.level,.92/peak))
    this.gain=Math.min(target,this.gain+(target-this.gain)*.68)
    if(this.gain>1.01) for(let i=0;i<frame.length;i++)frame[i]*=this.gain
  }
}

// Probes and classification use complete short clips, so a single
// bounded gain preserves dynamics and avoids boosting quiet gaps.
export function liftSoftClip(samples) {
  let sum=0,peak=0,active=0
  for(const x of samples) {
    sum+=x*x
    peak=Math.max(peak,Math.abs(x))
    if(Math.abs(x)>.00045)active++
  }
  const rms=Math.sqrt(sum/Math.max(1,samples.length))
  if(rms<.00035 || rms>=.032 || peak<.001 || active<samples.length*.04)return rms
  const gain=Math.min(12,.032/rms,.93/peak)
  if(gain>1) for(let i=0;i<samples.length;i++)samples[i]*=gain
  return rms
}

export function soundShape(samples) {
  let peak=0,energy=0
  const bins=[]
  for(let i=0;i<samples.length;i+=160) {
    let sum=0
    const end=Math.min(i+160,samples.length)
    for(let j=i;j<end;j++) sum+=samples[j]*samples[j]
    const level=Math.sqrt(sum/(end-i))
    energy+=sum
    peak=Math.max(peak,level)
    bins.push(level)
  }
  let run=0,longest=0,active=0
  for(const v of bins) {
    if (v>Math.max(.00035,peak*.105)) {
      active+=10;run+=10;longest=Math.max(longest,run)
    } else run=0
  }
  return {rms:Math.sqrt(energy/Math.max(1,samples.length)),peak,active,longest}
}

export function filterSound(value, meta={}) {
  const tags=[String(meta.event||'').replace(/[<|>]/g,'')]
  let text=String(value||'').replace(/<\|([^|>]+)\|>/g,(_,tag)=>{tags.push(tag);return ''})
  text=text.replace(/[(（【\[]([^()（）【】\[\]]{1,18})[)）】\]]/gu,(all,tag)=>{
    tag=tag.trim()
    if(!laughTag.test(tag) && !noiseTag.test(tag)) return all
    tags.push(tag);return ' '
  }).trim()
  const laugh=tags.some(t=>laughTag.test(t))
  const noise=tags.some(t=>noiseTag.test(t))
  const shape=meta.shape
  if (shape && (shape.peak<.00055 || shape.active<=30 || (shape.longest<=20 && shape.active<140))) return {kind:'skip'}
  const raw=bare(text)
  const justLaugh=/^(?:[あわおうえひんアワオウエヒン]?[はハふフへヘほホ]{2,}|[ｗw]{2,}|哈{2,}|(?:あは|アハ|えへ|エヘ|うふ|ウフ|くす|クス){2,})$/iu
  if ((justLaugh.test(raw) && raw!=='はは') ||
      /^(?:笑い声|笑声|laughter|laughs?|giggle)$/iu.test(raw) || (laugh && (!raw || /^(?:はは|ハハ|ふ|フ|へ|ヘ|えへ|あは|アハ|うふ|ウフ|んんん)$/u.test(raw)))) return {kind:'laugh'}
  if (/^(?:はぁ+|ハァ+|ふぅ+|フゥ+|すぅ+|スゥ+)$/u.test(raw) && !/[?？]/u.test(text)) return {kind:'skip'}
  const mixedLaugh=raw!==raw.replace(laughter,'')
  text=text.replace(laughter,' ').replace(/^[ 、。,.!！…]+|[ ]+$/gu,'').trim()
  const words=bare(text)
  if (!words) return {kind:laugh?'laugh':'skip'}
  if (/^(?:げほげほ|ゴホゴホ|ごほごほ|ごほ|ゴホ|ゲホ|げほ|ハクション|くしゅん|ズズズ|咳払い|咳の音|物音|雑音|無音|クリック音|パチパチパチ|ノイズ音|[♪♫]+)$/u.test(words)) return {kind:'skip'}
  if (/^(?:[あぁァアえぇエェうぅウゥおぉオォんン]{6,}|[^\p{Letter}\p{Number}]+)$/u.test(words)) return {kind:'skip'}
  const shortReply=interjection.test(words)
  if (noise && /^(?:あ|え|お|ん|ああ|ええ)$/u.test(words)) return {kind:'skip'}
  if (noise && !shortReply && (words.length<=4 || (shape && shape.active<220))) return {kind:'skip'}
  if (shape && shape.longest<40 && shape.active<100 && !shortReply) return {kind:'skip'}
  if (shape && shape.active<180 && words.length>9) return {kind:'skip'}
  return {kind:'speech',text,learnable:!noise && !laugh && !mixedLaugh && !tags.some(t=>/^(?:Music|BGM|Singing|Chant)$/i.test(t))}
}

export class SoundEvents {
  constructor(){this.reset()}
  reset(){this.lastLaugh=-Infinity;this.lastVoice=-Infinity}
  process(value,meta={},now=Date.now()) {
    const item=filterSound(value,meta)
    if (meta.type==='draft') return item.kind==='speech'?item:{kind:'skip'}
    if (item.kind==='laugh') {
      const duplicate=now-this.lastLaugh<5200 && this.lastVoice<=this.lastLaugh
      this.lastLaugh=now
      if (duplicate) return {kind:'skip'}
    } else if (item.kind==='speech') this.lastVoice=now
    return item
  }
}
