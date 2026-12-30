// LRC timestamps are milliseconds on the reference recording, independent
// of the wall clock. Use short kana-normalized pairs for live cover matching.
const kana = /[\u3041-\u309f\u30a1-\u30ff]/
const han = /[\u3400-\u9fff]/
const timestamp = /\[(\d{1,3}):([0-5]\d)(?:[.:](\d{1,3}))?\]/g
const tag = (text, key) => text.match(new RegExp('^\\[' + key + ':([^\\]]+)\\]', 'mi'))?.[1]?.trim().slice(0, 100) || ''
export const soundText = text => text.normalize('NFKC').toLowerCase()
  .replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 96))
  .replace(/[^\p{Letter}\p{Number}]/gu, '').slice(0, 180)

function pairs(value) {
  const out = new Set()
  for (let i = 1; i < value.length; i++) out.add(value.slice(i - 1, i + 1))
  return out
}

function timedRows(lrc) {
  if (typeof lrc !== 'string' || lrc.length > 100000) return null
  lrc = lrc.replace(/^\uFEFF/, '')
  const offset = Math.min(60000, Math.max(-60000, Number(tag(lrc, 'offset')) || 0))
  const rows = new Map()
  for (const raw of lrc.split(/\r?\n/)) {
    const line = raw.trim()
    if (line.length > 800 || !line.startsWith('[')) continue
    const stamps = Array.from(line.matchAll(timestamp)).slice(0, 10)
    const value = line.replace(timestamp, '').replace(/<\d+:\d+(?:\.\d+)?>/g, '').trim().slice(0, 240)
    if (!value || /^(?:作曲|作词|作詞|编曲|編曲|歌手|演唱|翻译|翻譯|译者|作詞曲|制作|Lyrics|Music|Vocal)\s*[:：]/i.test(value)) continue
    for (const [, minute, second, fraction = ''] of stamps) {
      const time = Math.max(0, (Number(minute) * 60 + Number(second)) * 1000 + Number(fraction.padEnd(3, '0')) - offset)
      if (!rows.has(time)) rows.set(time, [])
      const group = rows.get(time)
      if (group.length < 3 && !group.includes(value)) group.push(value)
      if (rows.size > 600) return null
    }
  }
  return rows
}

// A recorded duration includes the outro. Disregard conflicting metadata
// from a different arrangement, then try a final blank timestamp or a tail.
function endOfTrack(lrc, durationMs, last) {
  const length = tag(lrc, 'length').match(/^(\d{1,3}):([0-5]\d)(?:\.(\d{1,3}))?$/)
  const declared = length && (+length[1] * 60 + +length[2]) * 1000 + +(length[3] || '').padEnd(3, '0')
  const valid = value => Number.isFinite(value) && value >= last + 1000 && value <= last + 120000
  for (const value of [durationMs, declared]) if (valid(value)) return Math.round(value)
  const offset = Math.min(60000, Math.max(-60000, Number(tag(lrc, 'offset')) || 0))
  let end = 0
  for (const [, min, sec, fraction=''] of lrc.matchAll(/^[ \t]*\[(\d{1,3}):([0-5]\d)(?:[.:](\d{1,3}))?\][ \t]*\r?$/gm)) {
    const ms = (+min * 60 + +sec) * 1000 + +fraction.padEnd(3, '0') - offset
    if (valid(ms)) end = Math.max(ms, end)
  }
  return end || last + 8000
}

export function parseLrc({ lrc, translationLrc = '', title = '', artist = '', durationMs }) {
  const rows = timedRows(lrc)
  if (!rows) return null
  lrc = lrc.replace(/^\uFEFF/, '')
  // NetEase supplies the Chinese text separately. Reserve exact timestamps
  // first. Never let an unmatched translation create a new original line.
  const translated = new Map()
  if (translationLrc) {
    const extra = timedRows(translationLrc)
    for (const [at, values] of extra || []) {
      const zh = values.find(t => han.test(t) && !kana.test(t))
      if (zh) translated.set(at, zh)
    }
  }
  const lines = []
  for (const [at, group] of [...rows].sort((a, b) => a[0] - b[0])) {
    const text = group.find(t => kana.test(t)) || group[0]
    const chinese = group.find(t => t !== text && han.test(t) && !kana.test(t)) ||
      (translated.get(at) !== text ? translated.get(at) : '') || ''
    const key = soundText(text)
    if (key) lines.push({ at, text, chinese, key })
  }
  if (lines.length < 2) return null
  for (const at of rows.keys()) translated.delete(at)
  if (translated.size) {
    for (const line of lines) {
      if (line.chinese) continue
      let nearest, gap = 301
      for (const at of translated.keys()) {
        const delta = Math.abs(at - line.at)
        if (delta < gap) { gap = delta; nearest = at }
      }
      if (nearest != null && translated.get(nearest) !== line.text) {
        line.chinese = translated.get(nearest)
        translated.delete(nearest)
      }
    }
  }
  return {
    title: tag(lrc, 'ti') || String(title || '本地歌词').replace(/\.lrc$/i, '').slice(0, 100),
    artist: tag(lrc, 'ar') || String(artist).slice(0, 100), lines,
    durationMs: endOfTrack(lrc, durationMs, lines.at(-1).at),
    bilingual: lines.every(line => !!line.chinese),
  }
}

export function lineAt(track, position) {
  let index = -1
  while (index + 1 < track.lines.length && track.lines[index + 1].at <= position) ++index
  return index
}

export function matchLine(tracks, transcript, current, position) {
  const heard = soundText(transcript)
  if (heard.length < 5) return null
  const grams = pairs(heard)
  let best = null
  let other = 0
  for (const track of tracks) {
    for (let i = 0; i < track.lines.length; i++) {
      const line = track.lines[i]
      const ref = line.key
      if (ref.length < 5) continue
      const shorter = Math.min(heard.length, ref.length)
      let score = 0
      if (heard === ref) score = 1
      else if (shorter >= 7 && (heard.includes(ref) || ref.includes(heard))) score = .89
      else {
        if (shorter < 6 || Math.max(heard.length, ref.length) > shorter * 2.4) continue
        let hits = 0
        for (let j = 1; j < ref.length; j++) if (grams.has(ref.slice(j - 1, j + 1))) hits++
        score = Math.min(.96, (2 * hits) / (heard.length + ref.length - 2))
      }
      if (score < .58) continue
      // Prefer the nearest repetition of a chorus, never teleport on a weak match.
      const near = current === track && Math.abs(line.at - position) < 10500
      if (!near && (score < .76 || shorter < 7 && score < .99)) continue
      const rank = score + (near ? .13 * (1 - Math.abs(line.at - position) / 10500) : 0)
      if (!best || rank > best.rank) {
        if (best && track !== best.track) other = Math.max(other, best.rank)
        best = { track, index: i, line, score, rank }
      } else if (track !== best.track) other = Math.max(other, rank)
    }
  }
  return best && best.rank - other > .045 ? best : null
}
