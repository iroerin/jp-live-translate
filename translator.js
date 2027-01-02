/**
 * Translation backends for Japanese live captions.
 *
 * - Sakura GalTransl: a Japanese→Chinese GGUF served locally by llama.cpp.
 * - DSH: the model route already configured in DeepSeek Harness (no key handling here).
 * - Bing: the original lightweight anonymous fallback.
 *
 * Every backend returns plain, subtitle-sized Simplified Chinese.  Conversation
 * history is only context for pronouns/tone; prompts ask for the current line only.
 */
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ResourceMonitor, chooseDevice, memoryPressure } from './local-resources.js'
import { randomBytes } from 'node:crypto'
import { normalizeCaptionText, normalizeJapaneseSource } from './captioning.js'

export const ENGINES = ['auto', 'compact', 'hy', 'qwen', 'sakura', 'cloud', 'dsh', 'bing']
export const LLAMA_ENGINES = ['auto','hy','qwen','sakura']
export const ENGINE_LABELS = {
  scene:'场景词表',context:'上下文',personal:'个人译法',
  auto:'自动', compact:'CPU 轻量 · OPUS', hy:'CPU 高配 · 混元 Hy-MT3', qwen:'GPU 轻量 · Qwen3', cloud:'在线 API',
  sakura: '本地 Sakura',
  dsh: 'DSH 当前模型',
  bing: 'Bing 基础翻译',
}
export const ENGINE_SHORT = { scene:'场景词表',context:'上下文',personal:'个人译法', hy:'混元 · CPU',qwen:'Qwen3 · GPU',cloud:'在线 API',compact: '轻量本地', lyrics: '双语歌词', sakura: 'Sakura', dsh: 'DSH 模型', bing: 'Bing', auto: '自动' }

// User-selectable amount of preceding dialogue used by generative translators.
// The actual history is trimmed again to each model's prompt budget below.
export const CONTEXT_MIN = 2
export const CONTEXT_MAX = 6
export const CONTEXT_DEFAULT = 3
export const CONTEXT_GUIDE = '最近对话只用于理解当前句。先在心里结合上下文分析说话场景、指代与省略、称呼和译名、语气以及与前句的接续，再翻译当前句；不要把分析过程、解释或历史译文写进结果。'
export function normalizeContextLines(value, fallback = CONTEXT_DEFAULT) {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  return Number.isInteger(number) && number >= CONTEXT_MIN && number <= CONTEXT_MAX ? number : fallback
}

const HERE = dirname(fileURLToPath(import.meta.url))
export const DEFAULT_SAKURA_MODEL = join(HERE, 'models', 'llm', 'Sakura-Galtransl-7B-v3.7-IQ4_XS.gguf')
export const DEFAULT_SAKURA_ENGINE = join(HERE, 'runtime', 'llama', 'cuda', 'llama-server.exe')
export const CPU_SAKURA_ENGINE = join(HERE, 'runtime', 'llama', 'cpu', 'llama-server.exe')

const MAX_TRANSLATION_CHARS = 1200
const cleanLine = (value) => String(value || '')
  .replace(/<\|[^|>]*\|>/g, '')
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
  .trim()

/**
 * Only add glossary entries that actually occur in this utterance.
 * Targets deliberately follow Chinese VTuber-stream usage, not textbook
 * Japanese-to-Chinese vocabulary.  Keep the list high-confidence: a forced
 * translation is worse than letting the model read the surrounding sentence.
 */
