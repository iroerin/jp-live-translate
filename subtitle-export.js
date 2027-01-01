// Export finalized bilingual captions from a live session. Timings are relative
// to capture.startedAt and are carried on finalized entries by index.js.
export const EXPORT_FORMATS = ['txt', 'srt']

const cleanLine = (value) => String(value ?? '').replace(/\r\n?/g, '\n').trim()
const number = (value) => Number.isFinite(Number(value)) ? Math.max(0, Math.round(Number(value))) : 0

export function exportableEntries(entries = []) {
  return (Array.isArray(entries) ? entries : [])
    .filter((entry) => entry && !entry.draft && !entry.sound && !entry.songTitle && entry.engine !== 'lyrics'
      && entry.status === 'done'
      && cleanLine(entry.source) && cleanLine(entry.translation))
    .map((entry) => {
      const startedAtMs = number(entry.startedAtMs)
      const endedAtMs = Math.max(startedAtMs, number(entry.endedAtMs))
      return { ...entry, startedAtMs, endedAtMs }
    })
    .sort((a, b) => (a.startedAtMs - b.startedAtMs) || ((a.id || 0) - (b.id || 0)))
}

function clock(ms, comma = false) {
  const total = Math.max(0, Math.round(ms))
  const hours = Math.floor(total / 3600000)
  const minutes = Math.floor((total % 3600000) / 60000)
  const seconds = Math.floor((total % 60000) / 1000)
  const millis = total % 1000
  const base = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
  return comma ? `${base},${String(millis).padStart(3, '0')}` : base
}

function shortClock(ms) {
  const total = Math.max(0, Math.round(ms))
  const hours = Math.floor(total / 3600000)
  const minutes = Math.floor((total % 3600000) / 60000)
  const seconds = Math.floor((total % 60000) / 1000)
  const clockText = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
  return hours ? `${hours}:${clockText}` : clockText
}

export function subtitlesTxt(entries = [], { title = '日语同传 · 本场字幕' } = {}) {
  const rows = exportableEntries(entries)
  const header = `${title}\n共 ${rows.length} 条 · 时间为相对开播时间\n`
  if (!rows.length) return `${header}\n本场还没有可导出的双语定稿字幕。\n`
  return `${header}\n${rows.map((entry) =>
    `[${shortClock(entry.startedAtMs)}] ${cleanLine(entry.source)}\n${cleanLine(entry.translation)}`
  ).join('\n\n')}\n`
}

export function subtitlesSrt(entries = []) {
  const rows = exportableEntries(entries)
  if (!rows.length) return ''
  return `${rows.map((entry, index) => {
    const start = entry.startedAtMs
    const end = Math.max(start + 1, entry.endedAtMs)
    return `${index + 1}\n${clock(start, true)} --> ${clock(end, true)}\n${cleanLine(entry.source)}\n${cleanLine(entry.translation)}\n`
  }).join('\n')}`
}

export function exportSubtitles(entries = [], format = 'txt', options = {}) {
  const kind = EXPORT_FORMATS.includes(String(format).toLowerCase()) ? String(format).toLowerCase() : 'txt'
  const rows = exportableEntries(entries)
  return {
    format: kind,
    count: rows.length,
    text: kind === 'srt' ? subtitlesSrt(rows) : subtitlesTxt(rows, options),
  }
}
