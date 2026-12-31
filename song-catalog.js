// Text-only lyric lookup. The recognition request contains a locally computed
// fingerprint, never the PCM stream, transcript, session ID or browser tab title.
import { randomUUID } from 'node:crypto'

const short = value => typeof value === 'string' ? value.trim().slice(0, 160) : ''
const normalize = text => short(text).normalize('NFKC').toLowerCase().replace(/[^\p{Letter}\p{Number}]/gu, '')

async function request(url, options, signal, limit) {
  const response = await fetch(url, {
    ...options, signal: AbortSignal.any([signal, AbortSignal.timeout(8500)]),
    redirect: 'error', credentials: 'omit',
    headers: { Accept: 'application/json', 'User-Agent': 'JP-Live-Translate/0.11 (Windows; desktop)', ...options.headers },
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

// No cookies, login, arbitrary hosts or playback URLs. This integration
// uses three anonymous endpoints and may stop working if the service changes.
async function netease(path, fields, signal, limit = 512 * 1024) {
  const host = path === 'search/get/web' ? 'music.163.com' : 'interface.music.163.com'
  const answer = await request('https://' + host + '/api/' + path, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
    body: new URLSearchParams(fields),
  }, signal, limit)
  if (answer?.code !== 200) {
    if (answer?.code === 429) throw Error('HTTP 429')
    throw Error('NetEase service unavailable')
  }
  return answer
}

function neteaseSong(song) {
  const id = String(song?.id ?? song?.songId ?? '')
  const title = short(song?.name) || short(song?.songName)
  if (!/^[1-9]\d{0,14}$/.test(id) || !title || !normalize(title)) return null
  const credits = song.artists || song.ar
  const artist = Array.isArray(credits)
    ? short(credits.slice(0, 6).map(a => short(a?.name)).filter(Boolean).join(' / '))
    : short(song.artistName)
  const durationMs = song.duration ?? song.dt
  return { id, title, artist, ...(Number.isFinite(durationMs) ? { durationMs } : {}) }
}

async function identifyNetEase({ rawdata }, signal) {
  if (typeof rawdata !== 'string' || rawdata.length < 64 || rawdata.length > 65536 ||
    !/^[a-zA-Z0-9+/]+={0,2}$/.test(rawdata)) throw Error('Invalid fingerprint')
  const { data } = await netease('music/audio/match', {
    sessionId: randomUUID(), algorithmCode: 'shazam_v2', duration: '6', rawdata, times: '1',
  }, signal)
  if (!data || !Object.hasOwn(data, 'result')) throw Error('Missing recognition result')
  if (data.result === null || (Array.isArray(data.result) && !data.result.length)) return null
  const first = Array.isArray(data.result) ? data.result[0] : data.result
  const song = neteaseSong(first?.song || first)
  if (!song) throw Error('Invalid recognition result')
  // Fingerprint confidence does not establish the position of a live cover.
  return { ...song, provider: 'netease', position: null }
}

// Public title, author, duration and catalog identifiers only. Neither
// recordings, fingerprints nor the text of these works ship with the app.
export const vocalCatalog=[
  {key:'rinne',title:'いますぐ輪廻',artist:'なきそ / 初音ミク',ids:['2730639960'],durationMs:122482,
    aliases:/^(?:(?:今|いま)す[ぐく](?:輪廻|輪回|轮回|りんね)|いますぐリンネ|imasugurinne|即刻轮回|立刻轮回|立即轮回)$/iu},
  {key:'igaku',title:'イガク',artist:'原口沙輔 / 重音テト',ids:['2132901814','3358688485'],durationMs:120352,
    aliases:/^(?:イガク|いがく|医学|異学|igaku)$/iu},
  {key:'hana',title:'花の唄',artist:'Aimer',ids:['514543467','1468768591'],durationMs:371496,soft:true,
    aliases:/^(?:(?:花|はな|ハナ)(?:の|ノ)(?:唄|歌|うた|ウタ)|hananouta)$/iu},
  {key:'first',title:'First Love',artist:'宇多田ヒカル',ids:['22786083','667192'],durationMs:257893,soft:true,
    aliases:/^(?:(?:first|frist)love|(?:ファースト|ふぁーすと)(?:ラブ|ラヴ|らぶ|らゔ))$/iu},
]
export function vocalRecord(title) {
  const key=short(title).normalize('NFKC').split(/\s*(?:feat(?:uring)?\.?|[(【\[（]|\/(?:医学|イガク)|[-–—]\s*(?:cover|instrumental))/iu)[0]
  return vocalCatalog.find(item=>item.aliases.test(normalize(key)))
}

async function neteaseLines(song, signal) {
  const data = await netease('song/lyric', { id: song.id, tv: '-1', lv: '-1', rv: '-1', kv: '-1' }, signal)
  const lrc = data.lrc?.lyric
  if (typeof lrc !== 'string' || !lrc.trim() || lrc.length > 100000 || data.nolyric) return null
  const translated = data.tlyric?.lyric
  return { ...song, lrc, translationLrc: typeof translated === 'string' && translated.length <= 100000 ? translated : '' }
}

// Prefer a complete original edition over remixes, short edits or a
// translation-only adaptation with a similar name. Fall back to title
// search if the catalog changes or the first edition has no timestamps.
export async function vocalEdition(item,signal) {
  if (!vocalCatalog.includes(item)) return []
  for (const id of item.ids) {
    signal.throwIfAborted()
    const song={id,title:item.title,artist:item.artist,durationMs:item.durationMs}
    try {
      const row=await neteaseLines(song,signal)
      if (!row) continue
      const stamps=[...row.lrc.matchAll(/^\s*\[(\d{1,3}):([0-5]\d)(?:[.:]\d+)?\][^\r\n]*\p{L}/gmu)]
      const end=Math.max(0,...stamps.map(m=>+m[1]*60 + +m[2]))
      if (stamps.length>=5 && end>=item.durationMs/1000-39 && end<item.durationMs/1000+4) return [row]
    } catch(e) {
      if(signal.aborted || e.message==='HTTP 429')throw e
    }
  }
  return []
}

export async function findNetEaseLyrics(title, artist, signal, hit) {
  const preset=vocalRecord(title)
  if(preset && (!preset.soft || !artist || artist.includes(preset.artist) || !!hit?.preferOriginal)) {
    const rows=await vocalEdition(preset,signal)
    if(rows.length)return rows
    title=preset.title
    artist=preset.artist.split(' / ')[0]
    hit=null
  }
  if (hit?.provider === 'netease' && /^[1-9]\d{0,14}$/.test(hit.id)) {
    const direct = await neteaseLines({ id: hit.id, title: short(title), artist: short(artist), durationMs: hit.durationMs }, signal)
    return direct ? [direct] : []
  }
  const target = normalize(title)
  if (!target) return []
  const { result } = await netease('search/get/web', {
    s: [short(title), short(artist)].filter(Boolean).join(' '), type: '1', limit: '4', offset: '0',
  }, signal)
  if (!result || (!Array.isArray(result.songs) && result.songCount !== 0)) throw Error('Invalid search result')
  const rank = song => Number(normalize(song.title) === target) * 2 + Number(normalize(song.artist) === normalize(artist)) +
    (preset && song.artist.includes(artist)?5:0)
  const songs = (result.songs || []).slice(0, 4).map(neteaseSong)
    .filter(s => s && (normalize(s.title).includes(target) || target.includes(normalize(s.title))) &&
      (!preset || (vocalRecord(s.title)===preset && Math.abs(s.durationMs-preset.durationMs)<7000 && !/中文版|中文填词|short|片段|伴奏/iu.test(s.title))))
    .sort((a,b) => rank(b) - rank(a)).slice(0, 3)
  const rows = await Promise.allSettled(songs.map(s => neteaseLines(s, signal)))
  signal.throwIfAborted()
  if (rows.length && rows.every(r => r.status === 'rejected')) throw rows[0].reason
  return rows.map(r => r.value).filter(Boolean)
}

// NetEase lyric index (type 1006) searches inside timed text, not titles.
// Only retain identifiers and metadata. Never use an arbitrary result URL.
export async function findByPhrases(phrases, signal, onFirstPage) {
  if (!Array.isArray(phrases) || !phrases.length || phrases.length>2 ||
      phrases.some(p=>typeof p!=='string' || !/^[ぁ-んァ-ヶー一-龯々]{7,18}$/u.test(p) || !/[ぁ-んァ-ヶ]/u.test(p)))
    throw Error('Invalid lyric search')
  const searchSignal=AbortSignal.any([signal,AbortSignal.timeout(3500)])
  const lookups=await Promise.allSettled([...new Set(phrases)].map(s=>netease('search/get/web', {
    s, type:'1006', limit:'5', offset:'0', total:'true',
  },searchSignal)))
  signal.throwIfAborted()
  const limited=lookups.find(r=>r.reason?.message==='HTTP 429')
  if (limited) throw limited.reason
  const songs = new Map(), leaders = new Map()
  let valid=false
  for (const [query,{value}] of lookups.entries()) {
    const result=value?.result
    if (!result || (!Array.isArray(result.songs) && result.songCount!==0)) continue
    valid=true
    const seen=new Set()
    for (const [i, raw] of (result.songs || []).slice(0,5).entries()) {
      const song=neteaseSong(raw)
      if (!song || seen.has(song.id)) continue
      seen.add(song.id)
      // Retain which independent queries put this ID first. A duplicate
      // edition, the next page and a failed lyric fetch are not votes.
      if (i===0) {
        if (!leaders.has(song.id)) leaders.set(song.id,[])
        leaders.get(song.id).push(query)
      }
      const row=songs.get(song.id) || {song,score:0,bestRank:Infinity}
      row.bestRank=Math.min(row.bestRank,i+1)
      row.score+=10-i
      songs.set(song.id,row)
    }
  }
  if (!valid) throw lookups[0].reason || Error('Invalid lyric search response')
  const order=[...songs.values()].sort((a,b)=>b.score-a.score)
  const titles=new Set(), unique=[], versions=[]
  for (const {song} of order) {
    const text=normalize(song.title)
    if (titles.has(text)) versions.push(song)
    else {titles.add(text);unique.push(song)}
  }
  const chosen=[...unique,...versions].slice(0,4)
  const results=[]
  const available=()=>results.filter(r=>r.value).map(({value})=>({
    ...value, firstFor:leaders.get(value.id) || [], bestRank:songs.get(value.id)?.bestRank,
  }))
  // Limit simultaneous lookups and give up promptly on cancellation/limits.
  for (let i=0;i<chosen.length;i+=2) {
    signal.throwIfAborted()
    const pageSignal=AbortSignal.any([signal,AbortSignal.timeout(3000)])
    const page=await Promise.allSettled(chosen.slice(i,i+2).map(s=>neteaseLines(s,pageSignal)))
    signal.throwIfAborted()
    const blocked=page.find(r=>r.reason?.message==='HTTP 429')
    if (blocked) throw blocked.reason
    results.push(...page)
    if (!i && chosen.length>2) onFirstPage?.(available())
  }
  if (results.length && results.every(r=>r.status==='rejected')) throw results[0].reason
  return available()
}

export async function identify(print, signal) {
  if (print?.provider === 'netease') return identifyNetEase(print, signal)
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
    durationMs: Number.isFinite(item.duration) ? item.duration * 1000 : undefined,
    lrc: typeof item.syncedLyrics === 'string' ? item.syncedLyrics.slice(0, 64000) : '',
  })).filter(item => item.title && item.lrc && (!singer || (normalize(item.title) === target &&
    normalize(item.artist) === singer)))
    .sort((a, b) => Number(normalize(b.title) === target) - Number(normalize(a.title) === target) ||
      Number(/[ぁ-んァ-ヶ]/.test(b.lrc)) - Number(/[ぁ-んァ-ヶ]/.test(a.lrc)))
    .slice(0, 8)
}
