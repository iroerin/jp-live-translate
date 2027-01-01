// Offline fixtures: mirror fallback, proxy wiring, checksum, .part resume.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { Readable } from 'node:stream'
import { ProxyAgent } from 'undici'
import { HF_OFFICIAL, HF_MIRROR, downloadSettings, downloadCandidates, createDownloader } from '../desktop/download.js'
import { install, manifest } from '../desktop/models.js'
import { verified } from '../desktop/offline.js'

const sha = buffer => createHash('sha256').update(buffer).digest('hex')
function reply(url,status,body,headers={}) {
  if(Buffer.isBuffer(body)||typeof body==='string') headers={...headers,'content-length':String(Buffer.byteLength(body))}
  const response=new Response(body,{status,headers})
  Object.defineProperty(response,'url',{value:url})
  return response
}
const fixture='https://huggingface.co/tencent/Hy-MT3-1.8B-GGUF/resolve/pinned/Hy-MT3-1.8B-Q4_K_M.gguf'
const defaults=downloadSettings({}, {})
assert.equal(defaults.hfMirror,false)
assert.deepEqual(downloadCandidates(fixture,defaults),[
  HF_OFFICIAL+'/tencent/Hy-MT3-1.8B-GGUF/resolve/pinned/Hy-MT3-1.8B-Q4_K_M.gguf',
  HF_MIRROR+'/tencent/Hy-MT3-1.8B-GGUF/resolve/pinned/Hy-MT3-1.8B-Q4_K_M.gguf',
])
assert.deepEqual(downloadCandidates(fixture,downloadSettings({hfMirror:true},{})),[HF_MIRROR+'/tencent/Hy-MT3-1.8B-GGUF/resolve/pinned/Hy-MT3-1.8B-Q4_K_M.gguf',HF_OFFICIAL+'/tencent/Hy-MT3-1.8B-GGUF/resolve/pinned/Hy-MT3-1.8B-Q4_K_M.gguf'])
assert.deepEqual(downloadCandidates(fixture,downloadSettings({},{HF_ENDPOINT:'https://hf.example/'})),[ 'https://hf.example/tencent/Hy-MT3-1.8B-GGUF/resolve/pinned/Hy-MT3-1.8B-Q4_K_M.gguf',HF_OFFICIAL+'/tencent/Hy-MT3-1.8B-GGUF/resolve/pinned/Hy-MT3-1.8B-Q4_K_M.gguf',HF_MIRROR+'/tencent/Hy-MT3-1.8B-GGUF/resolve/pinned/Hy-MT3-1.8B-Q4_K_M.gguf'])
assert.throws(()=>downloadSettings({},{HF_ENDPOINT:'http://mirror.example'}),/https/)
assert.throws(()=>downloadSettings({},{HF_ENDPOINT:'https://user:pass@mirror.example'}),/https/)
const githubUrl='https://github.com/ggml-org/llama.cpp/releases/download/b11541/llama.zip'
assert.deepEqual(downloadCandidates(githubUrl,downloadSettings({githubMirror:'https://gh.example/'},{})),['https://gh.example/'+githubUrl,githubUrl])
assert.deepEqual(downloadCandidates(githubUrl,downloadSettings({downloadProxy:'http://127.0.0.1:7890'},{HTTPS_PROXY:'http://127.0.0.1:9999'})), [githubUrl])
assert.throws(()=>downloadSettings({downloadProxy:'http://user:pass@127.0.0.1:7890'},{}))
assert.throws(()=>downloadSettings({downloadProxy:'socks5://127.0.0.1:7890'},{}))
assert.throws(()=>downloadSettings({githubMirror:'http://gh.example/'},{}))
assert.deepEqual(downloadCandidates('https://api.openai.com/v1/models',downloadSettings({githubMirror:'https://gh.example/'},{})),['https://api.openai.com/v1/models'])
{
  let dispatcher=null
  const downloader=createDownloader({env:{},downloadProxy:'http://127.0.0.1:7890',fetch:async(url,init)=>{dispatcher=init.dispatcher;return reply(url,200,'ok')}})
  await downloader.fetch(fixture)
  assert.ok(dispatcher instanceof ProxyAgent)
  await downloader.close()
}

