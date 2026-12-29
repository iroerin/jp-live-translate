import assert from 'node:assert/strict'
import {
  normalizeCaptionText,
  normalizeJapaneseSource,
  splitCaptionBeats,
  splitSentences,
} from '../captioning.js'

// Display spacing is cleaned without rewriting the wording.
assert.equal(normalizeCaptionText('怎么 了？'), '怎么了？')
assert.equal(normalizeCaptionText('我 很 喜欢 这个。'), '我很喜欢这个。')
assert.equal(normalizeCaptionText('hello  world'), 'hello world')
assert.equal(normalizeJapaneseSource('今日は ですね、\n 歌を歌います。'), '今日はですね、 歌を歌います。')

// Each complete sentence is a separate beat; punctuation stays attached to it.
assert.deepEqual(splitSentences('こんにちは！元気ですか？「はい。」そうですか。'), [
  'こんにちは！', '元気ですか？', '「はい。」', 'そうですか。',
])
assert.deepEqual(splitCaptionBeats('好了好了好了好了。'), ['好了好了好了好了。'])
assert.deepEqual(splitCaptionBeats('怎么了？'), ['怎么了？'])
assert.deepEqual(splitCaptionBeats('法式吐司啊，好想吃啊，不过法式吐司是什么来着？对了，是法式吐司啊。'), [
  '法式吐司啊，好想吃啊，',
  '不过法式吐司是什么来着？',
  '对了，是法式吐司啊。',
])
// The short example used for end-to-end tests breaks at its own comma into
// two lines that fit the 880px helper, the 1040px desktop lyrics and the panel.
assert.deepEqual(splitCaptionBeats('我们初中是便当制度，不带的话就要花50日元买学校卖的面包。'), [
  '我们初中是便当制度，',
  '不带的话就要花50日元买学校卖的面包。',
])

// A long sentence splits at its own commas first and never exceeds the limit.
const long = '不过感觉有很多东西连在一起了，有点好吃的味道不行，确实很有刺激性啊。'
const longBeats = splitCaptionBeats(long)
assert.ok(longBeats.length >= 2)
assert.equal(longBeats.join(''), long)
for (const beat of longBeats) assert.ok(Array.from(beat).length <= 22, beat)

// Last-resort word-boundary splitting keeps every character, stays within the
// limit and avoids a dangling two-character fragment at the end.
const plain = '这是一个没有任何标点符号而且特别特别长一直说下去都不停下来的测试句子用来检查兜底切分是否保持所有文字不丢失并且每一行都不会超过限制'
const plainBeats = splitCaptionBeats(plain, { maxLength: 24 })
assert.ok(plainBeats.length >= 3)
assert.equal(plainBeats.join(''), plain)
for (const beat of plainBeats) assert.ok(Array.from(beat).length <= 24, beat)
assert.ok(plainBeats.every((beat) => Array.from(beat).length >= 8), plainBeats.join(' | '))

// Japanese source captions use Japanese word boundaries and are independently
// breakable, so the source can be shown on several readable lines too.
const jp = 'うちの中学は弁当制で持っていけない場合は五十円の学校販売のパンを買う。'
const jpBeats = splitCaptionBeats(jp, { maxLength: 18, locale: 'ja' })
assert.ok(jpBeats.length >= 2)
assert.equal(jpBeats.join(''), jp)
for (const beat of jpBeats) assert.ok(Array.from(beat).length <= 18, beat)

assert.deepEqual(splitCaptionBeats('   '), [])
console.log('CAPTIONING PASSED')
