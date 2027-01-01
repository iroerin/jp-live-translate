// Windows app's private loopback host. Control commands use the parent pipe.
import { createServer } from 'node:http'
import { createInterface } from 'node:readline'
import { existsSync } from 'node:fs'
import { SystemAudio } from './system-audio.js'
import { hasCompact } from '../compact.js'
import { PersonalStyle } from '../personal.js'
import { SceneBook } from './scenes.js'
import { songModes } from '../song-session.js'
import { mount } from '../index.js'
import { DEFAULT_SAKURA_MODEL, DEFAULT_SAKURA_ENGINE, CPU_SAKURA_ENGINE, CONTEXT_MIN, CONTEXT_MAX, CONTEXT_DEFAULT } from '../translator.js'
import { missing, install } from './models.js'
import { available, installPack, packs } from './offline.js'
import { Cloud, cloudSettings } from './cloud.js'
import { randomUUID } from 'node:crypto'
import {probeWindowsSpeech,speechModes,speechMode} from '../windows-speech.js'
const windowsReady=await probeWindowsSpeech()
let needed=missing()
const songReady=()=>!needed.some(([p])=>p.startsWith('song-tags/') || p.startsWith('sensevoice-onnx/'))
let selectSpeech
const privateToken=randomUUID()
const cloud=new Cloud()
const personal=new PersonalStyle()
const scenes=new SceneBook()
let sentScenes=0,sceneSave=0,sceneError=false,chooserData,chooserSeq=0,applySpeaker
let sentProfile=0,personalEdit=0,personalNote=''
let offline=available(), probeStatus='', probeSeq=0, download
let receivedPreferences=false, lastNotice="", noticeTime=0

const api = '/api/jp-live-translate'
let route, dispose, snapshot, closing = false, installing = false, progress = '', notice = '', last = ''
const abort = new AbortController()
async function refreshRelations(){
  if(closing || process.env.JP_TRANSLATE_TEST_OFFSCREEN==='1')return
  try{
    const refreshed=await scenes.daily(abort.signal,()=>!snapshot().capture.active && !snapshot().translation.pending)
    if(refreshed&&chooserSeq){chooserData=scenes.catalog();chooserSeq++}
  }catch{
    scenes.message='每日联动更新暂不可用，继续使用本机记录。'
  }finally{if(!closing)status()}
}
let shell = 'idle', detachTimer, launchTimer, acceptPcm, toggling = false
let songMode = 'local', autoOverlay = true, queuedLyrics, deviceMode = 'system'
let compactInstalled = hasCompact()
const windows = new Set()
function attach(res) {
  clearTimeout(detachTimer)
  clearTimeout(launchTimer)
  shell = 'connected'
  windows.add(res)
  res.writeHead(200, { 'Content-Type':'text/event-stream', 'Cache-Control':'no-store' })
  res.write(': connected\n\n')
  status()
  res.on('close', () => {
    windows.delete(res)
    if (windows.size || closing) return
    detachTimer = setTimeout(() => { shell = 'native'; status() }, 2200)
  })
}
const server = createServer((req, res) => {
  const source = req.headers['sec-fetch-site']
  if (!route || req.headers.host !== host || (source && !['none', 'same-origin'].includes(source)) ||
      (req.headers.origin && req.headers.origin !== origin) || !req.url.startsWith(api + '/')) {
    res.writeHead(403).end()
    return
  }
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Content-Security-Policy', "frame-ancestors 'none'; object-src 'none'; base-uri 'none'")
  if (req.url === api + '/desktop/window' && req.method === 'GET' && req.headers.accept === 'text/event-stream') {
    attach(res)
    return
  }
  void route.handler(req, res)
})
server.requestTimeout = 20000
server.headersTimeout = 10000
server.maxConnections = 64
await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', resolve).once('error', reject))
const host = '127.0.0.1:' + server.address().port
const origin = 'http://' + host
const localInstalled = existsSync(process.env.JP_TRANSLATE_SAKURA_MODEL || DEFAULT_SAKURA_MODEL) &&
  (existsSync(process.env.JP_TRANSLATE_SAKURA_ENGINE || DEFAULT_SAKURA_ENGINE) ||
   existsSync(process.env.JP_TRANSLATE_SAKURA_CPU_ENGINE || CPU_SAKURA_ENGINE))
