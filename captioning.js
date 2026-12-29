/**
 * Subtitle shaping shared by every translation backend.
 *
 * ASR returns one VAD utterance at a time and that can contain several short
 * sentences.  Translation models also copy some of the whitespace that
 * SenseVoice puts between Japanese tokens.  This module is deliberately
 * deterministic: it cleans display spacing, leaves the translation wording to
 * the model, and only splits at punctuation / word boundaries for readability.
 */

const CJK = '\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}'
const SPACE_BESIDE_CJK = new RegExp(
  `(?<=[${CJK}])[ \\t]+(?=[${CJK}0-9A-Za-z〇々])|(?<=[0-9A-Za-z〇々])[ \\t]+(?=[${CJK}])`,
  'gu',
)
const HARD_END = new Set(['。', '！', '？', '!', '?', '…'])
const SOFT_END = new Set(['，', ',', '、', '；', ';', '：', ':'])
const CLOSERS = new Set(['」', '』', '”', '’', '）', ')', '】', ']', '》', '〉', '"'])
const BREAK_BEFORE = /^(?:不过|但是|可是|所以|因为|如果|要是|然后|而且|结果|其实|只是|反正|总之|毕竟|虽然|于是|后来|话说|对了|不然|或者|还是|另外|此外|比如|譬如|就是说|尤其是|特别是|当然|感觉|觉得|好像|突然|接着|最后|首先|那么|但|而|并且|甚至)/
const PARTICLE_END = /[啊吧呢嘛呀哦啦咯喽哟呐哈喔]$/u
const NO_START = /^[，。！？!?、；;：:…）」』】》”’"'.,)\]}]/u
const NO_END = /[（「『【《“‘"'(\[{]$/u
// Do not strand a modifier, preposition or conjunction at the end of a line.
const NO_END_WORD = /^(?:一直|总是|已经|还是|还有|也|都|就|才|又|再|很|太|特别|非常|真的|确实|可能|应该|一定|绝对|完全|根本|简直|马上|立刻|突然|终于|其实|只是|本来|原来|当然|所以|但是|不过|可是|因为|如果|要是|然后|而且|并且|或者|甚至|和|跟|与|及|把|被|给|让|叫|对|向|往|从|到|在|比|像|随着|通过|为了|关于|对于|由于|除了|包括|比如)$/u
const NO_START_WORD = /^(?:的|地|得|着|过|吗|呢|吧|啊|呀|哦|啦|咯|喽|哟|呐|是否|能否|有没有|是不是|为什么|怎么|如何|谁|哪|哪里|哪些|哪个|一起|一样|那样|这样|那样|这种|那种|这个|那个|这些|那些)$/u

const codePoints = (text) => Array.from(text).length

/** Clean whitespace without changing wording or punctuation. */
export function normalizeCaptionText(value) {
  let text = String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/[\u00a0\u3000]/g, ' ')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  // SenseVoice/Sakura sometimes emit token-separator spaces: "我 喜欢" and
  // "これ 全然いい俺 は".  They are noise in subtitles.  Two Latin words keep
  // their separating space.
  text = text.replace(SPACE_BESIDE_CJK, '')
  text = text
    .replace(/[ \t]+(?=[，。！？；：、」』）》】])/g, '')
    .replace(/(?<=[，。！？；：、「『（《【])[ \t]+/g, '')
    .replace(/(?<=[，。！？；：、])[ \t]+/g, '')
    .replace(/[ \t]+(?=[，。！？；：、])/g, '')
  return text
}

/** Japanese source is always shown on one logical line; let WPF/HTML wrap it. */
export function normalizeJapaneseSource(value) {
  return normalizeCaptionText(value).replace(/\n+/g, ' ').replace(/ {2,}/g, ' ').trim()
}

function isAsciiPeriod(text, index) {
  if (text[index] !== '.') return false
  // Keep decimals such as "3.14" and a lone web-like dotted token intact.
  return !(/\d/.test(text[index - 1] || '') && /\d/.test(text[index + 1] || ''))
}

/** Split into complete sentences, keeping closing quotes with their sentence. */
export function splitSentences(text) {
  const input = String(text || '')
  const sentences = []
  let start = 0
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]
    const hard = HARD_END.has(ch) || isAsciiPeriod(input, i)
    if (!hard) continue
    let end = i + 1
    while (end < input.length) {
      const next = input[end]
      if (HARD_END.has(next) || isAsciiPeriod(input, end)) { end++; continue }
      break
    }
    while (end < input.length && CLOSERS.has(input[end])) end++
    const sentence = input.slice(start, end).trim()
    if (sentence) sentences.push(sentence)
    start = end
    i = end - 1
  }
  const tail = input.slice(start).trim()
  if (tail) sentences.push(tail)
  return sentences
}