const LIVE_GLOSSARY = [
  ['マイク入ってる', '麦开了吗'], ['マイク入ってますか', '麦开了吗'], ['音入ってる', '有声音吗'],
  ['切り抜き動画', '直播切片'], ['コラボ相手', '联动对象'], ['初見さんいらっしゃい', '欢迎新来的朋友'],
  ['スーパーチャット', 'SC'], ['スパチャ読み', '读SC'], ['スパチャ返し', '回SC'], ['スパチャ', 'SC'],
  ['初見さん', '新观众'], ['初見', '新观众'], ['同接', '同接'], ['同時接続', '同时在线人数'],
  ['切り抜き', '直播切片'], ['歌枠', '歌回'], ['歌配信', '歌回'], ['雑談枠', '杂谈回'], ['雑談配信', '杂谈回'],
  ['コラボ配信', '联动直播'], ['コラボ', '联动'], ['凸待ち', '连麦'],
  ['耐久配信', '耐久直播'], ['耐久', '耐久'], ['配信', '直播'], ['配信者', '主播'], ['配信事故', '直播事故'],
  ['リスナー', '观众'], ['視聴者', '观众'], ['コメント', '弹幕'], ['チャット', '弹幕'], ['弾幕', '弹幕'],
  ['チャンネル登録', '订阅频道'], ['高評価', '点赞'], ['メンバーシップ', '会员'], ['メンシプ', '会员'], ['メン限', '会员限定'],
  ['マシュマロ', '棉花糖提问'], ['エゴサ', '搜自己'], ['ネタバレ', '剧透'], ['荒らし', '捣乱的'], ['指示厨', '爱指点的人'],
  ['案件', '商单'], ['収益化', '收益化'], ['お披露目', '公开'], ['新衣装', '新衣装'], ['ファンネーム', '粉丝名'],
  ['中の人', '中之人'], ['卒業配信', '毕业直播'], ['卒業', '毕业'], ['初配信', '首播'], ['記念配信', '纪念直播'],
  ['誕生日配信', '生日直播'], ['周年配信', '周年直播'], ['ゲーム配信', '游戏直播'], ['作業配信', '边做事边播'],
  ['推し', '推'], ['箱推し', '箱推'], ['単推し', '单推'], ['オリ曲', '原创曲'], ['オリジナル曲', '原创曲'],
  ['歌ってみた', '翻唱'], ['カバー', '翻唱'], ['弾き語り', '自弹自唱'], ['アカペラ', '清唱'], ['デュエット', '对唱'],
  ['ハモリ', '和声'], ['コーラス', '合唱'], ['ユニゾン', '齐唱'], ['リクエスト', '点歌'], ['セトリ', '歌单'],
  ['アンコール', '安可'], ['イントロ', '前奏'], ['間奏', '间奏'], ['アウトロ', '尾奏'], ['サビ', '副歌'],
  ['音程', '音准'], ['ピッチ', '音准'], ['リズム', '节奏'], ['裏声', '假声'], ['地声', '真声'], ['ファルセット', '假声'],
  ['ミックスボイス', '混声'], ['ビブラート', '颤音'], ['フェイク', '即兴转音'], ['ロングトーン', '长音'], ['喉', '嗓子'],
  ['オフボーカル', '伴奏'], ['カラオケ', '卡拉OK'], ['歌詞カード', '歌词卡'], ['レパートリー', '拿手曲目'], ['十八番', '拿手曲目'],
  ['音ズレ', '音画不同步'], ['ラグい', '卡'], ['ラグ', '卡'], ['フリーズ', '卡住'], ['再接続', '重连'], ['マイク', '麦'],
  ['草生える', '笑死'], ['ワロタ', '笑死'], ['爆笑', '笑疯'], ['尊い', '太尊了'], ['エモい', '太有感觉了'], ['バズる', '火了'],
  ['キャパオーバー', '顶不住'], ['メンタルやられる', '心态崩了'], ['テンション高い', '情绪高涨'], ['テンション上がる', '来劲了'],
  ['テンション下がる', '没劲了'], ['ノリノリ', '很来劲'], ['まったり', '悠闲地'], ['のんびり', '悠闲地'], ['ダラダラ', '懒洋洋地'],
  ['スケジュール', '日程'], ['告知', '预告'], ['お知らせ', '通知'], ['お題', '主题'], ['企画', '企划'],
  ['よろしくお願いします', '拜托啦'], ['よろしくね', '拜托啦'], ['よろしく', '拜托啦'], ['お疲れ様でした', '辛苦啦'], ['お疲れ様です', '辛苦啦'],
  ['お疲れ様', '辛苦啦'], ['お疲れ', '辛苦啦'], ['おつかれさま', '辛苦啦'], ['おつかれ', '辛苦啦'], ['おつです', '辛苦啦'],
  ['ありがとうございます', '谢谢'], ['ありがとう', '谢谢'], ['あざす', '谢啦'], ['あざーす', '谢啦'],
  ['なるほど', '原来如此'], ['たしかに', '确实'], ['それな', '就是说啊'], ['わかる', '我懂'], ['まじか', '真的假的'],
  ['まじで', '真的'], ['うそ', '不会吧'], ['すごい', '好厉害'], ['かわいい', '可爱'], ['ありがたい', '太感谢了'],
  ['助かる', '得救了'], ['たのしい', '好开心'], ['たのしみ', '好期待'], ['うれしい', '好开心'], ['かなしい', '好难过'],
  ['はずかしい', '好害羞'], ['こわい', '好可怕'], ['びっくり', '吓一跳'], ['さすが', '不愧是'], ['やっぱり', '果然'],
  ['やっぱ', '果然'], ['とりあえず', '总之'], ['とにかく', '总之'], ['っていうか', '怎么说呢'], ['ていうか', '怎么说呢'],
  ['そういえば', '说起来'], ['ところで', '对了'], ['ということで', '那么'], ['じゃあ', '那'], ['えっと', '呃'],
  ['えーっと', '呃'], ['まあ', '嘛'], ['いくよ', '来咯'], ['いくぞ', '上咯'], ['よし', '好'], ['よっしゃ', '好耶'],
  ['いらっしゃいませ', '欢迎'], ['いらっしゃい', '欢迎'], ['おけ', '行'], ['りょ', '明白'], ['わかった', '懂了'], ['しょうがない', '没办法'], ['しかたない', '没办法'],
  ['だめ', '不行'], ['むり', '不行'], ['できた', '成了'], ['おわり', '结束啦'], ['またね', '拜拜'], ['またあした', '明天见'],
  ['おやすみ', '晚安'], ['おはよう', '早上好'], ['こんばんは', '晚上好'], ['こんにちは', '你好'], ['いってきます', '我先走啦'],
  ['ただいま', '我回来啦'], ['おかえり', '欢迎回来'], ['ようこそ', '欢迎'],
]
function glossaryFor(text) {
  const matched = LIVE_GLOSSARY.filter(([source]) => text.includes(source))
  // Prefer the most specific entry: コラボ配信→联动直播 should not also inject
  // the shorter コラボ→联动 and 配信→直播 entries for the same phrase.
  return matched.filter(([source]) => !matched.some(([other]) => other.length > source.length && other.includes(source)))
}
function glossaryLines(text) {
  return glossaryFor(text).slice(0, 12).map(([source, target]) => `${source}->${target}`).join('\n')
}

