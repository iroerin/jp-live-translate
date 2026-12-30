window.__ModuleLoader__.load({
  id: '@local/jp-live-translate',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef } = React
    const API = '/api/jp-live-translate'
    const NS = 'jp-live-translate'

    const CSS = `
.jplt-root { position: fixed; right: 24px; bottom: 176px; z-index: 1300; pointer-events: auto; font-family: inherit; color: var(--dsw-alias-label-primary, #e8e8ea); }
.jplt-root *, .jplt-root *::before, .jplt-root *::after { box-sizing: border-box; }
.jplt-pill { display: inline-flex; align-items: center; gap: 9px; height: 40px; padding: 0 15px 0 12px; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.16)); background: var(--dsw-alias-bg-layer-2, #22242a); color: var(--dsw-alias-label-primary, #f0f0f2); box-shadow: 0 8px 26px rgba(0,0,0,.24); cursor: pointer; font: inherit; font-size: 13px; font-weight: 600; letter-spacing: .01em; transition: transform .15s ease, border-color .15s ease; }
.jplt-pill:hover { transform: translateY(-1px); border-color: var(--dsw-alias-button-info-fill, #648cff); }
.jplt-pill:focus-visible, .jplt-card button:focus-visible, .jplt-card a:focus-visible, .jplt-card select:focus-visible, .jplt-card input:focus-visible { outline: 2px solid var(--dsw-alias-button-info-fill, #648cff); outline-offset: 2px; }
.jplt-pill-icon { width: 24px; height: 24px; display: grid; place-items: center; border-radius: 50%; color: var(--dsw-alias-link, #7ca1ff); background: color-mix(in srgb, var(--dsw-alias-button-info-fill, #648cff) 16%, transparent); }
.jplt-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--dsw-alias-label-secondary, #9a9da6); flex: 0 0 auto; }
.jplt-dot.ready { background: var(--dsw-alias-state-success-primary, #55c487); }
.jplt-dot.loading { background: var(--dsw-alias-state-warn-primary, #e2ad52); animation: jplt-pulse 1.25s ease-in-out infinite; }
.jplt-dot.error { background: var(--dsw-alias-state-error-primary, #ed7272); }
.jplt-dot.active { background: var(--dsw-alias-button-info-fill, #7ca1ff); box-shadow: 0 0 0 4px color-mix(in srgb, var(--dsw-alias-button-info-fill, #648cff) 20%, transparent); animation: jplt-pulse 1.25s ease-in-out infinite; }
@keyframes jplt-pulse { 50% { opacity: .4; } }
.jplt-card { width: 380px; max-width: calc(100vw - 32px); max-height: min(860px, calc(100vh - 196px)); overflow: auto; border-radius: 18px; border: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.14)); background: var(--dsw-alias-bg-layer-2, #202228); box-shadow: 0 20px 60px rgba(0,0,0,.28); }
.jplt-head { display: flex; align-items: flex-start; gap: 10px; padding: 17px 18px 13px; }
.jplt-brand { display: flex; gap: 10px; align-items: center; min-width: 0; flex: 1; }
.jplt-logo { width: 32px; height: 32px; display: grid; place-items: center; border-radius: 10px; color: var(--dsw-alias-link, #83a4ff); background: color-mix(in srgb, var(--dsw-alias-button-info-fill, #648cff) 16%, transparent); flex: 0 0 auto; }
.jplt-title { font-size: 15px; line-height: 1.25; font-weight: 650; letter-spacing: -.01em; }
.jplt-subtitle { margin-top: 3px; font-size: 11px; line-height: 1.3; color: var(--dsw-alias-label-secondary, #9da0a9); }
.jplt-x { width: 28px; height: 28px; border: 0; border-radius: 8px; color: var(--dsw-alias-label-secondary, #9da0a9); background: transparent; cursor: pointer; font-size: 20px; line-height: 1; flex: 0 0 auto; }
.jplt-x:hover { background: color-mix(in srgb, var(--dsw-alias-label-primary, #fff) 8%, transparent); color: var(--dsw-alias-label-primary, #fff); }
.jplt-body { padding: 0 18px 16px; }
.jplt-status { display: flex; align-items: center; gap: 8px; font-size: 12px; line-height: 1.45; padding: 10px 12px; border-radius: 10px; border: 1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.09)); background: var(--dsw-alias-bg-layer-1, rgba(255,255,255,.035)); }
.jplt-status-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; }
.jplt-link { border: 0; padding: 0; background: transparent; color: var(--dsw-alias-link, #8caaff); cursor: pointer; font: inherit; font-size: 11px; text-decoration: underline; text-underline-offset: 2px; }
.jplt-actions { display: flex; gap: 8px; margin-top: 10px; }
.jplt-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; border-radius: 10px; min-height: 36px; padding: 0 13px; border: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.14)); background: var(--dsw-alias-bg-layer-1, rgba(255,255,255,.04)); color: var(--dsw-alias-label-primary, #eee); font: inherit; font-size: 12px; font-weight: 550; cursor: pointer; text-decoration: none; white-space: nowrap; transition: filter .15s ease, border-color .15s ease; }
.jplt-btn:hover:not(:disabled) { filter: brightness(1.12); border-color: var(--dsw-alias-button-info-fill, #7ca1ff); }
.jplt-btn:disabled { opacity: .48; cursor: default; }
.jplt-btn.primary { flex: 1; border-color: transparent; background: var(--dsw-alias-button-info-fill, #416fdc); color: var(--dsw-alias-label-primary-foreground, #fff); font-weight: 650; }
.jplt-btn.small { min-height: 30px; padding: 0 10px; font-size: 11px; }
.jplt-hint { margin: 9px 1px 0; color: var(--dsw-alias-label-secondary, #9da0a9); font-size: 11px; line-height: 1.5; }
.jplt-error { margin-top: 9px; padding: 8px 10px; border-radius: 8px; font-size: 11px; line-height: 1.5; color: var(--dsw-alias-state-error-primary, #f08686); background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #e05252) 10%, transparent); overflow-wrap: anywhere; }
.jplt-divider { height: 1px; margin: 12px 0 10px; background: var(--dsw-alias-border-l1, rgba(255,255,255,.09)); }
.jplt-section-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.jplt-section-title { font-size: 11px; font-weight: 650; letter-spacing: .05em; color: var(--dsw-alias-label-secondary, #9da0a9); text-transform: uppercase; }
.jplt-settings-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.jplt-setting-label { display: flex; flex-direction: column; gap: 2px; font-size: 12px; font-weight: 550; }
.jplt-setting-label small { font-size: 10px; font-weight: 400; color: var(--dsw-alias-label-secondary, #9da0a9); }
.jplt-engine { display: flex; flex-direction: column; gap: 6px; margin-top: 11px; }
.jplt-engine-state { margin: 0; color: var(--dsw-alias-label-secondary, #9da0a9); font-size: 11px; line-height: 1.45; overflow-wrap: anywhere; }
.jplt-engine-state.ready { color: var(--dsw-alias-state-success-primary, #55c487); }
.jplt-engine-state.loading { color: var(--dsw-alias-state-warn-primary, #e2ad52); }
.jplt-engine-state.error { color: var(--dsw-alias-state-error-primary, #ed7272); }
.jplt-mode-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 11px; }
.jplt-mode-row label { font-size: 12px; font-weight: 550; white-space: nowrap; }
.jplt-mode-row .jplt-select { width: 232px; height: 32px; }
.jplt-select { width: 100%; height: 34px; padding: 0 9px; border-radius: 9px; border: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.16)); background: var(--dsw-alias-bg-layer-1, #292b31); color: var(--dsw-alias-label-primary, #f0f0f2); font: inherit; font-size: 12px; cursor: pointer; }
.jplt-select:hover:not(:disabled) { border-color: var(--dsw-alias-button-info-fill, #7ca1ff); }
.jplt-select:disabled { opacity: .52; cursor: default; }
.jplt-switch { position: relative; width: 36px; height: 21px; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.2)); background: var(--dsw-alias-bg-layer-2, #33363e); cursor: pointer; padding: 0; flex: 0 0 auto; transition: background .15s ease; }
.jplt-switch[aria-checked="true"] { background: var(--dsw-alias-button-info-fill, #648cff); border-color: transparent; }
.jplt-switch::after { content: ''; position: absolute; top: 2px; left: 2px; width: 15px; height: 15px; border-radius: 50%; background: var(--dsw-alias-switch-thumb, #fff); transition: transform .15s ease; box-shadow: 0 1px 2px rgba(0,0,0,.25); }
.jplt-switch[aria-checked="true"]::after { transform: translateX(15px); }
.jplt-lyrics { display: flex; flex-direction: column; gap: 8px; margin-top: 10px; padding: 10px 12px; border-radius: 12px; border: 1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.09)); background: var(--dsw-alias-bg-layer-1, rgba(255,255,255,.035)); }
.jplt-lyrics-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.jplt-lyrics-title { display: inline-flex; align-items: center; gap: 6px; min-width: 0; font-size: 12px; font-weight: 650; }
.jplt-lyrics-glyph { display: inline-grid; place-items: center; width: 18px; height: 18px; flex: 0 0 auto; border-radius: 6px; color: var(--dsw-alias-link, #8caaff); background: color-mix(in srgb, var(--dsw-alias-button-info-fill, #648cff) 15%, transparent); font-size: 10px; font-weight: 700; }
.jplt-lyrics-status { margin: 0; color: var(--dsw-alias-label-secondary, #9da0a9); font-size: 10.5px; line-height: 1.5; overflow-wrap: anywhere; }
.jplt-lyrics-status.ready { color: var(--dsw-alias-state-success-primary, #55c487); }
.jplt-lyrics-status.loading { color: var(--dsw-alias-state-warn-primary, #e2ad52); }
.jplt-lyrics-status.error { color: var(--dsw-alias-state-error-primary, #ed7272); }
.jplt-range-row { display: flex; align-items: center; gap: 8px; min-width: 0; color: var(--dsw-alias-label-primary, #f0f0f2); font-size: 11px; }
.jplt-range-row label { flex: 0 0 auto; white-space: nowrap; }
.jplt-range { flex: 1; min-width: 0; height: 20px; margin: 0; accent-color: var(--dsw-alias-button-info-fill, #7ca1ff); cursor: pointer; }
.jplt-range:disabled { opacity: .45; cursor: default; }
.jplt-range-value { flex: 0 0 auto; width: 34px; text-align: right; font-size: 11px; font-variant-numeric: tabular-nums; color: var(--dsw-alias-label-primary, #f0f0f2); }
.jplt-lyrics-option { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.jplt-lyrics-option .jplt-setting-label { min-width: 0; }
.jplt-lyrics-option .jplt-setting-label small { line-height: 1.5; }
.jplt-lyrics-hint { margin: 0; color: var(--dsw-alias-label-secondary, #9da0a9); font-size: 10.5px; line-height: 1.55; }
.jplt-transcript { display: flex; flex-direction: column; gap: 8px; margin-top: 9px; }
.jplt-entry { padding: 10px 12px; border-radius: 11px; border: 1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.08)); background: var(--dsw-alias-bg-layer-1, rgba(255,255,255,.035)); }
.jplt-entry.zh { background: color-mix(in srgb, var(--dsw-alias-button-info-fill, #648cff) 7%, var(--dsw-alias-bg-layer-1, transparent)); }
.jplt-entry-zh { font-size: 14px; line-height: 1.55; font-weight: 550; overflow-wrap: anywhere; }
.jplt-entry-zh.pending { color: var(--dsw-alias-label-secondary, #9da0a9); font-weight: 450; }
.jplt-beat { display: block; }
.jplt-entry-zh .jplt-beat + .jplt-beat { margin-top: 2px; }
.jplt-entry-ja .jplt-beat + .jplt-beat { margin-top: 1px; }
.jplt-entry-meta { display: flex; align-items: flex-start; gap: 6px; margin-top: 4px; }
.jplt-entry-ja { flex: 1; min-width: 0; font-size: 11px; line-height: 1.5; color: var(--dsw-alias-label-secondary, #9da0a9); overflow-wrap: anywhere; }
.jplt-engine-tag { flex: 0 0 auto; padding: 1px 6px; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.14)); color: var(--dsw-alias-label-secondary, #9da0a9); font-size: 9px; line-height: 1.55; white-space: nowrap; }
.jplt-draft-tag { flex: 0 0 auto; padding: 1px 6px; border-radius: 999px; border: 1px solid color-mix(in srgb, var(--dsw-alias-button-info-fill, #648cff) 38%, transparent); color: var(--dsw-alias-link, #8caaff); font-size: 9px; line-height: 1.55; white-space: nowrap; }
.jplt-empty { padding: 17px 12px; text-align: center; border: 1px dashed var(--dsw-alias-border-l2, rgba(255,255,255,.14)); border-radius: 11px; font-size: 11px; line-height: 1.65; color: var(--dsw-alias-label-secondary, #9da0a9); }
.jplt-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 10px; color: var(--dsw-alias-label-secondary, #9da0a9); font-size: 10px; line-height: 1.5; }
.jplt-foot button { border: 0; background: transparent; color: inherit; font: inherit; font-size: 10px; cursor: pointer; padding: 2px 0; text-decoration: underline; text-underline-offset: 2px; }
.jplt-foot button:disabled { opacity: .45; cursor: default; text-decoration: none; }
@media (prefers-reduced-motion: reduce) { .jplt-dot.loading, .jplt-dot.active { animation: none; } .jplt-pill, .jplt-switch, .jplt-switch::after { transition: none; } }
`

    const DICT = {
      zh: {
        title: '日语同传', subtitle: '标签页音频 → 中文字幕',
        open: '打开日语同传', close: '收起面板',
        connecting: '正在连接 DSH 本地服务…',
        offline: '无法连接 DSH 本地服务，正在重试…',
        asrLoading: '本地识别模型正在加载，稍等片刻即可开始。',
        asrReady: '本地识别模型已就绪，可以开始采集。',
        asrIdle: '待机中 · 打开采集助手后自动加载',
        localCpu: '本地 Sakura · CPU 节省显存，句尾翻译',
        localPause: '系统内存紧张，先显示日语，稍后自动重试。',
        asrError: '本地识别模型不可用，请查看详情。',
        capturing: '正在采集', captureIdle: '当前未采集，点下方按钮打开采集助手。',
        openHelper: '打开采集助手', opening: '正在打开…', helperLink: '手动打开采集助手 ↗', demo: '试听示例音频 ↗',
        helperOpened: '已在 Chrome 打开采集助手。请在弹窗里点「开始采集标签页声音」。',
        helperFailed: '未能自动打开 Chrome。请点击下方「手动打开采集助手」，在 Chrome 中打开此地址。',
        helperLinkOnly: '采集助手地址：',
        hint: '点「开始采集」→ 选正在播放的标签页并勾选分享音频；字幕会同时显示在这里和采集助手。',
        transcript: '最近字幕', noSubtitles: '还没有字幕。开始采集后，识别出的日语和中文译文会显示在这里。',
        translating: '正在翻译…', translationOff: '自动翻译已关闭', translationOffHint: '显示识别出的日语原文，不调用翻译服务。', translationOn: '中文译文', translationOnHint: '识别日语后生成中文字幕，可选本地或在线引擎。',
        engineHy:'CPU 高配 · 混元翻译',engineQwen:'GPU 轻量 · Qwen3',rows:'译文行数',extra:'每行下方显示日文原文',engineCompact: 'CPU 轻量 · OPUS', engineCompactHint: '日中直译，不占显存。', engineLabel: '翻译引擎', engineAuto: '自动选择（可联网）', engineSakura: '本地 Sakura', engineDsh: 'DSH 当前模型', engineBing: 'Bing 在线翻译',
        engineAutoHint: '优先 Sakura，失败时可能调用 DSH 模型或 Bing。', engineSakuraHint: '日→中专用本地模型，译文不出本机；约占用 4 GB 显存，停止采集后自动释放。', engineDshHint: '复用 DSH 当前模型。识别文字会经当前模型提供商处理，延迟高于本地 Sakura。', engineBingHint: '匿名基础翻译，识别文字会发送给 Microsoft，口语译文相对生硬。',
        engineLoading: '正在加载本地 Sakura 模型…', engineSakuraReady: '本地 Sakura 已就绪 · 译文不出本机', engineSakuraIdle: '本地 Sakura · 开始采集时自动加载', engineSakuraError: '本地 Sakura 不可用',
        engineAutoIdleDsh: '本地优先 · 回退 DSH → Bing', engineAutoIdleBing: '本地优先 · 回退 Bing', engineAutoFallbackDsh: '本地 Sakura 不可用 · 自动回退 DSH / Bing', engineAutoFallbackBing: '本地 Sakura 不可用 · 自动回退 Bing',
        engineDshReady: 'DSH 当前模型', engineDshUnavailable: 'DSH 当前模型服务不可用', engineBingStatus: 'Bing 在线翻译', translationFailed: '翻译未完成',
        engineTagSakura: 'Sakura · 本地', engineTagDsh: 'DSH 模型', engineTagBing: 'Bing',
        captionModeLabel: '字幕方式', captionModeLive: '边听边出 · 说话时刷新', captionModeFinal: '说完再出 · 句尾定稿',
        captionModeLiveTitle: '边听边出：说话时先显示草稿，句尾换成精确定稿。',
        captionModeFinalTitle: '说完再出：停顿后一次显示完整译文，更稳定。',
        translatingDraft: '正在生成草稿译文…', draftTag: '草稿',
        autoTranslate: '自动翻译', on: '已开启', off: '已关闭', clear: '清空字幕', cleared: '字幕已清空', clearFailed: '清空失败，请重试', settingsFailed: '切换失败，请重试',
        privacyCover: '网易云翻唱识别 · 指纹未命中时每次最多发送两条日文短句', privacySong: '识曲会发送音频指纹，查词会发送歌名和歌手', privacyOff: '仅本机识别 · 不发送文字', privacyAuto: '音频本机识别 · 翻译按可用引擎自动回退', privacySakura: '本地识别与翻译 · 音频与文字都不出本机', privacyDsh: '音频本机识别 · 译文经 DSH 当前模型', privacyBing: '音频本机识别 · 译文经 Microsoft Bing', helperWindow: '采集助手 ↗', demoHint: '在 Chrome 中打开示例页，可体验真实标签页音频采集。',
        translateSourceOnly: '这一句仅保留日语原文', translateUnavailable: '翻译暂不可用，仅显示日语原文', liveSubtitle: '实时字幕',
        retryAsr: '重新加载模型', retrying: '正在重试…', retrySent: '已请求重新加载本地识别模型。',
        lyricsTitle: '悬浮字幕', lyricsEnable: '开启悬浮字幕', lyricsDisable: '关闭悬浮字幕', lyricsEnabling: '正在打开…',
        lyricsIdle: '独立的置顶字幕窗 · 可调背景并启用鼠标穿透', lyricsStarting: '正在打开桌面悬浮窗…',
        lyricsRunning: '正在显示 · 按住窗口可拖动位置', lyricsRunningThrough: '正在显示 · 鼠标穿透已开启',
        lyricsError: '悬浮字幕未能启动', lyricsUnavailable: '当前系统不支持悬浮字幕（仅支持 Windows）',
        fontSize:'译文字号',sourceSize:'原文字号',fontColor:'译文颜色',sourceColor:'原文颜色',backgroundColor:'背景颜色',
        lyricsOpacity: '背景不透明度', lyricsThrough: '鼠标穿透',
        lyricsThroughOffHint: '关闭时可用鼠标拖动字幕窗，开启后点击会落到下方窗口。', lyricsThroughOnHint: '已开启，点击会穿过字幕窗。可在这里随时关闭。',
        lyricsHint: '右键点击字幕可修改样式。开启穿透后仍可在这里或采集助手调整。',
        lyricsSaveFailed: '保存字幕设置失败，请重试', lyricsStartFailed: '无法打开悬浮字幕，请重试', lyricsStopFailed: '无法关闭悬浮字幕，请重试',
      },
      en: {
        title: 'Japanese Live Translate', subtitle: 'Tab audio → Chinese subtitles',
        open: 'Open Japanese Live Translate', close: 'Collapse panel',
        connecting: 'Connecting to the local DSH service…',
        offline: 'Cannot reach the local DSH service. Retrying…',
        asrLoading: 'The local speech model is loading. You can start shortly.',
        asrReady: 'The local speech model is ready.',
        asrIdle: 'Standby · Open the helper to load speech recognition',
        localCpu: 'Local Sakura · CPU, final translations only',
        localPause: 'Low memory. Showing Japanese until automatic retry.',
        asrError: 'The local speech model is unavailable. See details.',
        capturing: 'Capturing', captureIdle: 'Not capturing. Open the capture helper below.',
        openHelper: 'Open capture helper', opening: 'Opening…', helperLink: 'Open helper manually ↗', demo: 'Try sample audio ↗',
        helperOpened: 'The helper opened in Chrome. Click "Start tab audio capture" in that window.',
        helperFailed: 'Chrome could not be opened automatically. Use the manual helper link below.',
        helperLinkOnly: 'Helper address:',
        hint: 'Click Start, pick the tab that is playing, and enable tab-audio sharing. Subtitles appear here and in the helper.',
        transcript: 'Recent subtitles', noSubtitles: 'No subtitles yet. Recognized Japanese and Chinese translations will appear here.',
        translating: 'Translating…', translationOff: 'Auto-translate is off', translationOffHint: 'Shows recognized Japanese only; no translation service is called.', translationOn: 'Chinese translation', translationOnHint: 'Generates Chinese subtitles with a local or online translation engine.',
        engineHy:'CPU high · HY-MT',engineQwen:'GPU light · Qwen3',rows:'Caption lines',extra:'Show Japanese below each translation',engineCompact: 'CPU light · OPUS', engineCompactHint: 'Direct CPU translation.', engineLabel: 'Translation engine', engineAuto: 'Auto (may go online)', engineSakura: 'Local Sakura', engineDsh: 'DSH current model', engineBing: 'Bing online',
        engineAutoHint: 'Prefers Sakura and can fall back to DSH or Bing.', engineSakuraHint: 'Local Japanese → Chinese model. Text never leaves this PC; uses about 4 GB of GPU memory and releases it after capture stops.', engineDshHint: 'Reuses the current DSH model. Recognized text is processed by that model provider; slower than local Sakura.', engineBingHint: 'Basic anonymous translation. Recognized text is sent to Microsoft; colloquial speech may sound stiff.',
        engineLoading: 'Loading local Sakura…', engineSakuraReady: 'Local Sakura is ready · Text stays on this PC', engineSakuraIdle: 'Local Sakura · Loads when capture starts', engineSakuraError: 'Local Sakura is unavailable',
        engineAutoIdleDsh: 'Local first · Fallback DSH → Bing', engineAutoIdleBing: 'Local first · Fallback Bing', engineAutoFallbackDsh: 'Local Sakura unavailable · Fallback DSH / Bing', engineAutoFallbackBing: 'Local Sakura unavailable · Fallback Bing',
        engineDshReady: 'DSH current model', engineDshUnavailable: 'DSH model service is unavailable', engineBingStatus: 'Bing online translation', translationFailed: 'Translation did not finish',
        engineTagSakura: 'Sakura · local', engineTagDsh: 'DSH model', engineTagBing: 'Bing',
        captionModeLabel: 'Caption timing', captionModeLive: 'Live · refresh while speaking', captionModeFinal: 'After the sentence · stable final',
        captionModeLiveTitle: 'Live: show a quick draft while speaking, then replace it with the precise final.',
        captionModeFinalTitle: 'After a pause: show the complete final translation at once.',
        translatingDraft: 'Generating a draft translation…', draftTag: 'Draft',
        autoTranslate: 'Auto-translate', on: 'On', off: 'Off', clear: 'Clear subtitles', cleared: 'Subtitles cleared', clearFailed: 'Could not clear subtitles. Try again.', settingsFailed: 'Could not change this setting. Try again.',
        privacyCover: 'NetEase cover search may send two short Japanese phrases after a fingerprint miss.', privacySong: 'Online identification sends fingerprints, song titles and artists.', privacyOff: 'On-device recognition only · No text is sent', privacyAuto: 'On-device recognition · Translation falls back automatically', privacySakura: 'Local recognition and translation · Audio and text stay on this PC', privacyDsh: 'On-device recognition · Translation via the current DSH model', privacyBing: 'On-device recognition · Translation via Microsoft Bing', helperWindow: 'Capture helper ↗', demoHint: 'Open the sample in Chrome to try real tab audio capture.',
        translateSourceOnly: 'Only Japanese was kept for this line', translateUnavailable: 'Translation unavailable; showing Japanese only', liveSubtitle: 'Live subtitles',
        retryAsr: 'Reload model', retrying: 'Retrying…', retrySent: 'Requested a reload of the local speech model.',
        lyricsTitle: 'Floating subtitles', lyricsEnable: 'Show floating subtitles', lyricsDisable: 'Close floating subtitles', lyricsEnabling: 'Opening…',
        lyricsIdle: 'Separate always-on-top subtitle window · adjustable backdrop and click-through', lyricsStarting: 'Opening the desktop subtitle window…',
        lyricsRunning: 'Visible · Drag the window to reposition it', lyricsRunningThrough: 'Visible · Mouse click-through is on',
        lyricsError: 'The floating subtitles could not start', lyricsUnavailable: 'Floating subtitles are available on Windows only',
        fontSize:'Translation size',sourceSize:'Original size',fontColor:'Translation color',sourceColor:'Original color',backgroundColor:'Background color',
        lyricsOpacity: 'Backdrop opacity', lyricsThrough: 'Click-through',
        lyricsThroughOffHint: 'With click-through off, drag the subtitle window with the mouse. When on, clicks reach the window underneath.', lyricsThroughOnHint: 'On: clicks pass through the subtitle window. Turn it off here at any time.',
        lyricsHint: 'Always on top. You can still adjust it here or in the helper while click-through is on.',
        lyricsSaveFailed: 'Could not save the subtitle settings. Try again.', lyricsStartFailed: 'Could not show the floating subtitles. Try again.', lyricsStopFailed: 'Could not close the floating subtitles. Try again.',
      },
    }

    function IconWave() {
      return h('svg', { width: 17, height: 17, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2.1, strokeLinecap: 'round', 'aria-hidden': true },
        h('path', { d: 'M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4' }))
    }

    function captionLines(entry, kind, fallback) {
      const key = kind === 'source' ? 'sourceCaptions' : 'captions'
      const lines = entry && Array.isArray(entry[key]) && entry[key].length ? entry[key] : (fallback ? [fallback] : [])
      return lines.map((line, index) => h('span', { className: 'jplt-beat', key: index }, line))
    }

    function Overlay(props) {
      const t = props.t
      const [expanded, setExpanded] = useState(false)
      const [data, setData] = useState(null)
      const [offline, setOffline] = useState(false)
      const [busy, setBusy] = useState('')
      const [message, setMessage] = useState('')
      const [helperFailed, setHelperFailed] = useState(false)
      const [opacityDraft, setOpacityDraft] = useState(null)
      const mounted = useRef(true)
      const opacityTimer = useRef(null)

      useEffect(() => {
        mounted.current = true
        let cancelled = false
        let timer
        const tick = async () => {
          try {
            const response = await fetch(API + (expanded ? '/state' : '/state?compact'), {
              cache: 'no-store', signal: AbortSignal.timeout(5500),
            })
            if (!response.ok) throw new Error('HTTP ' + response.status)
            const next = await response.json()
            if (!cancelled) { setData(next); setOffline(false) }
          } catch { if (!cancelled) setOffline(true) }
          if (!cancelled) timer = window.setTimeout(tick, expanded ? 650 : 3500)
        }
        void tick()
        return () => { cancelled = true; window.clearTimeout(timer) }
      }, [expanded])

      useEffect(() => () => {
        mounted.current = false
        if (opacityTimer.current) window.clearTimeout(opacityTimer.current)
      }, [])

      const asr = data && data.asr ? data.asr : null
      const capture = data && data.capture ? data.capture : null
      const entries = data && Array.isArray(data.entries) ? data.entries : []
      const translate = !data || !data.settings || data.settings.translate !== false
      const engine = data && data.settings && data.settings.engine ? data.settings.engine : 'auto'
      const captionMode = data && data.settings && data.settings.captionMode === 'final' ? 'final' : 'live'
      const translation = data && data.translation ? data.translation : null
      const local = translation && translation.local ? translation.local : {}
      const dshInfo = translation && translation.dsh ? translation.dsh : {}
      const active = !!(capture && capture.active)
      const phase = offline ? 'offline' : !asr ? 'connecting' : asr.phase
      const dotClass = active ? 'active' : phase === 'ready' ? 'ready' : phase === 'error' ? 'error' : phase === 'offline' || phase === 'connecting' || phase === 'idle' ? 'idle' : 'loading'
      const statusText = offline ? t('offline') : active ? `${t('capturing')}${capture && capture.label ? ' · ' + capture.label : ''}` : !asr ? t('connecting') : phase === 'idle' ? t('asrIdle') : phase === 'ready' ? t('asrReady') : phase === 'error' ? t('asrError') : t('asrLoading')
      let engineStatus = ''
      let engineTone = 'idle'
      if(engine==='hy'||engine==='qwen'){
        engineStatus=local.message||local.model
        engineTone=local.ready?'ready':'idle'
      } else if (engine === 'compact') {
        engineStatus = translation?.compact?.message || t('engineCompactHint')
        engineTone = translation?.compact?.ready ? 'ready' : 'idle'
      } else if (engine === 'sakura') {
        if (local.ready) { engineStatus = t('engineSakuraReady'); engineTone = 'ready' }
        else if (local.phase === 'starting') { engineStatus = t('engineLoading'); engineTone = 'loading' }
        else if (local.phase === 'error') { engineStatus = t('engineSakuraError'); engineTone = 'error' }
        else engineStatus = t('engineSakuraIdle')
      } else if (engine === 'auto') {
        if (local.ready) { engineStatus = t('engineSakuraReady'); engineTone = 'ready' }
        else if (local.phase === 'starting') { engineStatus = t('engineLoading'); engineTone = 'loading' }
        else if (local.phase === 'error') { engineStatus = t(dshInfo.available ? 'engineAutoFallbackDsh' : 'engineAutoFallbackBing'); engineTone = 'warn' }
        else engineStatus = t(dshInfo.available ? 'engineAutoIdleDsh' : 'engineAutoIdleBing')
      } else if (engine === 'dsh') {
        if (dshInfo.available) { engineStatus = t('engineDshReady') + (dshInfo.model ? ' · ' + dshInfo.model : ''); engineTone = 'ready' }
        else { engineStatus = t('engineDshUnavailable'); engineTone = 'error' }
      } else if (engine === 'bing') {
        engineStatus = t('engineBingStatus')
      }
      if (engine === 'auto' || engine === 'sakura') {
        if (local.phase === 'paused') { engineStatus = t('localPause'); engineTone = 'warn' }
        if (local.device === 'cpu' && local.ready) { engineStatus = t('localCpu'); engineTone = 'ready' }
      }
      const engineHint = translate ? t('engine' + engine.charAt(0).toUpperCase() + engine.slice(1) + 'Hint') : t('translationOffHint')
      const privacyKey = !translate ? 'privacyOff' : ['compact','sakura','hy','qwen'].includes(engine) ? 'privacySakura' : engine === 'dsh' ? 'privacyDsh' : engine === 'bing' ? 'privacyBing' : 'privacyAuto'
      const engineOptions = [...(translation?.compact?.installed ? [['compact','engineCompact']] : []), ...(data?.offlinePacks?.includes('hy')?[['hy','engineHy']]:[]), ...(data?.offlinePacks?.includes('qwen')?[['qwen','engineQwen']]:[]), ['auto', 'engineAuto'], ['sakura', 'engineSakura'], ['dsh', 'engineDsh'], ['bing', 'engineBing']]
      const lyrics = data && data.lyrics ? data.lyrics : null
      const lyricsSupported = !!(lyrics && lyrics.supported !== false && lyrics.phase !== 'unavailable')
      const lyricsRunning = !!(lyrics && lyrics.running)
      const lyricsStarting = !!(lyrics && lyrics.phase === 'starting')
      const lyricsThrough = !!(lyrics && lyrics.clickThrough)
      const opacityValue = opacityDraft !== null ? opacityDraft : (lyrics && typeof lyrics.backgroundOpacity === 'number' ? lyrics.backgroundOpacity : 55)
      let lyricsStatus = t('lyricsIdle')
      let lyricsTone = 'idle'
      if (!lyrics) {
        lyricsStatus = offline ? t('offline') : t('connecting')
        lyricsTone = 'loading'
      } else if (!lyricsSupported) {
        lyricsStatus = t('lyricsUnavailable')
        lyricsTone = 'error'
      } else if (lyrics.phase === 'running' || lyricsRunning) {
        lyricsStatus = lyricsThrough ? t('lyricsRunningThrough') : t('lyricsRunning')
        lyricsTone = 'ready'
      } else if (lyrics.phase === 'starting') {
        lyricsStatus = t('lyricsStarting')
        lyricsTone = 'loading'
      } else if (lyrics.phase === 'error') {
        lyricsStatus = t('lyricsError') + (lyrics.lastError || lyrics.message ? ' · ' + (lyrics.lastError || lyrics.message) : '')
        lyricsTone = 'error'
      }

      const post = async (path, body) => {
        const response = await fetch(API + path, { method: 'POST', signal: AbortSignal.timeout(6500), headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })
        let payload = null; try { payload = await response.json() } catch {}
        if (!response.ok) throw new Error((payload && payload.error) || ('HTTP ' + response.status))
        return payload || {}
      }

      const openHelper = async () => {
        if (busy) return
        setBusy('helper'); setMessage(''); setHelperFailed(false)
        try {
          const result = await post('/open-helper', {})
          if (!mounted.current) return
          setHelperFailed(!result.launched)
          setMessage(result.launched ? t('helperOpened') : (result.message ? result.message : t('helperFailed')))
        } catch (error) {
          if (mounted.current) { setHelperFailed(true); setMessage(t('helperFailed')) }
        } finally { if (mounted.current) setBusy('') }
      }
      const toggleTranslate = async () => {
        if (busy) return
        setBusy('settings'); setMessage('')
        try {
          await post('/settings', { translate: !translate })
          const response = await fetch(API + '/state', { cache: 'no-store', signal: AbortSignal.timeout(5500) }); if (response.ok) setData(await response.json())
        } catch (error) { if (mounted.current) setMessage(t('settingsFailed')) }
        finally { if (mounted.current) setBusy('') }
      }
      const changeEngine = async (event) => {
        if (busy || offline) return
        setBusy('engine'); setMessage('')
        try {
          await post('/settings', { engine: event.target.value })
          const response = await fetch(API + '/state', { cache: 'no-store', signal: AbortSignal.timeout(5500) }); if (response.ok) setData(await response.json())
        } catch (error) { if (mounted.current) setMessage(t('settingsFailed')) }
        finally { if (mounted.current) setBusy('') }
      }
      const changeCaptionMode = async (event) => {
        if (busy || offline) return
        setBusy('mode'); setMessage('')
        try {
          await post('/settings', { captionMode: event.target.value })
          const response = await fetch(API + '/state', { cache: 'no-store', signal: AbortSignal.timeout(5500) }); if (response.ok) setData(await response.json())
        } catch (error) { if (mounted.current) setMessage(t('settingsFailed')) }
        finally { if (mounted.current) setBusy('') }
      }
      const clearEntries = async () => {
        if (busy) return
        setBusy('clear'); setMessage('')
        try {
          await post('/clear', {})
          const response = await fetch(API + '/state', { cache: 'no-store', signal: AbortSignal.timeout(5500) }); if (response.ok) setData(await response.json())
        } catch (error) { if (mounted.current) setMessage(t('clearFailed')) }
        finally { if (mounted.current) setBusy('') }
      }
      const retryAsr = async () => {
        if (busy) return
        setBusy('retry'); setMessage('')
        try { await fetch(API + '/asr/restart', { method: 'POST' }); if (mounted.current) setMessage(t('retrySent')) }
        catch (error) { if (mounted.current) setMessage(t('settingsFailed')) }
        finally { if (mounted.current) setBusy('') }
      }
      const refreshState = async () => {
        const response = await fetch(API + '/state', { cache: 'no-store', signal: AbortSignal.timeout(5500) })
        if (response.ok && mounted.current) setData(await response.json())
      }
      const toggleLyrics = async () => {
        if (busy || offline || !lyricsSupported) return
        setBusy('lyrics'); setMessage('')
        try {
          await post(lyricsRunning ? '/lyrics/stop' : '/lyrics/start', {})
          await refreshState()
        } catch (error) {
          if (mounted.current) {
            setMessage(t(lyricsRunning ? 'lyricsStopFailed' : 'lyricsStartFailed'))
            try { await refreshState() } catch (_) {}
          }
        } finally { if (mounted.current) setBusy('') }
      }
      const changeClickThrough = async (event, setting) => {
        if (busy || offline || !lyricsSupported) return
        setBusy('lyrics-setting'); setMessage('')
        try {
          await post('/lyrics/settings', setting || { clickThrough: !lyricsThrough })
          await refreshState()
        } catch (error) { if (mounted.current) setMessage(t('lyricsSaveFailed')) }
        finally { if (mounted.current) setBusy('') }
      }
      const changeOpacity = (value) => {
        if (!lyricsSupported || offline) return
        const next = Math.max(0, Math.min(100, Math.round(value)))
        setOpacityDraft(next); setMessage('')
        if (opacityTimer.current) window.clearTimeout(opacityTimer.current)
        opacityTimer.current = window.setTimeout(async () => {
          opacityTimer.current = null
          try {
            await post('/lyrics/settings', { backgroundOpacity: next })
            await refreshState()
            if (mounted.current) setOpacityDraft(null)
          } catch (error) {
            if (mounted.current) { setOpacityDraft(null); setMessage(t('lyricsSaveFailed')) }
          }
        }, 180)
      }

      const style = h('style', { key: 'jplt-style' }, CSS)
      if (!expanded) {
        return h(React.Fragment, null,
          style,
          h('div', { className: 'jplt-root' },
            h('button', { type: 'button', className: 'jplt-pill', 'aria-label': t('open'), 'aria-expanded': false, onClick: () => { setExpanded(true); setMessage('') } },
              h('span', { className: 'jplt-pill-icon' }, h(IconWave)),
              h('span', null, t('title')),
              h('span', { className: 'jplt-dot ' + dotClass, 'aria-hidden': true })
            )
          )
        )
      }

      const visibleEntries = entries.slice(-4).reverse()
      const helperUrl = data && data.helperUrl ? data.helperUrl : null
      const demoUrl = data && data.demoUrl ? data.demoUrl : null
      const helperLink = helperUrl ? h('a', { className: 'jplt-link', href: helperUrl, target: '_blank', rel: 'noopener noreferrer' }, t('helperLink')) : null
      const footerLinks = h('div', { style: { display: 'flex', gap: '12px', flexWrap: 'wrap' } },
        helperLink,
        demoUrl ? h('a', { className: 'jplt-link', href: demoUrl, target: '_blank', rel: 'noopener noreferrer' }, t('demo')) : null
      )

      return h(React.Fragment, null,
        style,
        h('div', { className: 'jplt-root' },
          h('section', { className: 'jplt-card', 'aria-label': t('title') },
            h('div', { className: 'jplt-head' },
              h('div', { className: 'jplt-brand' },
                h('div', { className: 'jplt-logo' }, h(IconWave)),
                h('div', null,
                  h('div', { className: 'jplt-title' }, t('title')),
                  h('div', { className: 'jplt-subtitle' }, t('subtitle'))
                )
              ),
              h('button', { type: 'button', className: 'jplt-x', 'aria-label': t('close'), onClick: () => { setExpanded(false); setMessage(''); setHelperFailed(false) } }, '×')
            ),
            h('div', { className: 'jplt-body' },
              h('div', { className: 'jplt-status', role: 'status' },
                h('span', { className: 'jplt-dot ' + dotClass, 'aria-hidden': true }),
                h('span', { className: 'jplt-status-text', title: statusText }, statusText),
                offline || (asr && asr.phase === 'error') ? h('button', { type: 'button', className: 'jplt-link', onClick: retryAsr, disabled: !!busy || offline }, busy === 'retry' ? t('retrying') : t('retryAsr')) : null
              ),
              (asr && asr.phase === 'error' && asr.message) || offline ? h('div', { className: 'jplt-error' }, asr && asr.phase === 'error' ? asr.message : t('offline')) : null,
              h('div', { className: 'jplt-actions' },
                h('button', { type: 'button', className: 'jplt-btn primary', onClick: openHelper, disabled: !!busy || offline }, busy === 'helper' ? t('opening') : (active ? t('helperWindow') : t('openHelper')))
              ),
              h('div', { className: 'jplt-hint' }, t('hint')),
              message ? h('div', { className: 'jplt-error', style: { color: 'var(--dsw-alias-label-primary, #eee)', background: 'var(--dsw-alias-bg-layer-1, rgba(255,255,255,.035))' }, role: 'status' }, message) : null,
              helperFailed && helperUrl ? h('div', { className: 'jplt-hint', style: { wordBreak: 'break-all' } }, t('helperLinkOnly'), ' ', h('a', { className: 'jplt-link', href: helperUrl, target: '_blank', rel: 'noopener noreferrer' }, helperUrl)) : null,
              h('div', { className: 'jplt-lyrics' },
                h('div', { className: 'jplt-lyrics-head' },
                  h('span', { className: 'jplt-lyrics-title' }, h('span', { className: 'jplt-lyrics-glyph', 'aria-hidden': true }, '词'), t('lyricsTitle')),
                  h('button', { id: 'jplt-lyrics-toggle', type: 'button', className: 'jplt-btn small', disabled: !lyricsSupported || offline || lyricsStarting || !!busy, onClick: toggleLyrics }, busy === 'lyrics' || lyricsStarting ? t('lyricsEnabling') : lyricsRunning ? t('lyricsDisable') : t('lyricsEnable'))
                ),
                h('div', { className: 'jplt-lyrics-status ' + lyricsTone, role: 'status', title: lyricsStatus }, lyricsStatus),
                h('div', { className: 'jplt-range-row' },
                  h('label', { htmlFor: 'jplt-lyrics-opacity' }, t('lyricsOpacity')),
                  h('input', { id: 'jplt-lyrics-opacity', className: 'jplt-range', type: 'range', min: 0, max: 100, step: 1, value: opacityValue, 'aria-label': t('lyricsOpacity'), 'aria-valuetext': opacityValue + '%', disabled: !lyricsSupported || offline || lyricsStarting || busy === 'lyrics', onChange: (event) => changeOpacity(Number(event.target.value)) }),
                  h('span', { className: 'jplt-range-value' }, opacityValue + '%')
                ),
                h('div', { className: 'jplt-lyrics-option' },
                  h('div', { className: 'jplt-setting-label', id: 'jplt-lyrics-through-label' }, h('span', null, t('lyricsThrough')), h('small', null, lyricsThrough ? t('lyricsThroughOnHint') : t('lyricsThroughOffHint'))),
                  h('button', { id: 'jplt-lyrics-through', type: 'button', className: 'jplt-switch jplt-through-switch', role: 'switch', 'aria-labelledby': 'jplt-lyrics-through-label', 'aria-checked': lyricsThrough, disabled: !lyricsSupported || offline || lyricsStarting || !!busy, onClick: changeClickThrough })
                ),
                h('div', {className:'jplt-lyrics-option'},
                  h('span',null,t('rows')),
                  h('select',{value:lyrics?.lines||2,disabled:!!busy,onChange:e=>changeClickThrough(null,{lines:Number(e.target.value)})},
                    [1,2,3,4,5,6].map(n=>h('option',{key:n,value:n},n))),
                  h('label',null,h('input',{type:'checkbox',checked:lyrics?.showSource!==false,disabled:!!busy,onChange:e=>changeClickThrough(null,{showSource:e.target.checked})}),t('extra'))
                ),
                ...[['fontSize',16,52,28],['sourceSize',12,36,17]].map(([name,min,max,start])=>
                  h('label',{key:name,className:'jplt-range'},
                    h('span',null,t(name)),
                    h('select',{value:lyrics?.[name]||start,disabled:!!busy||offline||!lyricsSupported,
                      onChange:e=>changeClickThrough(null,{[name]:Number(e.target.value)})},
                      Array.from({length:max-min+1},(_,i)=>h('option',{value:min+i,key:i},min+i))))),
                h('div',{style:{display:'flex',flexWrap:'wrap',gap:'10px'}},
                  ...[['fontColor','#ffffff'],['sourceColor','#d4e8ff'],['backgroundColor','#0d1322']].map(([name,start])=>
                    h('label',{key:name,style:{display:'flex',alignItems:'center',gap:'6px',fontSize:'12px'}},
                      t(name),h('input',{type:'color',value:lyrics?.[name]||start,style:{width:'34px',height:'24px'},
                        disabled:!!busy||offline||!lyricsSupported,onChange:e=>changeClickThrough(null,{[name]:e.target.value})})))),
                h('div', { className: 'jplt-lyrics-hint' }, t('lyricsHint'))
              ),
              h('div', { className: 'jplt-divider' }),
              h('div', { className: 'jplt-settings-row' },
                h('div', { className: 'jplt-setting-label' }, h('span', null, t('autoTranslate')), h('small', null, translate ? t('translationOnHint') : t('translationOffHint'))),
                h('button', { id: 'jplt-auto-translate', type: 'button', className: 'jplt-switch jplt-translate-switch', role: 'switch', 'aria-label': t('autoTranslate'), 'aria-checked': translate, disabled: !!busy || offline, onClick: toggleTranslate })
              ),
              h('div', { className: 'jplt-engine' },
                h('label', { className: 'jplt-setting-label', htmlFor: 'jplt-engine-select' }, h('span', null, t('engineLabel')), h('small', null, engineHint)),
                h('select', { id: 'jplt-engine-select', className: 'jplt-select', value: engine, 'aria-label': t('engineLabel'), disabled: !!busy || offline || !translate, onChange: changeEngine },
                  engineOptions.map(([value, key]) => h('option', { key: value, value }, t(key)))
                ),
                translate ? h('div', { className: 'jplt-engine-state ' + engineTone, role: 'status', title: local.message || local.lastError || dshInfo.lastError || '' }, engineStatus) : null,
                translate && translation && translation.lastError ? h('div', { className: 'jplt-error', style: { marginTop: '2px' } }, t('translationFailed') + '：' + translation.lastError) : null
              ),
              h('div', { className: 'jplt-mode-row' },
                h('label', { htmlFor: 'jplt-caption-mode' }, t('captionModeLabel')),
                h('select', { id: 'jplt-caption-mode', className: 'jplt-select', value: captionMode, title: captionMode === 'live' ? t('captionModeLiveTitle') : t('captionModeFinalTitle'), 'aria-label': t('captionModeLabel'), disabled: !!busy || offline, onChange: changeCaptionMode },
                  h('option', { value: 'live' }, t('captionModeLive')),
                  h('option', { value: 'final' }, t('captionModeFinal'))
                )
              ),
              h('div', { className: 'jplt-engine-state', style: { marginTop: '5px' } }, captionMode === 'live' ? t('captionModeLiveTitle') : t('captionModeFinalTitle')),
              h('div', { className: 'jplt-divider' }),
              h('div', { className: 'jplt-section-head' },
                h('span', { className: 'jplt-section-title' }, t('transcript')),
                h('button', { type: 'button', className: 'jplt-link', onClick: clearEntries, disabled: !!busy || !entries.length }, t('clear'))
              ),
              visibleEntries.length ? h('div', { className: 'jplt-transcript' },
                visibleEntries.map((entry) => {
                  const translated = entry.status === 'done' && entry.translation
                  const engineTagKey = translated ? (entry.engine === 'compact' ? 'engineCompact' : entry.engine === 'sakura' ? 'engineTagSakura' : entry.engine === 'dsh' ? 'engineTagDsh' : entry.engine === 'bing' ? 'engineTagBing' : '') : ''
                  const engineTag = entry.songTitle ? '♫ ' + entry.songTitle.slice(0, 18) : engineTagKey ? t(engineTagKey) : ''
                  const zhText = translated ? entry.translation : entry.status === 'translating' ? t(entry.draft ? 'translatingDraft' : 'translating') : entry.status === 'error' ? t('translateUnavailable') : (!translate || entry.status === 'source') ? t('translateSourceOnly') : t('translating')
                  return h('div', { className: 'jplt-entry' + (translated ? ' zh' : ''), key: entry.id },
                    h('div', { className: 'jplt-entry-zh' + (translated ? '' : ' pending') }, translated ? captionLines(entry, 'translation', zhText) : zhText),
                    h('div', { className: 'jplt-entry-meta' },
                      h('div', { className: 'jplt-entry-ja', lang: 'ja' }, captionLines(entry, 'source', entry.source)),
                      entry.draft ? h('span', { className: 'jplt-draft-tag' }, t('draftTag')) : null,
                      engineTag ? h('span', { className: 'jplt-engine-tag' }, engineTag) : null
                    )
                  )
                })
              ) : h('div', { className: 'jplt-empty' }, t('noSubtitles')),
              h('div', { className: 'jplt-foot' },
                h('span', null, data?.song?.mode === 'netease-cover' ? t('privacyCover') : ['auto','netease'].includes(data?.song?.mode) ? t('privacySong') : t(privacyKey)),
                footerLinks
              )
            )
          )
        )
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, DICT))
        const t = ctx.locale.bind(NS)
        const OverlayWithT = (props) => h(Overlay, Object.assign({ t }, props))
        OverlayWithT.displayName = 'JpLiveTranslateOverlay'
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay', id: 'jp-live-translate.overlay', order: 200,
        }, OverlayWithT))
      },
    }
  },
})
