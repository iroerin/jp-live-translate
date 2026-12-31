// Separate from speech decoding and from the host. No network access here.
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { liftSoftClip, onsetWindow } from './sound-events.js'
import { backingClip, pulseEvidence, sustainedVoicing } from './song-backing.js'

const require = createRequire(import.meta.url)
const dir = fileURLToPath(new URL('./models/song-tags/', import.meta.url))
let tagger

function classify(pcm) {
  if (!tagger) {
    const { AudioTagging } = require('sherpa-onnx-node')
    tagger = new AudioTagging({
      model: { zipformer: { model: join(dir, 'model.int8.onnx') }, ced: '', numThreads: 1, provider: 'cpu' },
      labels: join(dir, 'class_labels_indices.csv'), topK: 48,
    })
  }
  const clip = pcm.subarray(-4 * 32000)
  const raw = new Float32Array(clip.length / 2)
  for(let i=0;i<raw.length;i++)raw[i]=clip.readInt16LE(i*2)/32768
  const samples=onsetWindow(raw)
  // Normalize the analysis copy even before the first note. Keep the
  // original level for speech/quiet hysteresis and never modify playback.
  const rms=liftSoftClip(samples)
  const stream = tagger.createStream()
  stream.acceptWaveform({ sampleRate: 16000, samples })
  const tags = tagger.compute(stream, 48)
  const score = (...ids) => Math.max(0, ...tags.filter(t => ids.includes(t.index)).map(t => t.prob))
  // Keep rhythm and speech-like vocal evidence separate from speech. The
  // extra classes are part of the same inference, not a second model.
  const singing=score(27,28,32,33,34,35,36,37,254,255),speech=score(0,1,2,3),music=score(137)
  const sustain=rms>=.00016 && rms<.024 && singing>=.006 && speech<.32 ? sustainedVoicing(samples) : 0
  return { rms, singing, speech, music, sustain, span:samples.length/16,
    pulse:music>.36 && rms>.001 ? pulseEvidence(samples) : 0, rhythmic:score(30,35,36),
    beat:score(158,162,163,164,165,168,239,240,241,243,244,245,274),laughter:score(16,17,18,19,20,21) }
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

// The encoder expects a mono AudioBuffer at 48 kHz. Use the newest six
// seconds of the existing 16 kHz ring, without recording a second stream.
async function neteaseFingerprint(pcm) {
  const seconds = 6
  const start = pcm.length - seconds * 32000
  if (start < 0) return null
  const { Encode } = require('./runtime/netease/sandbox.bundle.cjs')
  const channel = new Float32Array(seconds * 48000)
  for (let i = 0; i < channel.length; i += 3) {
    const value = pcm.readInt16LE(start + (i / 3) * 2) / 32768
    channel[i] = channel[i + 1] = channel[i + 2] = value
  }
  liftSoftClip(channel)
  const rawdata = await Encode({ sampleRate: 48000, getChannelData: () => channel }, 0, seconds, 0)
  if (typeof rawdata !== 'string' || rawdata.length < 64 || rawdata.length > 65536) return null
  return { provider: 'netease', rawdata }
}

process.on('message', async ({ pcm, signature, force, provider, holding, compare, side, lead }) => {
  try {
    const tags = force ? null : classify(pcm)
    let print = null, encoderFailed = false
    if (signature) {
      try { print = provider === 'netease' ? await neteaseFingerprint(pcm) : fingerprint(pcm) }
      catch (err) { encoderFailed = !/too short/i.test(String(err)) }
    }
    let backing=null
    if (compare && signature && holding && !force) {
      try {
        const second=backingClip(pcm,side,lead)
        if (second) {
          const extra=provider==='netease' ? await neteaseFingerprint(second.pcm) : fingerprint(second.pcm)
          if (extra && (extra.rawdata || extra.uri)!==(print?.rawdata || print?.uri))
            backing={print:extra,kind:second.kind}
        }
      } catch {} // An optional fingerprint cannot break the primary path.
    }
    process.send({ tags, print, backing, encoderFailed, rss: process.memoryUsage.rss() })
  } catch {
    process.send({ failed: true })
  }
})
process.on('disconnect', () => process.exit(0))
