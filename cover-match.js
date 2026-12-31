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
  if (heard === ref) return 1
  if (smaller < 6) return 0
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
  const dice=2*matches/(heard.length+ref.length-2)
  if (dice<.27 || dice>.89 || smaller<7 || heard.length>64 || ref.length>64) return dice
  // A single wrong kana destroys two bigrams. Compare short near-matches
  // by edit distance as well, without allocating a full distance matrix.
  const row=Uint8Array.from({length:ref.length+1},(_,i)=>i)
  for (let i=1;i<=heard.length;i++) {
    let diagonal=row[0]
    row[0]=i
    for (let j=1;j<=ref.length;j++) {
      const old=row[j]
      row[j]=Math.min(row[j]+1,row[j-1]+1,diagonal+Number(heard[i-1]!==ref[j-1]))
      diagonal=old
    }
  }
  return Math.max(dice,1-row[ref.length]/Math.max(heard.length,ref.length))
}

// A repeated line with a single ASR correction is still one observation.
export function independentPhrases(a,b) {
  return !a.includes(b) && !b.includes(a) && similarity(a,b)<.72
}

// Only run against the selected LRC. Tokens may span several lines, or a
// window may begin halfway through a line. Locate the *start* of a cue,
// never equate an arbitrary substring with the start of the whole clip.
export function cueAnchors(track,sample) {
  const {timing,at,duration}=sample
  const exactTime=timing?.key && timing.key.length===timing.times?.length
  const text=exactTime ? timing.key : soundText(sample.text)
  const out=[]
  if (text.length<4) return out
  for (let index=0;index<track.lines.length;index++) {
    const {key,at:stamp}=track.lines[index]
    if (key.length<4 || new Set(key).size<4) continue
    // A single ASR substitution is common. Allow a close reading if we
    // can locate the first characters or match the whole utterance.
    let offset=exactTime ? text.indexOf(key) : text.startsWith(key) ? 0 : -1
    let score=1, length=key.length
    if (offset<0 && key.length>=7) {
      offset=exactTime ? text.indexOf(key.slice(0,3)) : 0
      if (offset<0 && Math.abs(key.length-text.length)<=1) offset=0
      if (offset<0) continue
      const piece=text.slice(offset,offset+key.length)
      length=piece.length
      if (length<7 || (length<10 && length<key.length*.75)) continue
      score=similarity(piece,key)
      if (score<.76 || (length<key.length-1 && !key.startsWith(piece))) continue
    }
    if (offset<0) continue
    const ms=exactTime ? timing.times[offset] : 0
    if (!Number.isFinite(ms) || ms<0 || ms>=duration) continue
    const onset=at-duration+ms
    const timed=!!exactTime && ms>=60 && timing.times[offset+length-1]-ms>=300
    out.push({index,onset,start:onset-stamp,score,timed,length,key})
  }
  // Bound work for extremely repetitive or malformed LRC files. Never
  // truncate competing repetitions into a seemingly unique match.
  return out.length<=24 ? out : []
}

// One fresh line plus a compatible neighbour can disambiguate a refrain.
// A single very clear timestamp is usable for a small offset only. Do not
// favour the old estimate when two different sections fit equally well.
export function alignedStart(track,anchors,lockedAt,now,base,estimated) {
  const picks=[]
  for (const b of anchors) {
    if (b.onset<lockedAt || b.onset>now || now-b.onset>12000) continue
    if (b.timed && b.length>=8 && b.score>=.93 && new Set(b.key).size>=6 &&
        !anchors.some(a=>a.index!==b.index && Math.abs(a.onset-b.onset)<500 && a.score>=b.score-.09)) {
      picks.push({start:b.start,rank:b.score,single:true})
    }
    const preceding=new Set()
    let pair
    for (const a of anchors) {
      if (a.index>=b.index || b.onset-a.onset<650 || b.onset-a.onset>14000) continue
      const delta=Math.abs(a.start-b.start)
      if (delta>1250 || a.score+b.score<1.64 || !independentPhrases(a.key,b.key)) continue
      const start=a.timed===b.timed ? (a.start+b.start)/2 : a.timed ? a.start : b.start
      const rank=a.score+b.score+.08*(Number(a.timed)+Number(b.timed))-delta/6000
      preceding.add(a.key)
      if (!pair || pair.rank<rank) pair={start,rank}
    }
    if (pair) picks.push({...pair,rank:pair.rank+.28*Math.min(2,preceding.size-1)})
  }
  picks.sort((a,b)=>b.rank-a.rank)
  const best=picks[0]
  if (!best || now-best.start>=track.durationMs-300 || now-best.start<0) return null
  if (picks.some(p=>best.rank-p.rank<.13 && Math.abs(best.start-p.start)>1800)) return null
  if (best.single && (Math.abs(base-best.start)>(estimated?12000:6000) ||
      (now-lockedAt<6000 && !estimated))) return null
  return Math.round(best.start)
}

