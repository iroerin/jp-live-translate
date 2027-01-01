// Only public directory requests, never any audio, transcript or search query.
import {readFileSync,statSync} from 'node:fs'
import {writeFile,mkdir,rename,unlink} from 'node:fs/promises'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {execFile} from 'node:child_process'

export const directories={
  niji:'https://www.nijisanji.jp/talents',
  holo:'https://hololive.hololivepro.com/talents/',
  vspo:'https://vspo.jp/member/',
}
const chinese='https://wikiwiki.jp/nijisanji/メンバーデータ一覧/中国語表記'
const units='https://wikiwiki.jp/nijisanji/ユニットページの最終更新日時一覧'
const collabs='https://wikiwiki.jp/nijisanji/コラボ一覧表'
const pastStreams='https://wikiwiki.jp/nijisanji/配信済みリスト'
const dayMs=86400000
const recentDays=90
const calendarDay=now=>new Date(now+9*3600000).toISOString().slice(0,10)
const localDay=now=>new Date(now-new Date(now).getTimezoneOffset()*60000).toISOString().slice(0,10)
// Official current units/generations. Alumni and office-staff filter pages are
// intentionally excluded: sharing an alumni label is not a collaboration.
const holoGroups=['gen-0','1stgen','gen-2','gamers','gen-3','gen-4','area15','gen-5','myth','holoro',
  'project-hope','council','promise','holox','holoh3ro','advent','regloss','justice','flow-glow',
 'holoan'].map(gp=>'https://hololive.hololivepro.com/talents?gp='+gp)