// For smaller general-purpose models, only inject unambiguous stream terms
// from this sentence. E.g. 初見さん is a new viewer, 初見プレイ is a first playthrough.
const streamWords = new Set(['初見さん','初見さんいらっしゃい','スパチャ','スーパーチャット','スパチャ読み','スパチャ返し',
  '配信','歌枠','歌配信','雑談枠','雑談配信','コラボ','コラボ配信','コラボ相手','凸待ち','メン限',
  'メンシプ','切り抜き動画','ゲーム配信','配信者','リスナー','視聴者','同接','ネタバレ','オリ曲','セトリ','初配信'])
function streamHint(text) {
  const matched=glossaryFor(text).filter(([jp])=>streamWords.has(jp)).slice(0,5)
  if(/初見(?:プレイ|でプレイ)|(?:このゲーム|このステージ)[、はがを ]*初見/u.test(text))matched.push(['初見','第一次玩'])
  return matched.length ? '直播用语参考 '+matched.map(([jp,zh])=>jp+'→'+zh).join('，')+'。\n' : ''
}
export function historyLines(history, limit = CONTEXT_MAX, budget = 0) {
  if (!Array.isArray(history)) return ''
  const pairs = history.filter((item) => item && item.source && item.translation)
    .slice(-normalizeContextLines(limit, CONTEXT_MAX))
  if (!pairs.length) return ''
  // Reserve room for the current line, glossary, instructions and the reply.
  // Short lines keep their full text; only unusually long lines are clipped.
  let sourceLimit = 220, targetLimit = 180
  if (budget > 0) {
    const available = Math.floor(budget / pairs.length) - 6
    if (available < 24) return ''
    sourceLimit = Math.min(220, Math.max(14, Math.round(available * 0.58)))
    targetLimit = Math.min(180, Math.max(8, available - sourceLimit))
  }
  const clip = (value, size) => {
    const chars = Array.from(value)
    return chars.length <= size ? value : chars.slice(0, Math.max(0, size - 1)).join('') + '…'
  }
  return pairs.map((item) => `日：${clip(normalizeJapaneseSource(item.source), sourceLimit)}\n中：${clip(normalizeCaptionText(item.translation).replace(/\n+/g, ' '), targetLimit)}`).join('\n')
}

// 2–6 complete short subtitle pairs fit comfortably inside the 2048-token
// local window together with the glossary and a 384-token reply.
const SAKURA_CONTEXT_CHARS = 720
const HY_CONTEXT_CHARS = 720
const QWEN_CONTEXT_CHARS = 720
const DSH_CONTEXT_CHARS = 1400

/**
 * The voice/tone brief shared by every model-backed engine.  It targets the
 * Chinese VTuber audience: live, colloquial stream speech first; the Japanese
 * source is only the meaning, never a sentence pattern to imitate.
 */
export const VTUBER_STYLE = [
  '你是面向中文观众的中文虚拟主播（VTuber）直播同传，熟悉中文V圈的直播、歌回、杂谈、联动、SC、切片和弹幕文化。',
  '把日语直播口语译成自然、接地气、适合实时字幕的简体中文；语气要像中文主播在和弹幕聊天，不要日文翻译腔、书面语或客服式敬语。',
  '术语优先用中文V圈常见说法，而且必须采用术语表里给出的译法：歌枠→歌回、凸待ち→连麦、コラボ→联动、スパチャ→SC、初見さん→新观众、リスナー/みんな→大家或观众、コメント→弹幕、配信→直播、切り抜き→直播切片（不要译成剪辑）、ラグい/ラグ→卡（不要直接写lag）、マイク→麦。若一个词已经有术语表译法，不要再换成别的近义词。',
  '日语敬语、です/ます、ね/よ/な 等语气词不要逐字直译；用自然的中文语气和网络口语表达，可以适度用“啊、吧、呢、嘛、呀、诶、哈？”等，但不要每句都加，也不要过度玩梗。いらっしゃい→来啦/欢迎，いらっしゃいませ→欢迎，不要译成“欢迎光临”；チャンネル登録と高評価もよろしくね→记得点个订阅和赞哦，不要把よろしくね硬译成“请多关照”。',
  '常见口语要意译：別に→也没什么/又不是；全然いい→完全没问题；っていうか→怎么说呢/或者说；なんか→总感觉/有点（可省略）；まあ→嘛/反正；やばい→太强了/要命/离谱（看语境）；ありがとう→谢谢/谢啦；お疲れ→辛苦啦；なるほど→原来如此；爆笑しちゃって→笑疯/笑死（别用“捧腹大笑”）。不要照搬“非常抱歉给您添麻烦了”“欢迎光临”“请多关照”这类日式客套；ありがとうございます→谢谢/谢啦，不要译成“感谢您的……”。',
  '可以为了中文顺口调整语序、补出中文必需的宾语或量词，但不得改变事实、否定、疑问、时态、数字、人名或语气强弱；不要添加原文没有的信息、称呼或主播口癖。',
  '省略的主语不要擅自补成“我/你/他/她”；日语被动、使役、授受表达要按中文习惯译，不要生硬保留。',
  '专有名词、人名、昵称和曲名用常见中文写法或自然音译，统一沿用历史译名；不要留下成串的日文假名，除非是确有必要的原名。',
  '在确实合适时可用中文V圈常见口语，如“笑死、笑疯、离谱、好家伙、太顶了、绷不住、整活、好耶、啊这、确实、懂了、破防、上头”，但不要硬塞网络梗，也不要每句都加；不要用“捧腹大笑、欢迎光临、请多关照”这类书面或客套说法。',
  '把口语整理成短句并补全中文标点：完整句用“。！？”，句内停顿用“，”，问句用“？”，情绪用“！”。无论原文有没有标点，译文都必须按语义加上中文标点，不能把一整串话写成没有标点的长句；超过约18个汉字的长句，在自然停顿处加逗号或句号，但不要拆散固定搭配、人名或专有名词。不要逐词断句，也不要用日文顿号“、”或半角标点。',
  '若原文被截断、明显没说完或只是语气词/笑声，只译已说出的部分，不要补全猜测；可用“……”表示停顿。只输出本次译文，不要编号、换行、解释、标签或引号。',
].join('\n')

