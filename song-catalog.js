// Text-only lyric lookup. The recognition request contains a locally computed
// fingerprint, never the PCM stream, transcript, session ID or browser tab title.
import { randomUUID } from 'node:crypto'

const short = value => typeof value === 'string' ? value.trim().slice(0, 160) : ''
const normalize = text => short(text).normalize('NFKC').toLowerCase().replace(/[^\p{Letter}\p{Number}]/gu, '')

async function request(url, options, signal, limit) {
  const response = await fetch(url, {
    ...options, signal: AbortSignal.any([signal, AbortSignal.timeout(8500)]),
    redirect: 'error', credentials: 'omit',
    headers: { Accept: 'application/json', 'User-Agent': 'JP-Live-Translate/0.9 (Windows; desktop)', ...options.headers },
  })
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error('HTTP ' + response.status)
  }
  const parts = []
  let total = 0
  for await (const part of response.body) {
    total += part.length
    if (total > limit) throw new Error('Response exceeds maximum size')
    parts.push(part)
  }
  return JSON.parse(Buffer.concat(parts, total).toString('utf8'))
}

export async function identify(print, signal) {
  if (!print?.uri?.startsWith('data:audio/vnd.shazam.sig;base64,') ||
      print.uri.length > 100000 || !Number.isFinite(print.samplems)) return null
  const id = () => randomUUID().toUpperCase()
  const url = 'https://amp.shazam.com/discovery/v5/ja/JP/iphone/-/tag/' + id() + '/' + id()
    + '?sync=true&webv3=true&sampling=true&connected=&shazamapiversion=v3&sharehub=true&hubv5minorversion=v5.1&hidelb=true&video=v3'
  const answer = await request(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ timezone: 'UTC', timestamp: Date.now(), signature: { uri: print.uri, samplems: print.samplems } }),
  }, signal, 512 * 1024)
  if(!answer || answer.error || answer.errors?.length) throw Error('Identification service unavailable')
  const first = answer.matches?.[0]
  const title = short(answer.track?.title)
  if (!title || !first) return null
  // A changed tempo invalidates timing, not a positive identification.
  const reliable = Math.abs(Number(first.timeskew || 0)) <= 0.06
  const position = reliable && Number.isFinite(first.offset) ? Math.round(first.offset * 1000 + print.samplems) : null
  return { title, artist: short(answer.track.subtitle), position }
}

export async function findLyrics(title, artist, signal) {
  const query = new URLSearchParams({ track_name: short(title) })
  if (artist) query.set('artist_name', short(artist))
  const data = await request('https://lrclib.net/api/search?' + query, {}, signal, 1800000)
  if (!Array.isArray(data)) return []
  const target = normalize(title)
  const singer = normalize(artist)
  return data.map(item => ({
    title: short(item.trackName), artist: short(item.artistName),
    lrc: typeof item.syncedLyrics === 'string' ? item.syncedLyrics.slice(0, 64000) : '',
  })).filter(item => item.title && item.lrc && (!singer || (normalize(item.title) === target &&
    normalize(item.artist) === singer)))
    .sort((a, b) => Number(normalize(b.title) === target) - Number(normalize(a.title) === target) ||
      Number(/[ぁ-んァ-ヶ]/.test(b.lrc)) - Number(/[ぁ-んァ-ヶ]/.test(a.lrc)))
    .slice(0, 8)
}
