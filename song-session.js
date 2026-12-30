import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { searchPhrases, verifyCover } from './cover-match.js'
import { identify, findLyrics, findNetEaseLyrics, findByPhrases } from './song-catalog.js'
import { lineAt, matchLine, parseLrc, soundText } from './song-lines.js'

const WORKER = fileURLToPath(new URL('./song-worker.js', import.meta.url))
const WINDOW = 12 * 32000
export const songModes = ['off', 'local', 'netease', 'netease-cover', 'auto']

export function singingTag({ singing, music, speech }) {
  return (singing >= .16 && speech < .52) || (singing >= .035 && music >= .42 && speech < .32)
}

export class SongSession {
  constructor({ changed, display, recognize = identify, lookup, readSong, findWords = findByPhrases, suggest, assistEnabled = () => false }) {
    Object.assign(this, { changed, display, recognize, suggest, assistEnabled, readSong, findWords })
    this.lookup = lookup || ((...args) => (this.domestic ? findNetEaseLyrics : findLyrics)(...args))
    this.mode = 'off'
    this.tracks = []
    this.results = []
    this.clock = 0
    this.request = null
    this.reset()
  }

  get byWords() { return this.mode === 'netease-cover' }
  get domestic() { return this.mode === 'netease' || this.byWords }
  get online() { return this.mode === 'auto' || this.domestic }