const LYRIC_STYLE = '你负责日语歌词的简体中文字幕。忠实保留原句的意象、语气、人称和省略，中文自然简短，保留专名。不要续写，不要使用直播话术，只输出这一行的译文。'

/** Sakura was trained on a short-instruction + glossary + source template. */
export function buildSakuraMessages(text, history = [], toneHint = '') {
  // Keep the stable prefix short and reuse it across drafts. Inject only terms
  // heard in this line, leaving room for recent context and the actual response.
  const system = [
    '你是一个视觉小说翻译模型，现在负责日语直播同传。参考术语表，把当前日文译成自然、简洁的简体中文字幕。',
    '延续上下文的人名和称呼，保留数字、否定、疑问和语气，分清使役和被动。省略的主语不要乱补。',
    'VTuber 杂谈用中文直播口语，敬语自然简化。例：初見さんいらっしゃい→欢迎新来的朋友，スパチャありがとう→谢谢你的SC，歌枠→歌回。',
    '直播里「マイク入ってる？」指麦开了吗，切り抜き指直播切片。不要添油加醋，保留原文的数字和单位，円译为日元。',
    '若附有最近对话，只把它当作理解背景：先在心里分析当前句的指代、省略成分、称呼译名、语气和对话接续，再翻译；不要输出分析过程或历史内容。',
    '按语义加中文标点，没说完的话不要续写。只输出当前一句译文。',
  ].join('\n')
  const source = normalizeJapaneseSource(text)
  const previous = historyLines(history, CONTEXT_MAX, SAKURA_CONTEXT_CHARS)
  const terms = glossaryLines(source)
  const user = (previous ? `历史对话（仅供理解上下文，不要翻译或重复这些内容）：\n${previous}\n\n` : '')
    + '参考以下术语表（可为空，格式为src->dst #备注）：\n' + terms + '\n\n'
    + '根据以上术语表的对应关系和备注，结合历史剧情和上下文，将下面的文本从日文翻译成简体中文：\n'
    + source
  return [{ role: 'system', content: system+toneHint }, { role: 'user', content: user }]
}

export const DSH_SYSTEM = [
  '你是一名专业的日语→简体中文虚拟主播直播同传。',
  VTUBER_STYLE,
  '若附有最近对话，先在心里分析代词、省略的主语、称呼译名、语气和对话接续，再翻译当前句；它只用于理解，只输出“本次日语”的译文。',
  '不要重复或解释历史内容，不要补写没说完的话，不要添加原文没有的信息或特殊符号。',
  '准确保留人名、数字、时间、否定、疑问和语气；中文要像自然说话，不要机械直译或重复词组。',
].join('\n')

export function buildDshPrompt(text, history = []) {
  const source = normalizeJapaneseSource(text)
  const previous = historyLines(history, CONTEXT_MAX, DSH_CONTEXT_CHARS)
  const terms = glossaryLines(source)
  return (previous ? `最近对话（仅供理解当前句，不要翻译或重复；先据此分析指代、省略和接续，不要输出分析）：\n${previous}\n\n` : '')
    + (terms ? `本条命中的直播术语（优先采用）：\n${terms}\n\n` : '')
    + `请把下面这句日语翻译成自然的简体中文字幕，只输出译文：\n${source}`
}

/** hy uses its official user-only template; all guidance travels in that turn. */
export function buildHyPrompt(text, history = [], instruction = '') {
  const source = normalizeJapaneseSource(text)
  const previous = historyLines(history, CONTEXT_MAX, HY_CONTEXT_CHARS)
  return (previous ? `最近对话（仅供理解当前句，不是待译内容，不要翻译或重复）：\n${previous}\n\n${CONTEXT_GUIDE}\n\n` : '')
    + instruction
    + '将以下文本翻译为简体中文，保留否定、疑问、数字和单位。不要猜测未说完的内容。只输出本句译文：\n\n' + source
}

