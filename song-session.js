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
  constructor({ changed, display, recognize = identify, lookup, readSong, onUnaligned, onLaugh, findWords = findByPhrases, suggest, assistEnabled = () => false }) {
    Object.assign(this, { changed, display, recognize, suggest, assistEnabled, readSong, onUnaligned, onLaugh, findWords })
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
      mode: this.mode, singing: this.singing, soft:this.soft && this.singing, synced: !!this.current && !this.fallback,
      locating: !!this.seeking || this.fallback, tentative: !!this.seeking && !this.seeking.trusted,
      lineNumber: this.current && !this.fallback ? this.index+1 : 0,
      lineCount: this.current?.lines.length || 0,
      elapsed: this.current ? Math.floor(Math.max(0,this.position)/1000) : 0,
      title: track?.title || '', artist: track?.artist || '', message: this.message,
      busy: !!this.request || this.manual, count: this.tracks.length,
      adjustment: this.adjustment,
      results: this.results.map(t => ({ title: t.title, artist: t.artist })),
    }
  }

  reset() {
    this.stopPositioning()
    this.history=[]
    this.lastFinalAt=this.lastDisplay=-Infinity
    this.lastProbeText=''
    this.fallback=false
    this.request?.abort()
    this.request = this.autoRequest = null
    this.manual = false
    this.streak = this.quiet = this.misses = this.chat = 0
    this.soft=false
    this.vocalLevel=0
    this.lastSoftAt=this.lastMusicAt=-Infinity
    this.lastSpeechTag = 0
    this.cueUntil = 0
    this.attempts = this.missesOnline = this.wordAttempts = 0
    this.lastVocalAt = -Infinity
    this.nextWords = this.limitedUntil = 0
    this.recentWords = []
    this.stage = ''
    this.nextAssist = 0
    this.heard = []
    this.selected = null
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
      if (this.results.length) {
        const exact=this.results.filter(t=>soundText(t.title)===soundText(query))
        this.locate(exact.length ? exact : this.results, { trusted:exact.length===1 })
      } else this.message='未找到同步歌词，可以换个歌名或导入 LRC。'
    } catch { if (!task.signal.aborted) this.message = '歌词服务暂时不可用，继续普通同传。' }
    finally { if (this.request === task) this.request = null; this.changed() }
  }

  select(index) {
    const track = this.results[index]
    if (!track) throw new Error('请选择有效的歌词版本。')
    this.request?.abort()
    this.request=this.autoRequest=null
    this.manual=false
    this.results=[]
    this.locate([track], {trusted:true, manual:true})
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
    if (this.seeking || this.current) this.results=[]
    this.stopPositioning()
    this.fallback=false
    this.current = this.found = null
    this.stage = ''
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
    if (this.seeking || this.current) this.checkPosition()
    if (this.clock < this.nextCheck || this.working || this.used < 128000) return
    const force = this.manual && this.used >= 8 * 32000
    // Fingerprint only the song section. A long chat preceding the first
    // chorus used to take up most of the first recognition sample.
    const songBytes = Math.min(this.used, Math.floor((this.clock - this.singingAt) * 32))
    const signature = this.online && this.clock>=this.limitedUntil && (force || (!this.request && !this.current && !this.seeking && this.singing &&
      this.clock >= this.nextLookup && songBytes >= 8 * 32000))
    this.nextCheck = this.clock + (this.manual && !force ? 700 : 2000)
    const songWindow = Math.min(songBytes, this.missesOnline%2 ? 10*32000 : WINDOW)
    const bytes = signature ? (force ? this.used : songWindow - songWindow % 2) : 128000
    const begin = (WINDOW + this.cursor - bytes) % WINDOW
    const clip = begin + bytes <= WINDOW ? this.ring.subarray(begin, begin + bytes) :
      Buffer.concat([this.ring.subarray(begin), this.ring.subarray(0, this.cursor)])
    this.analyze({ pcm: clip, signature, force, holding:this.singing, provider: this.domestic ? 'netease' : this.mode })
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
        if (job.signature && (job.force || this.singing) && !this.current && !this.seeking && !this.request) {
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
    const wasSoft=this.soft
    this.lastSpeechTag = tags.speech
    if (!was && !this.current && !this.seeking && tags.laughter>=.70 &&
        tags.speech<.13 && tags.singing<.05 && tags.music<.28) this.onLaugh?.()
    if (tags.music>.15 || singingTag(tags)) this.lastMusicAt=this.clock
    if (singingTag(tags)) {
      this.lastVocalAt=this.clock
      if (tags.rms>.0009) this.vocalLevel=was ? Math.max(this.vocalLevel*.96,tags.rms) : tags.rms
    }
    const afterIntro = this.clock < this.cueUntil && tags.music > .60 && tags.speech < .18
    if (singingTag(tags) || afterIntro) {
      this.soft=false
      if (!this.streak && !was) this.singingAt = Math.max(0, this.clock - 3000)
      this.streak++
      this.chat = this.quiet = 0
      if (this.streak >= 2 || (tags.singing >= .55 && tags.speech < .18)) this.singing = true
      if (this.singing && !was && !this.current && !this.seeking && !this.request) {
        this.heard = []
        this.missesOnline = this.attempts = this.wordAttempts = 0
        this.nextAssist = 0
        this.nextLookup = Math.min(this.nextLookup,this.clock+5000)
        this.stage = this.online ? '等待清晰唱段' : '仅本机检测'
        this.message = this.online ? '已进入歌回，先翻译唱词，正在积累识曲片段。' : '已进入歌回，正在本机翻译唱词。可导入歌词或开启联网识曲。'
      }
    } else {
      this.streak = 0
      this.quiet++
      // Enter on strong evidence, stay through breaths, quiet vocals and
      // short breaks. A low level alone is not evidence of a conversation.
      const talk=tags.speech>.76 && tags.singing<.035 ||
        tags.speech>.59 && tags.music<.20 && tags.singing<.016
      this.chat=talk ? this.chat+1 : 0
      const held=!!(this.current || this.seeking || this.found)
      const volumeDrop=tags.rms>0 && tags.rms<Math.min(.032,this.vocalLevel*.4)
      this.soft=was && (!talk || volumeDrop)
      const faint=tags.singing>=.013 && tags.speech<.48
      if (was && faint) this.lastSoftAt=this.lastMusicAt=this.clock
      const sinceMusic=this.clock-this.lastMusicAt
      const sinceVocal=this.clock-Math.max(this.lastVocalAt,this.lastSoftAt,this.current?this.lastMatch:-Infinity)
      const extended=sinceMusic>=(held?22000:16000) || sinceVocal>=(held?46000:28000)
      if (this.chat>=(volumeDrop?5:2) || (was && extended && this.quiet>=6)) {
        this.soft=false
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
      this.lastVocalAt=this.lastSoftAt=-Infinity
      this.history=[]
      this.selected=null
      this.results=[]
      this.heard=[]
      if (this.byWords) this.recentWords=[]
      this.intro=null
      this.nextLookup = Math.min(this.nextLookup, this.clock + 6000)
    }
    if (was !== this.singing || wasSoft!==this.soft) this.changed()
  }

  // Local-only history is independent of the much smaller set of phrases
  // eligible for network search. Manual corrections can reuse it immediately.
  rememberLine(text, at, duration) {
    if (!text || soundText(text).length<4) return
    if (this.history.some(s=>Math.abs(s.at-at)<1900 && soundText(s.text)===soundText(text))) return
    this.history.push({text:text.slice(0,100),at,duration})
    this.history=this.history.filter(s=>this.clock-s.at<=28000).sort((a,b)=>a.at-b.at).slice(-6)
  }

  stopPositioning() {
    this.probe?.abort()
    this.probe=null
    this.seeking=null
    this.nextProbe=Infinity
  }

  locate(tracks, {trusted=false,manual=false}={}) {
    if (!tracks.length) return
    this.stopPositioning()
    this.current=null
    this.fallback=false
    this.index=-1
    this.adjustment=0
    this.selected=this.found=tracks[0]
    this.seeking={tracks:tracks.slice(0,8),trusted,manual,until:this.clock+(manual?26000:18000)}
    this.stage=manual?'已选版本 · 定位中':trusted?'已识别 · 定位中':'自动核对进度'
    this.message='正在核对最近的唱词和时间轴，无需选择版本。定位时继续同传。'
    this.nextLookup=this.clock+8000
    if (this.tryPosition()) return
    this.nextProbe=this.clock
    this.changed()
    this.checkPosition()
  }

  tryPosition() {
    const job=this.seeking
    if (!job) return false
    const match=verifyCover(job.tracks,this.history,this.clock,{trusted:job.trusted,automatic:true})
    if (!match) return false
    this.add([match.track])
    this.lock(match.track,match.start)
    return true
  }

  clipAt(endAgo, bytes) {
    if (!this.ring || this.used<bytes+endAgo) return null
    const begin=(WINDOW+this.cursor-endAgo-bytes)%WINDOW
    return begin+bytes<=WINDOW ? this.ring.subarray(begin,begin+bytes) :
      Buffer.concat([this.ring.subarray(begin),this.ring.subarray(0,begin+bytes-WINDOW)])
  }

  checkPosition() {
    if (this.seeking && this.clock>=this.seeking.until) {
      this.stopPositioning()
      this.found=null
      this.stage='换段定位'
      this.message='这段唱词还未对上，继续普通同传，稍后自动换一段。'
      this.nextLookup=this.clock
      this.changed()
      return
    }
    if (!this.readSong || this.probe || this.clock<this.nextProbe || this.used<5*32000) return
    if (this.current && (!this.singing || (!this.fallback && this.clock-this.lastMatch<12000))) return
    if (this.current && this.soft && this.clock-this.lastMusicAt>5500) return
    const task=this.probe=new AbortController()
    const at=this.clock
    const job=this.seeking
    const before=!!job && !job.sampled && this.used>=10*32000
    if (job) job.sampled=true
    this.nextProbe=at+(job || this.fallback ? 4500 : 12000)
    const recent=this.clipAt(0,5*32000)
    // Copy only the older slice, as the ring keeps advancing during decode.
    const earlier=before ? Buffer.from(this.clipAt(5*32000,5*32000)) : null
    const run=async()=>{
      let fallback=''
      for (const [pcm,end] of [[recent,at],[earlier,at-5000]]) {
        if (!pcm || task.signal.aborted) break
        const text=await this.readSong(pcm,task.signal)
        if (task.signal.aborted || this.probe!==task || !text || this.clock-end>13500) continue
        this.rememberLine(text,end,5000)
        if (this.seeking) {
          if (this.tryPosition()) return
        } else if (this.current) {
          const hit=verifyCover([this.current],this.history,this.clock,{trusted:true,expected:this.start})
          if (hit && hit.at===end) this.correct(hit.start,hit.index,hit.score,hit.corroborated)
        }
        if (end===at) fallback=text
      }
      // Speech VAD can miss singing altogether. A failed positioning pass
      // may still yield a useful local caption. Do not double-publish ASR.
      if (!task.signal.aborted && (this.seeking || this.fallback) && this.singing &&
          this.clock-this.lastFinalAt>4500 && this.clock-this.lastDisplay>4100 &&
          /[ぁ-んァ-ヶ]/.test(fallback) && soundText(fallback).length>=6 &&
          this.lastProbeText!==soundText(fallback)) {
        this.lastProbeText=soundText(fallback)
        this.lastDisplay=this.clock
        this.onUnaligned?.(fallback)
      }
    }
    void run().catch(()=>{}).finally(()=>{ if (this.probe===task) this.probe=null })
  }

  async lookupWords(task) {
    // Do not upload a speech-only introduction, low-confidence instrumental
    // section or the previous stream's audio. This path never calls AI.
    const active = () => !task.signal.aborted && this.byWords && this.singing && !this.current
    const fresh = () => this.clock-this.lastVocalAt<=4500 && this.clock-this.singingAt>=5500
    if (!active()) return
    if (this.clock>this.nextWords+40000) this.recentWords=[]
    if (this.clock<this.nextWords) {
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
        this.rememberLine(text,at,5000)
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
      this.results=tracks
      this.locate(tracks)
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
    this.locate(matching.sort((a,b)=>Number(soundText(b.artist)===soundText(hint.artist))-Number(soundText(a.artist)===soundText(hint.artist))))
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
          this.locate(matching)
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
        this.locate([track],{trusted:true})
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
    this.stopPositioning()
    this.current=this.selected=this.found=track
    this.fallback=false
    this.stage='已同步'
    if (this.results.length<=1 || !this.results.includes(track)) this.results=[]
    this.start=start
    this.adjustment=0
    this.index=-1
    this.misses=this.quiet=0
    this.lastMatch=this.lastDisplay=this.clock
    this.lastCorrection=-1
    this.nextProbe=this.clock+12000
    this.message='正在跟随歌词'
    this.tick()
    this.changed()
  }

  correct(start,index,score,supported=false) {
    if (!this.current || index===this.lastCorrection) return
    const drift=start-this.start
    if (Math.abs(drift)>7500 && !supported && (score<.91 || index<this.index)) return
    // Do not keep moving a repeated line's start forward on every transcript.
    this.lastCorrection=index
    this.lastMatch=this.clock
    this.misses=0
    if (Math.abs(drift)<=3800) {
      this.start+=Math.max(-900,Math.min(900,Math.round(drift*.42)))
      if (index>this.index && score>=.84)
        this.start=Math.min(this.start,this.clock-this.current.lines[index].at)
    } else if (supported || (score>=.91 && index>this.index)) {
      this.start=start
      if (index<this.index) this.index=-1
    }
    this.tick()
  }

  resumeCaptioning() {
    if (this.fallback) return
    this.fallback=true
    this.stage='重新定位'
    this.message='歌词暂时没有推进，继续同传并在本机重新定位。'
    this.nextProbe=this.clock
    this.changed()
  }

  tick() {
    const track=this.current
    if (!track) return
    const position=this.position
    if (position>track.lines.at(-1).at+8000 ||
        (!this.singing && this.clock-this.lastMatch>20000)) {
      this.release('本段跟唱结束，已切回普通同传。')
      return
    }
    const index=lineAt(track,position)
    const old=index<0 || index===this.index || (index<this.index && this.lastAdjustment===this.adjustment)
    if (old || position-track.lines[index].at>=8000) {
      if (this.clock-this.lastDisplay>=6500) this.resumeCaptioning()
      return
    }
    this.lastAdjustment=this.adjustment
    this.index=index
    this.lastDisplay=this.clock
    if (this.fallback) {
      this.fallback=false
      this.stage='已同步'
      this.message='正在跟随歌词'
      this.changed()
    }
    this.display(track,track.lines[index])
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
      this.lastVocalAt=this.lastSoftAt=-Infinity
      this.history=[]
      this.selected=null
      this.results=[]
      this.heard=[]
      this.recentWords=[]
      this.release('回到聊天，等待下一首。')
      return false
    }
    this.lastFinalAt=this.clock
    this.rememberLine(text,this.clock,Math.min(7000,(duration||2)*1000))
    if (this.seeking) {
      if (this.tryPosition()) return true
      if (this.lastProbeText===soundText(text) && this.clock-this.lastDisplay<3100) return true
      return false
    }
    const hit = matchLine(this.current ? [this.current] : this.tracks, text, this.current, this.current ? this.position : 0)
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
        this.correct(start,hit.index,hit.score)
      }
      return !this.fallback
    }
    if (!this.current) return false
    this.misses++
    if ((!this.singing && this.misses>=2) || (!this.soft && this.chat>=2 && this.lastSpeechTag>.75)) {
      this.release('唱词未对上，已切回普通同传。')
      return false
    }
    if (this.misses>=2 || this.clock-this.lastDisplay>3700) this.resumeCaptioning()
    if (this.misses>=4 && this.singing && !this.soft) {
      this.history=this.history.filter(s=>s.at>this.lastMatch)
      this.locate([this.current],{trusted:true})
      return false
    }
    if (this.fallback) return false
    return true
  }
}