const maxBytes=2*1024*1024
const networkLimit=12
const valid=s=>typeof s==='string' && /^[\p{Letter}\p{Mark}\p{Number} ー々・·!！&☆★♥＋+'’.-]{1,42}$/u.test(s) && /\p{Letter}/u.test(s)
const tidy=text=>text.replace(/<[^>]+>/g,'').replace(/&#(x[\da-f]+|\d+);/gi,(_,n)=>{
  const value=Number(n[0]==='x'?'0'+n:n)
  return value<=0x10ffff?String.fromCodePoint(value):''
}).replace(/&amp;/g,'&').replace(/&nbsp;/g,' ').replace(/&(?:apos|#39);/g,"'").replace(/\s+/g,' ').trim()
const simplified=s=>s.replaceAll('葉','叶').replaceAll('湊','凑').replaceAll('劍','剑').replaceAll('・','·')
const cells=html=>[...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(r=>
  [...r[1].matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi)].map(c=>tidy(c[1].replace(/<a [^>]*>\s*\*\d+<\/a>/g,''))))
const key=s=>s.normalize('NFKC').replace(/[\s·・]/g,'').toLowerCase()
const holoNames=html=>[...html.matchAll(/<h3\b[^>]*>([\s\S]*?)<span>([^<]+)<\/span>\s*<\/h3>/gi)]
  .map(m=>[tidy(m[1]).replace(/^【[^】]*】\s*/u,''),tidy(m[2])])

// Turn public group pages into name lists. Only names already present in the
// published roster are kept, so ranking never suggests people we cannot add
// to the local speech-recognition vocabulary.
function namesByKey(terms){
  return new Map(terms.filter(r=>r[4]==='name').map(r=>[key(r[0]),r[0]]))
}
export function parseCollabNetwork(html,terms){
  const names=namesByKey(terms),network=[]
  for(const row of cells(html)){
    if(row.length<4)continue
    // The historical table still contains Nornis after the 2026-06-08 close.
    // https://www.nornis.com/news/l-qgm4j0cv4/
    if(/^(?:Nornis|ノルニス)(?:[（(\s]|$)/iu.test(row[1]) || Number.parseInt(row[0],10)>networkLimit)continue
    const members=[]
    for(const raw of row[3].replace(/[（(][^）)]*[）)]/g,'').split(/\s*[,，、]\s*/)){
      const name=names.get(key(raw.trim()))
      if(name&&!members.includes(name))members.push(name)
    }
    if(members.length>=2&&members.length<=networkLimit)network.push(members)
  }
  return network
}
export function parseHoloNetwork(pages,terms){
  const names=namesByKey(terms),network=[]
  for(const html of pages){
    const members=[]
    for(const [jp] of holoNames(html||'')){
      const name=names.get(key(jp))
      if(name&&!members.includes(name))members.push(name)
    }
    if(members.length>=2&&members.length<=networkLimit)network.push(members)
  }
  return network
}
function validNetwork(network){
  return Array.isArray(network)&&network.length<=6000&&network.every(group=>
    Array.isArray(group)&&group.length>=2&&group.length<=networkLimit&&
    group.every(valid)&&new Set(group).size===group.length)
}
export function activityAge(day,now=Date.now()){
  if(typeof day!=='string'||!/^\d{4}-\d\d-\d\d$/.test(day))return Infinity
  const ms=Date.parse(day)
  if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,10)!==day)return Infinity
  const age=(Date.parse(calendarDay(now))-ms)/dayMs
  return age>=0&&age<recentDays?age:Infinity
}
// Only store the date and roster names. Ignore stream titles, description
// mentions, exact times and repeated perspectives of a single group per day.
export function mergeActivity(rows,terms,now=Date.now()){
  const allowed=namesByKey(terms),seen=new Set(),recent=[]
  for(const row of rows){
    if(!Number.isFinite(activityAge(row?.day,now))||!Array.isArray(row.members)||row.members.length>8)continue
    const members=[...new Set(row.members.filter(valid).map(name=>allowed.get(key(name))).filter(Boolean))].sort()
    if(members.length<2)continue
    const id=JSON.stringify([row.day,members])
    if(!seen.has(id)){recent.push({day:row.day,members});seen.add(id)}
  }
  return recent.sort((a,b)=>b.day.localeCompare(a.day)).slice(0,1800)
}
export function parseRecentNetwork(html,terms,now=Date.now()){
  const rows=[]
  for(const section of html.split(/<h3\b/i).slice(1)){
    const header=section.split('</h3>',1)[0].slice(0,1600)
    if(!/class=["']date_/i.test(header))continue
    const date=header.match(/class=["']day["']>(\d{1,2})<\/span>\s*<br\s*\/?>\s*<b>(\d{1,2})<\/b>,\s*<b>(\d{4})<\/b>/i)
    if(!date)continue
    const day=date[3]+'-'+date[2].padStart(2,'0')+'-'+date[1].padStart(2,'0')
    if(!Number.isFinite(activityAge(day,now)))continue
    for(const line of section.split(/<li\b[^>]*>/i).slice(1)){
      const first=line.slice(0,16000).split(/<\/?ul\b|<\/li>/i,1)[0]
      const at=first.search(/\bat\s*[:：]/i)
      if(at<0 || !/\d{1,2}時/u.test(first.slice(0,120)))continue
      const names=[...first.slice(0,at).matchAll(/<img\b[^>]*\balt=["']([^"']{1,80})["']/gi)].map(m=>tidy(m[1]))
      if(names.length>=2&&names.length<=8)rows.push({day,members:names})
    }
  }
  return mergeActivity(rows,terms,now)
}
export function parseDirectory(id,html,zh='',groupHtml=''){
  let raw=[]
  if(id==='niji'){
    const data=html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)
    const all=JSON.parse(data?.[1]||'{}').props?.pageProps?.allLivers
    if(!Array.isArray(all))throw Error('名单结构已变更')
    raw=all.filter(r=>r?.profile?.affiliation?.includes('にじさんじ')||r?.profile?.affiliation?.includes('NIJISANJI EN'))
      .map(r=>[r.name,r.enName])
  }else if(id==='holo'){
    raw=holoNames(html)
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

// Some wiki hostnames answer Node/curl with a browser-confirmation page. The
// OS PowerShell client is available in the portable Windows build and receives
// the same fixed public URL. No cookies, credentials or query terms are used.
function getPowerShellPage(url,signal){
  return new Promise((resolve,reject)=>{
    if(signal?.aborted)return reject(signal.reason||Error('已取消'))
    const script="$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue';[Console]::OutputEncoding=New-Object System.Text.UTF8Encoding -ArgumentList $false;$r=Invoke-WebRequest -Uri $env:JP_ROSTER_URL -UseBasicParsing -TimeoutSec 15;[Console]::Out.Write($r.Content)"
    const child=execFile('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-Command',script],{
      env:{...process.env,JP_ROSTER_URL:url},encoding:'buffer',maxBuffer:maxBytes*4,windowsHide:true,timeout:22000,
    },(error,stdout)=>{
      if(signal?.aborted)return reject(signal.reason||Error('已取消'))
      if(error)return reject(Error('目录请求失败'))
      const raw=Buffer.isBuffer(stdout)?stdout:Buffer.from(stdout||'')
      if(raw.length>maxBytes)return reject(Error('目录过大'))
      const text=raw.toString('utf8').replace(/^\uFEFF/,'')
      if(/<title[^>]*>\s*アクセス確認中/i.test(text.slice(0,4000)))return reject(Error('目录请求被拦截'))
      resolve(text)
    })
    const abort=()=>{try{child.kill()}catch{}}
    signal?.addEventListener('abort',abort,{once:true})
    child.once('exit',()=>signal?.removeEventListener('abort',abort))
  })
}
async function getPage(url,signal){
  if(/^https:\/\/wikiwiki\.jp\//i.test(url)&&process.platform==='win32'){
    try{return await getPowerShellPage(url,signal)}catch(error){if(signal?.aborted)throw error}
  }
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
    if(data.network!==undefined&&!validNetwork(data.network))return null
    const recent=Array.isArray(data.recent)&&data.recent.length<=1800?mergeActivity(data.recent,data.terms):[]
    return {...data,network:data.network||[],recent}
  }catch{}
  return null
}
export async function updateRoster(id,signal,{folder=rosterFolder,download=getPage,onlyRecent=false}={}){
  if(!folder||!Object.hasOwn(directories,id))throw Error('这个场景无需联网')
  const old=readRoster(id,folder)
  const quick=onlyRecent&&old?.terms?.length&&id==='niji'
  const pages=quick?[]:[directories[id],...(id==='niji'?[chinese,units]:[])]
  const relationPages=quick?[]:id==='niji'?[collabs]:id==='holo'?holoGroups:[]
  const [[html,zh,groups],relations,activity]=await Promise.all([
    Promise.all(pages.map(url=>download(url,signal).catch(()=>''))),
    Promise.all(relationPages.map(url=>download(url,signal).catch(()=>''))),
    id==='niji'?download(pastStreams,signal).catch(()=>''):'',
  ])
  signal.throwIfAborted()
  let terms
  try{if(html)terms=parseDirectory(id,html,zh,groups)}catch{}
  const refreshed=!!terms
  if(!terms && old && activity)terms=old.terms
  if(!terms)throw Error('官方名单暂时无法访问，保留原有词表。')
  const incoming=activity?parseRecentNetwork(activity,terms):[]
  const recent=mergeActivity([...incoming,...(old?.recent||[])],terms)
  let network=old?.network||[],networkUpdated=false
  const parsed=id==='niji'?parseCollabNetwork(relations[0]||'',terms):id==='holo'?parseHoloNetwork(relations,terms):[]
  if(parsed.length>=(id==='niji'?20:id==='holo'?8:Infinity)){network=parsed;networkUpdated=true}
  const previous=new Map((old?.terms||[]).map(row=>[row[0],row]))
  const partial=id==='niji' && (terms.filter(r=>r[4]==='unit').length<20 || terms.filter(r=>r[1]!==r[0]).length<12)
  if(id==='niji' && old){
    for(const row of terms)if(row[1]===row[0]&&previous.get(row[0])?.[4]==='name')row[1]=previous.get(row[0])[1]
    if(terms.filter(r=>r[4]==='unit').length<20)terms=[...terms.filter(r=>r[4]!=='unit'),...old.terms.filter(r=>r[4]==='unit')].slice(0,850)
  }
  if(!refreshed&&!incoming.length&&!networkUpdated)throw Error('近期联动暂不可用，已保留上次记录。')
  const data={id,at:refreshed?Date.now():old.at,terms,partial,network,recent,
    networkAt:networkUpdated?Date.now():old?.networkAt||0,recentAt:incoming.length?Date.now():old?.recentAt||0}
  await saveRosterFile(folder,id+'.json',data,signal)
  return {...data,networkUpdated:networkUpdated||!!incoming.length,recentUpdated:!!incoming.length,refreshed}
}
async function saveRosterFile(folder,name,data,signal){
  await mkdir(folder,{recursive:true})
  const file=join(folder,name),tmp=file+'.'+randomUUID()+'.tmp'
  try{
    signal?.throwIfAborted()
    await writeFile(tmp,JSON.stringify(data),{flag:'wx'})
    signal?.throwIfAborted()
    await rename(tmp,file)
  }finally{await unlink(tmp).catch(()=>{})}
}

// Keep opt-in and attempt time separate from the last successful download.
// A failed startup request never advances the date shown for a cached roster.
const policyFile='daily-relations.json'
export function dailyPolicy(folder=rosterFolder){
  try{
    const path=join(folder,policyFile)
    if(statSync(path).size<2048){
      const data=JSON.parse(readFileSync(path,'utf8'))
      return {enabled:data.enabled===true,attempt:typeof data.attempt==='string'?data.attempt:''}
    }
  }catch{}
  return {enabled:false,attempt:''}
}
export async function setDailyEnabled(enabled,folder=rosterFolder){
  await saveRosterFile(folder,policyFile,{...dailyPolicy(folder),enabled:enabled===true})
}
export async function refreshDaily(signal,{folder=rosterFolder,download=getPage,now=Date.now()}={}){
  const config=dailyPolicy(folder)
  if(!config.enabled||config.attempt===localDay(now))return null
  await saveRosterFile(folder,policyFile,{enabled:true,attempt:localDay(now)},signal)
  const old=readRoster('niji',folder)
  if(old?.recentAt&&localDay(old.recentAt)===localDay(now))return null
  const onlyRecent=!!old?.network?.length&&now-old.at<7*dayMs&&now-old.networkAt<7*dayMs
  return updateRoster('niji',signal,{folder,download,onlyRecent})
}
