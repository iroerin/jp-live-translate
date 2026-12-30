import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { identify, findLyrics } from './song-catalog.js'
import { lineAt, matchLine, parseLrc, soundText } from './song-lines.js'

const WORKER = fileURLToPath(new URL('./song-worker.js', import.meta.url))
const WINDOW = 12 * 32000
export const songModes = ['off', 'local', 'auto']

export function singingTag({ singing, music, speech }) {
  return (singing >= .16 && speech < .52) || (singing >= .035 && music >= .42 && speech < .32)
}

export class SongSession {
  constructor({ changed, display, recognize = identify, lookup = findLyrics }) {
    Object.assign(this, { changed, display, recognize, lookup })
    this.mode = 'off'
    this.tracks = []
    this.results = []
    this.clock = 0
    this.request = null
    this.reset()
  }

  info() {
    const track = this.current || this.found
    return {
      mode: this.mode, singing: this.singing, synced: !!this.current,
      title: track?.title || '', artist: track?.artist || '', message: this.message,
      busy: !!this.request || this.manual, count: this.tracks.length,
      adjustment: this.adjustment,
      results: this.results.map(t => ({ title: t.title, artist: t.artist })),
    }
  }

  reset() {
    this.request?.abort()
    this.request = this.autoRequest = null
    this.manual = false
    this.streak = this.quiet = this.misses = this.chat = 0
    this.lastSpeechTag = 0
    this.cueUntil = 0
    this.singingAt = 0
    this.singing = false
    this.ring = null
    this.used = this.cursor = this.clock = 0
    this.nextCheck = 4000
    this.nextLookup = 0
    this.current = this.found = null
    this.adjustment = 0
    this.index = -1
    this.message = ''
    this.stopWorker()
  }

  setMode(mode) {
    if (!songModes.includes(mode)) throw new Error('未知的歌回模式')
    this.reset()
    this.mode = mode
    this.results = []
    if (mode === 'off') this.tracks = []
    this.changed()
  }

  stopWorker() {
    clearTimeout(this.workerTimer)
    const child = this.child
    this.child = null
    this.working = false
    if (child) { try { child.kill() } catch {} }
  }

  load(files) {
    if (!Array.isArray(files) || files.length > 16) throw new Error('一次最多导入 16 份 LRC')
    const next = files.filter(f => typeof f?.lrc === 'string').map(parseLrc).filter(Boolean)
    if (!next.length) throw new Error('未找到有效的时间轴，请选择包含至少两行时间戳的 LRC 文件。')
    if (this.mode === 'off') this.setMode('local')
    this.add(next)
    this.message = '已导入 ' + next.length + ' 首，唱到匹配的歌词后自动跟随。'
    this.changed()
  }

  add(tracks) {
    const keep = new Map()
    for (const t of [...tracks, ...this.tracks]) {
      const key = soundText(t.title) + '|' + soundText(t.artist)
      if (!keep.has(key)) keep.set(key, t)
    }
    this.tracks = [...keep.values()].slice(0, 24)
  }

  async search(query) {
    if (this.mode !== 'auto') throw new Error('请先开启联网识曲。')
    if (!query?.trim()) throw new Error('请填写歌名。')
    if (this.request) throw new Error('正在查询，请稍候。')
    const task = this.request = new AbortController()
    this.results = []
    this.message = '正在查找同步歌词…'
    try {
      const hits = await this.lookup(query, '', task.signal)
      if (task.signal.aborted) return
      this.results = hits.map(parseLrc).filter(Boolean)
      this.message = this.results.length ? '请选择版本，听到对应唱词后自动跟随。' : '未找到同步歌词，可以换个歌名或导入 LRC。'
    } catch { if (!task.signal.aborted) this.message = '歌词服务暂时不可用，继续普通同传。' }
    finally { if (this.request === task) this.request = null; this.changed() }
  }

  select(index) {
    const track = this.results[index]
    if (!track) throw new Error('请选择有效的歌词版本。')
    this.add([track])
    this.results = []
    this.release('已选歌词，正在等候匹配的唱词。')
    this.found = track
    this.nextLookup = this.clock + 45000
    this.changed()
  }

  requestMatch() {
    if (this.mode !== 'auto') throw new Error('请先开启联网识曲。')
    if (this.request || this.manual) return
    this.release('正在收集识曲所需的声音特征…')
    this.manual = true
    this.nextCheck = this.clock
    this.changed()
  }

  release(message) {
    this.current = this.found = null
    this.index = -1
    this.adjustment = 0
    this.misses = 0
    this.message = message
    this.changed()
  }

  adjust(delta) {
    if (!this.current) return
    this.adjustment = Math.max(-30000, Math.min(30000, this.adjustment + delta))
    this.tick()
    this.changed()
  }

  get position() { return this.clock - this.start + this.adjustment }