mount({
  cloud, personal, scenes, packs:()=>offline, songReady, defaultSong:()=>scenes.songDisabled||!songReady()?'off':songMode, localInstalled, trusted:req=>req.headers['x-jp-control']===privateToken,
  connect: (get, accept, change, select) => { snapshot=get;acceptPcm=accept;applySpeaker=change;selectSpeech=select },
  webServer: { getOrigin: () => origin, register(spec) { route = spec; return () => { route = null } } },
  effect(fn) { dispose = fn() },
}, true)
const sound = new SystemAudio({post,snapshot,accept:acceptPcm,show: msg => { notice = msg; status() }})
let timingQueue=Promise.resolve()
const songAction = (action, extra={}) => post('/song',{action, sessionId:snapshot().capture.sessionId, ...extra})
function status() {
  if (closing || process.stdout.writableNeedDrain) return
  const s = snapshot()
  if(notice!==lastNotice){lastNotice=notice;noticeTime=Date.now()}
  if(s.capture.active && notice && Date.now()-noticeTime>6500)notice=lastNotice=''
  const e = s.entries[0], local = s.translation.local
  const localSpeech=!needed.some(([p])=>p.startsWith('sensevoice-onnx/'))
  const asrOK = localSpeech || (s.asr.mode!=='local' && windowsReady)
  const detail = {
    windowsReady,localSpeech,songReady:songReady(),speechMode:s.asr.mode,speechBackend:s.asr.backend,speechSource:s.asr.lastSource,
    contextLines:s.settings.contextLines??CONTEXT_DEFAULT,
    personalRevision:personal.revision, personalEdit, personalNote,
    sceneId:scenes.id,sceneTitle:scenes.title,sceneMessage:scenes.message,sceneError,sceneBusy:scenes.busy,
    sceneRevision:scenes.revision,sceneSave,liveSong:songMode,chooserSeq,receivedPreferences,
    sceneHint:scenes.quiet?scenes.hint(e?.source):'',
    shell, base: origin, active: s.capture.active, asr: s.asr.phase, ready: asrOK, missing: needed.filter(([name])=>!offline.length || !name.startsWith('opus-ja-zh/')).length,
    installed: localInstalled || offline.includes('sakura'), compact:compactInstalled, packs:offline,
    cloudReady:cloud.enabled, apiModel:cloud.config?.model||'', assist:!!cloud.config?.songAssist, probeStatus, probeSeq,
    captionStyle:{fontSize:s.lyrics.fontSize,sourceSize:s.lyrics.sourceSize,fontColor:s.lyrics.fontColor,
      sourceColor:s.lyrics.sourceColor,backgroundColor:s.lyrics.backgroundColor,backgroundOpacity:s.lyrics.backgroundOpacity,
      clickThrough:s.lyrics.clickThrough,autoOverlay},
    searchSeconds:s.song.searchSeconds,backingAttempts:s.song.backingAttempts,backingKind:s.song.backingKind,
    lines:s.lyrics.lines, showSource:s.lyrics.showSource, stage:s.song.stage, attempts:s.song.attempts, wordAttempts:s.song.wordAttempts, canStart:s.song.canStart,
    light:s.translation.compact.phase, lastMs:s.translation.compact.lastMs,
    local: local.phase, device: local.device, installing, progress, notice,
    autoOverlay, native:!!sound.session, tabWindow:windows.size > 0, deviceMode,
    inputReady:sound.ready || false, through:s.lyrics.clickThrough, opacity:s.lyrics.backgroundOpacity,
    duration:s.song.duration, currentIndex:s.song.currentIndex, soft:s.song.soft, locating:s.song.locating, tentative:s.song.tentative, reviewSeconds:s.song.reviewSeconds, elapsed:s.song.elapsed, lineNumber:s.song.lineNumber, lineCount:s.song.lineCount,
    singing:s.song.singing, adjustment:s.song.adjustment, results:s.song.results, songBusy:s.song.busy, count:s.song.count,
    translation: s.settings.translate ? s.settings.engine : 'source',
    mode: s.settings.captionMode, overlay: s.lyrics.running, song: s.capture.active ? s.song.mode : scenes.songDisabled?'off':songMode, synced: s.song.synced,
    title: s.song.title, artist: s.song.artist, message: s.song.message, level: s.capture.level,
    text: (!s.settings.translate || e?.sound ? e?.source : e?.translation) || '',
    sub: s.settings.translate && e?.translation ? e.source : '', draft: !!e?.draft, pendingText:!e && s.settings.translate && s.translation.pending>0,
    error: s.asr.phase === 'error' ? s.asr.message : s.lyrics.phase === 'error' ? s.lyrics.message :
      s.settings.engine === 'compact' && s.translation.compact.phase === 'error' ? s.translation.compact.message :
      ['hy','qwen','sakura'].includes(s.settings.engine) && local.phase === 'error' ? local.message : s.translation.lastError,
  }
  const next = JSON.stringify(detail)
  if (next !== last) {
    if(chooserData){detail.chooser=chooserData;chooserData=null}
    // No profile data in the HTTP API. Send changed snapshots only to
    // the desktop parent's private pipe for DPAPI persistence.
    if (scenes.revision!==sentScenes) {
      detail.sceneInfo=scenes.snapshot()
      sentScenes=scenes.revision
    }
    if (personal.revision!==sentProfile) {
      detail.personal=personal.snapshot()
      sentProfile=personal.revision
    }
    process.stdout.write(JSON.stringify(detail)+'\n')
    last=next
  }
}
async function post(path, data = {}) {
  const response = await fetch(origin + api + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-JP-Control': privateToken },
    body: JSON.stringify(data), signal: AbortSignal.timeout(path==='/song'?28500:6000) })
  const answer = await response.json()
  if (!response.ok || !answer.ok) throw Error(answer.message || answer.error || '操作失败')
}
async function applyCaptions(args) {
  const {autoOverlay:auto,...style}=args.captionStyle||{}
  await post('/lyrics/settings',{...style,lines:args.lines,showSource:args.showSource})
  if (typeof auto==='boolean') autoOverlay=auto
}