// Dense vocals can split one ASR observation across several short cues,
// or split a single line into several observations. Combine only adjacent
// material locally. Joined text never enters the network search path.
export function verifyBursts(tracks,heard,now,expected=null,titleKey=soundText) {
  const samples=heard.slice(-8).filter(s=>s.at<=now && now-s.at<15000)
  if (!samples.length || !tracks.length) return null
  const phrases=[]
  for(let end=samples.length-1;end>=0;end--) {
    const at=samples[end].at
    if(now-at>9500)break
    let text=''
    for(let j=end;j>=Math.max(0,end-3);j--){
      const s=samples[j]
      if (j<end && (at-s.at>5800 || samples[j+1].at-s.at<350 ||
          samples[j+1].at-s.at>(samples[j+1].duration||1600)+1300)) break
      const piece=soundText(s.text)
      if(!piece || (text && (text.startsWith(piece)||piece.endsWith(text))))break
      text=piece+text
      if(text.length>48)break
      if(text.length>=9 && new Set(text).size>=6)
        phrases.push({text,at,span:Math.min(6800,at-s.at+(s.duration||1700)),pieces:end-j+1})
    }
    if(phrases.length>=6)break
  }
  if(!phrases.length)return null
  const picks=[]
  for(const track of tracks.slice(0,5)){
    const lines=track.lines
    for(let i=0;i<lines.length;i++){
      let key=''
      const first=lines[i].at
      for(let j=i;j<Math.min(i+4,lines.length);j++){
        if(lines[j].at-first>5800 || (j>i && lines[j].at-lines[j-1].at>3100))break
        key+=lines[j].key
        if(key.length>53)break
        if(key.length<9 || new Set(key).size<6)continue
        const end=lines[j+1]?.at??(lines[j].at+4500)
        for(const s of phrases){
          const n=Math.min(s.text.length,key.length)
          if(Math.abs(key.length-s.text.length)>Math.min(6,n*.32))continue
          const score=similarity(s.text,key)
          if(score<(n>=14 ? .80 : n>=11 ? .87 : .94))continue
          const lag=Math.max(350,Math.min(s.span,end-first-120))
          const start=s.at-first-lag
          if(now-start>=track.durationMs)continue
          const proximity=Number.isFinite(expected)?Math.min(Math.abs(expected-start),30000):0
          const rank=score+Math.min(.09,n/240)-(now-s.at)/35000-Math.min(.05,proximity/500000)
          picks.push({track,start,index:i,rank,score,at:s.at,span:s.span,joined:j>i||s.pieces>1})
        }
      }
    }
  }
  picks.sort((a,b)=>b.rank-a.rank)
  const best=picks[0]
  if(!best)return null
  for(const other of picks.slice(1)){
    if(best.rank-other.rank>.065)break
    if(titleKey(other.track.title)!==titleKey(best.track.title))return null
    if(Math.abs(other.start-best.start)>7000 && (!Number.isFinite(expected) ||
        Math.abs(expected-best.start)+3000>=Math.abs(expected-other.start)))return null
  }
  return best
}

