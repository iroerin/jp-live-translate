// Live covers rarely have the studio fingerprint. Keep search queries short
// and score their timed candidates on this machine, not at a second provider.
import { soundText } from './song-lines.js'

const kana = /[ぁ-んァ-ヶ]/
const privateOrChat = /[@＠\d０-９]|https?|www|パスワード|コード|電話|住所|番号|メール|口座|暗証|アカウント|コメント|スパチャ|配信|登録|チャンネル|次の曲|ありがとうござい|よろしくお願い|おはようござい|お疲れ様|こんにちは|こんばんは|ご視聴|聞こえま|歌いま[すし]|歌ってみ|待ってくださ|拍手|チャット/i

function fragments(text) {
  const clean = String(text || '').normalize('NFKC').slice(0, 100)
  if (privateOrChat.test(clean)) return []
  return clean.split(/[、。，,！？!?.…\n]+/u)
    .map(part => part.replace(/[\s「」『』♪♫]+/g, ''))
    .filter(part => /^[ぁ-んァ-ヶー一-龯々]{7,50}$/u.test(part) && kana.test(part))
    .filter(part => new Set(soundText(part)).size >= 5)
}

// Never use more than two fresh utterances. A search fragment is at most
// 18 characters, even when ASR has merged several musical phrases.
export function searchPhrases(heard, now, since, recent = []) {
  const out = []
  for (const sample of heard.slice(-4).reverse()) {
    if (sample.at < since || sample.at > now || now - sample.at > 24000) continue
    const parts = fragments(sample.text).sort((a,b)=>b.length-a.length)
    for (let part of parts) {
      if (part.length > 18) {
        const start = Math.floor((part.length-16)/2)
        part = part.slice(start, start+16)
      }
      const key = soundText(part)
      if (!kana.test(part) || recent.includes(key) || out.some(s=>soundText(s) === key)) continue
      out.push(part)
      break
    }
    if (out.length === 2) break
  }
  return out
}

function similarity(heard, ref) {
  const smaller = Math.min(heard.length,ref.length)
  if (smaller < 6) return 0
  if (heard === ref) return 1
  if (smaller >= 7 && (heard.includes(ref) || ref.includes(heard))) return .94
  if (Math.max(heard.length,ref.length) > smaller*1.65) return 0
  const grams = new Map()
  for (let i=1;i<heard.length;i++) {
    const pair=heard.slice(i-1,i+1)
    grams.set(pair,(grams.get(pair)||0)+1)
  }
  let matches=0
  for (let i=1;i<ref.length;i++) {
    const pair=ref.slice(i-1,i+1)
    const count=grams.get(pair)||0
    if (count) { matches++; grams.set(pair,count-1) }
  }
  return 2*matches/(heard.length+ref.length-2)
}

// Match the same reference in chronological order. A repetition of a short
// phrase, or two rival titles with identical evidence, must not start playback.
export function verifyCover(tracks, heard, now) {
  const samples = heard.slice(-4)
    .filter(s => s.at<=now && now-s.at<=26000)
    .map(s => ({...s, key:soundText(s.text).slice(0,64)}))
    .filter(s => s.key.length>=6 && kana.test(s.key) && new Set(s.key).size>=5)
  if (!samples.length) return null
  const ranked = []
  for (const track of tracks.slice(0,4)) {
    let best = null
    const previous = []
    for (const s of samples) {
      const found = []
      for (let i=0; i<track.lines.length; i++) {
        const line=track.lines[i]
        let ref=line.key
        let score=similarity(s.key,ref)
        // An uninterrupted vocal phrase may span two timestamped lines.
        const next=track.lines[i+1]
        if (next && next.at-line.at<7000 && s.key.length>=ref.length+3) {
          const both=ref+next.key
          const joined=similarity(s.key,both)
          if (joined > score) {score=joined;ref=both}
        }
        if (score < .65) continue
        const common=Math.min(s.key.length,ref.length)
        const start=s.at-line.at-Math.min(6000,s.duration || 2000)
        const anchor={sample:s,line,start,score}
        found.push(anchor)
        const prior=previous.find(p=>p.sample.key!==s.key && p.line.key!==line.key &&
          p.line.at<line.at && p.sample.at<s.at && Math.abs(p.start-start)<=5800 && (score+p.score)/2>=.77)
        if (!prior && (common<11 || score<.9 || new Set(s.key).size<7)) continue
        const rank=prior ? 1+(score+prior.score)/2 : score
        if (!best || rank>best.rank || (rank===best.rank && s.at>best.at))
          best={track,start,rank,at:s.at}
      }
      previous.push(...found.sort((a,b)=>b.score-a.score).slice(0,10))
    }
    if (best && now-best.at<14000 && now-best.start<=track.lines.at(-1).at+7200) ranked.push(best)
  }
  ranked.sort((a,b)=>b.rank-a.rank)
  const best=ranked[0]
  if (!best || ranked.some(r=>soundText(r.track.title)!==soundText(best.track.title) && best.rank-r.rank<.055)) return null
  return best
}