export function cleanTranslation(value) {
  let text = normalizeCaptionText(cleanLine(value)).replace(/\n+/g, ' ').replace(/ {2,}/g, ' ').trim()
  text = text.replace(/^```(?:\w+)?\s*/, '').replace(/\s*```$/, '').trim()
  if ((text.startsWith('“') && text.endsWith('”')) || (text.startsWith('"') && text.endsWith('"'))) {
    if (!text.slice(1, -1).includes(text[0])) text = text.slice(1, -1).trim()
  }
  return text
}
function validateTranslation(output, source, lyric) {
  if (!output) throw new Error('empty_translation')
  if (!lyric && /初見さん|スパチャ|リスナー|配信中/.test(source) && /いらっしゃい/.test(source)) {
    output = output.replace(/欢迎光临/g, '欢迎').replace(/新观众[，, ]*欢迎(?=[！!。～~]|$)/g, '欢迎新来的朋友')
  }
  if (!lyric && /切り抜き/.test(source) && /配信|コラボ|リスナー|動画/.test(source)) {
    output = output.replace(/(?:直播)?剪辑(?=吗|了|的|[？。！、，]|$)/g, '直播切片')
  }
  if (/[0-9〇一二三四五六七八九十百千万]円/.test(source)) {
    output = output.replace(/([0-9〇一二三四五六七八九十百千万])圆/g, '$1日元')
  }
  if (output.includes('参考以下术语表') && output.includes('根据以上术语表')) throw new Error('template_echo')
  if (output.length > Math.max(220, source.length * 4)) throw new Error('translation_too_long')
  if (/^(?:翻译|译文|简体中文|日文|中文)[：:]\s*/.test(output)) {
    const stripped = output.replace(/^(?:翻译|译文|简体中文|日文|中文)[：:]\s*/, '').trim()
    if (stripped) return stripped
  }
  return output
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError')
}
export async function untilCancelled(task, signal) {
  if (!signal) return task
  throwIfAborted(signal)
  let abort
  const cancelled = new Promise((_, reject) => {
    abort = () => reject(signal.reason || new Error('aborted'))
    signal.addEventListener('abort', abort, { once: true })
  })
  try { return await Promise.race([task, cancelled]) }
  finally { signal.removeEventListener('abort', abort) }
}

function timeoutSignal(parent, ms) {
  const controller = new AbortController()
  const onAbort = () => controller.abort(parent.reason)
  if (parent) {
    if (parent.aborted) controller.abort(parent.reason)
    else parent.addEventListener('abort', onAbort, { once: true })
  }
  const timer = setTimeout(() => controller.abort(new Error('translation_timeout')), ms)
  return {
    signal: controller.signal,
    cleanup() { clearTimeout(timer); parent?.removeEventListener('abort', onAbort) },
  }
}
const sleep = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) { reject(signal.reason || new Error('aborted')); return }
  const timer = setTimeout(resolve, ms)
  signal?.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason || new Error('aborted')) }, { once: true })
})

export async function translateBing(text, parent) {
  const timeout = timeoutSignal(parent, 10000)
  try { return await requestBing(text, timeout.signal) } finally { timeout.cleanup() }
}

async function requestBing(text, signal) {
  let lastError
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const url = 'https://edge.microsoft.com/translate/translatetext?from=ja&to=zh-Hans&isEnterpriseClient=false'
      const response = await fetch(url, {
        method: 'POST', body: JSON.stringify([text]), redirect: 'error', credentials: 'omit', signal,
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      })
      if (!response.ok) { await response.body?.cancel(); throw new Error(`HTTP ${response.status}`) }
      const payload = await response.json()
      const translated = payload?.[0]?.translations?.[0]?.text
      if (typeof translated !== 'string' || !translated.trim()) throw new Error('empty translation')
      return cleanTranslation(translated)
    } catch (error) {
      if (signal?.aborted) throw error
      lastError = error
      if (attempt === 0) await sleep(350, signal)
    }
  }
  throw lastError || new Error('translation failed')
}

/**
 * Lazily starts llama.cpp for the local GGUF.  It is only spawned while a local
 * engine is wanted, including helper warm-up. dispose() terminates it.
 */
export class SakuraService {
  constructor(options = {}) {
    this.enginePath = options.enginePath || process.env.JP_TRANSLATE_SAKURA_ENGINE || DEFAULT_SAKURA_ENGINE
    this.modelPath = options.modelPath || process.env.JP_TRANSLATE_SAKURA_MODEL || DEFAULT_SAKURA_MODEL
    this.baseModel = this.modelPath
    this.profile = 'sakura'
    this.modelLabel = 'Sakura GalTransl 7B v3.7 (IQ4_XS)'
    this.engineDir = options.engineDir || dirname(this.enginePath)
    this.cpuEngine = options.cpuEngine || process.env.JP_TRANSLATE_SAKURA_CPU_ENGINE || CPU_SAKURA_ENGINE
    this.forceCpu = options.forceCpu ?? (process.env.JP_TRANSLATE_DEVICE === 'cpu')
    this.defaultCpu = this.forceCpu
    this.monitor = options.monitor || new ResourceMonitor((sample) => this._checkMemory(sample))
    this.cpuOnly = this.forceCpu
    this.generation = 0
    this.device = ''
    this.retryAt = 0
    this.pressureCount = 0
    this.failures = 0
    this.exiting = Promise.resolve()
    this.phase = 'idle'
    this.message = ''
    this.child = null
    this.port = 0
    this.apiKey = ''
    this.startPromise = null
    this.disposed = false
    this.lastError = ''
  }

