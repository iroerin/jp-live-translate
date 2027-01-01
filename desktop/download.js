// Model/runtime downloads only. Online API traffic never uses this module.
// Every request still goes through the pinned SHA-256 checks in the caller.
import { ProxyAgent, fetch as undiciFetch } from 'undici'

export const HF_OFFICIAL = 'https://huggingface.co'
export const HF_MIRROR = 'https://hf-mirror.com'
export const CONNECT_TIMEOUT_MS = 20000
export const DOWNLOAD_TIMEOUT_MS = 900000

function clean(value, max = 500) {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

function httpsBase(value, label) {
  let url
  try { url = new URL(value) } catch { throw Error(label + '不是有效的网址。') }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash
      || (url.pathname !== '/' && url.pathname !== '')) {
    throw Error(label + '必须是 https:// 开头的域名，不能包含账号、参数或路径。')
  }
  return url.origin
}

function proxyAddress(value) {
  if (!value) return ''
  let url
  try { url = new URL(value) } catch { throw Error('下载代理地址格式不正确。') }
  if (!['http:', 'https:'].includes(url.protocol) || !url.hostname
      || url.username || url.password || url.search || url.hash
      || (url.pathname !== '/' && url.pathname !== '')) {
    throw Error('下载代理仅支持 http:// 或 https:// 地址，例如 http://127.0.0.1:7890；请勿在地址中填写账号或参数。')
  }
  return url.origin
}

function githubPrefix(value) {
  if (!value) return ''
  let url
  try { url = new URL(value) } catch { throw Error('GitHub 下载镜像前缀格式不正确。') }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw Error('GitHub 下载镜像前缀必须是 https:// 地址，不能包含账号、参数或片段。')
  }
  return url.href.replace(/\/?$/, '/')
}

export function downloadSettings(input = {}, env = process.env) {
  const endpoint = clean(env.HF_ENDPOINT, 300)
  const proxy = clean(input.downloadProxy, 300)
    || clean(env.JP_TRANSLATE_DOWNLOAD_PROXY, 300)
    || clean(env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy, 300)
  return {
    hfMirror: input.hfMirror === true,
    hfEndpoint: endpoint ? httpsBase(endpoint, 'Hugging Face 镜像') : HF_OFFICIAL,
    downloadProxy: proxyAddress(proxy),
    githubMirror: githubPrefix(clean(input.githubMirror, 300) || clean(env.JP_TRANSLATE_GITHUB_MIRROR, 300)),
  }
}

function unique(values) {
  return [...new Set(values.filter(Boolean))]
}

export function downloadCandidates(url, settings) {
  let source
  try { source = new URL(url) } catch { throw Error('下载地址无效。') }
  if (source.protocol !== 'https:') throw Error('下载地址必须使用 HTTPS。')
  if (source.hostname === 'huggingface.co') {
    const suffix = source.pathname + source.search
    const order = settings.hfEndpoint !== HF_OFFICIAL
      ? [settings.hfEndpoint, HF_OFFICIAL, HF_MIRROR]
      : settings.hfMirror ? [HF_MIRROR, HF_OFFICIAL] : [HF_OFFICIAL, HF_MIRROR]
    return unique(order.map(base => base + suffix))
  }
  if (source.hostname === 'github.com' && settings.githubMirror) {
    return unique([settings.githubMirror + source.href, source.href])
  }
  return [source.href]
}

// A tiny adapter keeps dispatcher ownership explicit: the caller closes it
// after the final body has been consumed. A custom fetch is only accepted for
// offline tests; production always uses undici.
export function createDownloader(input = {}) {
  const env = input.env || process.env
  const config = downloadSettings(input, env)
  const fetchImpl = typeof input.fetch === 'function' ? input.fetch : undiciFetch
  const agent = config.downloadProxy ? new ProxyAgent(config.downloadProxy) : null
  return {
    config,
    candidates: url => downloadCandidates(url, config),
    fetch(url, init = {}) {
      return fetchImpl(url, agent ? { ...init, dispatcher: agent } : init)
    },
    async close() {
      if (agent) await agent.close().catch(() => {})
    },
  }
}