const workspace=await mkdtemp(join(tmpdir(),'jp-download-test-'))
try {
  // models.install: direct fails, mirror succeeds, then an existing file is never overwritten.
  const root=join(workspace,'root')
  const target=manifest.find(([name])=>name==='sensevoice-onnx/tokens.txt')
  for(const [name] of manifest) if(name!==target[0]) {
    await mkdir(dirname(join(root,'models',name)),{recursive:true})
    await writeFile(join(root,'models',name),'existing')
  }
  const payload=Buffer.from('mirror-verified-weight')
  const wantedSha=sha(payload)
  // Install uses the pinned manifest hash, so serve a stand-in only when its
  // expected hash matches; other entries are already present and skipped.
  // Verify the real pinned value is a SHA-256 string without downloading it.
  assert.match(target[2],/^[0-9a-f]{64}$/)
  // Exercise the same code path with a temporary manifest target through verified().
  const calls=[]
  const fetched=await verified(target[1],join(root,'models',target[0]),payload.length,wantedSha,()=>{},new AbortController().signal,{
    env:{},
    fetch:async(url,init)=>{
      calls.push({url,headers:init.headers,dispatcher:init.dispatcher})
      if(url.startsWith(HF_OFFICIAL))throw Object.assign(new Error('fetch failed'),{cause:Object.assign(new Error('offline'),{code:'ENOTFOUND'})})
      assert.ok(url.startsWith(HF_MIRROR+'/'))
      assert.equal(init.headers.Range,'bytes=0-'+(payload.length-1))
      return reply(url,206,payload,{'Content-Range':'bytes 0-'+(payload.length-1)+'/'+payload.length})
    },
  })
  assert.equal(fetched,undefined)
  assert.equal((await readFile(join(root,'models',target[0]))).toString(),payload.toString())
  assert.equal(calls.length,2)
  assert.equal(calls[0].dispatcher,undefined)
  assert.ok(!(await readdir(dirname(join(root,'models',target[0])))).some(name=>name.endsWith('.part')))
  await writeFile(join(root,'models',target[0]),'owner-data')
  await assert.rejects(verified(target[1],join(root,'models',target[0]),payload.length,wantedSha,()=>{},new AbortController().signal,{env:{},fetch:async()=>{throw Error('must not be called')}}),/原文件版本不同.*已保留/)
  assert.equal((await readFile(join(root,'models',target[0]))).toString(),'owner-data')

  // A failed checksum must never be installed: the final file stays absent.
  const shaTarget=join(workspace,'checksum.bin')
  const shaCalls=[]
  await assert.rejects(verified('https://huggingface.co/example/checksum.bin',shaTarget,payload.length,wantedSha,()=>{},new AbortController().signal,{
    env:{},
    fetch:async(url)=>{
      shaCalls.push(url)
      return reply(url,200,Buffer.alloc(payload.length,0x78))
    },
  }),/校验不符/)
  assert.equal(await stat(shaTarget).then(()=>false,()=>true),true)
  assert.equal(shaCalls.length,1)
  assert.equal((await stat(shaTarget+'.part')).size,0)

  // models.install itself tries the official endpoint, then the configured mirror.
  const mirrorTarget=manifest.find(([name])=>name==='sensevoice-onnx/tokens.txt')
  const originalSha=mirrorTarget[2]
  mirrorTarget[2]=wantedSha
  try {
    const root3=join(workspace,'root3')
    for(const [name] of manifest) if(name!==mirrorTarget[0]) {
      await mkdir(dirname(join(root3,'models',name)),{recursive:true})
      await writeFile(join(root3,'models',name),'existing')
    }
    const installMirrorCalls=[]
    await install(()=>{},new AbortController().signal,root3,false,{
      env:{},
      fetch:async(url,init)=>{
        installMirrorCalls.push(url)
        if(url.startsWith(HF_OFFICIAL))throw Object.assign(new Error('fetch failed'),{cause:Object.assign(new Error('offline'),{code:'ENOTFOUND'})})
        assert.ok(url.startsWith(HF_MIRROR+'/'))
        return reply(url,200,payload)
      },
    })
    assert.equal(installMirrorCalls.length,2)
    assert.equal((await readFile(join(root3,'models',mirrorTarget[0]))).toString(),payload.toString())
    assert.ok(!(await readdir(dirname(join(root3,'models',mirrorTarget[0])))).some(name=>name.endsWith('.part')))
  } finally { mirrorTarget[2]=originalSha }

  // A partial stream is resumed at the exact byte offset on the fallback host.
  const resumePath=join(workspace,'resume.bin')
  const resume=Buffer.from('0123456789abcdefghij')
  const ranges=[]
  const broken=new ReadableStream({
    start(controller){controller.enqueue(resume.subarray(0,7));setTimeout(()=>controller.error(Object.assign(new Error('socket reset'),{code:'ECONNRESET'})),120)},
  })
  await verified('https://huggingface.co/example/resume.bin',resumePath,resume.length,sha(resume),()=>{},new AbortController().signal,{
    env:{},
    fetch:async(url,init)=>{
      ranges.push({url,range:init.headers.Range})
      if(url.startsWith(HF_OFFICIAL)){
        const response=new Response(broken,{status:206,headers:{'Content-Range':'bytes 0-19/20'}})
        Object.defineProperty(response,'url',{value:url})
        return response
      }
      assert.equal(init.headers.Range,'bytes=7-19')
      return reply(url,206,resume.subarray(7),{'Content-Range':'bytes 7-19/20'})
    },
  })
  assert.equal((await readFile(resumePath)).toString(),resume.toString())
  assert.deepEqual(ranges.map(item=>item.range),['bytes=0-19','bytes=7-19'])
  assert.ok(!(await readdir(workspace)).includes('resume.bin.part'))

  // Both hosts failing keeps the .part for a later retry but never creates the final file.
  const failedPath=join(workspace,'failed.bin')
  let attempts=0
  await assert.rejects(verified('https://huggingface.co/example/failed.bin',failedPath,4,sha(Buffer.from('data')),()=>{},new AbortController().signal,{
    env:{},fetch:async()=>{attempts++;throw Object.assign(new Error('fetch failed'),{code:'ECONNREFUSED'})},
  }),/下载失败，已保留进度/)
  assert.equal(attempts,4)
  assert.equal(await stat(failedPath).then(()=>false,()=>true),true)
  // models.install leaves no temporary files on a permanently failing mirror set.
  const missingTarget=manifest.find(([name])=>name==='sensevoice-onnx/tokens.txt')
  const root2=join(workspace,'root2')
  for(const [name] of manifest) if(name!==missingTarget[0]) {
    await mkdir(dirname(join(root2,'models',name)),{recursive:true})
    await writeFile(join(root2,'models',name),'existing')
  }
  const installCalls=[]
  await assert.rejects(install(()=>{},new AbortController().signal,root2,false,{
    env:{},
    fetch:async(url)=>{installCalls.push(url);return reply(url,503,'busy')},
  }),new RegExp(missingTarget[0].split('/')[1]))
  assert.equal(installCalls.length,2)
  assert.ok(!(await readdir(dirname(join(root2,'models',missingTarget[0])))).some(name=>name.endsWith('.part')))
  console.log('DOWNLOAD mirror fallback, proxy wiring, checksum, resume and no-overwrite PASS')
} finally { await rm(workspace,{recursive:true,force:true}) }
