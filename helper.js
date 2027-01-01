(() => {
  'use strict'
  const API = '/api/jp-live-translate'
  const $ = (id) => document.getElementById(id)
  const el = {
    engineBadge: $('engineBadge'), engineText: $('engineText'),
    translationStatus: $('translationStatus'), engineSelect: $('engineSelect'), liveEngineChip: $('liveEngineChip'),
    captionModeSelect: $('captionModeSelect'), liveModeChip: $('liveModeChip'),
    lyricsStatus: $('lyricsStatus'), lyricsToggleBtn: $('lyricsToggleBtn'), opacityRange: $('opacityRange'), opacityValue: $('opacityValue'),
    clickThroughToggle: $('clickThroughToggle'), lyricsHint: $('lyricsHint'), lyricsError: $('lyricsError'),
    setupPanel: $('setupPanel'), livePanel: $('livePanel'),
    startBtn: $('startBtn'), startBtnText: $('startBtnText'), retryModelBtn: $('retryModelBtn'),
    setupError: $('setupError'), liveError: $('liveError'),
    liveText: $('liveText'), meter: $('meter'),
    subtitleView: $('subtitleView'), subtitleAnchor: $('subtitleAnchor'),
    subtitleKicker: $('subtitleKicker'), subtitleMeta: $('subtitleMeta'),
    latestZh: $('latestZh'), latestJa: $('latestJa'), subtitleStatus: $('subtitleStatus'),
    pipBtn: $('pipBtn'), pipBtnText: $('pipBtnText'), pipCloseBtn: $('pipCloseBtn'), stopBtn: $('stopBtn'),
    history: $('history'), historyCount: $('historyCount'),
  }

  let appState = null
  let pollFailures = 0
  let starting = false
  let isSharing = false
  let sessionId = null
  let captureLabel = 'Chrome 标签页'
  let stream = null
  let audioTrack = null
  let audioCtx = null
  let sourceNode = null
  let processorNode = null
  let zeroGain = null
  let sendQueue = []
  let sending = false
  let registrationLost = false
  let missedAudio = false
  let heartbeatBusy = false
  let meterFrame = 0
  let lastAudioAt = 0
  let lastHistoryUpdate = ''
  const historyNodes = new Map()
  const timedFetch = (url, init = {}) => fetch(url, { signal: AbortSignal.timeout(5500), ...init })
  let pipWindow = null
  let level = 0
  let setupNoticeKind = ''
  let liveNoticeKind = ''
  let lastHistorySignature = ''
  let lastLiveNotice = ''
  let engineChanging = false
  let captionModeChanging = false
  let lyricsBusy = ''
  let lyricsDraftOpacity = null
  let lyricsDraftThrough = null
  let lyricsPendingOpacity = null
  let lyricsSaveTimer = null
  let lyricsSaving = false
  let imported = []
  let songBusy = false
  let lastSongs = ''
  const ENGINE_SHORT = { cloud:'在线 API',hy:'混元',qwen:'Qwen3',compact:'本地轻量', lyrics: '双语歌词', sakura: 'Sakura 本地', dsh: 'DSH 模型', bing: 'Bing' }
  const ENGINE_CHIP = { cloud:'在线 API',hy:'CPU 高配',qwen:'GPU 轻量',compact:'轻量 · 本地', sakura: 'Sakura · 本地', dsh: 'DSH 当前模型', bing: 'Bing · 在线', auto: '自动选择' }

  // The meter is purely decorative: rAF smooths the real RMS measured from captured PCM.
  for (let i = 0; i < 18; i++) el.meter.appendChild(document.createElement('i'))

  function setSetupNotice(kind, text) {
    setupNoticeKind = text ? kind : ''
    el.setupError.textContent = text || ''
    el.setupError.hidden = !text
  }
  function setLiveNotice(kind, text) {
    liveNoticeKind = text ? kind : ''
    lastLiveNotice = text || ''
    el.liveError.textContent = text || ''
    el.liveError.hidden = !text
  }
  function makeSessionId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID()
    const bytes = new Uint8Array(16); window.crypto.getRandomValues(bytes)
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  }
  async function postJson(path, value) {
    const response = await timedFetch(API + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value), cache: 'no-store',
      ...(path === '/song' ? { signal: AbortSignal.timeout(11000) } : {}),
    })
    let data = null
    try { data = await response.json() } catch {}
    if (!response.ok) {
      const error = new Error(data && data.error ? data.error : `HTTP ${response.status}`)
      error.status = response.status; throw error
    }
    return data
  }
  function friendlyError(error) {
    if (!error) return '开始采集时发生未知错误，请重试。'
    if (error.name === 'NotFoundError') return '没有找到可分享的标签页。请确认 Chrome 中至少打开了一个标签页。'
    if (error.name === 'NotReadableError') return 'Chrome 无法读取这个标签页的音频，请关闭占用麦克风的应用后重试。'
    if (error.name === 'SecurityError' || error.name === 'TypeError') return '当前页面无法调用标签页音频采集。请确认使用的是本机 Chrome 并打开 127.0.0.1 地址。'
    return '开始采集失败：' + (error.message || String(error))
  }

  let desktopConnection
  function setupDesktop() {
    const body = document.body
    body.classList.add('desktop-app')
    document.title = '日语同传'
    desktopConnection = new EventSource(API + '/desktop/window')
    const main = document.querySelector('.shell-main')
    const settings = document.createElement('aside')
    settings.className = 'desktop-settings'
    settings.append(document.querySelector('.translation-bar'), $('songBar'), $('lyricsBar'))
    main.append(settings)
    const wave = document.createElement('div')
    wave.className = 'desktop-wave'
    wave.setAttribute('aria-hidden', 'true')
    for (let i = 0; i < 43; i++) {
      const bar = document.createElement('i')
      const shape = Math.pow(Math.sin(i * Math.PI / 42), 1.5)
      bar.style.height = (6 + Math.round(shape * (21 + 55 * Math.cos(i * 1.73) ** 2))) + 'px'
      wave.appendChild(bar)
    }
    document.querySelector('.eyebrow').replaceWith(wave)
    document.querySelector('.setup-card h1').textContent = '选择要翻译的标签页'
    document.querySelector('.steps').remove()
    document.querySelector('.privacy-row span:last-child').textContent = '只听所选标签页，不混入其他直播。选本地 Sakura 并关闭联网识曲，音频与文字均留在本机。'
    document.querySelector('#lyricsBar .lyrics-title').textContent = '悬浮字幕'
    document.querySelector('#stopBtn span').textContent = '停止翻译'
    document.querySelector('#liveHint').textContent = '保持播放即可，主窗口可以最小化'
    $('autoOverlayRow').hidden = false
    if(['local','off','auto','netease','netease-cover'].includes(appState.defaultSong)) $('songMode').value=appState.defaultSong
    if (!appState.localInstalled && !appState.translation?.compact?.installed) {
      document.querySelector('.privacy-row span:last-child').textContent = '本地翻译留在本机。在线翻译会将待译文字发给所选服务商。'
    }
  }

  async function pollLoop() {
    try {
      const response = await timedFetch(API + '/state', { cache: 'no-store' })
      if (!response.ok) throw new Error('HTTP ' + response.status)
      appState = await response.json()
      if (appState.desktop && !desktopConnection) setupDesktop()
      pollFailures = 0
    } catch (error) { pollFailures++ }
    if (isSharing && appState?.desktop && pollFailures >= 3) {
      await stopCapture(false, '桌面服务已断开，已停止共享。请从日语同传重新打开采集助手。')
    }
    renderEngine(); renderTranslation(); renderLyrics(); renderSong(); renderLiveState()
    const latest = latestEntry()
    const change = JSON.stringify([latest, appState?.settings, appState?.entries?.length, appState?.translation?.pending, appState?.revision])
    if (change !== lastHistoryUpdate) {
      lastHistoryUpdate = change
      renderSubtitles(); renderHistory()
    }
    window.setTimeout(pollLoop, document.hidden && !pipWindow ? 1800 : isSharing ? 210 : 950)
  }

  function renderEngine() {
    const phase = pollFailures > 0 ? 'offline' : (appState && appState.asr ? appState.asr.phase : 'loading')
    const available = phase === 'ready' || phase === 'idle'
    el.engineBadge.className = 'engine-badge ' + (phase === 'ready' ? 'ready' : (phase === 'error' || phase === 'offline') ? 'error' : 'loading')
    el.engineText.textContent = phase === 'idle' ? '待机中 · 开始后自动加载' : phase === 'ready' ? '语音识别已就绪' : phase === 'error' ? '本地识别模型异常' : phase === 'offline' ? '无法连接同传服务' : '正在加载本地模型…'
    el.startBtn.disabled = !available || starting || isSharing
    el.startBtnText.textContent = starting ? '请在上方弹窗中选择标签页…' : available ? (appState?.desktop ? appState.settings.translate ? '开始翻译' : '开始识别日语' : '开始采集标签页声音') : phase === 'error' ? '识别模型不可用' : phase === 'offline' ? '等待同传服务恢复连接…' : '本地模型加载中…'
    el.retryModelBtn.hidden = !(phase === 'error' && pollFailures === 0)
    if (phase === 'error') setSetupNotice('engine', (appState && appState.asr && appState.asr.message) || '本地识别模型异常，请重新加载。')
    else if (available || phase === 'loading') { if (setupNoticeKind === 'engine') setSetupNotice('', '') }
  }

  function translationSummary(translation) {
    if (pollFailures > 0) return { tone: 'error', text: '无法连接同传服务，等待恢复…' }
    if (!translation) return { tone: 'loading', text: '正在读取翻译设置…' }
    const local = translation.local || {}
    const dsh = translation.dsh || {}
    const requested = translation.requested || 'auto'
    if (requested==='cloud') return {tone:'ready',text:'在线 API · 请在桌面主窗口配置服务商'}
    if (requested==='hy'||requested==='qwen') return {tone:local.ready?'ready':'idle',text:local.message||local.model}
    if (requested === 'compact') {
      const light = translation.compact || {}
      if (light.phase === 'error') return {tone:'error', text:light.message}
      return {tone:light.ready ? 'ready' : 'idle', text:light.ready ? '本地轻量 · CPU 直译' : light.phase === 'starting' ? '正在启动轻量翻译…' : '开始时加载 · 不占用显存'}
    }
    if (requested === 'sakura' || requested === 'auto') {
      if (local.phase === 'paused' || (local.phase === 'idle' && local.message)) return { tone: 'warn', text: local.message }
      if (local.ready && local.device === 'cpu') return { tone: 'ready', text: '本地 Sakura · CPU 节省显存，句尾翻译' }
    }
    if (requested === 'sakura') {
      if (local.ready) return { tone: 'ready', text: '本地 Sakura 已就绪 · 译文不出本机' }
      if (local.phase === 'starting') return { tone: 'loading', text: '正在加载本地 Sakura 模型…' }
      if (local.phase === 'error') return { tone: 'error', text: local.message || local.lastError || '本地 Sakura 不可用' }
      return { tone: 'idle', text: '本地 Sakura · 开始采集时自动加载，全程离线' }
    }
    if (requested === 'auto') {
      if (local.ready) return { tone: 'ready', text: '本地 Sakura 已就绪 · 译文不出本机' }
      if (local.phase === 'starting') return { tone: 'loading', text: '正在加载本地 Sakura 模型…' }
      if (local.phase === 'error') return { tone: 'warn', text: '本地 Sakura 不可用 · 自动回退 ' + (dsh.available ? 'DSH 模型 / Bing' : 'Bing') }
      return { tone: 'idle', text: '本地 Sakura 优先' + (dsh.available ? ' · 回退 DSH → Bing' : ' · 回退 Bing') }
    }
    if (requested === 'dsh') {
      if (!dsh.available) return { tone: 'error', text: 'DSH 当前模型服务不可用' }
      return { tone: 'ready', text: 'DSH 当前模型 · ' + (dsh.model || dsh.label || '') }
    }
    return { tone: 'idle', text: 'Bing 在线翻译 · 识别文字将发送给 Microsoft' }
  }

  function translationNotice() {
    if (!appState || !appState.translation) return ''
    const translation = appState.translation
    if (translation.lastError) return '翻译未完成：' + translation.lastError
    if (translation.requested === 'sakura' && translation.local && translation.local.phase === 'error') {
      return translation.local.message || translation.local.lastError || '本地 Sakura 不可用'
    }
    if (translation.requested === 'dsh' && translation.dsh && !translation.dsh.available) {
      return 'DSH 当前模型服务不可用。请检查 DSH 的模型连接，或换用本地 Sakura。'
    }
    return ''
  }

  function renderTranslation() {
    const translation = appState && appState.translation
    const summary = translationSummary(translation)
    if (appState) {
      const example = document.querySelector('a[href$="/demo"]')
      if (example) example.closest('.mode-note').hidden = !appState.demoUrl
    }
    if (appState?.desktop) {
      if (!el.engineSelect.querySelector('[value="source"]')) {
        el.engineSelect.add(new Option('只显示日文 · 不翻译', 'source'))
        for (const key of ['auto', 'dsh']) el.engineSelect.querySelector('[value="' + key + '"]')?.remove()
        document.querySelector('.lead').textContent = '在 Chrome 里选择直播或视频标签页，勾选「同时分享标签页音频」。'
        document.querySelector('.brand-sub').textContent = '桌面版  ·  Chrome 标签页'
        const footer = document.querySelector('footer span:nth-of-type(2)')
        if (footer) footer.textContent = '本地轻量、Sakura 或 Bing 翻译'
      }
      if (!appState.localInstalled) el.engineSelect.querySelector('[value="sakura"]').disabled = true
      if (!appState.settings.translate) Object.assign(summary, { tone: 'idle', text: '仅识别日语 · 可切换到可用的翻译引擎' })
    }
    for(const id of ['hy','qwen']){
      el.engineSelect.querySelector('[value="'+id+'"]').disabled=!appState?.offlinePacks?.includes(id)
    }
    const online=el.engineSelect.querySelector('[value="cloud"]')
    if(translation?.requested==='cloud' && !online) el.engineSelect.add(new Option('在线 API · 桌面版','cloud'))
    if(translation?.requested!=='cloud' && online)online.remove()
    const option = el.engineSelect.querySelector('[value="compact"]')
    if (option) option.disabled = !translation?.compact?.installed
    el.translationStatus.textContent = summary.text
    el.translationStatus.className = 'translation-status ' + summary.tone
    const detail = [translation && translation.lastError, translation && translation.local && translation.local.message, translation && translation.dsh && translation.dsh.lastError].filter(Boolean).join(' · ')
    el.translationStatus.title = detail || ''
    const requested = (appState && appState.settings && appState.settings.engine) || 'auto'
    const selection = appState?.desktop && !appState.settings.translate ? 'source' : requested
    if (!engineChanging && el.engineSelect.value !== selection) el.engineSelect.value = selection
    el.engineSelect.disabled = engineChanging
    const shown = (translation && translation.active) || requested
    el.liveEngineChip.textContent = selection === 'source' ? '日语原文' : ENGINE_CHIP[shown] || ENGINE_CHIP[requested] || '自动选择'
    el.liveEngineChip.title = translation && translation.activeLabel ? '最近完成的译文：' + translation.activeLabel : '等待第一句译文'
    const captionMode = (appState && appState.settings && appState.settings.captionMode) || 'final'
    if (!captionModeChanging && el.captionModeSelect.value !== captionMode) el.captionModeSelect.value = captionMode
    el.captionModeSelect.disabled = captionModeChanging
    el.liveModeChip.textContent = captionMode === 'final' ? '说完再出' : '边听边出'
    el.liveModeChip.title = captionMode === 'final' ? '说完再出：停顿后显示完整译文，译文更稳定' : '边听边出：说话时用快速草稿刷新字幕，句尾再用精确识别定稿'
    if (!isSharing && appState && appState.asr && appState.asr.phase === 'ready') {
      const notice = translationNotice()
      if (notice) setSetupNotice('translate', notice)
      else if (setupNoticeKind === 'translate') setSetupNotice('', '')
    }
  }

  function songError(message = '') {
    $('songError').textContent = message
    $('songError').hidden = !message
  }

  function renderSong() {
    const mode = $('songMode').value
    const supported = !!appState?.song
    const state = isSharing && appState?.capture?.sessionId === sessionId ? appState.song : null
    const active = mode !== 'off' && supported
    const online = ['auto','netease','netease-cover'].includes(mode)
    $('songMode').disabled = !supported || songBusy || starting
    $('songOptions').hidden = !active
    $('songTrack').textContent = active && state?.title ? (state.tentative ? '候选 · ' : '')+[state.title, state.artist].filter(Boolean).join(' · ') : ''
    $('songStatus').textContent = !supported
      ? (appState ? '当前主程序仍是旧版，正常重开 DeepSeek 后即可使用歌回辅助。' : '正在连接…')
      : !active ? '说话时用普通同传，唱歌时可跟随歌词'
      : state?.message || (state?.singing ? '检测到歌声，继续按整句翻译' :
        (imported.length ? '已选 ' + imported.length + ' 份歌词，等待匹配唱词' :
          isSharing ? (online ? '正在本机检测歌声' : '导入日文或双语 LRC 后自动匹配唱词') : '开始采集后自动启用'))
    if (state?.synced) {
      const format=s=>Math.floor(s/60)+':'+String(s%60).padStart(2,'0')
      const locked=state.stage?.startsWith('已锁定 · ') ? state.stage : state.soft?'轻声跟随':'已锁定'
      $('songStatus').textContent=(state.reviewSeconds?'试跟 '+state.reviewSeconds+' 秒':locked)+' · '+format(state.elapsed||0)+' / '+format(state.duration||0)+
        ' · 第 '+state.lineNumber+' / '+state.lineCount+' 句  '+(state.message||'')
    } else if (state?.locating && !state.tentative) {
      $('songStatus').textContent='歌名已确认 · 正在定位起点'
    } else if (online && state?.singing) {
      $('songStatus').textContent=(state.searchSeconds<30?'识曲中 '+state.searchSeconds+' 秒':'继续核对')+
        ' · 混音 '+state.attempts+' / 伴奏 '+(state.backingAttempts||0)+' / 唱词 '+state.wordAttempts+'  '+(state.message||'')
    } else if (state?.soft) $('songStatus').textContent='轻声或间奏 · 保持歌回'
    $('songStatus').className = 'lyrics-status' + (state?.synced ? ' ready' : '')
    $('songPrivacy').textContent = mode === 'netease-cover'
      ? '核对混音和伴奏指纹。未命中时仅向网易云发送最多两条本机识别的短句，每条最多 18 字。可能混入其他声音。识曲不发录音，不调用 AI 猜歌。非官方接入。'
      : mode === 'netease'
      ? '检测到歌声或手动识曲时，向网易云音乐发送声音指纹，不上传原始音频。查词会用歌曲编号、歌名和歌手，也可能用主播报出的曲名。非官方接入。'
      : online
      ? '检测到歌声或点「识曲一次」后，只向 Shazam 发送音频指纹，不上传原始音频。用歌名和歌手向 LRCLIB 查词。歌词按上方引擎翻译。'
      : '按唱词在导入的歌词里匹配，不发送指纹、不联网查歌。日文歌词按上方引擎翻译。'
    $('songIdentify').hidden = !online || !!state?.synced
    $('songStart').hidden = !state?.canStart && !state?.synced
    $('songIdentify').disabled = !isSharing || !!state?.busy || songBusy
    $('songLoad').disabled = songBusy
    $('songTiming').hidden = !state?.synced
    $('songOffset').textContent = state?.adjustment ? (state.adjustment > 0 ? '提前 ' : '推迟 ') + Math.abs(state.adjustment / 1000).toFixed(1) + ' 秒' : '校时 0.0 秒'
    $('songSearch').hidden = !online
    $('songFind').disabled = !isSharing || !!state?.busy || songBusy
    const options = active && state?.results || []
    const key = JSON.stringify([options,state?.currentIndex,!!state?.reviewSeconds])
    if (lastSongs !== key) {
      lastSongs = key
      $('songResults').replaceChildren()
      $('songResults').hidden = !options.length
      options.forEach((track, index) => {
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'btn btn-quiet btn-compact'
        btn.disabled = state.currentIndex===index && !state.reviewSeconds
        btn.textContent = (btn.disabled ? '当前 · ' : state.currentIndex===index ? '锁定 · ' : state.synced ? '换歌 · ' : '选择 · ') + [track.title, track.artist].filter(Boolean).join(' · ')
        btn.onclick = () => songAction('select', { index })
        $('songResults').appendChild(btn)
      })
    }
  }

  async function songAction(action, args = {}) {
    if (!isSharing || !sessionId || !appState?.song) return
    const sid = sessionId
    songError()
    songBusy = true
    renderSong()
    try {
      const reply = await postJson('/song', { sessionId: sid, action, ...args })
      if (sid === sessionId) appState.song = reply.song
    } catch (error) {
      if (sid === sessionId) {
        if (action === 'mode') $('songMode').value = appState.song.mode
        songError(error?.message || '歌回操作未完成。')
      }
    } finally {
      songBusy = false
      renderSong()
    }
  }

  $('songMode').addEventListener('change', async () => {
    songError()
    const mode = $('songMode').value
    if (mode === 'off') { imported = []; $('songQuery').value = '' }
    renderSong()
    if (isSharing) await songAction('mode', { mode })
  })
  let timingQueue=Promise.resolve()
  for(const [id,delta] of [['songAdvanceOne',1000],['songAdvance',500],['songDelay',-500],['songDelayOne',-1000],['songReset',0]]){
    $(id).onclick=()=>{
      const sid=sessionId, playbackId=appState?.song?.playbackId
      const step=()=>{
        if(sid===sessionId && playbackId && playbackId===appState?.song?.playbackId)
          return songAction('adjust',{delta,playbackId})
      }
      timingQueue=timingQueue.then(step,step)
    }
  }
  $('songIdentify').onclick = () => songAction('identify')
  $('songStart').onclick = () => songAction('startSelected')
  $('songFinish').onclick = () => songAction('finish')
  $('songSearch').onsubmit = event => {
    event.preventDefault()
    if (isSharing && !songBusy) void songAction('search', { title: $('songQuery').value.trim() })
  }
  $('songLoad').onclick = () => $('songFiles').click()
  $('songFiles').onchange = async () => {
    const files = Array.from($('songFiles').files || [])
    $('songFiles').value = ''
    if (!files.length) return
    if (files.length > 16 || files.some(f => f.size > 100000) || files.reduce((n, f) => n + f.size, 0) > 750000) {
      songError('一次最多选择 16 份歌词，每份不超过 100 KB，合计不超过 750 KB。')
      return
    }
    try {
      imported = await Promise.all(files.map(async f => ({ title: f.name, lrc: await f.text() })))
      songError()
      if (isSharing) await songAction('import', { files: imported })
      renderSong()
    } catch { songError('未能读取歌词，请使用 UTF-8 编码的 LRC 文件。') }
  }

  function setLyricsNotice(text) {
    el.lyricsError.textContent = text || ''
    el.lyricsError.hidden = !text
  }

  function lyricsSummary(info) {
    if (pollFailures > 0) return { tone: 'error', text: '无法连接同传服务，等待恢复…' }
    if (!info) return { tone: 'loading', text: '正在读取悬浮字幕状态…' }
    if (info.supported === false || info.phase === 'unavailable') return { tone: 'error', text: '当前系统不支持悬浮字幕（仅支持 Windows）' }
    if (info.phase === 'running' || info.running) {
      return info.clickThrough
        ? { tone: 'ready', text: '正在显示 · 鼠标穿透已开启' }
        : { tone: 'ready', text: '正在显示 · 可拖动字幕窗，或开启鼠标穿透' }
    }
    if (info.phase === 'starting') return { tone: 'loading', text: '正在打开桌面悬浮窗…' }
    if (info.phase === 'error') return { tone: 'error', text: '悬浮字幕未能启动：' + (info.lastError || info.message || '未知错误') }
    return { tone: 'idle', text: '未开启 · 可调背景不透明度，再点开启' }
  }

  function renderLyrics() {
    const info = appState && appState.lyrics
    const supported = !!(info && info.supported !== false && info.phase !== 'unavailable')
    const offline = pollFailures > 0
    const starting = !!(info && info.phase === 'starting')
    const running = !!(info && (info.phase === 'running' || info.running))
    const summary = lyricsSummary(info)
    if (appState?.desktop) el.lyricsHint.title = '按住字幕可拖动位置，开启穿透后点击会落到下方窗口。'
    if (appState?.desktop && summary.tone === 'idle') summary.text = $('autoOverlay').checked ? '分享后自动显示' : '已关闭自动显示'
    el.lyricsStatus.textContent = summary.text
    el.lyricsStatus.className = 'lyrics-status ' + summary.tone
    el.lyricsStatus.title = summary.text
    el.lyricsToggleBtn.disabled = !supported || offline || starting || !!lyricsBusy
    el.lyricsToggleBtn.textContent = lyricsBusy === 'toggle' ? '正在处理…' : starting ? '正在打开…' : running ? '关闭悬浮字幕' : info && info.phase === 'error' ? '重试悬浮字幕' : '开启悬浮字幕'
    if (appState?.desktop) el.lyricsToggleBtn.textContent = running ? '关闭字幕' : starting ? '正在开启…' : '显示字幕'
    const opacity = lyricsDraftOpacity !== null ? lyricsDraftOpacity : (info && typeof info.backgroundOpacity === 'number' ? info.backgroundOpacity : 55)
    el.opacityRange.value = String(opacity)
    el.opacityValue.textContent = opacity + '%'
    el.opacityRange.disabled = !supported || offline || starting || lyricsBusy === 'toggle'
    const through = lyricsDraftThrough !== null ? lyricsDraftThrough : !!(info && info.clickThrough)
    $('captionRows').value=String(info?.lines || 2)
    $('extraSource').checked=info?.showSource!==false
    for (const key of ['fontSize','sourceSize','fontColor','sourceColor','backgroundColor']) {
      const field=$(key)
      if (info?.[key]!=null && field!==document.activeElement)field.value=String(info[key])
      field.disabled=!supported || offline || starting
    }
    el.clickThroughToggle.checked = through
    el.clickThroughToggle.disabled = !supported || offline || starting || !!lyricsBusy
    el.lyricsHint.textContent = !supported
      ? '悬浮字幕是独立的 Windows 置顶字幕窗。'
      : through
        ? '已开启鼠标穿透，点击会落到下方窗口。可随时回到这里关闭。'
        : '拖动可改变位置，右键点击字幕可调整样式。'
  }

  async function refreshLyricsState() {
    try {
      const response = await timedFetch(API + '/state', { cache: 'no-store' })
      if (response.ok) appState = await response.json()
    } catch {}
  }

  async function toggleLyrics() {
    if (lyricsBusy) return
    const info = appState && appState.lyrics
    if (!info || info.supported === false || info.phase === 'unavailable' || pollFailures > 0) return
    const running = info.phase === 'running' || info.running
    lyricsBusy = 'toggle'
    setLyricsNotice('')
    renderLyrics()
    try {
      await postJson(running ? '/lyrics/stop' : '/lyrics/start', {})
    } catch (error) {
      setLyricsNotice('无法' + (running ? '关闭' : '打开') + '悬浮字幕，请重试。')
    } finally {
      await refreshLyricsState()
      lyricsBusy = ''
      renderLyrics()
    }
  }

  async function saveLyricsOpacity(value) {
    if (lyricsSaving) { lyricsPendingOpacity = value; return }
    lyricsSaving = true
    try {
      const result = await postJson('/lyrics/settings', { backgroundOpacity: value })
      if (lyricsPendingOpacity === null) {
        if (appState && result.lyrics) appState.lyrics = result.lyrics
        lyricsDraftOpacity = null
        setLyricsNotice('')
      }
    } catch (error) {
      if (lyricsPendingOpacity === null) {
        lyricsDraftOpacity = null
        setLyricsNotice('保存悬浮字幕背景失败：' + (error.message || String(error)))
      }
    } finally {
      lyricsSaving = false
      if (lyricsPendingOpacity !== null) {
        const next = lyricsPendingOpacity
        lyricsPendingOpacity = null
        void saveLyricsOpacity(next)
      }
      renderLyrics()
    }
  }

  async function changeClickThrough() {
    if (lyricsBusy || !appState || !appState.lyrics) return
    const next = el.clickThroughToggle.checked
    lyricsDraftThrough = next
    lyricsBusy = 'through'
    setLyricsNotice('')
    renderLyrics()
    try {
      const result = await postJson('/lyrics/settings', { clickThrough: next })
      if (appState && result.lyrics) appState.lyrics = result.lyrics
      lyricsDraftThrough = null
    } catch (error) {
      lyricsDraftThrough = null
      setLyricsNotice('保存鼠标穿透设置失败：' + (error.message || String(error)))
    } finally {
      await refreshLyricsState()
      lyricsBusy = ''
      renderLyrics()
    }
  }

  function renderLiveState() {
    if (!isSharing) return
    const phase = pollFailures > 0 ? 'offline' : (appState && appState.asr ? appState.asr.phase : 'loading')
    const delayed = (appState?.asr?.backlogMs || 0) > 1000
    el.liveText.textContent = phase === 'ready' ? (delayed ? '正在追赶音频…' : '正在聆听标签页') : phase === 'offline' ? '正在等待同传服务…' : phase === 'error' ? '识别模型异常' : '正在准备本地识别…'
    if (phase === 'ready' && lastAudioAt && Date.now() - lastAudioAt > 6000) setLiveNotice('audio', '等待标签页音频恢复，请确认分享仍在继续。')
    else if (phase === 'offline') setLiveNotice('offline', '与同传服务的连接暂时中断，正在自动重试。恢复后音频采集会继续。')
    else if (phase === 'error') setLiveNotice('engine', (appState && appState.asr && appState.asr.message) || '本地识别模型异常，字幕已暂停。')
    else {
      const notice = translationNotice()
      if (notice) setLiveNotice('translate', notice)
      else if (liveNoticeKind === 'offline' || liveNoticeKind === 'engine' || liveNoticeKind === 'translate' || liveNoticeKind === 'audio') setLiveNotice('', '')
    }
  }

  function latestEntry() {
    const entries = appState && Array.isArray(appState.entries) ? appState.entries : []
    return entries.length ? entries[entries.length - 1] : null
  }

  function captionBeats(entry, kind) {
    if (!entry) return []
    const key = kind === 'source' ? 'sourceCaptions' : 'captions'
    if (Array.isArray(entry[key])) return entry[key].filter((line) => typeof line === 'string' && line.trim())
    const fallback = kind === 'source' ? entry.source : entry.translation
    return fallback ? [String(fallback)] : []
  }

  function setCaptionBeats(container, beats, fallback = '') {
    const lines = Array.isArray(beats) && beats.length ? beats : (fallback ? [String(fallback)] : [])
    container.replaceChildren()
    if (!lines.length) return
    if (lines.length === 1) { container.textContent = lines[0]; return }
    for (const line of lines) {
      const span = document.createElement('span')
      span.className = 'caption-beat'
      span.textContent = line
      container.appendChild(span)
    }
  }

  function renderSubtitles() {
    const translate = !appState || !appState.settings || appState.settings.translate !== false
    const raw = latestEntry()
    const last = raw?.status === 'translating' && translate ? appState.liveCaption || raw : raw
    const count = appState && Array.isArray(appState.entries) ? appState.entries.length : 0
    const captionMode = (appState && appState.settings && appState.settings.captionMode) || 'final'
    el.subtitleMeta.textContent = count ? `第 ${last.id} 句${last && last.draft ? ' · 草稿' : ''}` : '等待第一句日语'
    el.latestZh.className = 'subtitle-main'
    el.latestZh.lang = 'zh-CN'
    el.latestJa.textContent = ''
    if (!last) {
      el.subtitleKicker.textContent = translate ? '中文译文' : '日语原文'
      el.latestZh.textContent = '等待第一句日语…'
      el.latestZh.classList.add('waiting')
      el.subtitleStatus.textContent = '正在监听，识别完成后会自动出现字幕'
      return
    }
    if (!translate || last.sound || (last.songTitle && last.status === 'source')) {
      el.subtitleKicker.textContent = '日语原文'
      setCaptionBeats(el.latestZh, captionBeats(last, 'source'), last.source)
      el.latestZh.classList.add('from-source'); el.latestZh.lang = 'ja'
      el.subtitleStatus.textContent = translate ? (last.draft ? '正在聆听，句尾翻译' : '为跟上实时进度，这一句仅保留原文') : '自动翻译已关闭，显示日语原文'
      return
    }
    el.subtitleKicker.textContent = last.songTitle ? '♫ ' + last.songTitle : last.draft ? '边听边出 · 草稿' : '中文译文'
    setCaptionBeats(el.latestJa, captionBeats(last, 'source'), last.source)
    if (last.status === 'done') {
      setCaptionBeats(el.latestZh, captionBeats(last, 'translation'), last.translation)
      el.subtitleStatus.textContent = (last.draft ? '草稿译文已更新' : '中文译文已更新') + (last.engine && ENGINE_SHORT[last.engine] ? ' · ' + ENGINE_SHORT[last.engine] : '')
    } else if (last.status === 'error' || last.status === 'source') {
      el.latestZh.textContent = last.status === 'error' ? '翻译暂时不可用' : '本句暂无译文'
      el.latestZh.classList.add('waiting')
      el.subtitleStatus.textContent = '日语原文保留在下方'
    } else {
      el.latestZh.textContent = last.draft ? '正在生成草稿译文…' : '正在翻译…'
      el.latestZh.classList.add('translating')
      el.subtitleStatus.textContent = last.draft
        ? '边听边出：日语还在继续，句尾会用精确识别定稿'
        : (captionMode === 'final' ? '说完再出：已识别到句尾，正在生成完整译文' : '已识别日语，正在生成中文译文')
    }
  }

  function historyLine(className, tagClass, tag, text, extraClass, beats) {
    const row = document.createElement('div'); row.className = className
    const badge = document.createElement('span'); badge.className = 'history-tag ' + tagClass; badge.textContent = tag
    const copy = document.createElement('span'); copy.className = 'history-text' + (extraClass ? ' ' + extraClass : '')
    setCaptionBeats(copy, beats, text)
    row.append(badge, copy)
    return row
  }
  function renderHistory() {
    const translate = !appState || !appState.settings || appState.settings.translate !== false
    const entries = appState && Array.isArray(appState.entries) ? appState.entries : []
    const signature = entries.map((e) => `${e.id}:${e.draft ? 1 : 0}:${e.status}:${e.translation}:${e.source}:${(e.captions || []).join('/')}:${(e.sourceCaptions || []).join('/')}`).join('|') + '|' + (translate ? '1' : '0')
    if (signature === lastHistorySignature) return
    lastHistorySignature = signature
    el.historyCount.textContent = `${entries.length} 条`
    if (!entries.length) {
      historyNodes.clear()
      el.history.replaceChildren()
      const empty = document.createElement('div'); empty.className = 'history-empty'
      empty.textContent = '开始播放后，识别出的每一句日语和中文译文都会保留在这里。'
      el.history.appendChild(empty)
      return
    }
    // Update only changed rows, preserving scroll position when reading history.
    const follow = el.history.scrollHeight - el.history.clientHeight - el.history.scrollTop < 48
    if (!historyNodes.size) el.history.replaceChildren()
    const ids = new Set(entries.map(e => e.id))
    for (const [id, row] of historyNodes) {
      if (!ids.has(id)) { row.node.remove(); historyNodes.delete(id) }
    }
    for (const entry of entries) {
      const key = JSON.stringify([entry.draft, entry.source, entry.translation, entry.status, translate])
      const prior = historyNodes.get(entry.id)
      if (prior?.key === key) continue
      const item = document.createElement('div'); item.className = 'history-item'
      item.appendChild(historyLine('history-ja', 'ja-tag', 'JA', entry.source, '', captionBeats(entry, 'source')))
      if (entry.status === 'done') item.appendChild(historyLine('history-zh', 'zh-tag', entry.draft ? '草稿' : '中', entry.translation, '', captionBeats(entry, 'translation')))
      else if (entry.status === 'translating') item.appendChild(historyLine('history-zh', 'zh-tag', entry.draft ? '草稿' : '中', entry.draft ? '边听边出，正在翻译草稿…' : '正在翻译…', 'history-pending'))
      else if (entry.status === 'error') item.appendChild(historyLine('history-zh', 'zh-tag', '中', '翻译暂时不可用，仅显示原文', 'history-error'))
      else if (!translate || entry.status === 'source') item.appendChild(historyLine('history-zh', 'zh-tag', '中', '这一句仅保留了日语原文', 'history-pending'))
      if (prior) prior.node.replaceWith(item)
      else el.history.appendChild(item)
      historyNodes.set(entry.id, { key, node: item })
    }
    if (follow) el.history.scrollTop = el.history.scrollHeight
  }

  function updatePipButton() {
    const supported = 'documentPictureInPicture' in window
    el.pipBtn.hidden = !supported
    el.pipBtnText.textContent = pipWindow ? '关闭置顶小窗' : '置顶字幕小窗'
    el.pipBtn.setAttribute('aria-pressed', pipWindow ? 'true' : 'false')
  }
  function restoreSubtitle() {
    if (el.subtitleView.ownerDocument !== document) {
      el.subtitleAnchor.parentNode.insertBefore(el.subtitleView, el.subtitleAnchor)
      el.subtitleView.classList.remove('in-pip')
    }
  }
  async function togglePip() {
    if (pipWindow) { try { pipWindow.close() } catch {} return }
    if (!('documentPictureInPicture' in window)) {
      setLiveNotice('local', '当前 Chrome 不支持置顶字幕小窗。请使用较新的 Chrome。')
      return
    }
    try {
      const win = await window.documentPictureInPicture.requestWindow({ width: 880, height: 300 })
      pipWindow = win
      win.document.documentElement.lang = 'zh-CN'
      win.document.title = '日语同传 · 置顶字幕'
      const meta = win.document.createElement('meta'); meta.name = 'color-scheme'; meta.content = 'dark'; win.document.head.appendChild(meta)
      const link = win.document.createElement('link'); link.rel = 'stylesheet'; link.href = API + '/helper.css?pip=1'; win.document.head.appendChild(link)
      win.document.body.classList.add('pip-body')
      el.subtitleView.classList.add('in-pip')
      win.document.body.appendChild(el.subtitleView)
      win.addEventListener('pagehide', () => {
        restoreSubtitle()
        if (pipWindow === win) pipWindow = null
        updatePipButton()
      })
      if (liveNoticeKind === 'local') setLiveNotice('', '')
      updatePipButton()
    } catch (error) {
      setLiveNotice('local', '无法打开置顶小窗：' + (error.message || String(error)))
    }
  }

  function startMeter() {
    const bars = Array.from(el.meter.children)
    cancelAnimationFrame(meterFrame)
    let lastFrame = 0
    const tick = (time) => {
      if (!isSharing) return
      meterFrame = requestAnimationFrame(tick)
      if (time - lastFrame < 48) return
      lastFrame = time
      for (let i = 0; i < bars.length; i++) {
        const wobble = 0.24 + 0.76 * Math.abs(Math.sin(time * 0.006 + i * 0.71 + Math.sin(time * 0.002 + i) * 0.7))
        const height = 4 + level * 20 * wobble
        bars[i].style.height = height.toFixed(1) + 'px'
        bars[i].style.opacity = (0.36 + level * 0.6).toFixed(2)
      }
    }
    meterFrame = requestAnimationFrame(tick)
  }

  function handleAudio(event) {
    if (!isSharing) return
    const input = event.inputBuffer
    const length = input.length
    const channels = input.numberOfChannels
    const pcm = new Int16Array(length*2)
    const data = []
    for (let c = 0; c < channels; c++) data.push(input.getChannelData(c))
    let sum = 0
    for (let i = 0; i < length; i++) {
      let v = 0
      for (let c = 0; c < channels; c++) v += data[c][i]
      v /= channels
      if (v > 1) v = 1; else if (v < -1) v = -1
      const side=channels<2 ? 0 : Math.max(-1,Math.min(1,(data[0][i]-data[1][i])*.5))
      pcm[2*i] = v < 0 ? Math.round(v * 32768) : Math.round(v * 32767)
      pcm[2*i+1] = Math.round(side*(side<0 ? 32768 : 32767))
      sum += v * v
    }
    enqueueAudio(pcm, Math.sqrt(sum / length), false, true)
  }

  function enqueueAudio(pcm, rms, gap, midSide=false) {
    if (!isSharing) return
    lastAudioAt = Date.now()
    level = level * 0.6 + Math.min(1, rms * 5.2) * 0.4
    if (gap) { sendQueue = []; missedAudio = true }
    sendQueue.push({pcm,midSide})
    if (sendQueue.length > 16) { sendQueue.shift(); missedAudio = true }
    void pumpQueue()
  }

  async function pumpQueue() {
    if (sending) return
    sending = true
    try {
      while (sendQueue.length && isSharing) {
        const sid = sessionId
        if (registrationLost && !(await registerAgain(sid))) break
        if (sid !== sessionId || !isSharing || !sendQueue.length) continue
        const packet = sendQueue.shift()
        const {pcm,midSide}=packet
        const gap = missedAudio
        missedAudio = false
        try {
          const response = await timedFetch(API + '/audio', {
            method: 'POST', cache: 'no-store',
            headers: { 'Content-Type': 'application/octet-stream', 'X-JP-Session': sid, 'X-JP-Sample-Rate': '16000', 'X-JP-Layout': midSide?'ms16':'mono', 'X-JP-Gap': gap ? '1' : '0' },
            body: pcm.buffer,
          })
          const result = await response.json()
          if (sid !== sessionId) continue
          if (response.status === 409) {
            registrationLost = true
            if (sendQueue.length < 16) sendQueue.unshift(packet)
            else missedAudio = true
            missedAudio ||= gap
          } else if (!response.ok || !result.ok) {
            missedAudio = true
            setLiveNotice('transfer', '音频传输中断，正在恢复。')
          } else if (liveNoticeKind === 'transfer') setLiveNotice('', '')
        } catch {
          if (sid === sessionId) missedAudio = true
          break
        }
      }
    } finally { sending = false }
  }

  async function registerAgain(sid) {
    if (!sid || sid !== sessionId) return false
    try {
      const result = await postJson('/capture/register', { sessionId: sid, label: captureLabel, resume: true, songMode: $('songMode').value, autoOverlay: !!appState?.desktop && $('autoOverlay').checked })
      if (result?.ok && sid === sessionId) {
        registrationLost = false
        if (imported.length && $('songMode').value !== 'off') await songAction('import', { files: imported })
        return true
      }
    } catch (error) {
      if (error?.status === 409 && sid === sessionId) {
        await stopCapture(false, '另一个采集助手已开始分享，这个窗口已停止采集。')
      }
    }
    return false
  }

  function resumeAudio() {
    if (isSharing && audioCtx && ['suspended', 'interrupted'].includes(audioCtx.state)) {
      audioCtx.resume().catch(() => {})
    }
  }

  async function heartbeat() {
    if (!isSharing || !sessionId || heartbeatBusy) return
    resumeAudio()
    if (audioTrack?.readyState === 'ended') { onTrackEnded(); return }
    if (registrationLost && !sending) { void registerAgain(sessionId); return }
    heartbeatBusy = true
    const sid = sessionId
    try {
      const reply = await postJson('/capture/heartbeat', { sessionId: sid })
      if (sid === sessionId && !reply?.active) registrationLost = true
    } catch (error) {
      if (sid === sessionId && error?.status === 409) registrationLost = true
    } finally { heartbeatBusy = false }
  }
  window.setInterval(heartbeat, 4000)

  function showLive(live) {
    el.setupPanel.hidden = live
    el.livePanel.hidden = !live
    if (live) window.scrollTo(0, 0)
  }

  async function releaseMedia() {
    cancelAnimationFrame(meterFrame)
    if (processorNode) {
      processorNode.onaudioprocess = null
      processorNode.onprocessorerror = null
      if (processorNode.port) { processorNode.port.onmessage = null; processorNode.port.close() }
      try { processorNode.disconnect() } catch {}
    }
    if (sourceNode) { try { sourceNode.disconnect() } catch {} }
    if (zeroGain) { try { zeroGain.disconnect() } catch {} }
    if (audioCtx) { audioCtx.onstatechange = null; try { await audioCtx.close() } catch {} }
    if (stream) { for (const track of stream.getTracks()) { try { track.stop() } catch {} } }
    processorNode = null; sourceNode = null; zeroGain = null; audioCtx = null; audioTrack = null; stream = null
  }

  function closePip() {
    if (!pipWindow) return
    const win = pipWindow
    pipWindow = null
    try { win.close() } catch {}
    restoreSubtitle()
    updatePipButton()
  }

  async function stopCapture(notifyHost, message) {
    if (!isSharing) return
    const sid = sessionId
    isSharing = false
    sessionId = null
    registrationLost = false
    sendQueue = []
    closePip()
    await releaseMedia()
    level = 0
    if (notifyHost && sid) {
      fetch(API + '/capture/stop', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId: sid }), keepalive: true }).catch(() => {})
    }
    setLiveNotice('', '')
    showLive(false)
    if (message) setSetupNotice('local', message)
    lastHistorySignature = ''
    imported = []; if (!appState?.desktop) $('songMode').value = 'off'; $('songQuery').value = ''; songError()
    renderEngine(); renderSong(); renderSubtitles()
  }

  function onTrackEnded() {
    if (!isSharing) return
    void stopCapture(true, '标签页分享已停止。重新开始采集即可继续。')
  }

  async function startCapture() {
    if (starting || isSharing) return
    if (!appState || !['ready', 'idle'].includes(appState.asr.phase)) return
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
      setSetupNotice('local', '当前页面无法使用屏幕音频采集，请确认使用本机 Chrome 打开。'); return
    }
    starting = true
    setSetupNotice('', ''); setLiveNotice('', ''); renderEngine()
    try {
      const media = await navigator.mediaDevices.getDisplayMedia({
        video: { displaySurface: 'browser', frameRate: { ideal: 1 } },
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, suppressLocalAudioPlayback: false },
        preferCurrentTab: false, selfBrowserSurface: 'exclude', surfaceSwitching: 'include', systemAudio: appState?.desktop || ['auto','netease','netease-cover'].includes($('songMode').value) ? 'exclude' : 'include',
        ...(appState?.desktop ? { monitorTypeSurfaces: 'exclude' } : {}),
      })
      const surface = media.getVideoTracks()[0]?.getSettings?.().displaySurface
      if (appState?.desktop && surface && surface !== 'browser') {
        for (const track of media.getTracks()) track.stop()
        setSetupNotice('local', '请选择「Chrome 标签页」，只分享目标直播的声音。')
        return
      }
      const audioTracks = media.getAudioTracks()
      if (!audioTracks.length) {
        for (const track of media.getTracks()) { try { track.stop() } catch {} }
        setSetupNotice('local', '没有捕获到声音。请重新选择标签页，并确认打开了「同时分享标签页音频」。')
        return
      }
      stream = media
      audioTrack = audioTracks[0]
      const AudioContextClass = window.AudioContext || window.webkitAudioContext
      audioCtx = new AudioContextClass({ sampleRate: 16000, latencyHint: 'interactive' })
      await audioCtx.resume()
      if (audioCtx.sampleRate !== 16000) throw new Error(`浏览器提供的音频采样率为 ${audioCtx.sampleRate} Hz，需要 16000 Hz。`)
      sourceNode = audioCtx.createMediaStreamSource(stream)
      zeroGain = audioCtx.createGain(); zeroGain.gain.value = 0
      // The audio rendering thread can continue mixing while the UI is busy.
      try {
        await audioCtx.audioWorklet.addModule(API + '/audio-worklet.js')
        const worklet = new AudioWorkletNode(audioCtx, 'jp-tab-capture', { outputChannelCount: [1] })
        worklet.port.onmessage = ({ data }) => {
          if (processorNode !== worklet) return
          worklet.port.postMessage(1)
          enqueueAudio(data.pcm, data.rms, data.gap, data.midSide)
        }
        worklet.onprocessorerror = () => {
          if (!isSharing || processorNode !== worklet) return
          sourceNode.disconnect(); worklet.disconnect(); worklet.port.close()
          processorNode = audioCtx.createScriptProcessor(2048, 2, 1)
          processorNode.onaudioprocess = handleAudio
          missedAudio = true
          sourceNode.connect(processorNode); processorNode.connect(zeroGain)
        }
        processorNode = worklet
      } catch {
        processorNode = audioCtx.createScriptProcessor(2048, 2, 1)
        processorNode.onaudioprocess = handleAudio
      }
      audioCtx.onstatechange = resumeAudio
      sourceNode.connect(processorNode); processorNode.connect(zeroGain); zeroGain.connect(audioCtx.destination)
      captureLabel = (audioTrack.label || 'Chrome 标签页').slice(0, 90)
      sessionId = makeSessionId()
      await postJson('/capture/register', { sessionId, label: captureLabel, songMode: $('songMode').value, autoOverlay: !!appState?.desktop && $('autoOverlay').checked })
      isSharing = true; registrationLost = false; level = 0; sendQueue = []; missedAudio = false; lastAudioAt = Date.now()
      audioTrack.addEventListener('ended', onTrackEnded)
      const videoTrack = stream.getVideoTracks()[0]
      if (videoTrack) videoTrack.addEventListener('ended', onTrackEnded)
      if (audioTrack.readyState === 'ended') { onTrackEnded(); return }
      resumeAudio()
      showLive(true)
      if (imported.length && $('songMode').value !== 'off') void songAction('import', { files: imported })
      renderSong()
      updatePipButton()
      startMeter()
    } catch (error) {
      await releaseMedia()
      sessionId = null
      isSharing = false
      if (error && (error.name === 'NotAllowedError' || error.name === 'AbortError')) setSetupNotice('local', '已取消选择。点下面的按钮可以重新选择标签页。')
      else setSetupNotice('local', friendlyError(error))
      showLive(false)
    } finally {
      starting = false
      renderEngine()
    }
  }

  el.startBtn.addEventListener('click', () => { void startCapture() })
  for(const key of ['fontSize','sourceSize','fontColor','sourceColor','backgroundColor']) $(key).addEventListener('change',async()=>{
    const control=$(key)
    const value=control.type==='number'?Number(control.value):control.value
    if (!control.value || !control.checkValidity()) {
      setLyricsNotice('字号超出范围，请输入 '+control.min+' 到 '+control.max+' 之间的整数。')
      control.value=appState.lyrics[key]
      return
    }
    try{
      const reply=await postJson('/lyrics/settings',{[key]:value})
      if(appState)appState.lyrics=reply.lyrics
      setLyricsNotice('')
    }catch{setLyricsNotice('保存字幕样式失败，请重试。')}
  })
  for (const id of ['captionRows','extraSource']) $(id).addEventListener('change',async()=>{
    try{
      const r=await postJson('/lyrics/settings',id==='captionRows'?{lines:Number($(id).value)}:{showSource:$(id).checked})
      if(appState)appState.lyrics=r.lyrics
    }catch{el.lyricsHint.textContent='保存字幕设置失败。'}
  })
  el.engineSelect.addEventListener('change', async () => {
    if (engineChanging || !appState) return
    const engine = el.engineSelect.value
    const previous = (appState.settings && appState.settings.engine) || 'auto'
    engineChanging = true; el.engineSelect.disabled = true
    try {
      const result = await postJson('/settings', appState.desktop
        ? (engine === 'source' ? { translate: false } : { engine, translate: true }) : { engine })
      if (appState) {
        appState.settings = result.settings
        if (appState.translation) { appState.translation.requested = result.settings.engine; appState.translation.lastError = '' }
      }
      if (setupNoticeKind === 'translate') setSetupNotice('', '')
      if (liveNoticeKind === 'translate') setLiveNotice('', '')
    } catch (error) {
      el.engineSelect.value = previous
      const message = '无法切换翻译方式：' + (error.message || String(error))
      if (isSharing) setLiveNotice('local', message); else setSetupNotice('local', message)
    } finally {
      engineChanging = false; el.engineSelect.disabled = false
      renderTranslation(); if (isSharing) renderLiveState()
    }
  })
  el.captionModeSelect.addEventListener('change', async () => {
    if (captionModeChanging || !appState) return
    const captionMode = el.captionModeSelect.value
    const previous = (appState.settings && appState.settings.captionMode) || 'live'
    captionModeChanging = true; el.captionModeSelect.disabled = true
    try {
      const result = await postJson('/settings', { captionMode })
      if (appState) appState.settings = result.settings
      const notice = captionMode === 'live'
        ? '已切换为边听边出：说话时会刷新草稿，句尾再用精确识别定稿。'
        : '已切换为说完再出：停顿后一次显示完整译文，译文更稳定。'
      if (isSharing) setLiveNotice('local', notice); else setSetupNotice('local', notice)
    } catch (error) {
      el.captionModeSelect.value = previous
      const message = '无法切换字幕模式：' + (error.message || String(error))
      if (isSharing) setLiveNotice('local', message); else setSetupNotice('local', message)
    } finally {
      captionModeChanging = false; el.captionModeSelect.disabled = false
      renderTranslation()
    }
  })
  el.opacityRange.addEventListener('input', () => {
    const info = appState && appState.lyrics
    if (!info || info.supported === false || pollFailures > 0) return
    const value = Math.max(0, Math.min(100, Math.round(Number(el.opacityRange.value) || 0)))
    lyricsDraftOpacity = value
    el.opacityValue.textContent = value + '%'
    setLyricsNotice('')
    if (lyricsSaveTimer) window.clearTimeout(lyricsSaveTimer)
    lyricsSaveTimer = window.setTimeout(() => {
      lyricsSaveTimer = null
      void saveLyricsOpacity(value)
    }, 180)
  })
  el.clickThroughToggle.addEventListener('change', () => { void changeClickThrough() })
  el.lyricsToggleBtn.addEventListener('click', () => { void toggleLyrics() })
  el.stopBtn.addEventListener('click', () => { void stopCapture(true, '已停止采集。想继续时重新选择同一个标签页即可。') })
  el.pipBtn.addEventListener('click', () => { void togglePip() })
  el.pipCloseBtn.addEventListener('click', () => { if (pipWindow) pipWindow.close() })
  el.retryModelBtn.addEventListener('click', async () => {
    el.retryModelBtn.disabled = true
    try {
      await timedFetch(API + '/asr/restart', { method: 'POST' })
      if (appState) appState.asr.phase = 'starting'
      setSetupNotice('', '')
      renderEngine()
    } catch { setSetupNotice('local', '无法重新加载模型，请确认同传服务仍在运行。') }
    finally { el.retryModelBtn.disabled = false }
  })
  document.addEventListener('visibilitychange', resumeAudio)
  window.addEventListener('pageshow', resumeAudio)
  window.addEventListener('pagehide', () => {
    desktopConnection?.close()
    if (isSharing && sessionId) {
      try { navigator.sendBeacon(API + '/capture/stop', JSON.stringify({ sessionId })) } catch {}
      isSharing = false
      for (const track of stream ? stream.getTracks() : []) { try { track.stop() } catch {} }
    }
  })

  renderSong()
  updatePipButton()
  void pollLoop()
})()
