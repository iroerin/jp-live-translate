// Only public directory requests, never any audio, transcript or search query.
import {readFileSync,statSync} from 'node:fs'
import {writeFile,mkdir,rename,unlink} from 'node:fs/promises'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'

export const directories={
  niji:'https://www.nijisanji.jp/talents',
  holo:'https://hololive.hololivepro.com/talents/',
  vspo:'https://vspo.jp/member/',
}
const chinese='https://wikiwiki.jp/nijisanji/メンバーデータ一覧/中国語表記'
const units='https://wikiwiki.jp/nijisanji/ユニットページの最終更新日時一覧'
const maxBytes=2*1024*1024
const valid=s=>typeof s==='string' && /^[\p{Letter}\p{Mark}\p{Number} ー々・·!！&☆★♥＋+'’.-]{1,42}$/u.test(s) && /\p{Letter}/u.test(s)
const tidy=text=>text.replace(/<[^>]+>/g,'').replace(/&#(x[\da-f]+|\d+);/gi,(_,n)=>{
  const value=Number(n[0]==='x'?'0'+n:n)
  return value<=0x10ffff?String.fromCodePoint(value):''
}).replace(/&amp;/g,'&').replace(/&nbsp;/g,' ').replace(/&(?:apos|#39);/g,"'").replace(/\s+/g,' ').trim()
const simplified=s=>s.replaceAll('葉','叶').replaceAll('湊','凑').replaceAll('劍','剑').replaceAll('・','·')
const cells=html=>[...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(r=>
  [...r[1].matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi)].map(c=>tidy(c[1].replace(/<a [^>]*>\s*\*\d+<\/a>/g,''))))
const key=s=>s.normalize('NFKC').replace(/[\s·・]/g,'').toLowerCase()
export function parseDirectory(id,html,zh='',groupHtml=''){
  let raw=[]
  if(id==='niji'){
    const data=html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)
    const all=JSON.parse(data?.[1]||'{}').props?.pageProps?.allLivers
    if(!Array.isArray(all))throw Error('名单结构已变更')
    raw=all.filter(r=>r?.profile?.affiliation?.includes('にじさんじ')||r?.profile?.affiliation?.includes('NIJISANJI EN'))
      .map(r=>[r.name,r.enName])
  }else if(id==='holo'){
    raw=[...html.matchAll(/<h3\b[^>]*>([\s\S]*?)<span>([^<]+)<\/span>\s*<\/h3>/gi)]
      .map(m=>[tidy(m[1]).replace(/^【[^】]*】\s*/u,''),tidy(m[2])])
  }else if(id==='vspo'){
    raw=[...html.matchAll(/alt="([^"]{1,45})">\s*<\/p>\s*<p class="member__name-en[^"]*">([^<]+)<\/p>/gi)]
      .map(m=>[tidy(m[1]).replace(/\s/g,''),tidy(m[2])])
  }
  const map=new Map()
  for(const [jp,zhName] of cells(zh)){
    const target=simplified(zhName||'').replace(/\s*\*\d+$/u,'').trim()
    if(valid(jp)&&valid(target)&&/\p{Script=Han}/u.test(target)&&!/[ぁ-んァ-ヺ]/u.test(target))map.set(key(jp),target)
  }
  const result=new Map()
  for(const [jp,en] of raw) {
    if(!valid(jp))continue
    result.set(key(jp),[jp,map.get(key(jp))||jp,valid(en)?en:'','','name'])
  }
  if(result.size<(id==='vspo'?12:id==='niji'?90:32))throw Error('名单不完整')
  for(const [jp,page] of cells(groupHtml)){
    if(page!=='メインページ'||!valid(jp)||jp.length<4||jp.length>22||result.has(key(jp)))continue
    result.set(key(jp),[jp,jp,'','','unit'])
    if(result.size>=850)break
  }
  return [...result.values()].slice(0,850)
}

async function getPage(url,signal){
  const response=await fetch(url,{signal:AbortSignal.any([signal,AbortSignal.timeout(12000)]),
    redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',headers:{Accept:'text/html'}})
  if(!response.ok||Number(response.headers.get('content-length'))>maxBytes)throw Error('目录请求失败')
  let n=0
  const chunks=[]
  for await (const part of response.body){
    n+=part.length
    if(n>maxBytes)throw Error('目录过大')
    chunks.push(part)
  }
  return Buffer.concat(chunks).toString('utf8')
}
export const rosterFolder=process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA,'JP-Live-Translate','rosters')
export function readRoster(id,folder=rosterFolder){
  if(folder && Object.hasOwn(directories,id))try{
    const path=join(folder,id+'.json')
    if(statSync(path).size>maxBytes)return null
    const data=JSON.parse(readFileSync(path,'utf8'))
    if(data.id!==id || !Number.isFinite(data.at) || !Array.isArray(data.terms) || data.terms.length>850 ||
      !data.terms.every(r=>Array.isArray(r)&&r.length===5&&valid(r[0])&&valid(r[1])&&(!r[2]||valid(r[2]))&&r[3]===''&&['name','unit'].includes(r[4])))return null
    return data
  }catch{}
  return null
}
export async function updateRoster(id,signal,{folder=rosterFolder,download=getPage}={}){
  if(!folder||!Object.hasOwn(directories,id))throw Error('这个场景无需联网')
  const old=readRoster(id,folder)
  const pages=[directories[id],...(id==='niji'?[chinese,units]:[])]
  const [html,zh,groups]=await Promise.all(pages.map(url=>download(url,signal).catch(()=>'')))
  if(!html)throw Error('官方名单暂时无法访问，保留原有词表。')
  let terms=parseDirectory(id,html,zh,groups)
  const previous=new Map((old?.terms||[]).map(row=>[row[0],row]))
  const partial=id==='niji' && (terms.filter(r=>r[4]==='unit').length<20 || terms.filter(r=>r[1]!==r[0]).length<12)
  if(id==='niji' && old){
    for(const row of terms)if(row[1]===row[0]&&previous.get(row[0])?.[4]==='name')row[1]=previous.get(row[0])[1]
    if(terms.filter(r=>r[4]==='unit').length<20)terms=[...terms.filter(r=>r[4]!=='unit'),...old.terms.filter(r=>r[4]==='unit')].slice(0,850)
  }
  const data={id,at:Date.now(),terms,partial}
  await mkdir(folder,{recursive:true})
  const file=join(folder,id+'.json'),tmp=file+'.'+randomUUID()+'.tmp'
  try{
    signal.throwIfAborted()
    await writeFile(tmp,JSON.stringify(data),{flag:'wx'})
    await rename(tmp,file)
  }finally{await unlink(tmp).catch(()=>{})}
  return data
}