  select(id) {
    id = ['hy','qwen'].includes(id) ? id : 'sakura'
    if (id === this.profile) return
    this.stop()
    this.profile=id
    this.forceCpu = id==='hy' || id==='sakura' && this.defaultCpu
    this.cpuOnly = this.forceCpu
    this.modelLabel = id==='hy'?'混元 Hy-MT3 1.8B':id==='qwen'?'Qwen3 4B Instruct':'Sakura GalTransl 7B v3.7 (IQ4_XS)'
    this.modelPath = id==='sakura' ? this.baseModel : join(HERE,'models','llm',
      id==='hy'?'Hy-MT3-1.8B-Q4_K_M.gguf':'Qwen3-4B-Instruct-2507-IQ4_XS.gguf')
  }

  info() {
    return {
      phase: this.phase, message: this.message, model: this.modelLabel, profile:this.profile,
      ready: this.phase === 'ready', lastError: this.lastError, device: this.device,
      retryAt: this.retryAt, monitored: Boolean(this.monitor.latest),
    }
  }

  _fail(message) {
    this.retryAt = Date.now() + Math.min(60000, 2500 * (2 ** Math.min(5, this.failures++)))
    this.phase = 'error'
    this.message = cleanLine(message).slice(0, 500)
    this.lastError = this.message
  }

  async _freePort() {
    return new Promise((resolve, reject) => {
      const probe = createServer()
      probe.once('error', reject)
      probe.listen(0, '127.0.0.1', () => {
        const port = probe.address().port
        probe.close((error) => error ? reject(error) : resolve(port))
      })
    })
  }

