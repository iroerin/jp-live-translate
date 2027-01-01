import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'

const dir = fileURLToPath(new URL('./', import.meta.url))
const python = join(dir, 'runtime', 'compact', 'python.exe')
const worker = join(dir, 'compact-worker.py')
export const hasCompact = () => existsSync(python) && existsSync(worker) &&
  ['config.json', 'source.spm', 'target.spm', 'shared_vocabulary.json', 'model.bin']
    .every(f => existsSync(join(dir, 'models', 'opus-ja-zh', f)))

const common = [
  [/^(?:みんな[、, ]*)?(?:声|音|マイク)?(?:は|が)?聞こえ(?:る|ます|てます|てる|ています)(?:か|かな)?[。!！?？]*$/u, '大家听得到吗？'],
  [/^マイク(?:は|が)?入って(?:る|ます|います)(?:か|かな)?[。!！?？]*$/u, '麦克风开了吗？'],
  [/^(?:みんな[、, ]*)?(?:今日[もはの]?)?(?:生)?配信に?来てくれて(?:どうも|本当に)?ありがとう(?:ございます|ございました)?[。！!]*$/u, '谢谢大家来看直播！'],
  [/^(?:スパチャ|スーパーチャット)(?:どうも|本当に)?ありがとう(?:ございます|ございました)?[。!！]*$/u, '谢谢你的 SC！'],
  [/^初見さん[、, ]*いらっしゃい(?:ませ)?[。!！]*$/u, '欢迎新来的朋友！'],
  [/^次の曲は何にしようかな[。!！?？]*$/u, '下一首唱什么好呢？'],
]
function prepare(text) {
  return text.replace(/(?:生配信|配信)/gu, '生放送').replace(/スパチャ/gu, 'スーパーチャット')
    .replace(/歌枠/gu, '歌の生放送').replace(/雑談枠/gu, '雑談の生放送')
}
function tidy(text, lyric) {
  let out = text.replace(/([,!?])\s*/gu, p => ({',':'，','?':'？','!':'！'})[p[0]])
    .replace(/([\u3400-\u9fff])\s+(?=[\u3400-\u9fff])/gu, '$1')
  if (!lyric) out = out.replace(/现场直播|现场广播|实况转播|生放送/gu, '直播')
    .replace(/Super\s*Chat/gi, 'SC').replace(/超级聊天/g, 'SC')
  return out.trim()
}

// The host translates serially. Keep at most one native inference in flight.
export class CompactTranslator {
  constructor(onChange = () => {}) {
    this.onChange = onChange
    this.phase = 'idle'
    this.seq = 0
    this.message = ''
    this.retryAt = 0
  }

  info() {
    return { phase: this.phase, ready: this.phase === 'ready', device: 'cpu', model: 'OPUS-MT ja→zh INT8',
      installed: hasCompact(), message: this.message, lastMs: this.lastMs || 0 }
  }

  start() {
    if (this.phase === 'ready') return Promise.resolve(true)
    if (this.pending) return this.pending
    if (Date.now() < this.retryAt) return Promise.resolve(false)
    if (!hasCompact()) {
      this.phase = 'error'
      this.message = '缺少轻量翻译模型或运行文件，请检查配置。'
      return Promise.resolve(false)
    }
    this.phase = 'starting'
    this.message = ''
    this.pending = new Promise(resolve => { this.resolve = resolve })
    const child = this.child = spawn(python, ['-I','-B','-u','-X','utf8',worker], {
      cwd: dir, windowsHide: true, stdio: ['pipe','pipe','ignore'],
    })
    const fail = () => {
      if (child === this.child) this.stop('轻量翻译暂不可用，稍后自动重试。')
    }
    this.timer = setTimeout(fail, 18000)
    child.on('error', fail)
    child.on('exit', fail)
    child.stdin.on('error', fail)
    const lines = createInterface({input:child.stdout})
    lines.on('error', fail)
    lines.on('line', line => {
      if (child !== this.child) return
      let data
      try { data = JSON.parse(line) } catch { return }
      if (data.ready) {
        clearTimeout(this.timer)
        this.phase = 'ready'
        this.resolve?.(true)
        this.pending = this.resolve = null
        this.onChange()
      } else if (this.job) {
        const job = this.job
        this.job = null
        clearTimeout(this.timer)
        this.lastMs = Date.now() - job.at
        if (data.id !== job.id || !data.text) job.reject(new Error('轻量翻译没有返回译文'))
        else job.resolve(data.text)
      }
    })
    return this.pending
  }

  async translate(text, { signal, lyric = false, repair = false } = {}) {
    if (!lyric) {
      const match = common.find(([pattern]) => pattern.test(text))
      if (match) return match[1]
    }
    if (!await this.start()) throw new Error(this.message || '轻量翻译服务已停止')
    signal?.throwIfAborted()
    if (this.job) throw new Error('轻量翻译正忙')
    let source = lyric ? text : prepare(text)
    if(repair){
      const plain=text.normalize('NFKC').replace(/^[\s、。…]+|[、。. …]+$/gu,'')
      source = plain===source ? plain+'。' : plain
    }
    const result = await new Promise((resolve, reject) => {
      const id = ++this.seq
      this.job = { resolve, reject, id, at: Date.now() }
      this.timer = setTimeout(() => this.stop('轻量翻译响应超时'), 4200)
      this.child.stdin.write(JSON.stringify({ id, source }) + '\n')
    })
    signal?.throwIfAborted()
    return tidy(result, lyric)
  }

  stop(message = '') {
    const child = this.child
    this.child = null
    clearTimeout(this.timer)
    this.resolve?.(false)
    this.resolve = this.pending = null
    this.job?.reject(new Error(message || '轻量翻译已停止'))
    this.job = null
    this.phase = message ? 'error' : 'idle'
    this.message = message
    this.retryAt = message ? Date.now() + 12000 : 0
    try { child?.kill() } catch {}
    this.onChange()
  }
}