  // Advance by received samples, not a browser timer. A paused or suspended
  // capture therefore cannot silently race ahead of the singer.
  feed(pcm, gap) {
    if (this.mode === 'off') return
    if (gap) { this.reset(); this.changed() }
    this.clock += pcm.length / 32
    if (pcm.length > WINDOW) pcm = pcm.subarray(-WINDOW)
    this.tick()
    this.ring ||= Buffer.alloc(WINDOW)
    const first = Math.min(pcm.length, WINDOW - this.cursor)
    pcm.copy(this.ring, this.cursor, 0, first)
    if (first < pcm.length) pcm.copy(this.ring, 0, first)
    this.used = Math.min(WINDOW, this.used + pcm.length)
    this.cursor = (this.cursor + pcm.length) % WINDOW
    if (this.clock < this.nextCheck || this.working || this.used < 128000) return
    const force = this.manual && this.used >= 8 * 32000
    // Fingerprint only the song section. A long chat preceding the first
    // chorus used to take up most of the first recognition sample.
    const songBytes = Math.min(this.used, Math.floor((this.clock - this.singingAt) * 32))
    const signature = this.mode === 'auto' && (force || (!this.request && !this.current && this.streak >= 1 &&
      this.clock >= this.nextLookup && songBytes >= 8 * 32000))
    this.nextCheck = this.clock + (this.manual && !force ? 700 : 2000)
    const bytes = signature ? (force ? this.used : songBytes - songBytes % 2) : 128000
    const begin = (WINDOW + this.cursor - bytes) % WINDOW
    const clip = begin + bytes <= WINDOW ? this.ring.subarray(begin, begin + bytes) :
      Buffer.concat([this.ring.subarray(begin), this.ring.subarray(0, this.cursor)])
    this.analyze({ pcm: clip, signature, force })
  }

  analyze(job) {
    const at = this.clock
    const fail = () => {
      this.stopWorker()
      this.manual = false
      this.nextCheck = this.clock + 30000
      this.singing = false
      this.streak = 0
      this.release('歌声识别暂不可用，继续普通同传。')
    }
    try {
      if (!this.child) {
        this.highMemory = 0
        const child = this.child = spawn(process.execPath, ['--max-old-space-size=112', WORKER], {
          windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
          serialization: 'advanced', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
        })
        child.on('error', () => { if (this.child === child) fail() })
        child.on('exit', () => { if (this.child === child) fail() })
      }
      const child = this.child
      this.working = true
      this.workerTimer = setTimeout(fail, 10000)
      child.once('message', (reply) => {
        if (this.child !== child) return
        clearTimeout(this.workerTimer)
        this.working = false
        if (reply.failed) { fail(); return }
        // Native ONNX allocations are outside the JS heap. Recreate only the
        // tagger between jobs if it stays large. Keep current lyric timing.
        this.highMemory = reply.rss > 384 * 1048576 ? this.highMemory + 1 : 0
        if (this.highMemory >= 3) this.stopWorker()
        if (reply.tags) this.updateTags(reply.tags)
        if (job.force) this.manual = false
        if (job.signature && (job.force || (this.singing && this.streak >= 2)) && !this.current && !this.request) {
          if (reply.print) void this.query(reply.print, at, job.force)
          else { this.message = '声音特征不足，等待下一段歌声。'; this.nextLookup = this.clock + 15000 }
        }
      })
      child.send(job, err => { if (err && this.child === child) fail() })
    } catch { fail() }
  }

  updateTags(tags) {
    const was = this.singing
    this.lastSpeechTag = tags.speech
    const afterIntro = this.clock < this.cueUntil && tags.music > .60 && tags.speech < .18
    if (singingTag(tags) || afterIntro) {
      if (!this.streak && !was) this.singingAt = Math.max(0, this.clock - 3000)
      this.streak++
      this.chat = this.quiet = 0
      if (this.streak >= 2 || (tags.singing >= .55 && tags.speech < .18)) this.singing = true
      if (this.singing && !was && !this.current && !this.request) {
        this.message = this.mode === 'auto' ? '已进入歌回，先翻译唱词，正在积累识曲片段。' : '已进入歌回，正在本机翻译唱词。可导入歌词或开启联网识曲。'
      }
    } else {
      this.streak = 0
      this.quiet++
      this.chat = tags.speech > .55 ? this.chat + 1 : 0
      const silent = this.quiet >= 3 && tags.music < .15 && tags.speech < .25
      if (this.chat >= 2 || silent || this.quiet >= 8) {
        this.singing = false
        if (this.autoRequest) {
          this.autoRequest.abort()
          if (this.request === this.autoRequest) this.request = null
          this.autoRequest = null
        }
        if (was || (this.current && this.clock - this.lastMatch > 6000)) {
          this.release('已切回普通同传，继续监听歌声。')
        }
      }
    }
    if (was && !this.singing) this.nextLookup = Math.min(this.nextLookup, this.clock + 6000)
    if (was !== this.singing) this.changed()
  }

