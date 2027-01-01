// All URLs and digests are pinned. Nothing from the UI can change them.
import {createReadStream,createWriteStream,existsSync} from 'node:fs'
import {mkdir,stat,statfs,link,unlink,truncate,lstat} from 'node:fs/promises'
import {pipeline} from 'node:stream/promises'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {join,dirname} from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {setTimeout as sleep} from 'node:timers/promises'
import {install,missing} from './models.js'
import {createDownloader} from './download.js'

const root=fileURLToPath(new URL('../',import.meta.url))
const gh='https://github.com/ggml-org/llama.cpp/releases/download/b11541/'
export const packs={
  compact:{label:'OPUS-MT 日中直译',device:'cpu'},
  hy:{label:'混元 Hy-MT3 1.8B',device:'cpu', file:'Hy-MT3-1.8B-Q4_K_M.gguf',size:1348432160,
    source:'tencent/Hy-MT3-1.8B-GGUF/resolve/02969629feae5b30a9c084179517a5de188f8862',
    sha:'bae6e591103654ff43ef0de7d1492f6e6df1f955505f6bb2cc52e86fc399a942'},
  qwen:{label:'Qwen3 4B Instruct',device:'cuda',file:'Qwen3-4B-Instruct-2507-IQ4_XS.gguf',size:2270751840,
    source:'unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/a06e946bb6b655725eafa393f4a9745d460374c9',
    sha:'cfd15a69e4801abfa16f0263b77ffbf97cbb8af67782a70cc95cf627b3dfa27d'},
  sakura:{label:'Sakura 7B',device:'cuda',file:'Sakura-Galtransl-7B-v3.7-IQ4_XS.gguf',size:4250296192,
    source:'SakuraLLM/Sakura-GalTransl-7B-v3.7/resolve/759d76b1745f4428308de6564c5ab710d4358b2e',
    sha:'8f515bf4769f279a7fcf43e57446455a9d4de7f65b1bc9eddee76717e1ff7919'},
}
const runtimes={
  cpu:['llama-b11541-bin-win-cpu-x64.zip',19518702,'cdc0535d11038bb337dfba3c15682050eaa9c07aedd0f915b4c09e8a8e8c0a5c','llama-server.exe'],
  cuda:['llama-b11541-bin-win-cuda-12.4-x64.zip',265224711,'c5ccdd22e6b11c013efd6a931f93c3707e6fa5ab2f90df5c7d1838785540ece3','ggml-cuda.dll'],
  cudart:['cudart-llama-bin-win-cuda-12.4-x64.zip',391443627,'8c79a9b226de4b3cacfd1f83d24f962d0773be79f1e7b75c6af4ded7e32ae1d6','cublasLt64_12.dll']
}
const runtimeKeys=p=>p.device==='cuda'?['cuda','cudart']:['cpu']
export function available(base=root) {
  return Object.keys(packs).filter(id=>{
    if(id==='compact') return !missing(base).some(([p])=>p.startsWith('opus-ja-zh/'))
    const p=packs[id],bin=join(base,'runtime','llama',p.device)
    return existsSync(join(base,'models','llm',p.file)) && existsSync(join(bin,'llama-server.exe')) &&
      runtimeKeys(p).every(k=>existsSync(join(bin,runtimes[k][3])))
  })
}
async function digest(file) {
  const sha=createHash('sha256')
  for await(const chunk of createReadStream(file))sha.update(chunk)
  return sha.digest('hex')
}
export async function verified(url,path,size,sha,status,signal,options={}) {
  const name=path.split(/[\\/]/).at(-1)
  await mkdir(dirname(path),{recursive:true})
  if(existsSync(path)) {
    status('正在核对 '+name)
    if((await stat(path)).size!==size||await digest(path)!==sha) throw Error('原文件版本不同，已保留。请先备份并移走 '+name)
    return
  }
  const part=path+'.part'
  let offset=0,failures=0,last=0
  if(existsSync(part)){
    const f=await lstat(part)
    if(!f.isFile()||f.isSymbolicLink()||f.nlink!==1||f.size>size) throw Error('请移走异常的 .part 文件')
    offset=f.size
  }
  const disk=await statfs(dirname(path))
  if(disk.bavail*disk.bsize<size-offset+536870912) throw Error('剩余空间不足，请先清理磁盘。')
  const downloader=createDownloader(options)
  try {
    const candidates=downloader.candidates(url)
    let endpoint=0
    while(offset<size) {
      signal.throwIfAborted()
      const end=Math.min(size-1,offset+32*1024*1024-1)
      const chunkAbort=new AbortController()
      let watchdog
      const touch=()=>{clearTimeout(watchdog);watchdog=setTimeout(()=>chunkAbort.abort(),30000)}
      try {
        touch()
        const timeout=AbortSignal.any([signal,chunkAbort.signal])
        const r=await downloader.fetch(candidates[endpoint],{headers:{Range:'bytes='+offset+'-'+end,'Accept-Encoding':'identity'},signal:timeout,credentials:'omit'})
        if(!r.url.startsWith('https://')||!(r.status===206&&r.headers.get('content-range')==='bytes '+offset+'-'+end+'/'+size ||
          r.status===200&&offset===0&&Number(r.headers.get('content-length'))===size)){
          await r.body?.cancel()
          throw Error('HTTP '+r.status+'，分段下载不可用')
        }
        const limit=r.status===206?end+1:size
        await pipeline(r.body,async function*(stream){
          for await(const buf of stream){
            touch()
            if(offset+buf.length>limit)throw Error('分段长度异常')
            offset+=buf.length
            if(Date.now()-last>450){last=Date.now();status(name+'  '+(offset*100/size).toFixed(1)+'%')}
            yield buf
          }
        },createWriteStream(part,{flags:offset?'a':existsSync(part)?'a':'wx'}),{signal:timeout})
        if(offset!==limit)throw Error('下载中断')
        failures=0
      }catch(e){
        signal.throwIfAborted()
        offset=existsSync(part)?(await stat(part)).size:0
        failures++
        if(candidates.length>1)endpoint=(endpoint+1)%candidates.length
        if(failures>=4)throw Error(name+' 下载失败，已保留进度。'+e.message.slice(0,65))
        status(candidates.length>1?'网络中断，正在切换镜像续传 '+name:'网络中断，正在续传 '+name)
        await sleep(1000*failures,null,{signal})
      }finally{clearTimeout(watchdog)}
    }
    status('正在校验 '+name)
    if(await digest(part)!==sha){await truncate(part,0);throw Error(name+' 校验不符，已丢弃异常内容，请重试。')}
    signal.throwIfAborted()
    await link(part,path)
    await unlink(part)
  } finally {
    await downloader.close()
  }
}
export async function getRuntime(device,status,signal,base=root,options={}) {
  const dir=join(base,'runtime','llama',device)
  for(const k of runtimeKeys({device})){
    const [name,size,sha,probe]=runtimes[k]
    if(existsSync(join(dir,probe)) && (k==='cudart'||existsSync(join(dir,'llama-server.exe'))))continue
    const archive=join(base,'runtime','downloads',name)
    await verified(gh+name,archive,size,sha,status,signal,options)
    status('解压并安装 '+name)
    try {
      await promisify(execFile)(join(base,'runtime','compact','python.exe'),['-I','-B','-X','utf8',
        join(root,'desktop','unpack.py'),archive,dir,sha],{windowsHide:true,timeout:160000,signal})
    }catch{throw Error('推理组件安装失败，请检查可用磁盘空间和已有运行库版本。')}
    if(!existsSync(join(dir,probe))) throw Error('缺少 '+probe)
    await unlink(archive).catch(()=>{})
  }
}
export async function getWeights(id,status,signal,base=root,options={}) {
  const p=packs[id]
  if(!p?.file) throw Error('未知模型')
  await verified('https://huggingface.co/'+p.source+'/'+p.file,join(base,'models','llm',p.file),p.size,p.sha,status,signal,options)
}
export async function installPack(id,status,signal,base=root,options={}) {
  if(!Object.hasOwn(packs,id)) throw Error('未知模型')
  await install(status,signal,base,id==='compact',options)
  if(id!=='compact') {
    await getRuntime(packs[id].device,status,signal,base,options)
    await getWeights(id,status,signal,base,options)
  }
  status('就绪 · '+packs[id].label)
}