  _release() {
    const child = this.child
    this.child = null
    if (!child) return
    this.exiting = new Promise((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) { resolve(); return }
      const timer = setTimeout(resolve, 2500)
      timer.unref()
      child.once('close', () => { clearTimeout(timer); resolve() })
      try { child.kill() } catch {}
    })
  }

  _protect(device) {
    ++this.generation
    this.startPromise = null
    this._release()
    this.pressureCount = 0
    this.cpuOnly = device === 'cpu' || this.forceCpu
    this.retryAt = device === 'paused' ? Date.now() + 15000 : 0
    this.phase = device === 'paused' ? 'paused' : 'idle'
    this.device = device
    this.message = device === 'paused'
      ? '内存或显存不足，已释放模型，暂时显示日语，稍后重试。'
      : '已释放显存，下一句改用 CPU 本地翻译。'
    this.lastError = ''
  }

  _checkMemory(sample) {
    if (!this.child || this.disposed) return
    const action = memoryPressure(sample, this.device)
    if (!action) { this.pressureCount = 0; return }
    // Respond immediately to commit exhaustion. Ignore a single transient VRAM dip.
    if (++this.pressureCount < (this.device === 'cpu' ? 4 : 2) && (sample.commit < 0 || sample.commit >= 3584)) return
    this._protect(this.profile==='qwen'?'paused':action)
  }

  start() {
    if (this.disposed) return Promise.resolve(false)
    if (this.phase === 'ready' && this.child) return Promise.resolve(true)
    if (this.startPromise) return this.startPromise
    if (Date.now() < this.retryAt) return Promise.resolve(false)
    const generation = ++this.generation
    this.phase = 'starting'
    this.message = '正在加载 '+this.modelLabel+'…'
    this.startPromise = this._start(generation).catch((error) => {
      if (generation === this.generation) {
        this._release()
        this._fail(this.modelLabel+' 启动失败，' + (error.message || String(error)))
      }
      return false
    }).finally(() => { if (generation === this.generation) this.startPromise = null })
    return this.startPromise
  }

  async _start(generation) {
    if (!existsSync(this.modelPath)) throw new Error('请先下载 '+this.modelLabel+' 模型。')
    await this.exiting
    if (generation !== this.generation) return false
    const stats = await this.monitor.sample(this.enginePath, this.cpuEngine)
    if (generation !== this.generation) return false
    const device = chooseDevice(stats, this.cpuOnly || !existsSync(this.enginePath),this.profile)
    if (device === 'paused' || (this.profile==='qwen' && device!=='cuda')) { this._protect('paused'); return false }
    if (device === 'cuda') {
      try { return await this._launch('cuda', generation) } catch (error) {
        if (generation !== this.generation) return false
        this._release()
        if (this.profile==='qwen') throw error
        this.cpuOnly = true
        await this.exiting
        if (generation !== this.generation) return false
        if (chooseDevice(this.monitor.latest || stats, true) === 'paused') {
          this._protect('paused')
          return false
        }
      }
    }
    return this._launch('cpu', generation)
  }

  async _launch(device, generation) {
    const cpu = device === 'cpu'
    const path = cpu ? this.cpuEngine : this.enginePath
    if (!existsSync(path)) throw new Error('缺少本地推理引擎，请检查 runtime/llama。')
    const port = await this._freePort()
    if (generation !== this.generation) return false
    this.device = device
    this.pressureCount = 0
    this.port = port
    this.apiKey = randomBytes(24).toString('hex')
    const args = [
      '-m', this.modelPath, '-c', '1024', '-t', '4', '-tb', cpu ? '4' : '5', '-np', '1',
      '-b', '192', '-ub', '96', '--poll', '0', '--poll-batch', '0', '--threads-http', '2',
      ...(cpu ? ['-ngl', '0', '--fit', 'off'] : ['--fit-target', '1024', '-ngl', 'auto']),
      '--no-warmup', '--load-mode', 'mmap', '--cache-ram', '0', '--ctx-checkpoints', '0',
      '-fa', 'on', '-ctk', 'q8_0', '-ctv', 'q8_0', '--no-webui', '--no-slots',
      ...(this.profile==='hy'?['--jinja']:['--chat-template','chatml']), '--reasoning-format', 'none',
      '--host', '127.0.0.1', '--port', String(port), '--api-key', this.apiKey,
    ]
    const child = spawn(path, args, {
      cwd: cpu ? dirname(path) : this.engineDir, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'],
      env: { ...process.env, GGML_CUDA_PDL: '0' },
    })
    this.child = child
    this.monitor.watch(child.pid)
    let error = ''
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk) => { error = (error + chunk).slice(-1200) })
    child.on('error', (err) => { error = err.message })
    child.once('close', (code) => {
      if (this.child !== child || generation !== this.generation) return
      this.child = null
      if (this.phase === 'starting') return
      if (!cpu && this.profile!=='qwen') this.cpuOnly = true
      this._fail(this.modelLabel+' 进程退出（' + code + '），稍后自动重试。')
    })
    const deadline = Date.now() + 45000
    while (Date.now() < deadline && this.child === child) {
      try {
        const response = await fetch('http://127.0.0.1:' + port + '/health', {
          headers: { Authorization: 'Bearer ' + this.apiKey }, signal: AbortSignal.timeout(1500),
        })
        if (response.ok) {
          const data = await response.json()
          if (data.status === 'ok' && this.child === child && generation === this.generation) {
            this.phase = 'ready'; this.message = ''; this.lastError = ''
            this.retryAt = 0; this.failures = 0
            return true
          }
        } else await response.body?.cancel()
      } catch {}
      await sleep(220)
    }
    if (generation !== this.generation) return false
    const detail = error.replaceAll(this.apiKey, '***').trim().split('\n').at(-1)?.slice(-160)
    throw new Error(this.child === child ? '模型加载超时' : '推理进程退出。' + (detail || ''))
  }

  stop() {
    ++this.generation
    this.startPromise = null
    this._release()
    this.monitor.close()
    this.retryAt = 0; this.pressureCount = 0; this.failures = 0
    this.cpuOnly = this.forceCpu; this.device = ''
    this.apiKey = ''; this.port = 0
    this.phase = this.disposed ? 'off' : 'idle'
    this.message = ''; this.lastError = ''
  }

  dispose() {
    this.disposed = true
    this.stop()
  }

  async translate(text, { history = [], signal, lyric = false, tone = '', scene = '', repair = false } = {}) {
    throwIfAborted(signal)
    if (this.phase !== 'ready' || !this.child) {
      const ok = await this.start()
      if (!ok) throw new Error(this.message || 'local_translator_unavailable')
    }
    throwIfAborted(signal)
    const child = this.child
    // Only fixed sentence particles from the local profile can enter a prompt.
    const toneHint=!lyric && tone ? ' 本句出现了常用句尾，语境合适时用“'+tone+'”保留口语语气。' : ''
    const domain=scene==='meeting'?'这是日企会议，请译为正式、精确的简体中文。保留日期、数量、金额、责任主体和未确定的语气。':
      scene==='study'?'请按原文译成简体中文以供日语学习。忠实保留时态、礼貌程度、否定、省略和疑问，不加网络用语。':''
    const keep=/VT0[1-8]/u.test(text)?' 原文中的 VT01 等编号代表专名，逐个原样保留，不得拆开或省略。':''
    const stream=!domain && !lyric && this.profile!=='sakura' ? streamHint(text) : ''
    const register=!domain && !lyric ? '用自然简短的中文口语，省略的主语不要乱补。' : ''
    const previous = lyric ? '' : historyLines(history, CONTEXT_MAX, this.profile==='hy'?HY_CONTEXT_CHARS:QWEN_CONTEXT_CHARS)
    const contextSystem = previous ? ' ' + CONTEXT_GUIDE : ''
    const contextUser = previous ? `最近对话（仅供理解当前句，不要翻译或重复）：\n${previous}\n\n` : ''
    const messages = repair ? [
      {role:'user',content:keep+'只把下面这句日语译成简体中文，保留数字、否定和单位。仅输出中文，禁止抄写原句。\n\n'+text},
    ] : lyric ? [
      { role: 'system', content: LYRIC_STYLE },
      { role: 'user', content: '将以下歌词从日文翻译成简体中文：\n' + text },
    ] : this.profile==='hy' ? [
      { role: 'user', content: buildHyPrompt(text, history, stream+register+domain+toneHint+keep) },
    ] : this.profile==='qwen' ? [
      { role: 'system', content: '将日语直播原文翻译成简体中文。只输出本句译文，不要解释或补充。人名保持原样。'
        + contextSystem + stream + register + (domain ? ' ' + domain : '') + toneHint + keep },
      { role: 'user', content: contextUser + text },
    ] : domain ? [
      { role: 'system', content: domain + toneHint + contextSystem + keep + '只输出本句译文。' },
      { role: 'user', content: contextUser + text },
    ] : buildSakuraMessages(text, history, toneHint+keep)
    const hy = this.profile==='hy'
    const timeout = timeoutSignal(signal, this.device === 'cpu' ? 25000 : 12000)
    try {
      const response = await fetch(`http://127.0.0.1:${this.port}/v1/chat/completions`, {
        method: 'POST', signal: timeout.signal,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.apiKey}` },
        body: JSON.stringify({
          model:this.profile, messages,
          temperature: repair ? 0 : hy ? 0.7 : this.profile==='sakura' ? 0.3 : 0.1,
          top_p: hy ? 0.6 : 0.8,
          ...(hy ? { top_k: 20 } : {}),
          repeat_penalty: hy ? 1.05 : 1.1, repeat_last_n: 128, seed: -1,
          max_tokens: hy || this.profile==='sakura' ? 384 : Math.min(240,Math.max(56,text.length*3)),
          stream: false, chat_template_kwargs: { enable_thinking: false },
        }),
      })
      if (!response.ok) { await response.body?.cancel(); throw new Error(`Sakura HTTP ${response.status}`) }
      const data = await response.json()
      const choice = data?.choices?.[0]
      if (!choice) throw new Error(data?.error?.message || 'Sakura returned no choice')
      if (choice.finish_reason === 'length') throw new Error('Sakura output was truncated')
      if (child !== this.child) throw new Error('翻译引擎已切换')
      this.lastError = ''
      const output = cleanTranslation(choice.message?.content)
      return validateTranslation(output, text, lyric)
    } catch (error) {
      if (!signal?.aborted && child === this.child) {
        this.lastError = cleanLine(error.message || String(error)).slice(0, 300)
        if (timeout.signal.aborted || error.name === 'TypeError') {
          this._release()
          if (this.device === 'cuda' && this.profile!=='qwen') this.cpuOnly = true
          this._fail('本地翻译响应超时或连接断开，稍后自动重试。')
        }
      }
      throw error
    } finally { timeout.cleanup() }
  }
}

/** Calls the LLM route configured in DSH, through the host's llm service. */
export class DshTranslator {
  constructor(options = {}) {
    this.getLlm = options.getLlm || (() => null)
    this.provider = options.provider || process.env.JP_TRANSLATE_LLM_PROVIDER || 'a1'
    this.model = options.model || process.env.JP_TRANSLATE_LLM_MODEL || 'deepseek-v4.1-flash'
    this.lastError = ''
  }
  info() {
    return {
      available: Boolean(this.getLlm()), provider: this.provider, model: this.model,
      label: `${this.provider} / ${this.model}`, lastError: this.lastError,
    }
  }
  async translate(text, { history = [], signal, lyric = false } = {}) {
    throwIfAborted(signal)
    const llm = this.getLlm()
    if (!llm || typeof llm.stream !== 'function') throw new Error('DSH 当前模型服务不可用')
    const timeout = timeoutSignal(signal, 15000)
    try {
      let output = ''
      let finish = null
      const stream = llm.stream({
        provider: this.provider, model: this.model,
        system: lyric ? LYRIC_STYLE : DSH_SYSTEM,
        messages: [{ role: 'user', content: [{ type: 'text', text: lyric ? text : buildDshPrompt(text, history) }] }],
        temperature: 0.2, maxTokens: 384, signal: timeout.signal,
      })
      // Some providers don't end their iterator immediately on cancellation.
      // Let the caption queue continue even if the last read never settles.
      const consume = async () => {
        for await (const chunk of stream) {
          throwIfAborted(timeout.signal)
          if (!chunk || typeof chunk !== 'object') continue
          if (chunk.type === 'text-delta' && typeof chunk.text === 'string') output += chunk.text
          else if (chunk.type === 'finish') finish = chunk.reason
          if (output.length > MAX_TRANSLATION_CHARS) throw new Error('translation_too_long')
        }
      }
      await untilCancelled(consume(), timeout.signal)
      if (finish && finish.kind !== 'stop' && finish.kind !== 'max-tokens') {
        throw new Error(finish.failure?.message || `DSH model finished: ${finish.kind}`)
      }
      const cleaned = cleanTranslation(output)
      this.lastError = ''
      return validateTranslation(cleaned, text, lyric)
    } catch (error) {
      if (!signal?.aborted) this.lastError = cleanLine(error.message || String(error)).slice(0, 300)
      throw error
    } finally { timeout.cleanup() }
  }
}
