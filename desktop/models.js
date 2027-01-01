// First-run assistant. Only the native desktop button triggers downloads.
// Never overwrite the owner's existing weights. Treat ReazonSpeech as one set.
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, createWriteStream } from 'node:fs'
import { mkdir, unlink, link } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CONNECT_TIMEOUT_MS, DOWNLOAD_TIMEOUT_MS, createDownloader } from './download.js'

const project = fileURLToPath(new URL('../', import.meta.url))
const sense = 'https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/2365baeacb507f821a0c8120fcee3d484dba7a07/'
const reazon = 'https://huggingface.co/reazon-research/reazonspeech-k2-v2/resolve/291488c8151be24d7da4bf7af26e533fad96e407/'
const tags = 'https://huggingface.co/k2-fsa/sherpa-onnx-zipformer-small-audio-tagging-2024-04-15/resolve/c24f9d0fdf7d0b8c0c4f9733aa0cac51fda10c95/'
const opus = 'https://huggingface.co/guxiangzhuier/opus-mt-ja-zh-ct2-int8/resolve/095091cc2a8642db847f8d20359a68ead0723cf6/'
export const manifest = [
  ['opus-ja-zh/config.json', opus + 'config.json', '93022870e65ce5864615f9bc688c8004a745d9cde30d2e991d2dd4513d6ade42'],
  ['opus-ja-zh/shared_vocabulary.json', opus + 'shared_vocabulary.json', '7070c03f37d0671cdf4400ca77504ea6ffbc5084aeb2e6d0e89e0001fb5edd51'],
  ['opus-ja-zh/source.spm', opus + 'source.spm', '25103859c8bbbe317e69b07551c55c53dc7943eebf078c56fbf5bc7f96d63289'],
  ['opus-ja-zh/target.spm', opus + 'target.spm', 'fe81460cde65383464718c26789ff8c5d818719c3f2c2c3cd36f42532579c56e'],
  ['opus-ja-zh/model.bin', opus + 'model.bin', '7ab464d2b671fa1f1245e5565bf1fca90bbeefdcfb8b2fc88e80839bd31f746e'],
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

export async function install(status, abort, root = project, compact = true, options = {}) {
  const wanted = missing(root).filter(([p])=>compact || !p.startsWith('opus-ja-zh/'))
  // Avoid mixing the owner's custom tokenizer/model with a partial download.
  for (const group of ['reazon-ja/', 'opus-ja-zh/']) {
    const files = manifest.filter(([p]) => p.startsWith(group))
    const count = wanted.filter(([p]) => p.startsWith(group)).length
    if (!count || count === files.length) continue
    const { createReadStream } = await import('node:fs')
    for (const [p, , hash] of files) {
      const path = join(root, 'models', p)
      if (!existsSync(path)) continue
      const sha = createHash('sha256')
      for await (const chunk of createReadStream(path)) sha.update(chunk)
      if (sha.digest('hex') !== hash) throw new Error('现有 ' + group + ' 文件版本不同，请先备份并移走该文件夹后重试。')
    }
  }
  const downloader = createDownloader(options)
  let i = 0
  try {
    for (const [name, url, expected] of wanted) {
      const path = join(root, 'models', name)
      const label = (++i) + '/' + wanted.length + '  ' + name
      const candidates = downloader.candidates(url)
      let lastError = null
      await mkdir(dirname(path), { recursive: true })
      for (let index = 0; index < candidates.length; index++) {
        const temp = path + '.' + randomUUID() + '.part'
        status(label + (index ? '  ·  切换镜像' : ''))
        try {
          const total = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)
          const connect = new AbortController()
          const timer = setTimeout(() => connect.abort(), CONNECT_TIMEOUT_MS)
          const signal = AbortSignal.any([abort, total, connect.signal])
          let res
          try {
            res = await downloader.fetch(candidates[index], { signal, credentials: 'omit' })
          } finally { clearTimeout(timer) }
          if (!res.ok || !res.url.startsWith('https://')) {
            await res.body?.cancel().catch(() => {})
            throw new Error('HTTP ' + res.status)
          }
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
          lastError = null
          break
        } catch (error) {
          lastError = error
          if (abort.aborted) throw new Error(name + '  ·  已取消')
        } finally { await unlink(temp).catch(() => {}) }
      }
      if (lastError) throw new Error(name + '  ·  ' + String(lastError.message || lastError).slice(0, 90))
    }
  } finally { await downloader.close() }
}
