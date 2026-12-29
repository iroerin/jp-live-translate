// First-run assistant. Only the native desktop button triggers downloads.
// Never overwrite the owner's existing weights. Treat ReazonSpeech as one set.
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, createWriteStream } from 'node:fs'
import { mkdir, unlink, link } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const project = fileURLToPath(new URL('../', import.meta.url))
const sense = 'https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/2365baeacb507f821a0c8120fcee3d484dba7a07/'
const reazon = 'https://huggingface.co/reazon-research/reazonspeech-k2-v2/resolve/291488c8151be24d7da4bf7af26e533fad96e407/'
const tags = 'https://huggingface.co/k2-fsa/sherpa-onnx-zipformer-small-audio-tagging-2024-04-15/resolve/c24f9d0fdf7d0b8c0c4f9733aa0cac51fda10c95/'
export const manifest = [
  ['sensevoice-onnx/model.int8.onnx', sense + 'model.int8.onnx', 'c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51'],
  ['sensevoice-onnx/tokens.txt', sense + 'tokens.txt', 'f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc'],
  ['silero/silero_vad.onnx', 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx', '9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6'],
  ['reazon-ja/encoder.int8.onnx', reazon + 'encoder-epoch-99-avg-1.int8.onnx', '2c7bd08a8a99f9ddd0d9e458456577b1f6279214e51426f114f9eced44c54e1d'],
  ['reazon-ja/decoder.onnx', reazon + 'decoder-epoch-99-avg-1.int8.onnx', '8f0bff94d38797b03b762634ed03211a8e303d06cc4603cdd0cf4199d6eb1485'],
  ['reazon-ja/joiner.int8.onnx', reazon + 'joiner-epoch-99-avg-1.int8.onnx', '49cc7ea1d3d35a40a27442db5e89996da64bf0e683a903dce76e99e57a12e4de'],
  ['reazon-ja/tokens.txt', reazon + 'tokens.txt', '2c3ac659818a48a0c04010e0593bbc4d7c8a24a054340b01131499c05fd52def'],
  ['song-tags/model.int8.onnx', tags + 'model.int8.onnx', '69304b8a1b96bbe6b7d16c24079f0732c65faf3568a14cb82a8238c709afe76c'],
  ['song-tags/class_labels_indices.csv', tags + 'class_labels_indices.csv', 'cdd1049833c4b86127c2773ac0d14a2754b6a6d0d1798002ed5c66e699708429'],
]
export const missing = (root = project) => manifest.filter(([name]) => !existsSync(join(root, 'models', name)))

export async function install(status, abort, root = project) {
  const wanted = missing(root)
  const reazonFiles = wanted.filter(([p]) => p.startsWith('reazon-ja/'))
  if (reazonFiles.length && reazonFiles.length !== 4) {
    const { readFile } = await import('node:fs/promises')
    for (const [p, , hash] of manifest.filter(([p]) => p.startsWith('reazon-ja/'))) {
      const path = join(root, 'models', p)
      if (existsSync(path) && createHash('sha256').update(await readFile(path)).digest('hex') !== hash)
        throw new Error('现有 ReazonSpeech 文件不完整，请移走 reazon-ja 文件夹后重试。')
    }
  }
  let i = 0
  for (const [name, url, expected] of wanted) {
    const path = join(root, 'models', name)
    const temp = path + '.' + randomUUID() + '.part'
    const label = (++i) + '/' + wanted.length + '  ' + name
    status(label)
    await mkdir(dirname(path), { recursive: true })
    try {
      const signal = AbortSignal.any([abort, AbortSignal.timeout(900000)])
      const res = await fetch(url, { signal, credentials: 'omit' })
      if (!res.ok || !res.url.startsWith('https://')) throw new Error('HTTP ' + res.status)
      const sha = createHash('sha256')
      let bytes = 0, previous = 0
      await pipeline(res.body, async function * (stream) {
        for await (const chunk of stream) {
          bytes += chunk.length
          if (bytes > 255000000) throw new Error('文件超出预期大小')
          sha.update(chunk)
          if (Date.now() - previous > 480) {
            status(label + '  ·  ' + Math.ceil(bytes / 1048576) + ' MB')
            previous = Date.now()
          }
          yield chunk
        }
      }, createWriteStream(temp, { flags: 'wx' }), { signal })
      if (sha.digest('hex') !== expected) throw new Error('文件校验不通过')
      await link(temp, path)
    } catch (error) {
      throw new Error(name + '  ·  ' + error.message.slice(0, 90))
    } finally { await unlink(temp).catch(() => {}) }
  }
}