  async query(print, at, force = false) {
    const task = this.request = new AbortController()
    if (!force) this.autoRequest = task
    this.message = '正在匹配歌曲…'
    this.nextLookup = this.clock + 20000
    this.changed()
    let title
    try {
      const hit = await this.recognize(print, task.signal)
      if (task.signal.aborted || this.current) return
      if (!hit) { this.message = this.singing ? '已检测到歌声，未识别出原曲。继续翻译唱词，可输入歌名校准。' : '未识别出原曲，可按歌名查词。'; return }
      title = hit.title
      this.found = hit
      this.message = '已识别歌曲，正在查找歌词…'
      this.changed()
      let track = this.tracks.find(t => soundText(t.title) === soundText(hit.title) &&
        (!t.artist || soundText(t.artist) === soundText(hit.artist)))
      if (!track) {
        const hits = await this.lookup(hit.title, hit.artist, task.signal)
        if (task.signal.aborted || this.current) return
        track = hits.map(parseLrc).find(Boolean)
      }
      if (!track && hit.artist) {
        // Covers and localized artist credits often differ from the listing.
        // Offer title matches, but never assume their recording offset fits.
        const alternatives = await this.lookup(hit.title, '', task.signal)
        if (task.signal.aborted || this.current) return
        this.results = alternatives.map(parseLrc).filter(Boolean)
        const matching = this.results.filter(item => soundText(item.title) === soundText(hit.title))
        if (matching.length) {
          this.add(matching.slice(0,1))
          this.message = '找到同名歌词，正在等唱词校时。可在列表中改选版本。'
          this.nextLookup = this.clock + 60000
          return
        }
      }
      if (!track) {
        this.message = '已识别歌曲，未找到对应时间轴。可手动按歌名查词或导入 LRC。'
        this.nextLookup = this.clock + 60000
        return
      }
      this.add([track])
      const position = hit.position
      if (!Number.isFinite(position) || position < 0 || position > track.lines.at(-1).at + 8000) {
        this.message = '已找到歌词，等待唱词校准进度。'
        return
      }
      this.lock(track, at - position)
    } catch {
      if (!task.signal.aborted) {
        this.message = (title ? '歌词服务' : '在线识曲') + '暂不可用，继续普通同传。'
        this.nextLookup = this.clock + 60000
      }
    } finally {
      if (this.request === task) this.request = null
      if (this.autoRequest === task) this.autoRequest = null
      if (!task.signal.aborted) this.changed()
    }
  }

  lock(track, start) {
    this.current = track
    this.results = []
    this.start = start
    this.adjustment = 0
    this.index = -1
    this.misses = this.quiet = 0
    this.lastMatch = this.clock
    this.message = '正在跟随歌词'
    this.changed()
    this.tick()
  }

  tick() {
    const track = this.current
    if (!track) return
    const position = this.position
    if (position > track.lines.at(-1).at + 8000 ||
        (!this.singing && this.clock - this.lastMatch > 20000)) {
      this.release('本段跟唱结束，已切回普通同传。')
      return
    }
    const index = lineAt(track, position)
    if (index < 0 || index === this.index) return
    // A small clock correction must never replay the previous line.
    // Manual timing changes and a clear re-lock in another verse may seek.
    if (index < this.index && this.index - index <= 2 && this.lastAdjustment === this.adjustment) return
    this.lastAdjustment = this.adjustment
    this.index = index
    const line = track.lines[index]
    if (position - line.at < 8500) this.display(track, line)
  }

  // ASR is also a timing reference. This works for a live cover whose
  // accompaniment or key differs from the studio recording.
  transcript(text, duration) {
    if (this.mode === 'off') return false
    if (/次の曲|歌いま[すし]|歌ってみ|聴いてください|聞いてください|曲目|歌わせて/.test(text)) this.cueUntil = this.clock + 26000
    if ((this.current || this.singing) && /ありがとうございました|拍手ありがとう|次の曲|コメント読|お疲れ様|続いての曲/.test(text)) {
      this.singing = false
      this.streak = 0
      this.autoRequest?.abort()
      if (this.autoRequest === this.request) this.request = null
      this.autoRequest = null
      this.release('回到聊天，等待下一首。')
      return false
    }
    const hit = matchLine(this.tracks, text, this.current, this.current ? this.position : 0)
    if (hit) {
      const elapsed = Math.max(500, Math.min(6300, duration * 1000 || 2000))
      const start = this.clock - hit.line.at - elapsed
      if (this.current !== hit.track) {
        this.request?.abort()
        this.request = this.autoRequest = null
        // Show the matched line now even when the trailing silence ran long.
        const next = hit.track.lines[hit.index + 1]
        const lag = next ? Math.min(elapsed, Math.max(0, next.at - hit.line.at - 300)) : elapsed
        this.lock(hit.track, this.clock - hit.line.at - lag)
      } else {
        this.lastMatch = this.clock
        this.misses = 0
        const drift = start - this.start
        if (Math.abs(drift) < 8000) this.start += Math.round(drift * .45)
        else if (hit.score >= .88 && Math.abs(hit.index - this.index) > 2) this.start = start
        if (hit.index > this.index || Math.abs(drift) >= 8000) this.tick()
      }
      return true
    }
    if (!this.current) return false
    this.misses++
    if ((!this.singing && this.misses >= 2) || this.misses >= 4 || (this.quiet > 0 && this.lastSpeechTag > .72)) {
      if (this.lastSpeechTag > .55) this.singing = false
      this.release('唱词未对上，已切回普通同传。')
      return false
    }
    return true
  }
}
