// Separate from speech decoding and from the host. No network access here.
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const require = createRequire(import.meta.url)
const dir = fileURLToPath(new URL('./models/song-tags/', import.meta.url))
let tagger

function classify(pcm) {
  if (!tagger) {
    const { AudioTagging } = require('sherpa-onnx-node')
    tagger = new AudioTagging({
      model: { zipformer: { model: join(dir, 'model.int8.onnx') }, ced: '', numThreads: 1, provider: 'cpu' },
      labels: join(dir, 'class_labels_indices.csv'), topK: 24,
    })
  }
  const clip = pcm.subarray(-4 * 32000)
  const samples = new Float32Array(clip.length / 2)
  for (let i = 0; i < samples.length; i++) samples[i] = clip.readInt16LE(i * 2) / 32768
  const stream = tagger.createStream()
  stream.acceptWaveform({ sampleRate: 16000, samples })
  const tags = tagger.compute(stream, 24)
  const score = (...ids) => Math.max(0, ...tags.filter(t => ids.includes(t.index)).map(t => t.prob))
  return { singing: score(27, 28, 32, 33, 34, 35, 36, 37, 254, 255), music: score(137), speech: score(0, 1, 2, 3) }
}

function fingerprint(pcm) {
  const { recognizeBytes } = require('shazamio-core')
  const wav = Buffer.alloc(pcm.length + 44)
  wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(16000, 24); wav.writeUInt32LE(32000, 28)
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34)
  wav.write('data', 36); wav.writeUInt32LE(pcm.length, 40)
  pcm.copy(wav, 44)
  const signatures = recognizeBytes(wav, 0, 12)
  try {
    const first = signatures[0]
    if (!first || first.samplems < 4000 || first.uri.length < 120) return null
    return { uri: first.uri, samplems: Math.floor(first.samplems) }
  } finally {
    for (const item of signatures) item.free()
  }
}

process.on('message', ({ pcm, signature, force }) => {
  try {
    const tags = force ? null : classify(pcm)
    const print = signature ? fingerprint(pcm) : null
    process.send({ tags, print, rss: process.memoryUsage.rss() })
  } catch {
    process.send({ failed: true })
  }
})
process.on('disconnect', () => process.exit(0))
