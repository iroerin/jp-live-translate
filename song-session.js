import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { searchPhrases, verifyCover, verifyBursts, independentPhrases, cueAnchors, alignedStart } from './cover-match.js'
import { identify, findLyrics, findNetEaseLyrics, findByPhrases, vocalRecord } from './song-catalog.js'
import { lineAt, matchLine, parseLrc, soundText } from './song-lines.js'

const WORKER = fileURLToPath(new URL('./song-worker.js', import.meta.url))
const WINDOW = 12 * 32000
export const songModes = ['off', 'local', 'netease', 'netease-cover', 'auto']

export function singingTag({ singing, music, speech }) {
  return (singing >= .16 && speech < .52) || (singing >= .035 && music >= .42 && speech < .32)
}

// Metadata only. Fold readings only inside a song query or a real title
// announcement. In conversation 医学 is normally medicine.
const titles=[
  {title:'花の唄',read:/^(?:花|はな)の(?:うた|歌|唄)$/u,artist:/Aimer|エメ/iu},
  {title:'First Love',read:/^(?:(?:first|frist)love|ふぁーすとら[ぶゔ])$/u,artist:/宇多田ヒカル|utada/iu},
  {title:'いますぐ輪廻',read:/^(?:今|いま)す[ぐく](?:輪廻|輪回|りんね)$|^imasugurinne$/u,
    artist:/なきそ|nakiso|初音ミク/iu},
  {title:'イガク',read:/^(?:いがく|医学|異学|igaku)$/u,artist:/原口(?:沙輔|さすけ)|sasuke.?haraguchi|haraguchi.?sasuke|重音テト/iu},
]
// Strip explicit release labels only. Keep subtitles like "(Part II)"
// and keep each edition's actual timing and artist in the picker.
const editionLabel=/\s*(?:[([【]\s*|[-–—]\s+)(?:[^()[\]【】]{0,36}\s+)?(?:ver(?:sion)?\.?|live|acoustic|remaster(?:ed)?(?:\s+\d{4})?|remix|カバー|cover|ライブ(?:版)?|バージョン|现场版|翻唱版)\s*[)\]】]?\s*$/iu
const cleanTitle=s=>s.normalize('NFKC').replace(/\s*[(【\[]?(?:feat(?:uring)?\.?\s+|[（(](?:cover|カバー|off[ -]?vocal|instrumental|カラオケ)).*$/iu,'').replace(editionLabel,'').trim()
const titleInfo=s=>{
  const record=vocalRecord(s)
  return titles.find(t=>t.title===record?.title || t.read.test(soundText(cleanTitle(s))))
}
const canonicalTitle=s=>titleInfo(s)?.title||s
const titleKey=s=>soundText(canonicalTitle(cleanTitle(s)))
const sameSong=(a,b)=>!!a&&!!b&&titleKey(a)===titleKey(b)
const sameEdition=(a,b)=>a.title===b.title && a.artist===b.artist &&
  a.lines[0].at===b.lines[0].at && a.lines.length===b.lines.length && a.durationMs===b.durationMs
function announcement(text) {
  const s=text.normalize('NFKC').trim()
  if (/[0-9]{5,}|http|どうしよう|何にし|なんだろ|どうする|秘密|こちら|これから|まだ決|パスワード|住所|電話番号|メール|アカウント|@/iu.test(s)) return ''
  const quote=s.match(/(?:次の曲は|次に歌うのは|お聴きください|曲名は|続いては)[、\s]*[「『]([^」』]{2,48})[」』]/u)
  const named=s.match(/^(?:それでは|では|えーと|えっと|じゃあ)?[、\s]*(?:次の曲は|次に歌うのは|曲名は|次の曲、)[、\s]*([^。、!?「」]{2,32}?)(?:です|になります|を歌います)[。!\s]*$/u)
  const raw=quote?.[1]||named?.[1]
  if (raw && !/[^\p{Letter}\p{Number}ー ・ー!〜～-]/u.test(raw)) return canonicalTitle(raw.replace(/^.{1,14}さんの/u,'').trim())
  // Unquoted and less structured cues can only resolve to local, known
  // titles. Never forward arbitrary words adjacent to a cue as metadata.
  const intro=s.match(/(?:^|[、。 ]|次は?|さんの|の曲|続いては|曲目は?|では|じゃあ|聴いてください)\s*[「『]?(今す[ぐく](?:輪廻|りんね)|います[ぐく](?:輪廻|りんね)|イガク|いがく|医学|異学|(?:花|はな)の(?:歌|唄|うた)|(?:first|First|FIRST|frist) ?(?:love|Love|LOVE)|ファーストラ[ブヴ])[」』]?[、 ]*(?:を?歌(?:います|わせて|っていきます)|いきます|行きます|聴いてください|聞いてください|歌うよ|歌うね)/u)
  if (intro) return canonicalTitle(intro[1])
  return ''
}

export class SongSession {
  constructor({ changed, display, recognize = identify, lookup, readSong, onUnaligned, onChat, onLaugh, findWords = findByPhrases, suggest, assistEnabled = () => false }) {
    Object.assign(this, { changed, display, recognize, suggest, assistEnabled, readSong, onUnaligned, onChat, onLaugh, findWords })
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

  get fast() { return this.online && this.singing && !this.current && this.clock-this.singingAt<30000 }
  get trial() { return this.seeking?.trial }
  get playing() { return this.current || this.trial?.track }
  get canSample() {
    if (this.trial) return this.attempts<this.trial.mixLimit && this.clock<this.trial.until &&
      !this.chat && this.clock-Math.max(this.lastVocalAt,this.lastSoftAt)<5000
    return !this.current && (!this.seeking || (this.fast && !this.seeking.trusted && this.seeking.automatic))
  }

  stopExtras() {
    this.signals=[]
    this.quietTask?.abort()
    this.quietTask=null
    this.titleTask?.abort()
    this.titleTask=null
    this.backingTask?.abort()
    this.wordTask?.abort()
    this.backingTask=this.wordTask=null
    this.lead=this.supportTrack=null
    this.instrumentAt=-Infinity
    this.generation=(this.generation||0)+1
  }

  limitRequests() {
    this.limitedUntil=this.nextLookup=this.nextWords=this.clock+60000
    if (this.trial) this.pinTrial()
    this.request?.abort()
    this.request=this.autoRequest=null
    this.stopExtras()
    this.stage='识曲限流 HTTP 429'
    this.message='服务暂时限流，1 分钟后再试。'
    this.changed()
  }

  info() {
    const playing=this.playing, trial=this.trial
    const track = playing || (this.seeking && this.selected) || this.found
    return {
      searchSeconds:this.singing && !this.current ? Math.floor((this.clock-this.singingAt)/1000) : 0,
      backingAttempts:this.backingAttempts, backingKind:this.backingKind,
      attempts:this.attempts, wordAttempts:this.wordAttempts, stage:trial?'试跟中':this.alignment?'已锁定 · 校时中':this.stage, canStart:!!this.selected && !playing,
      mode: this.mode, singing: this.singing, soft:this.soft && this.singing, synced: !!playing,
      locating: !!this.seeking && !trial, tentative: !!this.seeking && !this.seeking.trusted && !trial,
      reviewSeconds:trial ? Math.max(1,Math.ceil((trial.until-this.clock)/1000)) : 0,
      duration: playing ? Math.ceil(playing.durationMs/1000) : 0,
      currentIndex: this.results.indexOf(playing),
      lineNumber: playing ? this.index+1 : 0,
      lineCount: playing?.lines.length || 0,
      elapsed: playing ? Math.floor(Math.max(0,this.position)/1000) : 0,
      title: track?.title || '', artist: track?.artist || '',
      message: trial ? '已按首选跟词，最多自动纠正一次。手动校时或选歌会立即锁定。' :
        this.alignment ? '正在本机用后续唱词校准一次，歌词继续滚动。手动校时优先。' : this.message,
      busy: (!!this.request && !trial) || this.manual, count: this.tracks.length,
      adjustment: this.adjustment, playbackId:playing ? this.playbackId : 0,
      results: this.results.map(t => ({ title: t.title, artist: t.artist })),
    }
  }

  reset() {
    this.stopExtras()
    this.nextQuietRead=0
    this.preludeAt=null
    this.pulseRuns=0
    this.lastPulseAt=-Infinity
    this.sideRing=null
    this.backingAttempts=0
    this.backingKind=''
    this.stopPositioning()
    this.history=[]
    this.lastTalk=null
    this.lastFinalAt=this.lastDisplay=-Infinity
    this.lastProbeText=''
    this.results=[]
    this.chatCueAt=this.chatSince=-Infinity
    this.listenAfter=0
    this.request?.abort()
    this.request = this.autoRequest = null
    this.manual = false
    this.fastVocal=false
    this.uncertainHit=null
    this.weakWindows=0
    this.lastWeakAt=-Infinity
    this.softOnset=null
    this.speechLevel=0
    this.streak = this.quiet = this.chat = 0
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
    this.pinTrial()
    if (this.mode === 'off') this.setMode('local')
    this.stopAlignment()
    this.stopExtras()
    this.request?.abort()
    this.request=this.autoRequest=null
    this.manual=false
    if (this.seeking) { this.stopPositioning(); this.found=null; this.stage='' }
    for (const track of next) track.local=true
    this.add(next)
    this.results=next
    if (!this.current) this.selected = next.length===1 ? next[0] : null
    this.message = this.current ? '已导入歌词。选择新版本后再切换，当前歌曲继续滚动。' :
      '已导入 ' + next.length + ' 首，匹配后自动跟随，也可以手动选择。'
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
    this.pinTrial()
    query=canonicalTitle(query.trim())
    this.stopAlignment()
    if(this.autoRequest && this.autoRequest===this.request){
      this.request.abort()
      this.request=this.autoRequest=null
    }
    if (this.request) throw new Error('正在查询，请稍候。')
    this.stopExtras()
    // An explicit search owns the next choice. Its results must not be
    // cancelled by the countdown for a previous automatic candidate.
    if (this.seeking?.automatic) {
      this.stopPositioning()
      this.selected=this.found=null
    }
    const task = this.request = new AbortController()
    this.message = '正在查找同步歌词…'
    if (!this.current) this.stage='按歌名查词'
    this.changed()
    try {
      const hits = await this.lookup(query, '', task.signal)
      if (task.signal.aborted) return
      const tracks = hits.map(parseLrc).filter(Boolean)
      if (tracks.length) {
        this.results=tracks
        if (this.current) {
          this.message='选中候选后切换歌曲，当前歌词会继续滚动。'
        } else {
          const exact=tracks.filter(t=>sameSong(t.title,query))
          this.locate(exact.length ? exact : tracks, { trusted:exact.length===1 })
        }
      } else this.message='未找到同步歌词，可以换个歌名或导入 LRC。'
    } catch {
      if (!task.signal.aborted) this.message = this.current ? '查词失败，当前歌词继续滚动。' : '歌词服务暂不可用，继续普通同传。'
    }
    finally { if (this.request === task) this.request = null; this.changed() }
  }

  select(index) {
    const track = this.results[index]
    if (!track) throw new Error('请选择有效的歌词版本。')
    if (this.trial?.track===track) this.pinTrial()
    this.stopExtras()
    this.request?.abort()
    this.request=this.autoRequest=null
    this.manual=false
    if (this.current!==track) this.locate([track], {trusted:true, manual:true})
    this.changed()
  }

  startSelected() {
    if (!this.selected || this.mode==='off') throw Error('请先选好一个歌词版本。')
    this.pinTrial()
    this.request?.abort()
    this.request = this.autoRequest = null
    this.lock(this.selected,this.clock-this.selected.lines[0].at,false,false)
  }

  requestMatch() {
    if (!this.online) throw new Error('请先开启联网识曲。')
    if (this.playing || this.seeking?.confirmed || this.request || this.manual) return
    if (this.clock < this.limitedUntil) throw Error('识曲服务请求受限，请稍后再试。')
    this.stopExtras()
    this.release('正在收集识曲所需的声音特征…')
    this.manual = true
    this.nextCheck = this.clock
    this.changed()
  }

  release(message) {
    if (this.seeking || this.current) this.results=[]
    this.selected=null
    this.stopPositioning()
    this.current = this.found = null
    this.stage = ''
    this.index = -1
    this.adjustment = 0
    this.message = message
    this.changed()
  }

  // The next song starts with fresh evidence. No pending lookup, old speech
  // window or trailing ASR result should bring back the previous song.
  finish(message='已结束跟词，继续普通同传。') {
    if (!this.current && !this.seeking && !this.singing) return
    this.request?.abort()
    this.request=this.autoRequest=null
    this.stopExtras()
    this.sideRing=null
    this.fastVocal=false
    this.weakWindows=0
    this.lastWeakAt=-Infinity
    this.softOnset=null
    this.speechLevel=0
    this.uncertainHit=null
    this.lastPulseAt=-Infinity
    this.pulseRuns=0
    this.preludeAt=null
    this.manual=this.singing=this.soft=false
    this.streak=this.chat=this.quiet=this.cueUntil=0
    this.chatSince=this.chatCueAt=this.lastVocalAt=this.lastSoftAt=this.lastMusicAt=-Infinity
    this.history=[]
    this.lastTalk=null
    this.results=[]
    this.selected=this.intro=null
    this.heard=[]
    this.recentWords=[]
    this.lastProbeText=''
    this.listenAfter=this.clock+5000
    this.nextLookup=this.listenAfter
    this.used=this.cursor=0
    this.release(message)
  }

  adjust(delta,playbackId) {
    if (!this.playing || (playbackId!=null && playbackId!==this.playbackId)) return
    if (![0,-500,500,-1000,1000,-2000,2000].includes(delta)) throw Error('无效的时间调整。')
    this.pinTrial()
    this.stopAlignment()
    this.stage='已锁定'
    // Zero restores the calibrated time anchor. An early click near the
    // outro must not skip past the track and close the timing controls.
    const target=delta===0 ? 0 : this.adjustment+delta
    const limit=Math.max(30000,Math.min(600000,this.current.durationMs))
    const latest=Math.floor((this.current.durationMs-(this.clock-this.start)-1)/500)*500
    if (target>latest && target>this.adjustment) {
      this.message='已到歌曲末尾，不能再提前。可推迟或从首句跟词。'
    } else if (Math.abs(target)>limit) {
      this.message='已到校时范围边缘，可归零或从首句跟词。'
    } else {
      this.adjustment=target
      this.message=target===0 ? '已恢复本次定位。' : '校时已生效。可以连续点按，归零可恢复本次定位。'
      this.tick(true)
    }
    this.changed()
  }

  get position() { return this.clock - this.start + this.adjustment }

  // Advance by received samples, not a browser timer. A paused or suspended
  // capture therefore cannot silently race ahead of the singer.
  feed(pcm, gap, side=null) {
    if (this.mode === 'off') return
    if (gap) {
      this.pinTrial()
      if (this.seeking?.confirmed) this.completePass(this.seeking)
      if (this.current) {
        // A discontinuity invalidates the classifier window, not the track.
        this.stopAlignment()
        this.stopWorker()
        this.used=this.cursor=this.chat=0
        this.history=[]
        this.lastTalk=null
        this.chatCueAt=this.chatSince=-Infinity
      } else { this.reset(); this.changed() }
    }
    this.clock += pcm.length / 32
    if (pcm.length > WINDOW) {
      pcm = pcm.subarray(-WINDOW)
      if (side) side=side.subarray(-WINDOW)
    }
    this.tick()
    this.ring ||= Buffer.alloc(WINDOW)
    const first = Math.min(pcm.length, WINDOW - this.cursor)
    pcm.copy(this.ring, this.cursor, 0, first)
    if (first < pcm.length) pcm.copy(this.ring, 0, first)
    if (this.online && !this.playing && side?.length===pcm.length) {
      this.sideRing ||= Buffer.alloc(WINDOW)
      side.copy(this.sideRing,this.cursor,0,first)
      if (first<side.length) side.copy(this.sideRing,0,first)
    } else this.sideRing=null
    this.used = Math.min(WINDOW, this.used + pcm.length)
    this.cursor = (this.cursor + pcm.length) % WINDOW
    if (this.seeking) this.checkPosition()
    if (this.alignment) this.checkAlignment()
    if (this.clock < this.nextCheck || this.working || this.used < 128000) return
    const force = this.manual && this.used >= 8 * 32000
    // Fingerprint only the song section. A long chat preceding the first
    // chorus used to take up most of the first recognition sample.
    const songBytes = Math.min(this.used, Math.floor((this.clock - this.singingAt) * 32))
    const needed=this.domestic ? 6 : 8
    const signature = this.online && this.clock>=this.limitedUntil && (force || (!this.request && this.canSample && this.singing &&
      this.clock >= this.nextLookup && songBytes >= needed * 32000))
    this.nextCheck = this.clock + (this.manual && !force ? 700 : this.online && !this.current &&
      (this.streak===1 || (this.fast && !this.attempts)) ? 1000 : 2000)
    const songWindow = Math.min(songBytes, this.missesOnline%2 ? 10*32000 : WINDOW)
    const bytes = signature ? (force ? this.used : songWindow - songWindow % 2) : 128000
    const begin = (WINDOW + this.cursor - bytes) % WINDOW
    const clip = begin + bytes <= WINDOW ? this.ring.subarray(begin, begin + bytes) :
      Buffer.concat([this.ring.subarray(begin), this.ring.subarray(0, this.cursor)])
    const compare=signature && !force && this.fast && !this.trial && this.backingAttempts<3 && !this.backingTask &&
      this.clock-this.lastMusicAt<5000 && this.chat===0
    const lead=compare && this.lead && this.clock-this.lead.at<=12000 ? this.lead.pcm : null
    if (compare) this.lead=null
    this.analyze({ pcm:clip, signature, force, holding:this.singing, provider:this.domestic?'netease':this.mode,
      compare, lead, side:compare && !lead ? this.clipAt(0,6*32000,this.sideRing) : null })
  }

  analyze(job) {
    const at = this.clock, generation=this.generation
    const fail = () => {
      this.stopWorker()
      this.manual = false
      this.pinTrial()
      if (this.seeking?.confirmed) this.completePass(this.seeking)
      if (this.current) {
        this.chat=0
        this.nextCheck=this.clock+8000
        this.message='检测暂不可用，歌词继续滚动。停唱时可点「回到杂谈」。'
        this.changed()
        return
      }
      this.stopExtras()
      this.request?.abort()
      this.request=this.autoRequest=null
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
        if (at<this.listenAfter) return
        if (reply.tags) this.updateTags(reply.tags)
        if (job.force) this.manual = false
        if (job.signature && generation===this.generation && (job.force || this.singing) && this.canSample && !this.request &&
            this.clock>=this.limitedUntil) {
          if (reply.backing && this.fast && !this.chat) void this.compareBacking(reply.backing,at)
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
    const clear=singingTag(tags)
    const cue=this.clock<this.cueUntil
    const named=cue && this.intro && this.clock<this.intro.until
    // Rapid syllables may score primarily as speech. Require consecutive
    // windows with a vocal cue plus musical evidence. A beat alone is BGM.
    const rhythm=tags.rhythmic||0
    const beat=(tags.pulse||0)>=.17 && tags.music>=.49 && (tags.laughter||0)<.23
    const possiblePulse=beat && tags.speech<.90 && (tags.singing>=.006 || rhythm>=.006 ||
      (tags.speech>.035 && tags.speech<.62 && tags.music>=.78))
    this.pulseRuns=possiblePulse ? (this.clock-this.lastPulseAt<=3200 ? this.pulseRuns+1 : 1) : 0
    if(possiblePulse)this.lastPulseAt=this.clock
    if (!was && tags.speech>.7 && tags.rms>.001) this.speechLevel=Math.min(.16,tags.rms)
    const quietVoice=tags.rms>=.00016 && tags.rms<Math.max(.024,this.speechLevel*.32) && (tags.laughter||0)<.18
    const sustained=quietVoice && tags.speech<.28 && tags.sustain>=.18 && tags.singing>=.006 &&
      (tags.music>=.10 || tags.singing>=.025)
    const quietSinging=sustained || (quietVoice && tags.music>=.24 && tags.speech<.48 &&
      (tags.singing>=.014 || (named && tags.singing>=.006)))
    // A soft phrase needs consecutive vocal windows, not just low RMS or
    // a pitched instrument. A brief dip may keep the onset, never grant it.
    const softCue=quietSinging && tags.speech<.28 && (sustained || tags.singing>=.014)
    if (this.softOnset && (this.clock-this.softOnset.last>3200 || tags.speech>=.32 || tags.laughter>=.18))
      this.softOnset=null
    if (softCue && this.clock>=this.listenAfter) {
      this.softOnset ||= {first:this.clock,start:Math.max(0,this.clock-Math.min(3000,tags.span||3000))}
      this.softOnset.last=this.clock
    }
    const confirmedSoft=softCue && this.softOnset && this.clock-this.softOnset.first>=1500
    const pulseVocal=beat && this.pulseRuns>=2 && tags.speech<.90 &&
      (tags.singing>=.012 || rhythm>=.009 || (named && tags.music>=.62))
    const weak=!clear && (quietSinging || pulseVocal || (tags.music>=.53 && tags.speech<.84 && (tags.laughter||0)<.27 &&
      (rhythm>=.043 || (tags.singing>=.022 && tags.beat>=.07 && tags.speech<.64) ||
       (named && (tags.singing>=.009 || rhythm>=.008) && (tags.beat>=.025 || tags.music>=.82)))))
    this.weakWindows=weak ? (this.clock-this.lastWeakAt<=3200 ? this.weakWindows+1 : 1) : 0
    if (weak) this.lastWeakAt=this.clock
    const fastVocal=weak && (was || named || confirmedSoft || pulseVocal || rhythm>=.08 || this.weakWindows>=2)
    if ((quietVoice && (tags.speech>.32 || quietSinging || clear)) ||
        (was && !this.current && fastVocal)) void this.recoverQuiet()
    if (tags.music>.15 || clear) this.lastMusicAt=this.clock
    // A quiet lead-in used to open song mode while permanently excluding
    // its phrases from recognition. Keep isolated weak frames local.
    if (clear || confirmedSoft) {
      this.lastVocalAt=this.clock
      if (tags.rms>.0009) this.vocalLevel=was ? Math.max(this.vocalLevel*.96,tags.rms) : tags.rms
    }
    // Save at most one six-second prelude locally, and only after two
    // speech-free music windows. Never query on ordinary chat with BGM.
    if (this.online && !was && !this.current && !this.seeking && this.clock>=this.listenAfter) {
      if ((tags.music>.65 || (quietVoice && tags.music>.32)) && tags.speech<.14 &&
          tags.singing<.03 && !quietSinging) {
        if (this.clock-this.instrumentAt<=2800 && this.used>=6*32000)
          this.lead={at:this.clock,pcm:Buffer.from(this.clipAt(0,6*32000))}
        this.instrumentAt=this.clock
      } else if (!clear && !weak) {
        this.instrumentAt=-Infinity
        if (tags.speech>.3 || this.clock-(this.lead?.at ?? 0)>3500) this.lead=null
      }
    }
    const afterIntro = this.clock < this.cueUntil && tags.music > (named && quietVoice ? .30 : .60) && tags.speech < .18
    if(!was && !this.streak) this.preludeAt=afterIntro && !clear && !fastVocal ? Math.max(0,this.clock-3000) : null
    if (!was && this.clock<this.listenAfter) return
    if (clear || afterIntro || fastVocal) {
      const rhythmicStart=(fastVocal && !quietSinging) || (clear && tags.music>=.57 &&
        (rhythm>=.067 || (tags.beat>=.125 && tags.speech>=.19)))
      if (fastVocal) this.lastSoftAt=this.clock
      if (!was && !this.streak) this.fastVocal=false
      if (rhythmicStart || (clear && beat)) this.fastVocal=true
      this.lastTalk=null
      this.chatCueAt=this.chatSince=-Infinity
      this.soft=false
      if (!this.streak && !was) this.singingAt = confirmedSoft ? this.softOnset.start :
        Math.max(0, this.clock - (fastVocal && this.weakWindows>1?5000:3000))
      this.streak++
      this.chat = this.quiet = 0
      if (confirmedSoft || this.streak >= 2 || (tags.singing >= .55 && tags.speech < .18)) this.singing = true
      if (this.singing && !was && !this.current && !this.seeking && !this.request) {
        this.heard = []
        this.missesOnline = this.attempts = this.wordAttempts = this.backingAttempts = 0
        this.backingKind=''
        this.supportTrack=null
        this.nextAssist = 0
        this.uncertainHit=null
        this.nextLookup = Math.min(this.nextLookup,this.clock+5000)
        this.stage = confirmedSoft ? '检测到轻声演唱' : this.fastVocal ? '检测到节奏型演唱' : this.online ? '等待清晰唱段' : '仅本机检测'
        this.message = this.online ? '已进入歌回，先翻译唱词，正在积累识曲片段。' : '已进入歌回，正在本机翻译唱词。可导入歌词或开启联网识曲。'
        if (this.online && this.clock>=this.limitedUntil && this.intro && this.clock<this.intro.until)
          void this.checkTitle()
      }
    } else {
      this.streak = 0
      this.quiet++
      // Enter on strong evidence, stay through breaths, quiet vocals and
      // short breaks. A low level alone is not evidence of a conversation.
      const protectedVocal=was && (this.fastVocal || !!titleInfo(this.playing?.title||''))
      const spokenOverBeat=protectedVocal && beat && this.clock-this.chatCueAt>5500
      const talk=!spokenOverBeat && (tags.speech>.76 && tags.singing<.035 ||
        tags.speech>.59 && tags.music<.20 && tags.singing<.016)
      if (talk && !this.chat) this.chatSince=this.clock
      this.chat=talk ? this.chat+1 : 0
      const held=!!(this.seeking || this.found)
      const volumeDrop=tags.rms>0 && tags.rms<Math.min(.032,this.vocalLevel*.4)
      this.soft=was && (!talk || volumeDrop)
      const faint=tags.singing>=.013 && tags.speech<.48
      if (was && faint) this.lastSoftAt=this.lastMusicAt=this.clock
      if (this.playing) {
        // Four-second classifier windows overlap. A single spoken aside,
        // silence, a breath or a long instrumental is not a song boundary.
        const cue=this.clock-this.chatCueAt<=5500 && this.chatCueAt>=this.chatSince-2000
        const required=cue ? 2 : protectedVocal && tags.music>.42 ? 7 : volumeDrop ? 6 : tags.music>.42 ? 5 : 4
        if (this.chat>=required && this.clock-this.chatSince>=(required-1)*1500) {
          // Return the latest complete utterance from the transition once.
          // Do not replay an aside if the performance has already resumed.
          const recent=this.lastTalk
          this.finish('已听到持续说话，回到杂谈。')
          if (recent && this.clock-recent.at<=6000) this.onChat?.(recent.text)
        } else if (wasSoft!==this.soft) this.changed()
        return
      }
      const sinceMusic=this.clock-this.lastMusicAt
      const sinceVocal=this.clock-Math.max(this.lastVocalAt,this.lastSoftAt)
      const extended=sinceMusic>=(held?22000:16000) || sinceVocal>=(held?46000:28000)
      if (this.chat>=(volumeDrop?5:was && this.fastVocal && tags.music>.42?4:2) || (was && extended && this.quiet>=6)) {
        if (was) this.finish('已切回普通同传，继续监听歌声。')
        return
      }
    }
    if (was !== this.singing || wasSoft!==this.soft) this.changed()
  }

  get betweenLines() {
    if(!this.playing)return false
    const line=this.playing.lines[this.index],next=this.playing.lines[this.index+1]
    return (this.index<0 || this.position-line.at>=8000) && !!next && next.at-this.position>1200
  }

  async readClip(pcm,signal) {
    const result=await this.readSong(pcm,signal,true)
    return typeof result==='string' ? {text:result} : result||{}
  }

  async recoverQuiet() {
    if (!this.readSong || !this.onUnaligned || this.quietTask || this.probe || this.alignment?.probe || this.wordTask ||
        this.seeking || (this.current && !this.betweenLines) || this.clock<this.nextQuietRead ||
        this.clock<5000 || this.clock<this.listenAfter || this.clock-this.lastFinalAt<5300 || this.clock-this.lastDisplay<5000 ||
        this.used<5*32000 || !this.ring) return
    const task=this.quietTask=new AbortController(),at=this.clock
    this.nextQuietRead=at+5500
    try {
      const {text,timing}=await this.readClip(Buffer.from(this.clipAt(0,5*32000)),task.signal)
      if(task.signal.aborted || this.quietTask!==task || this.seeking || (this.current && !this.betweenLines) ||
        this.clock-at>2900 || this.lastFinalAt>at-4800 || this.lastDisplay>at-4700 || !text)return
      const key=soundText(text)
      if(key.length<5 || new Set(key).size<4 || !/[ぁ-んァ-ヶ]/u.test(text) ||
          key===this.lastProbeText || this.history.some(s=>soundText(s.text)===key)) return
      this.rememberLine(text,at,5000,timing)
      if (this.alignment) {
        this.alignSample({text,at,duration:5000,timing})
        if (!this.betweenLines) return
      }
      if (this.byWords && this.singing && !this.current && at-5000>=this.singingAt &&
          at>=this.lastVocalAt-3000 && this.clock-this.lastVocalAt<=4500 && !this.chat) {
        this.heard.push({text:text.slice(0,100),at,duration:5000})
        this.heard=this.heard.slice(-3)
      }
      this.lastProbeText=key;this.lastDisplay=this.clock
      this.onUnaligned(text)
    } catch {} finally { if(this.quietTask===task)this.quietTask=null }
  }

  // Local-only history is independent of the much smaller set of phrases
  // eligible for network search. Manual corrections can reuse it immediately.
  rememberLine(text, at, duration, timing) {
    if (!text || soundText(text).length<2) return
    if (this.history.some(s=>Math.abs(s.at-at)<1900 && soundText(s.text)===soundText(text))) return
    this.history.push({text:text.slice(0,100),at,duration,timing})
    this.history=this.history.filter(s=>this.clock-s.at<=28000).sort((a,b)=>a.at-b.at).slice(-8)
  }

  stopPositioning() {
    this.stopAlignment()
    this.probe?.abort()
    this.probe=null
    this.seeking=null
    this.nextProbe=Infinity
  }

  locate(tracks, {trusted=false,manual=false,automatic=false}={}) {
    if (!tracks.length) return
    if (this.trial && automatic) {
      // A new page may add rivals. It never resets the review window or
      // rewinds the line already playing.
      this.seeking.tracks=tracks.slice(0,8)
      if (!this.tryPosition()) this.changed()
      return
    }
    const track=tracks[0]
    const sameTitle=this.current && soundText(track.title)===soundText(this.current.title)
    const fromIntro=this.preludeAt!=null && this.singing
    const manualPrelude=manual && !this.singing && vocalRecord(track.title)?.soft
    const estimate=sameTitle ? this.start-this.adjustment : fromIntro ? this.preludeAt :
      manualPrelude ? this.clock : (this.singing ? this.singingAt : this.clock)-track.lines[0].at
    // Keep a running local probe and its original deadline while new
    // search results arrive. A manual change always starts a fresh pass.
    const prior=automatic && this.seeking?.automatic && !this.seeking.confirmed ? this.seeking : null
    if (!prior) this.stopPositioning()
    this.current=null
    this.index=-1
    this.adjustment=0
    this.selected=this.found=track
    // A manual choice or a known recording during singing needs just one
    // bounded initial pass. An uncertain title may need more evidence.
    const confirmed=trusted && (manual || this.singing)
    this.seeking=Object.assign(prior || {},{tracks:tracks.slice(0,8),trusted,confirmed,estimate,automatic,
      until:confirmed ? this.clock+3200 : prior?.until ?? this.clock+18000})
    this.stage=manual?'已选歌曲 · 首次定位':trusted?'已识别 · 首次定位':'自动核对候选'
    this.message=confirmed ? '正在用刚才的唱词确定起点。' : '正在核对候选，匹配后自动跟词，也可手动选择。'
    if (confirmed) {
      this.stopExtras()
      // A slower result from the concurrent mix must not replace a
      // confirmed title while the local recognizer determines its start.
      this.request?.abort()
      this.request=this.autoRequest=null
    }
    if (!prior && (!this.fast || !automatic)) this.nextLookup=this.clock+8000
    if (this.tryPosition()) return
    if (!prior || confirmed) this.nextProbe=this.clock
    this.checkPosition()
    this.changed()
  }

  // A single leading result may already be right even if the exact cue
  // cannot be located. Start displaying it now. One review spans the
  // existing 20-second phrase cooldown plus a short allowance for lookup.
  followLead(job,match,heard) {
    if (job.trial || !this.domestic || !job.automatic || job.confirmed) return false
    const endorsed=t=>this.canConfirm(titleKey(t.title)) && this.signals.some(s=>
      s.kind!=='backing' && s.key===titleKey(t.title) && this.clock-s.at<25000)
    const track=match && !match.ambiguous && endorsed(match.track) ? match.track : job.tracks.find(endorsed)
    if (!track) return false
    const estimate=this.preludeAt ?? (this.singingAt-track.lines[0].at)
    const anchor=match && match.track===track ? match :
      verifyCover([track],heard,this.clock,{automatic:true,allowNear:true,pickRepeat:true,expected:estimate})
    this.start=anchor?.start ?? (this.clock-estimate<track.durationMs-2000 ? estimate : this.clock-track.lines[0].at)
    job.until=this.clock+(this.byWords ? 24000 : 12000)
    job.trial={track,until:job.until,started:this.clock,estimated:!anchor,
      mixLimit:this.attempts+2,wordLimit:this.wordAttempts+1}
    this.selected=this.found=track
    this.playbackId=(this.playbackId||0)+1
    this.index=-1
    this.adjustment=0
    this.sideRing=this.lead=null
    this.nextProbe=this.clock+4000
    this.tick()
    this.changed()
    return true
  }

  pinTrial() {
    if (this.trial) this.lock(this.trial.track,this.start,this.trial.estimated)
  }

  tryPosition(pickRepeat=false) {
    const job=this.seeking
    if (!job) return false
    if (job.trial && this.clock>=job.until) { this.pinTrial();return true }
    if (job.trial && this.chat) return false
    const heard=job.automatic ? this.history.filter(s=>s.at>=this.singingAt) : this.history
    const deciding=job.automatic && !job.confirmed && this.singing
    const repeat=pickRepeat || deciding
    let match=verifyCover(job.tracks,heard,this.clock,{
      trusted:job.trusted,automatic:true,pickRepeat:repeat,expected:repeat ? job.estimate : null,
      allowNear:deciding, titleKey,
    })
    const weak=match?.partial || match?.ambiguous ? match : null
    if (weak) match=null
    // A different search leader can overturn an estimate if it also
    // fits a new local line. Ranking alone cannot replace scrolling text.
    if (job.trial?.estimated && weak && !weak.ambiguous && weak.score>=.8 &&
        weak.at>job.trial.started && !sameSong(weak.track.title,job.trial.track.title) &&
        this.signals.some(s=>s.kind==='words' && s.key===titleKey(weak.track.title))) {
      this.lock(weak.track,weak.start)
      return true
    }
    // A background-only title must agree with a local vocal phrase or the
    // announcement. Do not promote arbitrary BGM purely on a timer.
    if (!match && !weak && !job.trial && job.automatic && this.supportTrack && job.tracks.includes(this.supportTrack)) {
      match=verifyCover([this.supportTrack],heard,this.clock,{
        trusted:true,automatic:true,pickRepeat,expected:pickRepeat?job.estimate:null,
      })
    }
    if (!match && !weak && (job.trusted || this.fastVocal || (deciding && this.byWords) || job.tracks.some(t=>titleInfo(t.title))))
      match=verifyBursts(job.tracks,heard,this.clock,pickRepeat?job.estimate:null,titleKey)
    // Clear local timing outranks search order. If no phrase located a
    // position, independent sources may still establish the title. Only
    // then allow the short, one-time pass with an estimated start.
    if (!match && deciding) {
      const winner=this.corroborated(job.tracks)
      if (winner) {
        if (job.trial) {
          const estimate=this.preludeAt ?? (this.singingAt-winner.lines[0].at)
          const anchor=verifyCover([winner],heard,this.clock,{trusted:true,automatic:true,pickRepeat:true,expected:estimate})
          if (!anchor && sameSong(winner.title,job.trial.track.title)) this.pinTrial()
          else this.lock(winner,anchor?.start ?? (this.clock-estimate<winner.durationMs-2000 ? estimate : this.clock-winner.lines[0].at),!anchor)
          return true
        }
        this.locate([winner],{trusted:true,automatic:true})
        return true
      }
      return this.followLead(job,weak,heard)
    }
    if (!match) return false
    this.lock(match.track,match.start)
    return true
  }

  completePass(job) {
    if (this.seeking!==job || this.tryPosition(true) || !job.confirmed) return
    const track=job.tracks[0]
    const start=this.clock-job.estimate < track.durationMs-2000 ?
      job.estimate : this.clock-track.lines[0].at
    this.lock(track,start,true)
  }

  clipAt(endAgo, bytes, ring=this.ring) {
    if (!ring || this.used<bytes+endAgo) return null
    const begin=(WINDOW+this.cursor-endAgo-bytes)%WINDOW
    return begin+bytes<=WINDOW ? ring.subarray(begin,begin+bytes) :
      Buffer.concat([ring.subarray(begin),ring.subarray(0,begin+bytes-WINDOW)])
  }

  checkPosition() {
    const job=this.seeking
    if (!job) return
    if (this.clock>=job.until) {
      if (job.trial) { this.pinTrial(); return }
      if (job.confirmed) { this.completePass(job); return }
      this.stopPositioning()
      this.found=null
      this.stage='换段定位'
      this.message='这段唱词还未对上，继续普通同传，稍后自动换一段。'
      this.nextLookup=this.clock
      this.changed()
      return
    }
    if (this.probe || this.clock<this.nextProbe) return
    this.nextProbe=this.clock+4500
    if (job.trial && this.byWords && this.wordAttempts<job.trial.wordLimit && this.nextWords>this.clock)
      this.nextProbe=Math.min(this.nextProbe,this.nextWords)
    if (!this.readSong || this.used<5*32000) { this.completePass(job); return }
    const task=this.probe=new AbortController()
    const at=this.clock
    const before=!job.trial && !job.sampled && this.used>=10*32000
    job.sampled=true
    const recent=this.clipAt(0,5*32000)
    // Copy only the older slice, as the ring keeps advancing during decode.
    const earlier=before ? Buffer.from(this.clipAt(5*32000,5*32000)) : null
    const run=async()=>{
      let fallback=''
      for (const [pcm,end] of [[recent,at],[earlier,at-5000]]) {
        if (!pcm || task.signal.aborted) break
        const {text,timing}=await this.readClip(pcm,task.signal)
        if (task.signal.aborted || this.probe!==task || !text || this.clock-end>13500) continue
        this.rememberLine(text,end,5000,timing)
        if (this.tryPosition()) return
        if (end===at) fallback=text
      }
      // If sustained singing never produced a normal ASR segment, one
      // fresh, eligible clip can still correct the initial word result.
      if (job.trial && this.byWords && !task.signal.aborted && this.seeking===job &&
          this.wordAttempts<job.trial.wordLimit && this.clock>=this.nextWords &&
          this.clock-at<3000 && at-5000>=this.singingAt && !this.chat &&
          this.clock-this.lastVocalAt<=4500 && this.clock-this.lastFinalAt>4500 &&
          searchPhrases([{text:fallback,at}],this.clock,this.singingAt,this.recentWords).length) {
        this.heard=[...this.heard,{text:fallback,at,duration:5000}].slice(-3)
        void this.wordsAfterMiss().catch(()=>{})
      }
      // Speech VAD can miss singing altogether. A failed positioning pass
      // may still yield a useful local caption. Do not double-publish ASR.
      if (!task.signal.aborted && !job.confirmed && !job.trial && this.seeking && this.singing &&
          this.clock-this.lastFinalAt>4500 && this.clock-this.lastDisplay>4100 &&
          /[ぁ-んァ-ヶ]/.test(fallback) && soundText(fallback).length>=6 &&
          this.lastProbeText!==soundText(fallback)) {
        this.lastProbeText=soundText(fallback)
        this.lastDisplay=this.clock
        this.onUnaligned?.(fallback)
      }
    }
    void run().catch(()=>{}).finally(()=>{
      if (this.probe!==task) return
      this.probe=null
      this.completePass(job)
    })
  }

  // A clearly named song can be searched in parallel, without sending
  // the sentence around it. Keep fingerprint and manual correction active.
  async checkTitle() {
    const cue=this.intro
    cue.asked=true
    const task=this.titleTask=new AbortController()
    try {
      const signal=AbortSignal.any([task.signal,AbortSignal.timeout(6500)])
      const rows=await this.lookup(cue.title,'',signal)
      if (signal.aborted || this.intro!==cue || !this.singing || !this.canSample) return
      const tracks=rows.map(parseLrc).filter(t=>t && sameSong(t.title,cue.title))
      const info=titleInfo(cue.title)
      if (info) tracks.sort((a,b)=>Number(info.artist.test(b.artist))-Number(info.artist.test(a.artist)))
      if (tracks.length) {
        this.supportTrack=tracks[0]
        this.offer(tracks)
      }
    } catch(err) {
      if (!task.signal.aborted && err.message==='HTTP 429') this.limitRequests()
    } finally {
      if (this.titleTask===task) this.titleTask=null
    }
  }

  canConfirm(key) {
    return !!key && this.singing && !this.chat && this.clock>=this.listenAfter &&
      this.clock-Math.max(this.lastVocalAt,this.lastSoftAt)<10000 &&
      (!this.intro || this.clock>=this.intro.until || key===titleKey(this.intro.title))
  }

  // Count independent evidence, never list length, retries, elapsed time
  // or a second edition of the same result. Keep only this performance.
  corroborated(tracks) {
    const winners=new Map()
    for (const track of tracks) {
      const key=titleKey(track.title)
      if (winners.has(key) || !this.canConfirm(key)) continue
      const signals=this.signals.filter(s=>s.key===key && this.clock-s.at<(s.kind==='words'?45000:25000))
      const words=signals.filter(s=>s.kind==='words').map(s=>s.phrase)
      const mix=signals.filter(s=>s.kind==='mix')
      const backing=signals.some(s=>s.kind==='backing')
      const named=this.intro && this.clock<this.intro.until
      const independent=words.some((a,i)=>words.slice(i+1).some(b=>independentPhrases(a,b)))
      if (independent || (words.length && (mix.length || backing || named)) ||
          (mix.length && (backing || named || mix.some(s=>s.at-mix[0].at>=5300))) ||
          (named && backing)) winners.set(key,track)
    }
    return winners.size===1 ? [...winners.values()][0] : null
  }

  offer(tracks, {source='',at=this.clock,leaders=[]}={}) {
    const job=this.seeking
    if (!tracks.length || this.current || (job && (!job.automatic || job.confirmed))) return
    const signals=this.signals.filter(s=>this.clock-s.at<45000)
    if (source==='mix' || source==='backing' || source==='runnerUp')
      signals.push({kind:source,key:titleKey(tracks[0].title),at})
    for (const {track,phrase} of leaders) {
      const key=titleKey(track.title)
      if (!signals.some(s=>s.key===key && s.phrase===phrase))
        signals.push({kind:'words',key,at,phrase})
    }
    this.signals=signals.slice(-16)
    // Preserve alternate versions for correction. An unrelated background
    // result must not displace the primary candidate or cancel its probe.
    const previous=job?.tracks || []
    const combined=source==='backing' ? [...previous,...tracks] : [...tracks,...previous]
    if (this.supportTrack) combined.push(this.supportTrack)
    const all=[]
    for (const track of combined) {
      if (!all.some(t=>sameEdition(t,track))) all.push(track)
    }
    if (this.intro && this.clock<this.intro.until) {
      const named=this.intro.title
      all.sort((a,b)=>Number(sameSong(b.title,named))-Number(sameSong(a.title,named)))
    }
    this.results=all.slice(0,8)
    if (job?.trial && !this.results.includes(job.trial.track)) {
      const i=this.results.findIndex(t=>sameEdition(t,job.trial.track))
      if (i>=0) this.results[i]=job.trial.track
      else this.results=[...this.results.slice(0,7),job.trial.track]
    }
    if (this.supportTrack && !this.results.includes(this.supportTrack))
      this.supportTrack=this.results.find(t=>soundText(t.title)===soundText(this.supportTrack.title)) || null
    this.locate(this.results,{automatic:true})
  }

  async compareBacking({print,kind}, at) {
    if (!this.fast || !this.canSample || this.backingTask || !print || this.clock<this.limitedUntil ||
        this.backingAttempts>=3 || this.clock-at>4500) return
    const task=this.backingTask=new AbortController()
    const active=()=>!task.signal.aborted && this.backingTask===task && this.canSample && this.singing
    const signal=AbortSignal.any([task.signal,AbortSignal.timeout(7500)])
    this.backingAttempts++
    this.backingKind=kind
    this.changed()
    try {
      const hit=await this.recognize(print,signal)
      if (!active() || !hit?.title) return
      // Karaoke records are often indexed without timed text. Try the vocal
      // edition under the same name, still using only the selected provider.
      const title=hit.title.replace(/\s*[（(\[【-]?\s*(?:off[\s-]*vocal|instrumental|karaoke|カラオケ|伴奏)(?:\s*(?:ver\.?|version))?\s*[）)\]】]?$/iu,'').trim() || hit.title
      if (this.intro && this.clock<this.intro.until && !sameSong(this.intro.title,title)) return
      let rows=await this.lookup(hit.title,hit.artist||'',signal,hit)
      if (!active()) return
      let tracks=rows.map(parseLrc).filter(t=>t && (sameSong(t.title,hit.title)||sameSong(t.title,title)))
      if (!tracks.length && (hit.id || hit.artist || title!==hit.title)) {
        rows=await this.lookup(title,'',signal)
        if (!active()) return
        tracks=rows.map(parseLrc).filter(t=>t && soundText(t.title)===soundText(title))
      }
      if (!tracks.length) return
      this.supportTrack=tracks[0]
      this.offer(tracks,{source:'backing',at})
    } catch (err) {
      if (active() && err.message==='HTTP 429') this.limitRequests()
    } finally {
      if (this.backingTask===task) this.backingTask=null
    }
  }

  async wordsAfterMiss() {
    if (!this.byWords || this.wordTask || !this.singing || this.current || this.clock<this.limitedUntil ||
        (this.seeking && (!this.seeking.automatic || this.seeking.confirmed)) ||
        (this.trial && this.wordAttempts>=this.trial.wordLimit)) return
    const task=this.wordTask=new AbortController()
    try { await this.lookupWords(task) }
    finally {
      if (this.wordTask===task) { this.wordTask=null; this.changed() }
    }
  }

  async lookupWords(task) {
    // Do not upload a speech-only introduction, low-confidence instrumental
    // section or the previous stream's audio. This path never calls AI.
    const active = () => !task.signal.aborted && this.byWords && this.singing && !this.current
    const fresh = () => !this.chat && this.clock-this.lastVocalAt<=4500 && this.clock-this.singingAt>=5500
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
      const {text,timing}=await this.readClip(pcm,task.signal)
      if (!active() || !fresh()) return
      words=phrases()
      if (!words.length && text && searchPhrases([{text,at}],this.clock,this.singingAt,this.recentWords).length) {
        this.rememberLine(text,at,5000,timing)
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
      const signal=AbortSignal.any([task.signal,AbortSignal.timeout(this.fast?10000:14500)])
      const rows=await this.findWords(words,signal, early=>{
        if (!active()) return
        const candidates=early.map(parseLrc).filter(Boolean)
        const match=verifyCover(candidates,this.history,this.clock,{automatic:true})
        // Before the remaining candidates arrive, require TWO observations
        // or a corroborating independent backing match.
        if (match && (match.corroborated || (this.supportTrack &&
            soundText(this.supportTrack.title)===soundText(match.track.title)))) this.offer(candidates)
      })
      if (!active()) return
      const tracks=[],leaders=[]
      let runnerUp=false
      for (const [index,row] of rows.slice(0,4).entries()) {
        const track=parseLrc(row)
        if (!track) continue
        if (!tracks.length && row.bestRank===2) runnerUp=true
        tracks.push(track)
        // An adapter without per-query ranks can supply one lead at most.
        for (const i of row.firstFor ?? (index===0 ? [0] : []))
          if (words[i]) leaders.push({track,phrase:soundText(words[i])})
      }
      if (!tracks.length) {
        this.stage='唱词未命中'
        this.message='未查到匹配的同步歌词，稍后换一段重试。'
        return
      }
      this.offer(tracks,{leaders,source:runnerUp && !leaders.length?'runnerUp':''})
    } catch (err) {
      if (!active()) return
      const limit=err.message==='HTTP 429'
      this.stage=limit?'唱词查询限流':'唱词查询失败'
      this.message=limit?'网易云请求受限，1 分钟后再试。':'网易云歌词检索暂不可用，继续翻译，不会转发到其他服务。'
      if (limit) this.limitRequests()
    }
  }

  // Live covers can have a different backing track. If a title was
  // explicitly announced, or the user opted into text-based matching,
  // verify candidate lyrics against local ASR before following a timecode.
  async cover(task) {
    const named=this.intro && !this.intro.asked && this.clock<this.intro.until ? this.intro.title : ''
    let hint=named ? {title:named,artist:''} : null
    if (!hint && this.byWords) {
      // Once the mix has missed, the permitted lyric lookup must not block
      // a new sample. Manual corrections and session changes cancel both.
      if (this.request===task) this.request=null
      if (this.autoRequest===task) this.autoRequest=null
      return this.wordsAfterMiss()
    }
    if (!hint && this.suggest && this.assistEnabled() && this.heard.length>=2 && this.clock>=this.nextAssist) {
      this.nextAssist=this.clock+50000
      this.stage='正在按唱词找歌'
      this.message='正在用已配置的 AI 识别唱词对应的歌名。'
      this.changed()
      try { hint=await this.suggest(this.heard.map(x=>x.text),task.signal) }
      catch { if(!task.signal.aborted){this.stage='AI 查询失败';this.message='请检查 API 配置，仍会继续尝试指纹识别。'};return }
    }
    if(!hint?.title || task.signal.aborted || this.current) return
    if (named) this.intro.asked=true
    this.stage='正在核对候选歌词'
    this.changed()
    const rows=await this.lookup(hint.title,'',task.signal)
    if(task.signal.aborted || this.current) return
    const matching=rows.map(parseLrc).filter(t=>t && sameSong(t.title,hint.title))
    if(!matching.length) {this.stage='未找到对应歌词';return}
    this.offer(matching.sort((a,b)=>Number(soundText(b.artist)===soundText(hint.artist))-Number(soundText(a.artist)===soundText(hint.artist))))
  }

  async query(print, at, force = false) {
    const task = this.request = new AbortController()
    if (!force) this.autoRequest = task
    if (print) this.attempts++
    this.stage=print ? (this.backingTask?'混音和伴奏核对中':'指纹识别中') : '等待有效唱词'
    this.message = this.domestic ? '正在向网易云音乐匹配歌曲…' : '正在向 Shazam 匹配歌曲…'
    const quick=!force && this.fast
    this.nextLookup=quick ? at+6800 : this.clock+12000
    this.changed()
    let title
    try {
      const sig=quick ? AbortSignal.any([task.signal,AbortSignal.timeout(4200)]) : task.signal
      const hit = print ? await this.recognize(print, sig) : null
      if (task.signal.aborted || this.current) return
      if (!hit) {
        this.missesOnline++
        this.stage=print?'指纹未命中':'声音特征不足'
        this.nextLookup=quick ? at+(this.missesOnline<3?6800:8200) : this.clock+(this.missesOnline<3?8000:20000)
        this.message = this.singing ? (this.byWords ? '指纹未命中，正在等下一段清晰唱词。' : '暂未匹配原曲，将换一段重试。翻唱可选「网易云 · 翻唱」或按歌名查词。') : '未识别出原曲，可按歌名查词。'
        if (this.singing) await this.cover(task)
        return
      }
      title = hit.title
      const named=this.intro && this.clock<this.intro.until ? this.intro.title : ''
      const conflict=named && !sameSong(named,title)
      const repeat=this.uncertainHit && sameSong(this.uncertainHit.title,title) &&
        at-this.uncertainHit.at>=5300 && at-this.uncertainHit.at<25000
      // A lone match during speech-like vocals can be the backing track.
      // Accept corroboration by local words, the announcement, or a second
      // independent time window. A conflicting announcement needs local proof.
      const cautious=!force && this.singing && (conflict || (!repeat && !named &&
        (this.fastVocal || (!!titleInfo(title) && !titleInfo(title).artist.test(hit.artist||'')))))
      if (cautious) this.uncertainHit={title,at}
      if (conflict && !force && this.singing && !repeat) {
        this.missesOnline++
        this.stage='报曲与指纹不一致'
        this.message='保留报出的曲名，换一段声音核对。'
        if (!this.titleTask) await this.cover(task)
        return
      }
      this.found = hit
      this.stage='已识别，正在查词'
      this.message = '已识别歌曲，正在查找歌词…'
      this.changed()
      let track = this.tracks.find(t => soundText(t.title) === soundText(hit.title) &&
        (!t.artist || soundText(t.artist) === soundText(hit.artist)))
      if (!track) {
        const signal=quick ? AbortSignal.any([task.signal,AbortSignal.timeout(4800)]) : task.signal
        const hits = await this.lookup(hit.title, hit.artist, signal, hit)
        if (task.signal.aborted || this.current) return
        const tracks = hits.map(parseLrc).filter(t=>t && sameSong(t.title,hit.title))
        if (tracks.length>1 && !cautious && !this.trial) this.results=tracks
        track = tracks[0]
      }
      if (!track && (hit.artist || hit.id)) {
        // Covers and localized artist credits often differ from the listing.
        // Offer title matches, but never assume their recording offset fits.
        const signal=quick ? AbortSignal.any([task.signal,AbortSignal.timeout(4800)]) : task.signal
        const alternatives = await this.lookup(hit.title, '', signal)
        if (task.signal.aborted || this.current) return
        const matching = alternatives.map(parseLrc).filter(item=>item && sameSong(item.title,hit.title))
        if (matching.length) {
          this.offer(matching,{source:'mix',at})
          return
        }
      }
      if (!track) {
        this.stage='已识别，无同步歌词'
        this.message = '已识别歌曲，未找到对应时间轴。可手动按歌名查词或导入 LRC。'
        this.nextLookup = quick ? at+8500 : this.clock + 60000
        return
      }
      if (this.trial || cautious || !sameSong(track.title,hit.title)) {
        this.missesOnline++
        this.offer([track],{source:'mix',at})
        if (!this.current && this.byWords && !this.titleTask) await this.wordsAfterMiss()
        return
      }
      this.add([track])
      this.selected=track
      this.stage='等待唱词校时'
      const position = hit.position
      if (!Number.isFinite(position) || position < 0 || position >= track.durationMs) {
        this.locate([track],{trusted:true,manual:force})
        return
      }
      this.lock(track, at - position)
    } catch (err) {
      if (!task.signal.aborted) {
        const status=/^HTTP \d{3}$/.test(err.message)?' '+err.message:''
        const catalog=title || this.stage==='正在核对候选歌词'
        this.stage = (catalog?'查词失败':'识曲连接失败')+status
        this.message = this.stage+'，继续翻译唱词，稍后自动重试。'
        this.nextLookup = quick ? at+7500 : this.clock+20000
        if (status.includes('429')) this.limitRequests()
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

  // This pass cannot search for, replace, or release the locked song. Work
  // in capture time so a suspended stream never consumes the deadline.
  stopAlignment() {
    this.alignment?.probe?.abort()
    this.alignment=null
  }

  beginAlignment(estimated) {
    const lead=Math.max(0,this.current.lines[0].at-this.position)
    const recent=this.history.filter(s=>s.at>=this.singingAt && this.clock-s.at<=11000 && s.timing)
    this.alignment={
      since:this.clock, until:this.clock+20000+Math.min(20000,lead), estimated,
      anchors:recent.slice(-3).flatMap(s=>cueAnchors(this.current,s)),
      next:this.clock+5000, lastFinal:-Infinity, reads:0, probe:null,
    }
  }

  alignSample(sample) {
    const pass=this.alignment
    if (!pass || this.clock>=pass.until || this.chat || sample.at<=pass.since ||
        sample.at>this.clock || this.clock-sample.at>3500) return
    const found=cueAnchors(this.current,sample)
    // A VAD cut can split a long line in two. Join only disjoint slices
    // with adjacent tokens, retaining the original sample-clock origin.
    const previous=pass.previous
    pass.previous=sample.timing ? sample : null
    if (previous && sample.timing && !found.length) {
      const left=previous.timing, right=sample.timing
      const gap=sample.at-sample.duration-previous.at
      const shift=previous.duration+gap
      if (gap>=-1 && gap<=1200 && shift+right.times[0]-left.times.at(-1)<=1600) {
        const timing={key:left.key+right.key,times:left.times.concat(right.times.map(ms=>ms+shift))}
        found.push(...cueAnchors(this.current,{timing,at:sample.at,duration:sample.duration+shift}))
      }
    }
    if (!found.length) return
    pass.anchors=pass.anchors.filter(a=>this.clock-a.onset<=17000).concat(found).slice(-96)
    pass.next=Math.max(pass.next,sample.at+4000)
    this.tryAlignment(pass)
  }

  tryAlignment(pass) {
    const start=alignedStart(this.current,pass.anchors,pass.since,this.clock,this.start,pass.estimated)
    if (start==null) return
    this.stopAlignment()
    const delta=this.start-start
    this.stage='已锁定 · 已对齐'
    this.message='已核对唱词，按当前时间轴继续滚动。'
    // Ignore normal variation in syllable attacks. Keep this new baseline
    // independent of subsequent manual adjustments and the reset button.
    if (Math.abs(delta)>=300) {
      this.start=start
      this.message='已按唱词自动'+(delta>0?'提前':'推迟')+' '+(Math.abs(delta)/1000).toFixed(1)+' 秒，继续跟随歌词。'
      this.tick(true)
    }
    this.changed()
  }

  checkAlignment() {
    const pass=this.alignment
    if (this.clock>=pass.until) {
      this.stopAlignment()
      this.message='暂时无法确认具体句子，保留当前进度继续跟词。'
      this.changed()
      return
    }
    if (!pass.reviewed && !this.chat && this.clock-pass.since>=6000) {
      pass.reviewed=true
      this.tryAlignment(pass)
      if (this.alignment!==pass) return
    }
    // VAD can miss continuous or very soft vocals. Read at most three
    // bounded local clips with the existing worker, only while singing.
    if (this.clock<pass.next || this.clock-pass.lastFinal<2500 || pass.probe || pass.reads>=3 || !this.readSong || this.chat ||
        this.quietTask || this.used<5*32000 || this.clock-Math.max(this.lastVocalAt,this.lastSoftAt)>2800) return
    const at=this.clock, task=pass.probe=new AbortController()
    pass.reads++
    pass.next=at+5000
    const clip=Buffer.from(this.clipAt(0,5*32000))
    const read=async()=>{
      const {text,timing}=await this.readClip(clip,task.signal)
      if (!task.signal.aborted && this.alignment===pass && text)
        this.alignSample({text,at,duration:5000,timing})
    }
    void read().catch(()=>{}).finally(()=>{pass.probe=null})
  }

  lock(track, start, estimated=false, calibrate=true) {
    const trial=this.trial
    const keep=trial && sameEdition(trial.track,track)
    // Reuse the displayed edition, not its provisional timing. A later
    // match may have located a much better onset in the same recording.
    if (keep) {
      track=trial.track
      if (estimated) start=this.start
    }
    this.stopExtras()
    this.sideRing=null
    this.stopPositioning()
    this.request?.abort()
    this.request=this.autoRequest=null
    this.manual=false
    this.add([track])
    if (!this.singing) this.singingAt=this.clock
    this.singing=true
    this.listenAfter=0
    this.current=this.selected=this.found=track
    this.stage='已锁定'
    if (!this.results.includes(track) && this.results.length) this.results=[track,...this.results].slice(0,8)
    if (this.results.length===1) this.results=[]
    this.start=start
    this.adjustment=0
    if (!keep) {
      this.playbackId=(this.playbackId||0)+1
      this.index=-1
    }
    this.quiet=this.chat=0
    this.lastTalk=null
    this.chatSince=this.chatCueAt=-Infinity
    this.intro=null
    this.heard=[]
    if (calibrate) this.beginAlignment(estimated)
    this.message=estimated ? '已锁定歌曲，按估算起点继续跟词。' :
      '已锁定歌曲，按时间轴滚动。唱完或持续说话后回到杂谈。'
    if (trial && !keep) this.message='已自动纠正并锁定。仍可手动换歌或校时。'
    this.tick(!!keep)
    this.changed()
  }

  tick(manual=false) {
    const track=this.playing
    if (!track) return
    const position=this.position
    if (position>=track.durationMs) {
      this.finish('歌曲时间轴已结束，回到杂谈。')
      return
    }
    const index=lineAt(track,position)
    if (index===this.index || (index<this.index && !manual)) return
    this.index=index
    // A rest between timestamps is part of the track. Never schedule a new
    // search or replace the anchor because a line is missing or repeated.
    if (index<0 || (!manual && position-track.lines[index].at>=8000)) return
    this.lastDisplay=this.clock
    this.display(track,track.lines[index])
  }

  transcript(text, duration, {songEnd,timing}={}) {
    if (this.mode === 'off') return false
    const at=Number.isFinite(songEnd) ? songEnd : this.clock
    const span=Math.min(7200,(duration||2)*1000)
    const ending=/ありがとうございました|拍手ありがとう|次の曲|コメント読|お疲れ様|続いての曲|ワンコーラス|一番だけ|ここまでにし|ここまでです/.test(text)
    if (this.current) {
      // The one local timing pass is separate from the search history.
      // A phrase alone may belong to the performance. Require spoken audio.
      this.rememberLine(text,at,span,timing)
      if (this.alignment && !ending && !this.chat && !announcement(text)) {
        this.alignment.lastFinal=at
        this.alignSample({text,at,duration:span,timing})
      }
      if (ending) this.chatCueAt=this.clock
      if (this.chat>0) this.lastTalk={text:text.slice(0,240),at:this.clock}
      if (!(ending && this.chat>=2 && this.clock-this.chatSince>=1500)) {
        if (this.betweenLines && this.lastSpeechTag>=.25 && !ending) {
          this.lastFinalAt=this.clock
          this.onUnaligned?.(text)
        }
        return true
      }
      this.finish('已听到结束语，回到杂谈。')
    }
    const announced=announcement(text)
    if (announced) {
      this.intro={title:announced,until:this.clock+60000}
      this.cueUntil=this.clock+26000
    }
    let freshWords=false
    if (this.online) {
      if(this.singing && !this.current && soundText(text).length>=5 && !announced) {
        const seconds = Math.min(7000,(duration||2)*1000)
        if (!this.byWords || (!this.chat && this.clock - seconds >= this.singingAt-300 && this.clock-this.lastVocalAt<=4500)) {
          this.heard.push({text:text.slice(0,100),at:this.clock,duration:seconds})
          if(this.heard.length>3) this.heard.shift()
          freshWords=this.byWords && !ending
        }
      }
    }
    if (/次の曲|歌いま[すし]|歌ってみ|聴いてください|聞いてください|曲目|歌わせて/.test(text)) this.cueUntil = this.clock + 26000
    if (this.singing && ending && !this.seeking?.confirmed && (!this.fastVocal || this.chat>0 || announced)) {
      const intro=this.intro
      this.finish('回到聊天，等待下一首。')
      this.intro=intro
      if (announced) { this.cueUntil=this.clock+26000;this.listenAfter=this.clock+1000 }
      return false
    }
    if (this.clock<this.listenAfter && !this.seeking) return false
    this.lastFinalAt=this.clock
    this.rememberLine(text,at,span,timing)
    if (this.seeking && this.tryPosition()) return true
    // Check an existing candidate locally before requesting anything else.
    // A slow intro may have taken longer than the initial 30-second window.
    if (freshWords && !this.request && this.missesOnline>0 && this.clock>=this.nextWords &&
        this.clock-this.singingAt>=5500 && searchPhrases(this.heard,this.clock,this.singingAt,this.recentWords).length)
      void this.wordsAfterMiss().catch(()=>{})
    if (this.seeking) {
      if (this.trial) {
        if (this.betweenLines && this.lastSpeechTag>=.25) this.onUnaligned?.(text)
        return true
      }
      if (this.lastProbeText===soundText(text) && this.clock-this.lastDisplay<3100) return true
      return false
    }
    const available=this.singing ? this.tracks : this.tracks.filter(t=>t.local)
    const hit = matchLine(available, text, null, 0)
    if (!hit) return false
    const elapsed = Math.max(500, Math.min(6300, duration * 1000 || 2000))
    const next = hit.track.lines[hit.index + 1]
    const lag = next ? Math.min(elapsed, Math.max(0, next.at - hit.line.at - 300)) : elapsed
    const token=timing?.key.indexOf(hit.line.key)??-1
    this.lock(hit.track, at - hit.line.at - (token>=0 ? span-timing.times[token] : lag))
    return true
  }
}