  info() {
    const track = this.current || this.found
    return {
      attempts:this.attempts, wordAttempts:this.wordAttempts, stage:this.stage, canStart:!!this.selected && !this.current,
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
    this.attempts = this.missesOnline = this.wordAttempts = 0
    this.lastVocalAt = -Infinity
    this.nextWords = this.limitedUntil = 0
    this.recentWords = []
    this.wordCandidates = []
    this.wordExpiry = 0
    this.stage = ''
    this.nextAssist = 0
    this.heard = []
    this.selected = null
    this.candidates = []
    this.intro = null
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
    if (next.length === 1) this.selected = next[0]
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
    if (!this.online) throw new Error('请先开启联网识曲。')
    if (!query?.trim()) throw new Error('请填写歌名。')
    if (this.request) throw new Error('正在查询，请稍候。')
    const task = this.request = new AbortController()
    this.results = []
    this.message = '正在查找同步歌词…'
    this.stage='按歌名查词'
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
    this.selected = this.found = track
    this.nextLookup = this.clock + 45000
    this.changed()
  }

  startSelected() {
    if (!this.selected || this.mode==='off') throw Error('请先选好一个歌词版本。')
    this.request?.abort()
    this.request = this.autoRequest = null
    this.lock(this.selected,this.clock-this.selected.lines[0].at)
  }

  requestMatch() {
    if (!this.online) throw new Error('请先开启联网识曲。')
    if (this.request || this.manual) return
    if (this.clock < this.limitedUntil) throw Error('识曲服务请求受限，请稍后再试。')
    this.release('正在收集识曲所需的声音特征…')
    this.manual = true
    this.nextCheck = this.clock
    this.changed()
  }

  release(message) {
    this.current = this.found = null
    if (this.results === this.wordCandidates) this.results=[]
    this.wordCandidates=[]
    this.stage = ''
    this.candidates = []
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
    if (gap) { this.reset(); this.results=[]; this.changed() }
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
    const signature = this.online && this.clock>=this.limitedUntil && (force || (!this.request && !this.current && this.singing &&
      this.clock >= this.nextLookup && songBytes >= 8 * 32000))
    this.nextCheck = this.clock + (this.manual && !force ? 700 : 2000)
    const songWindow = Math.min(songBytes, this.missesOnline%2 ? 10*32000 : WINDOW)
    const bytes = signature ? (force ? this.used : songWindow - songWindow % 2) : 128000
    const begin = (WINDOW + this.cursor - bytes) % WINDOW
    const clip = begin + bytes <= WINDOW ? this.ring.subarray(begin, begin + bytes) :
      Buffer.concat([this.ring.subarray(begin), this.ring.subarray(0, this.cursor)])
    this.analyze({ pcm: clip, signature, force, provider: this.domestic ? 'netease' : this.mode })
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
        if (job.signature && (job.force || this.singing) && !this.current && !this.request) {
          if (reply.print || (this.byWords && this.singing))
            void this.query(reply.print, at, job.force)
          else {
            this.stage = reply.encoderFailed ? '指纹组件不可用' : '声音特征不足'
            this.message = reply.encoderFailed ? '无法生成指纹，请检查识曲组件。仍可按歌名查词。' : '声音特征不足，等待下一段歌声。'
            this.nextLookup = this.clock + (reply.encoderFailed ? 30000 : 5500)
            this.changed()
          }
        }
      })
      child.send(job, err => { if (err && this.child === child) fail() })
    } catch { fail() }
  }

  updateTags(tags) {
    const was = this.singing
    this.lastSpeechTag = tags.speech
    if (singingTag(tags)) this.lastVocalAt = this.clock
    const afterIntro = this.clock < this.cueUntil && tags.music > .60 && tags.speech < .18
    if (singingTag(tags) || afterIntro) {
      if (!this.streak && !was) this.singingAt = Math.max(0, this.clock - 3000)
      this.streak++
      this.chat = this.quiet = 0
      if (this.streak >= 2 || (tags.singing >= .55 && tags.speech < .18)) this.singing = true
      if (this.singing && !was && !this.current && !this.request) {
        this.heard = []
        this.missesOnline = this.attempts = this.wordAttempts = 0
        this.wordCandidates = []
        this.nextAssist = 0
        this.nextLookup = Math.min(this.nextLookup,this.clock+5000)
        this.stage = this.online ? '等待清晰唱段' : '仅本机检测'
        this.message = this.online ? '已进入歌回，先翻译唱词，正在积累识曲片段。' : '已进入歌回，正在本机翻译唱词。可导入歌词或开启联网识曲。'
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
    if (was && !this.singing) {
      this.lastVocalAt=-Infinity
      this.heard=[]
      if (this.byWords) this.recentWords=[]
      this.intro=null
      this.nextLookup = Math.min(this.nextLookup, this.clock + 6000)
    }
    if (was !== this.singing) this.changed()
  }

  confirmWords() {
    if (!this.byWords || !this.singing || this.current || this.clock>this.wordExpiry) return false
    const verified = verifyCover(this.wordCandidates, this.heard, this.clock)
    if (!verified) return false
    this.add([verified.track])
    this.lock(verified.track, verified.start)
    return true
  }

  async lookupWords(task) {
    // Do not upload a speech-only introduction, low-confidence instrumental
    // section or the previous stream's audio. This path never calls AI.
    const active = () => !task.signal.aborted && this.byWords && this.singing && !this.current
    const fresh = () => this.clock-this.lastVocalAt<=4500 && this.clock-this.singingAt>=5500
    if (!active()) return
    if (this.confirmWords()) return
    if (this.clock>this.nextWords+40000) this.recentWords=[]
    if (this.clock<this.nextWords) {
      if (this.wordCandidates.length && this.clock<=this.wordExpiry) {
        this.stage='候选待核对'
        this.message='正在用下一句核对候选歌词，也可手动选择版本。'
      }
      return
    }
    if (!fresh()) {
      this.stage='等待清晰唱段'
      this.message='刚才的声音更像伴奏或说话，暂不发送唱词。'
      return
    }
    const phrases = () => searchPhrases(this.heard,this.clock,this.singingAt,this.recentWords)
    let words=phrases()
    // Speech VAD may ignore sustained singing. Reuse the existing recognizer
    // for one local pass. No second ASR model and no duplicate subtitles.
    if (!words.length && this.readSong && this.used>=5*32000 && this.ring) {
      const at=this.clock
      const begin=(WINDOW+this.cursor-5*32000)%WINDOW
      const pcm=begin+5*32000<=WINDOW ? this.ring.subarray(begin,begin+5*32000) :
        Buffer.concat([this.ring.subarray(begin),this.ring.subarray(0,this.cursor)])
      this.stage='本机补听唱词'
      this.message='没有清晰分句，正在本机识别最近 5 秒歌声。'
      this.changed()
      const text=await this.readSong(pcm,task.signal)
      if (!active() || !fresh()) return
      words=phrases()
      if (!words.length && text && searchPhrases([{text,at}],this.clock,this.singingAt,this.recentWords).length) {
        this.heard.push({text,at,duration:5000})
        if (this.heard.length>3) this.heard.shift()
        words=phrases()
      }
    }
    if (!words.length) {
      this.stage='等待有效唱词'
      this.message='暂未听清新的日文唱词，正在继续翻译。可以输入歌名查词。'
      this.nextLookup=Math.min(this.nextLookup,this.clock+6500)
      return
    }
    this.recentWords=[...this.recentWords,...words.map(soundText)].slice(-10)
    this.nextWords=this.clock+20000
    this.wordAttempts++
    this.stage='按唱词找歌'
    this.message='已发往网易云 '+words.length+' 条短语，正在本机核对时间轴。'
    this.changed()
    try {
      const signal=AbortSignal.any([task.signal,AbortSignal.timeout(14500)])
      const rows=await this.findWords(words,signal)
      if (!active()) return
      const tracks=rows.slice(0,4).map(parseLrc).filter(Boolean)
      if (!tracks.length) {
        this.stage='唱词未命中'
        this.message='未查到匹配的同步歌词，稍后换一段重试。'
        return
      }
      this.wordExpiry=this.clock+32000
      this.wordCandidates=tracks
      if (this.confirmWords()) return
      this.results=tracks
      this.stage='候选待核对'
      this.message='找到 '+tracks.length+' 个候选，正在核对下一句。也可以手动选择版本。'
    } catch (err) {
      if (!active()) return
      const limit=err.message==='HTTP 429'
      this.stage=limit?'唱词查询限流':'唱词查询失败'
      this.message=limit?'网易云请求受限，1 分钟后再试。':'网易云歌词检索暂不可用，继续翻译，不会转发到其他服务。'
      if (limit) this.limitedUntil=this.nextWords=this.nextLookup=this.clock+60000
    }
  }

  // Live covers can have a different backing track. If a title was
  // explicitly announced, or the user opted into text-based matching,
  // verify candidate lyrics against local ASR before following a timecode.
  async cover(task) {
    const named=this.intro && this.clock<this.intro.until ? this.intro.title : ''
    let hint=named ? {title:named,artist:''} : null
    if (!hint && this.byWords) return this.lookupWords(task)
    if (!hint && this.suggest && this.assistEnabled() && this.heard.length>=2 && this.clock>=this.nextAssist) {
      this.nextAssist=this.clock+50000
      this.stage='正在按唱词找歌'
      this.message='正在用已配置的 AI 识别唱词对应的歌名。'
      this.changed()
      try { hint=await this.suggest(this.heard.map(x=>x.text),task.signal) }
      catch { if(!task.signal.aborted){this.stage='AI 查询失败';this.message='请检查 API 配置，仍会继续尝试指纹识别。'};return }
    }
    if(!hint?.title || task.signal.aborted || this.current) return
    this.intro=null
    this.stage='正在核对候选歌词'
    this.changed()
    const rows=await this.lookup(hint.title,'',task.signal)
    if(task.signal.aborted || this.current) return
    const matching=rows.map(parseLrc).filter(t=>t && soundText(t.title)===soundText(hint.title))
    if(!matching.length) {this.stage='未找到对应歌词';return}
    this.results=matching
    const ordered=this.candidates=matching.sort((a,b)=>Number(soundText(b.artist)===soundText(hint.artist))-Number(soundText(a.artist)===soundText(hint.artist)))
    for(const sample of [...this.heard].reverse()){
      for(const track of ordered){
        const hit=matchLine([track],sample.text,null,0)
        if(!hit || hit.score<.79 || hit.line.key.length<6) continue
        this.add([track])
        this.lock(track,sample.at-hit.line.at-sample.duration)
        return
      }
    }
    // Only expose unverified versions for selection, no blind synchronization.
    this.stage='等待确认版本'
    this.message='找到可能的版本，请选择后按唱词校时。仍会继续识曲。'
  }

  async query(print, at, force = false) {
    const task = this.request = new AbortController()
    if (!force) this.autoRequest = task
    if (print) this.attempts++
    this.stage=print?'指纹识别中':'等待有效唱词'
    this.message = this.domestic ? '正在向网易云音乐匹配歌曲…' : '正在向 Shazam 匹配歌曲…'
    this.nextLookup = this.clock + 12000
    this.changed()
    let title
    try {
      const hit = print ? await this.recognize(print, task.signal) : null
      if (task.signal.aborted || this.current) return
      if (!hit) {
        this.missesOnline++
        this.stage=print?'指纹未命中':'声音特征不足'
        this.nextLookup=this.clock+(this.missesOnline<3?8000:20000)
        this.message = this.singing ? (this.byWords ? '指纹未命中，正在等下一段清晰唱词。' : '暂未匹配原曲，将换一段重试。翻唱可选「网易云 · 翻唱」或按歌名查词。') : '未识别出原曲，可按歌名查词。'
        if (this.singing) await this.cover(task)
        return
      }
      title = hit.title
      this.found = hit
      this.stage='已识别，正在查词'
      this.message = '已识别歌曲，正在查找歌词…'
      this.changed()
      let track = this.tracks.find(t => soundText(t.title) === soundText(hit.title) &&
        (!t.artist || soundText(t.artist) === soundText(hit.artist)))
      if (!track) {
        const hits = await this.lookup(hit.title, hit.artist, task.signal, hit)
        if (task.signal.aborted || this.current) return
        track = hits.map(parseLrc).find(Boolean)
      }
      if (!track && (hit.artist || hit.id)) {
        // Covers and localized artist credits often differ from the listing.
        // Offer title matches, but never assume their recording offset fits.
        const alternatives = await this.lookup(hit.title, '', task.signal)
        if (task.signal.aborted || this.current) return
        this.results = alternatives.map(parseLrc).filter(Boolean)
        const matching = this.results.filter(item => soundText(item.title) === soundText(hit.title))
        if (matching.length) {
          this.stage='已找到同名歌词'
          this.selected=matching[0]
          this.add(matching.slice(0,1))
          this.message = '找到同名歌词，正在等唱词校时。可在列表中改选版本。'
          this.nextLookup = this.clock + 60000
          return
        }
      }
      if (!track) {
        this.stage='已识别，无同步歌词'
        this.message = '已识别歌曲，未找到对应时间轴。可手动按歌名查词或导入 LRC。'
        this.nextLookup = this.clock + 60000
        return
      }
      this.add([track])
      this.selected=track
      this.stage='等待唱词校时'
      const position = hit.position
      if (!Number.isFinite(position) || position < 0 || position > track.lines.at(-1).at + 8000) {
        // Include words already heard while the fingerprint and LRC were in flight.
        for (const sample of [...this.heard].reverse()) {
          if (this.clock - sample.at > 12000) continue
          const match = matchLine([track], sample.text, null, 0)
          if (match && match.score >= .79 && match.line.key.length >= 6) {
            this.lock(track, sample.at - match.line.at - sample.duration)
            return
          }
        }
        this.nextLookup = this.clock + 60000
        this.message = '已找到歌词，等待唱词校准进度。'
        return
      }
      this.lock(track, at - position)
    } catch (err) {
      if (!task.signal.aborted) {
        const status=/^HTTP \d{3}$/.test(err.message)?' '+err.message:''
        const catalog=title || this.stage==='正在核对候选歌词'
        this.stage = (catalog?'查词失败':'识曲连接失败')+status
        this.message = this.stage+'，继续翻译唱词，稍后自动重试。'
        this.nextLookup = this.clock + (status.includes('429')?60000:20000)
        if (status.includes('429')) this.limitedUntil=this.nextLookup
        if (!catalog && this.singing && !status.includes('429')) {
          try { await this.cover(task) } catch { if(!task.signal.aborted) this.stage='查词失败' }
        }
      }
    } finally {
      if (this.request === task) this.request = null
      if (this.autoRequest === task) this.autoRequest = null
      if (!task.signal.aborted) this.changed()
    }
  }

  lock(track, start) {
    this.current = this.selected = track
    this.wordCandidates=[]
    this.candidates=[]
    this.stage='已同步'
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
    if (this.online) {
      const intro=text.match(/(?:次の曲は|次に歌うのは|お聴きください|曲名は)[、\s]*[「『]([^」』]{2,48})[」』]/u)
      const announced = intro || text.match(/^(?:それでは|では|えーと|えっと)?[、\s]*(?:次の曲は|次に歌うのは|曲名は)[、\s]*([^。、！？「」]{2,32}?)(?:です|になります|を歌います)[。！\s]*$/u)
      if(announced && !/[0-9０-９]{5,}|http|どうしよう|何にし|なんだろ|どうする|秘密|こちら|これから|まだ決/.test(announced[1]))
        this.intro={title:announced[1],until:this.clock+60000}
      if(this.singing && !this.current && soundText(text).length>=5 && !announced) {
        const seconds = Math.min(7000,(duration||2)*1000)
        if (!this.byWords || (this.clock - seconds >= this.singingAt-300 && this.clock-this.lastVocalAt<=4500)) {
          this.heard.push({text:text.slice(0,100),at:this.clock,duration:seconds})
          if(this.heard.length>3) this.heard.shift()
        }
      }
    }
    if (/次の曲|歌いま[すし]|歌ってみ|聴いてください|聞いてください|曲目|歌わせて/.test(text)) this.cueUntil = this.clock + 26000
    if ((this.current || this.singing) && /ありがとうございました|拍手ありがとう|次の曲|コメント読|お疲れ様|続いての曲/.test(text)) {
      this.singing = false
      this.streak = 0
      this.autoRequest?.abort()
      if (this.autoRequest === this.request) this.request = null
      this.autoRequest = null
      this.lastVocalAt=-Infinity
      this.heard=[]
      this.recentWords=[]
      this.release('回到聊天，等待下一首。')
      return false
    }
    if (this.byWords && this.singing && !this.current && this.wordCandidates.length && this.confirmWords()) return true
    let hit = matchLine(this.tracks, text, this.current, this.current ? this.position : 0)
    if (!hit && !this.current && this.singing && this.candidates.length) {
      for(const track of this.candidates){
        const line=matchLine([track],text,null,0)
        if(line && line.score>=.79 && line.line.key.length>=6) {
          this.add([track]); hit=line; break
        }
      }
    }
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