/** Split at Chinese/Japanese commas and other pauses, preserving the mark. */
function splitClauses(text) {
  const clauses = []
  let start = 0
  for (let i = 0; i < text.length; i++) {
    if (!SOFT_END.has(text[i])) continue
    let end = i + 1
    while (end < text.length && (SOFT_END.has(text[end]) || text[end] === ' ')) end++
    const clause = text.slice(start, end).trim()
    if (clause) clauses.push(clause)
    start = end
    i = end - 1
  }
  const tail = text.slice(start).trim()
  if (tail) clauses.push(tail)
  return clauses
}

function isForbiddenBoundary(previous, next) {
  return !previous || !next || NO_END.test(previous) || NO_START.test(next)
}

function boundaryBonus(previous, next) {
  if (isForbiddenBoundary(previous, next) || NO_END_WORD.test(previous) || NO_START_WORD.test(next)) return -Infinity
  let bonus = 0
  if (BREAK_BEFORE.test(next)) bonus += 14
  if (PARTICLE_END.test(previous) || previous.endsWith('了')) bonus += 6
  if (/^(?:[啊吧呢嘛呀哦啦咯喽哟呐哈]|的|地|得|着|过|吗)$/u.test(next)) bonus -= 10
  return bonus
}

/**
 * Last-resort split for a clause without punctuation.  Prefer word boundaries,
 * balanced line lengths and natural turn-taking points instead of an arbitrary
 * cut at the character limit (the old fallback could leave an orphan "啊。").
 */
function splitByWords(text, maxLength, locale = 'zh') {
  let remaining = text.trim()
  const parts = []
  let segmenter
  try { segmenter = new Intl.Segmenter(locale, { granularity: 'word' }) } catch {}
  while (codePoints(remaining) > maxLength) {
    if (!segmenter) {
      const chars = Array.from(remaining)
      parts.push(chars.slice(0, maxLength).join(''))
      remaining = chars.slice(maxLength).join('').trimStart()
      continue
    }
    const tokens = Array.from(segmenter.segment(remaining))
    const total = codePoints(remaining.trim())
    const target = total / Math.ceil(total / maxLength)
    let best = null
    for (let i = 0; i < tokens.length - 1; i++) {
      const end = tokens[i].index + tokens[i].segment.length
      const line = remaining.slice(0, end).trim()
      const length = codePoints(line)
      if (!line || length > maxLength) break
      const rest = remaining.slice(end).trimStart()
      if (!rest) break
      const previous = tokens[i].segment.trim()
      let j = i + 1
      while (j < tokens.length && !tokens[j].segment.trim()) j++
      const next = j < tokens.length ? tokens[j].segment.trim() : ''
      const bonus = boundaryBonus(previous, next)
      if (!Number.isFinite(bonus)) continue
      const score = -Math.abs(length - target) * 1.7 + bonus
      if (!best || score > best.score) best = { end, score }
    }
    if (!best) {
      // A single word is longer than the limit (for example a long URL or a
      // Latin name).  This is the only case where cutting inside a token is OK.
      const chars = Array.from(remaining)
      parts.push(chars.slice(0, maxLength).join('').trim())
      remaining = chars.slice(maxLength).join('').trimStart()
    } else {
      parts.push(remaining.slice(0, best.end).trim())
      remaining = remaining.slice(best.end).trimStart()
    }
  }
  if (remaining.trim()) parts.push(remaining.trim())
  return parts.filter(Boolean)
}

/** A long sentence is broken at its own commas where possible. */
function chunkLongSentence(sentence, maxLength, locale = 'zh') {
  const clauses = splitClauses(sentence)
  const parts = []
  let line = ''
  for (const clause of clauses) {
    if (codePoints(clause) > maxLength) {
      if (line.trim()) { parts.push(line.trim()); line = '' }
      parts.push(...splitByWords(clause, maxLength, locale))
    } else if (!line) {
      line = clause
    } else if (codePoints(line) + codePoints(clause) <= maxLength) {
      line += clause
    } else {
      parts.push(line.trim()); line = clause
    }
  }
  if (line.trim()) parts.push(line.trim())
  return parts
}

/**
 * Shape one model translation into short display captions.  Every complete
 * sentence becomes its own beat: visual separation is intentional feedback for
 * fast live speech.  Only a sentence that exceeds maxLength is split further.
 * @param {string} value translated Chinese text
 * @param {{maxLength?: number, locale?: string}} [options]
 * @returns {string[]} one or more short lines; original wording is preserved
 */
export function splitCaptionBeats(value, { maxLength = 22, locale = 'zh' } = {}) {
  const limit = Math.max(12, Math.floor(Number(maxLength) || 22))
  const normalized = normalizeCaptionText(value)
  if (!normalized) return []
  const beats = []
  for (const paragraph of normalized.split('\n').map((line) => line.trim()).filter(Boolean)) {
    for (const sentence of splitSentences(paragraph)) {
      if (codePoints(sentence) > limit) beats.push(...chunkLongSentence(sentence, limit, locale))
      else beats.push(sentence)
    }
  }
  return beats.filter(Boolean)
}
