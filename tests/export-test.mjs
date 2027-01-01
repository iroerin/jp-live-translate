import assert from 'node:assert/strict'
import { exportableEntries, exportSubtitles, subtitlesSrt, subtitlesTxt, EXPORT_FORMATS } from '../subtitle-export.js'

const entries = [
  { id: 4, status: 'done', draft: false, source: '後でね。', translation: '回头见。', startedAtMs: 62000, endedAtMs: 64000 },
  { id: 1, status: 'done', draft: false, source: 'こんにちは。', translation: '你好。', startedAtMs: 1000, endedAtMs: 2500 },
  { id: 2, status: 'translating', draft: true, source: '途中', translation: '草稿', startedAtMs: 3000, endedAtMs: 3500 },
  { id: 3, status: 'error', draft: false, source: '失敗', translation: '', startedAtMs: 4000, endedAtMs: 4500 },
  { id: 5, status: 'done', draft: false, sound: true, source: '（笑）', translation: '', startedAtMs: 5000, endedAtMs: 5000 },
  { id: 6, status: 'done', draft: false, source: '　', translation: '空白', startedAtMs: 7000, endedAtMs: 8000 },
  { id: 7, status: 'done', draft: false, source: '長い放送', translation: '长直播', startedAtMs: 3661000, endedAtMs: 3664500 },
  { id: 8, status: 'done', draft: false, songTitle: '夜に駆ける', engine: 'lyrics', source: '歌詞のテスト', translation: '歌词测试', startedAtMs: 9000, endedAtMs: 9500 },
  { id: 9, status: 'done', draft: false, engine: 'lyrics', source: '歌回の歌詞', translation: '歌回歌词', startedAtMs: 9600, endedAtMs: 9900 },
]

assert.deepEqual(EXPORT_FORMATS, ['txt', 'srt'])
const rows = exportableEntries(entries)
assert.deepEqual(rows.map((row) => row.id), [1, 4, 7], 'only bilingual finalized captions, sorted by start time')
assert.equal(rows[0].startedAtMs, 1000)
assert.equal(exportableEntries(null).length, 0)

const txt = subtitlesTxt(entries)
assert.match(txt, /^日语同传 · 本场字幕\n共 3 条 · 时间为相对开播时间\n/)
assert.ok(txt.includes('[00:01] こんにちは。\n你好。'))
assert.ok(txt.indexOf('こんにちは。') < txt.indexOf('後でね。'))
assert.ok(txt.includes('[01:02] 後でね。\n回头见。'))
assert.ok(txt.includes('[1:01:01] 長い放送\n长直播'))
assert.ok(!txt.includes('途中') && !txt.includes('草稿') && !txt.includes('失敗'))
assert.ok(!txt.includes('歌詞のテスト') && !txt.includes('歌回の歌詞'), 'karaoke lyrics are not part of the spoken-caption export')
assert.equal(subtitlesTxt([]).includes('本场还没有可导出的双语定稿字幕。'), true)

const srt = subtitlesSrt(entries)
assert.equal(srt, [
  '1', '00:00:01,000 --> 00:00:02,500', 'こんにちは。', '你好。', '',
  '2', '00:01:02,000 --> 00:01:04,000', '後でね。', '回头见。', '',
  '3', '01:01:01,000 --> 01:01:04,500', '長い放送', '长直播', '',
].join('\n'))
assert.equal(subtitlesSrt([]), '')
assert.equal(subtitlesSrt([{ id: 1, status: 'done', draft: false, source: 'はい', translation: '是', startedAtMs: 500, endedAtMs: 500 }]).includes('00:00:00,500 --> 00:00:00,501'), true, 'zero-length cues get a valid positive duration')

const fallback = exportSubtitles(entries, 'html')
assert.equal(fallback.format, 'txt')
assert.equal(fallback.count, 3)
assert.equal(fallback.text, txt)
assert.equal(exportSubtitles(entries, 'srt').text, srt)
console.log('SUBTITLE EXPORT finalized filter, order, txt and srt formatting PASS')