async function sceneMode() {
  if(scenes.songDisabled)queuedLyrics=null
  const s=snapshot()
  if(scenes.meeting && !['compact','hy','qwen','sakura'].includes(s.settings.engine))
    await command('engine '+(offline[0]||'source'))
}
async function command(cmd) {
  if (cmd === 'quit') return close()
  if (cmd==='cancelInstall') {download?.abort();return}
  if (installing || closing) return
  notice = ''
  const s = snapshot()
  if (cmd === 'main') { shell = 'native'; status(); return }
  if (cmd === 'capture') {
    if (toggling) return
    toggling = true
    try {
      if (sound.session) { await sound.stop(); queuedLyrics = null; return }
      if (s.capture.active) { notice = '请在 Chrome 中停止标签页共享。'; return }
      if (deviceMode === 'system') {
        await sound.start({songMode, autoOverlay})
        if (queuedLyrics && !scenes.songDisabled && songMode !== 'off') await songAction('import', { files: queuedLyrics })
        return
      }
      cmd = 'helper'
    } finally { toggling = false; status() }
  }
  if (cmd.startsWith('speech ')) {
    const value=cmd.slice(7)
    if(!speechModes.includes(value) || s.capture.active || toggling || windows.size)return
    selectSpeech(value)
  }
  if (cmd.startsWith('engine ')) {
    const engine = cmd.slice(7)
    if (scenes.meeting && ['bing','cloud'].includes(engine)){notice='日企会议只使用本地模型。';status();return}
    if (engine === 'source') await post('/settings', {translate:false})
    else if (engine==='bing'||(engine==='cloud'&&cloud.enabled)||offline.includes(engine)||engine==='sakura'&&localInstalled) await post('/settings', {engine,translate:true})
    else notice='该引擎尚未就绪，请先配置或下载。'
  }
  if (cmd.startsWith('context ')) {
    const value=Number(cmd.slice(8))
    if(Number.isInteger(value) && value>=CONTEXT_MIN && value<=CONTEXT_MAX && value!==s.settings.contextLines)
      await post('/settings',{contextLines:value})
  }
  if (cmd === 'input' && !s.capture.active) deviceMode = deviceMode === 'system' ? 'chrome' : 'system'
  if (cmd.startsWith('lines ')) await post('/lyrics/settings',{lines:Number(cmd.slice(6))})
  if (cmd==='sourceLine') await post('/lyrics/settings',{showSource:!s.lyrics.showSource})
  if (cmd === 'autoOverlay') autoOverlay = !autoOverlay
  if (cmd === 'through') await post('/lyrics/settings',{clickThrough:!s.lyrics.clickThrough})
  if (cmd.startsWith('opacity ')) await post('/lyrics/settings',{backgroundOpacity:Number(cmd.slice(8))})
  if (!scenes.songDisabled && cmd.startsWith('song ')) {
    const mode = cmd.slice(5)
    if (songModes.includes(mode)) {
      songMode = mode
      if (mode === 'off') queuedLyrics = null
      if (sound.session) await songAction('mode',{mode})
    }
  }
  if (cmd.startsWith('data ')) {
    const args = JSON.parse(Buffer.from(cmd.slice(5),'base64').toString('utf8'))
    if (args.action==='preferences' && !receivedPreferences && !s.capture.active) {
      receivedPreferences=true
      selectSpeech(speechMode(args.speech))
      if(args.captionMode==='live'||args.captionMode==='final')await post('/settings',{captionMode:args.captionMode})
      personal.restore(args.personal)
      scenes.restore(args.scenes,process.env.JP_INITIAL_SCENE)
      if(songModes.includes(args.song))songMode=args.song
      await sceneMode()
      if(args.api)cloud.set(cloudSettings(args.api))
      await applyCaptions(args)
      if(Number.isInteger(args.contextLines)&&args.contextLines>=CONTEXT_MIN&&args.contextLines<=CONTEXT_MAX)
        await command('context '+args.contextLines)
      if(args.engine && (offline.includes(args.engine)||args.engine==='cloud'&&cloud.enabled&&!scenes.meeting||args.engine==='source'))
        await command('engine '+args.engine)
      else if(!compactInstalled && !localInstalled && offline.length) await command('engine '+offline[0])
      // Keep application startup and captioning independent of public directory latency.
      void refreshRelations()
    } else if (args.action==='captions') {
      await applyCaptions(args)
    } else if (args.action==='scenes' && receivedPreferences) {
      sceneError=false
      try{
        if(scenes.busy)throw Error('正在更新名单，请稍候。')
        if(args.op==='daily'){
          await scenes.toggleDaily(args.enabled===true)
          if(args.enabled===true)void refreshRelations()
        }else if(args.op==='catalog'||args.op==='refreshCatalog'){
          if(args.op==='refreshCatalog'){
            const pending=scenes.refreshCatalog(args.groups,abort.signal)
            status();chooserData=await pending
          }else chooserData=scenes.catalog()
          chooserSeq++
        }else if(args.op==='sync'){
          const pending=scenes.sync(abort.signal)
          status();await pending
        }else{
          const choosing=['choose','configure','addScene','deleteScene'].includes(args.op)
          if(choosing){
            if(s.capture.active||toggling||s.translation.pending)throw Error('请先停止翻译，等当前句翻译结束后再切换。')
          }
          scenes.edit(args)
          if(choosing)await sceneMode()
          if(args.op==='focus')applySpeaker()
          sceneSave++
        }
      }catch(e){
        sceneError=true
        scenes.message=args.op==='sync'?'联网更新失败，继续使用原有名单。':e.message
      }
    } else if (args.action==='personal' && receivedPreferences) {
      try { personal.edit(args);personalNote='' }
      catch (e) { personalNote=e.message }
      personalEdit++
    } else if (args.action==='cloudTest'){
      const seq=++probeSeq
      probeStatus='正在测试…'; status()
      try{await cloud.test(args); if(probeSeq===seq)probeStatus='连接成功，测试句已返回。'}
      catch(e){if(probeSeq===seq)probeStatus=e.message}
    } else if (args.action==='cloudSet'){
      cloud.set(cloudSettings(args))
      if(args.activate && !scenes.meeting) await command('engine cloud')
      notice=args.activate?'已切换为在线翻译。':'API 设置已更新。'
    } else if (args.action==='cloudClear'){
      cloud.set(null)
      if(s.settings.engine==='cloud') await command('engine '+(compactInstalled?'compact':'source'))
      notice='已清除在线模型配置。'
    } else if (!scenes.songDisabled && args.action === 'import') {
      if (songMode === 'off') {
        songMode='local'
        if (sound.session) await songAction('mode',{mode:songMode})
      }
      queuedLyrics = args.files
      if (sound.session) await songAction('import',{files:queuedLyrics})
      else notice='已选择歌词，开始翻译后自动对词。'
    } else if (sound.session && args.action === 'search') await songAction('search',{title:args.title})
  }
  if (['startSelected','finish'].includes(cmd) && sound.session) await songAction(cmd)
  if (cmd === 'identify' && sound.session) await songAction('identify')
  if (cmd.startsWith('select ') && sound.session) await songAction('select',{index:Number(cmd.slice(7))})
  if (cmd.startsWith('adjust ') && sound.session && s.song.synced) {
    const delta=Number(cmd.slice(7)), playbackId=s.song.playbackId, sid=s.capture.sessionId
    const adjust=()=>{
      const current=snapshot()
      if(sid===current.capture.sessionId && playbackId===current.song.playbackId)
        return songAction('adjust',{delta,playbackId})
    }
    timingQueue=timingQueue.then(adjust,adjust)
    await timingQueue
  }
  if (cmd === 'helper') {
    if (windows.size || shell === 'opening') return
    shell = 'opening'
    status()
    clearTimeout(launchTimer)
    launchTimer = setTimeout(() => {
      shell = 'setup'
      notice = '未连接到主窗口，请检查 Chrome 后再试。'
      status()
    }, 20000)
    try { await post('/open-helper') }
    catch (err) { clearTimeout(launchTimer); shell = 'setup'; throw err }
  }
  if (cmd === 'overlay') await post(s.lyrics.running ? '/lyrics/stop' : '/lyrics/start')
  if (cmd === 'mode') await post('/settings', { captionMode: s.settings.captionMode === 'live' ? 'final' : 'live' })
  if (cmd === 'clear') await post('/clear')
  if (cmd.startsWith('pack ') && !s.capture.active) {
    const id=cmd.slice(5)
    if(!Object.hasOwn(packs,id)) return
    installing=true
    download=new AbortController()
    progress='正在连接下载源…'
    status()
    try{
      await installPack(id,line=>{progress=line;status()},AbortSignal.any([abort.signal,download.signal]))
      await post('/settings',{engine:id,translate:true})
      notice='模型已就绪 · '+packs[id].label
    }catch(e){notice=download.signal.aborted?'已暂停下载。再次下载可续传大文件。':String(e.message).slice(0,145)}
    finally { needed=missing();offline=available();compactInstalled=hasCompact();installing=false;download=null;progress='' }
  }
  if (cmd === 'install' && !s.capture.active) {
    installing = true; download=new AbortController()
    try {
      await install(line => { progress = line; status() }, AbortSignal.any([abort.signal,download.signal]))
      compactInstalled = hasCompact()
      if (compactInstalled && !s.settings.translate) await post('/settings',{engine:'compact', translate:true})
      notice = '模型已就绪，点开始翻译即可。'
      if (s.asr.phase === 'error') await post('/asr/restart')
    } catch(e){notice=download.signal.aborted?'已暂停。再次安装时将跳过已完成的文件。':String(e.message).slice(0,140)}
    finally { download=null; needed = missing(); offline=available(); compactInstalled=hasCompact(); installing = false; progress = '' }
  }
  status()
}
const timer = setInterval(status, 160)
function close() {
  if (closing) return
  closing = true
  clearInterval(timer)
  clearTimeout(detachTimer)
  clearTimeout(launchTimer)
  abort.abort()
  cloud.set(null)
  void sound.stop()
  dispose?.()
  server.closeAllConnections()
  server.close()
  setTimeout(() => process.exit(0), 850)
}
process.on('SIGTERM', close)
process.on('SIGINT', close)
process.stdout.on('error', close)
createInterface({ input: process.stdin }).on('close', close).on('line', line => {
  command(line.trim()).catch(error => { notice = String(error.message).slice(0, 155); status() })
})
status()