// Match the same reference in chronological order. A repetition of a short
// phrase, or two rival titles with identical evidence, must not start playback.
export function verifyCover(tracks, heard, now, {
  trusted=false, automatic=false, expected=null, pickRepeat=false, allowNear=false, titleKey=soundText,
}={}) {
  const samples = heard.slice(-6)
    .filter(s => s.at<=now && now-s.at<=28000)
    .map(s => ({...s, key:soundText(s.text).slice(0,64)}))
    .filter(s => s.key.length>=4 && new Set(s.key).size>=4)
  if (!samples.length) return null
  const ranked = []
  for (const track of tracks.slice(0,8)) {
    const previous = []
    for (const s of samples) {
      const found = []
      for (let i=0; i<track.lines.length; i++) {
        const line=track.lines[i], next=track.lines[i+1]
        let ref=line.key, end=i, score=similarity(s.key,ref)
        if (next && next.at-line.at<8000 && s.key.length>=ref.length+3) {
          const both=ref+next.key
          const joined=similarity(s.key,both)
          if (joined > score) { score=joined; ref=both; end=i+1 }
        }
        if (score<.61) continue
        const common=Math.min(s.key.length,ref.length)
        const until=track.lines[end+1]?.at ?? track.lines[end].at+6800
        const lag=Math.max(350, Math.min(6500,s.duration||2000,until-line.at-250))
        const token=s.timing?.key.indexOf(line.key)??-1
        const ms=token>=0 ? s.timing.times[token] : null
        const start=s.at-line.at-(Number.isFinite(ms) ? s.duration-ms : lag)
        const anchor={sample:s,line,start,score,i}
        found.push(anchor)
        // Two distinct, correctly ordered observations can disambiguate a
        // repeated chorus and support a less exact transcription.
        let support=0
        for (const p of previous) {
          if (p.sample.key===s.key || p.line.key===line.key || p.i>=i || s.at-p.sample.at<850) continue
          const residual=Math.abs(p.start-start)
          if (residual>5200 || (score+p.score)/2<.735) continue
          support=Math.max(support,p.score*.5+.35-residual/18000)
        }
        const unique=new Set(s.key).size
        const strong=common>=11 && score>=.9 && unique>=7
        const clear=automatic && common>=8 && score>=.925 && unique>=6
        const picked=trusted && ((common>=5 && score===1) || (common>=7 && score>=.79))
        const partial=!support && !strong && !clear && !picked
        // Return a near match only to a caller that can check a separate
        // signal. Keep rivals in the ranking even if they missed "clear".
        if (partial && !(allowNear && unique>=5 && common>=7 &&
            score>=(common>=11 ? .76 : common>=8 ? .80 : .93))) continue
        if (now-s.at>=14000 || now-start>track.lines.at(-1).at+7000) continue
        const near=!pickRepeat && Number.isFinite(expected) ? Math.max(0,1-Math.abs(expected-start)/8500)*.28 : 0
        const rank=score+support+near-Math.min(.36,(now-s.at)/30000)+Math.min(.08,common/240)
        ranked.push({track,start,rank,at:s.at,index:i,score,partial,corroborated:support>0})
      }
      previous.push(...found.sort((a,b)=>b.score-a.score).slice(0,12))
    }
  }
  ranked.sort((a,b)=>b.rank-a.rank || b.at-a.at)
  const best=ranked[0]
  if (!best) return null
  let chosen=best
  const key=titleKey(best.track.title)
  for (const other of ranked.slice(1)) {
    const margin=best.rank-other.rank
    if (margin>(allowNear ? .095 : .055)) break
    if (titleKey(other.track.title)!==key) {
      if (margin<=.055 || best.partial || other.partial) return allowNear ? {...best,ambiguous:true} : null
      continue
    }
    if (margin>.055) continue
    if (Math.abs(best.start-other.start)>8500 && other.at===best.at) {
      if (!pickRepeat) return null
      // A repeated passage can make the time ambiguous even with a clear
      // title. Resolve it only within that title, never between rivals.
      if (Number.isFinite(expected) && Math.abs(other.start-expected)<Math.abs(chosen.start-expected)) chosen=other
    }
  }
  return chosen
}
