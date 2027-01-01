// Check the model's answer BEFORE restoring personal names. Real names may
// deliberately use kana, and a user's explicit translation always wins.
const compact = text => text.normalize('NFKC').replace(/[\p{P}\p{Z}\s]/gu, '').toLowerCase()
const kana = /[\p{Script=Hiragana}\p{Script=Katakana}]/u
const han = /\p{Script=Han}/u
const label = /^(?:中译|中文译文|译文|简体中文|中文|翻译结果|翻译|訳文|translation)\s*[:：]\s*/iu
const ending = /[。？！!?.…〜～\s]+$/u

// Only unambiguous complete replies. Do not match by substring, or treat a
// growing first clause as a complete sentence. Never override a term pack.
const replies = new Map([
  ['それな','就是啊'], ['それなー','就是啊'], ['ほんとそれ','我也这么觉得'],
  ['今のなし','刚才那次不算'], ['今の無し','刚才那次不算'],
  ['今のなしで','刚才那次不算'],
  ['今のは無しで','刚才那次不算'], ['今の無しで','刚才那次不算'],
  ['話が違うじゃん','跟说好的不一样啊'], ['話が違う','跟说好的不一样'],
  ['危なかった','好险'], ['あぶなかった','好险'], ['あぶなっ','好险'],
  ['なるほどね','原来如此啊'], ['なるほど','原来如此'], ['あ、そっか','啊，原来如此'],
  ['ほんまに','真的'], ['マジで','真的'], ['まじで','真的'],
  ['ちょっと待って','等一下'], ['ちょっと待ってね','稍等一下哦'],
  ['聞こえない','听不见'], ['聞こえてない','没听到'], ['聞こえなかった','没听到'],
  ['分かんない','不知道'], ['わかんない','不知道'], ['できない','做不到'],
  ['うん','嗯'], ['えっ','诶'], ['え','诶'], ['ん','嗯'],
])
export function liveReply(source) {
  const core = source.trim().replace(ending, '')
  const text = replies.get(core)
  if (!text) return ''
  if (/[？?]/u.test(source)) return text + '？'
  return text + (/[!！]/u.test(source) ? '！' : '。')
}

// A bare ASR syllable cannot safely be expanded using the previous sentence.
// Leave interjections, questions, commands, names and deliberate spelling alone.
export function straySyllable(source) {
  return /^[ひふヒフをがのへ][。.…\s]*$/u.test(source)
}

function sameQuantity(input, output) {
  // Restrict comparisons to explicit, unconverted units present on both sides.
  // Time conversions and figures expressed as Chinese numerals are legitimate.
  for (const unit of ['日元', '人', '年']) {
    const match = new RegExp('(?<![0-9.,])([0-9]+)\\s*' + unit, 'gu')
    const from = [...input.replace(/円/gu, '日元').matchAll(match)]
    if (from.length !== 1) continue
    const to = [...output.matchAll(match)]
    if (to.length === 1 && Number(from[0][1]) !== Number(to[0][1])) return false
  }
  return true
}

export function checkedTranslation(source, candidate, history = []) {
  if (typeof candidate !== 'string') return ''
  let out = candidate.trim().replace(label, '')
  const src = source.trim()
  // Salvage a labelled bilingual answer without showing the source twice.
  const split = out.match(/^(?:原文|日文|日语|日本語)\s*[:：]\s*(.+?)\s+(?:译文|中文|简体中文|翻译)\s*[:：]\s*(.+)$/u)
  if (split && compact(split[1]) === compact(src)) out = split[2].trim()
  if (kana.test(src) && out.endsWith(src)) {
    const before = out.slice(0,-src.length)
    if (/(?:\s|[。！？!?]|(?:原文|日文|日语|日本語)\s*[:：]\s*)$/u.test(before))
      out = before.replace(/(?:原文|日文|日语|日本語)\s*[:：]\s*$/u, '').trim()
  }
  out = out.replace(label,'').trim()
  const a = compact(src), b = compact(out)
  if (!b || /最近对话（仅供|将以下文本翻译为简体中文|根据以上术语表|请只输出译文/u.test(out)) return ''
  const tokens=s=>s.normalize('NFKC').replace(/[\s._-]+/gu,'').toUpperCase()
    .replace(/VT[0O]*([1-8])(?![0-9])/gu,'VT0$1').match(/VT0[1-8]/gu)||[]
  if (/VT0[1-8]/u.test(src) && tokens(src).some(t=>!tokens(out).includes(t)))return ''
  if (kana.test(a)) {
    // Punctuation, whitespace and width changes don't constitute translation.
    if (a === b || (a.length >= 4 && b.includes(a))) return ''
    const rest = b.replace(/vt0[1-8]/gu,'')
    if (!han.test(rest) && kana.test(rest)) return ''
    if (!han.test(rest) && /^[a-z]{3,}$/u.test(rest) && !a.includes(rest) &&
        !/^[A-Z]{2,8}[!！?？。.]?$/u.test(out)) return ''
    const hira = rest.match(/\p{Script=Hiragana}/gu)?.length || 0
    if (hira >= 3 && hira * 2 >= rest.length && !/[你这吗呢们没了的]/u.test(rest)) return ''
    if (/円/u.test(src)&&!/元|ドル|人民幣/u.test(src)) out = out.replace(/([0-9〇一二三四五六七八九十百千万])(?:日圆|圆|元)(?!素)/gu,'$1日元')
    if (/\d/u.test(a) && !sameQuantity(src.normalize('NFKC'),out.normalize('NFKC'))) return ''
    if (/(?:聞こえない|聞こえません|聞こえなかった|聞こえてない)(?:よ|ね)?$/u.test(a) &&
        /听(?:得见|得到|到了|见了|得清)/u.test(b) && !/不|没|未|难/u.test(b)) return ''
  }
  // Some decoders simplify only the first part of a stream term, leaving 枠.
  if(src.includes('雑談枠'))out=out.replace(/[雑杂][談谈]枠/gu,'杂谈回')
  if(src.includes('歌枠'))out=out.replaceAll('歌枠','歌回')
  // A short reply must not regurgitate a whole unrelated context line.
  if (a.length <= 6 && b.length >= 12 && history.some(line =>
    compact(line.translation) === b && compact(line.source).length > a.length * 2)) return ''
  return out
}
