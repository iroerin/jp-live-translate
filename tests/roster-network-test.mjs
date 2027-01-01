import assert from 'node:assert/strict'
import {mkdtemp,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {directories,parseCollabNetwork,parseHoloNetwork,readRoster,updateRoster} from '../desktop/rosters.js'
import {SceneBook,relationshipGraph} from '../desktop/scenes.js'
import {parseRecentNetwork,refreshDaily,setDailyEnabled,dailyPolicy} from '../desktop/rosters.js'

const names=['テスト一','テスト二','テスト三','テスト四','テスト五']
const terms=names.map(name=>[name,name,'','','name'])

// Unknown guests, aliases in parentheses and duplicate members must not inflate
// a relation. Oversized company-wide events are not treated as close pairs.
const big=Array.from({length:13},(_,i)=>'テスト'+String(i).padStart(2,'0'))
const bigTerms=big.map(name=>[name,name,'','','name'])
const collab=[
  '<table><tr><th>人数</th><th>コラボ名</th><th>詳細</th><th>メンバー</th></tr>',
  '<tr><td>2</td><td>ペア *1</td><td></td><td>テスト一 , テスト二</td></tr>',
  '<tr><td>2</td><td>外部ゲスト</td><td></td><td>テスト一 , 不明(コーチ)</td></tr>',
  '<tr><td>3</td><td>三人</td><td></td><td>テスト一（リーダー） , テスト二 , テスト三</td></tr>',
  '<tr><td>2</td><td>重複</td><td></td><td>テスト一 , テスト一 , テスト二</td></tr>',
  '<tr><td>13</td><td>大人数</td><td></td><td>'+big.join(' , ')+'</td></tr></table>',
].join('')
assert.deepEqual(parseCollabNetwork(collab,[...terms,...bigTerms]),[
  ['テスト一','テスト二'],['テスト一','テスト二','テスト三'],['テスト一','テスト二'],
])

const h3=(name,en='Test')=>'<h3>'+name+'<span>'+en+'</span></h3>'
const holoPages=[
  h3('テスト一')+h3('テスト二'),
  h3('【卒業生】 テスト二')+h3('テスト三')+h3('unknown'),
  h3('テスト一'),
]
assert.deepEqual(parseHoloNetwork(holoPages,terms),[
  ['テスト一','テスト二'],['テスト二','テスト三'],
])
console.log('Public collaboration and official group parsers, deduplication and filtering PASS')

const graph=relationshipGraph([
  ['甲','丙'],['甲','丁'],['乙','戊'],['甲'],big,
], [['甲','乙','丙']])
assert.deepEqual(graph.suggestions['甲'],['丙','乙','丁'])
assert.deepEqual(graph.suggestions['乙'],['甲','丙','戊'])
assert.equal(graph.connections.length,4)
assert.ok(!graph.suggestions['甲'].includes(big[0]))
console.log('Weighted pair ranking, built-in fallback and oversized-group filtering PASS')

const now=Date.UTC(2027,0,2)
function schedule(day,a,b,c){
  return '<h3 class="date_weekday"><span class="day">'+day.getUTCDate()+'</span> <br /><b>'+(day.getUTCMonth()+1)+
    '</b>, <b>'+day.getUTCFullYear()+'</b></h3><ul><li>19時30分～ <img alt="'+a+'"><img alt="'+b+'"> at:YouTube <img alt="'+c+'"></li>'+
    '<li>20時00分～ <img alt="'+b+'"><img alt="'+a+'"> at:別視点</li><li>22時00分～ <img alt="'+a+'"> at:YouTube '+c+'</li></ul>'
}
const rec=parseRecentNetwork(schedule(new Date(now-86400000),...names)+schedule(new Date(now+86400000),...names)+
  schedule(new Date(now-100*86400000),...names),terms,now)
assert.deepEqual(rec,[{day:'2027-01-01',members:names.slice(0,2).sort()}])
const ranked=relationshipGraph([['甲','乙','丙'],['甲','乙','丁']],[],[
  {members:['甲','乙'],day:'2026-11-10'},{members:['甲','戊'],day:'2027-01-01'}],now)
assert.equal(ranked.suggestions['甲'][0],'戊')
assert.equal(ranked.latest['甲']['戊'],'2027-01-01')
const formerly=['町田ちま','戌亥とこ']
const fallbackGraph=relationshipGraph([formerly],[['町田ちま','黒井しば','夢追翔']])
assert.deepEqual(fallbackGraph.suggestions['町田ちま'],['黒井しば','夢追翔'])
assert.equal(relationshipGraph([formerly],[],[{day:'2027-01-01',members:formerly}],now).suggestions['町田ちま'][0],'戌亥とこ')
console.log('Only credited participants, same-day deduplication, expiry, recency and retired groups PASS')

const dir=await mkdtemp(join(tmpdir(),'jp-roster-network-'))
try{
  const base={id:'niji',at:1,terms}
  await writeFile(join(dir,'niji.json'),JSON.stringify({...base,network:[['テスト一','テスト二']]}))
  assert.deepEqual(readRoster('niji',dir).network,[['テスト一','テスト二']])
  await writeFile(join(dir,'niji.json'),JSON.stringify(base))
  assert.deepEqual(readRoster('niji',dir).network,[])
  await writeFile(join(dir,'niji.json'),JSON.stringify({...base,network:[['テスト一']]}))
  assert.equal(readRoster('niji',dir),null)
  await writeFile(join(dir,'niji.json'),JSON.stringify({...base,network:[['テスト一','テスト一']]}))
  assert.equal(readRoster('niji',dir),null)
  await writeFile(join(dir,'niji.json'),JSON.stringify({...base,network:[big]}))
  assert.equal(readRoster('niji',dir),null)
  await writeFile(join(dir,'niji.json'),JSON.stringify({...base,network:[['テスト一','<script>']]}))
  assert.equal(readRoster('niji',dir),null)
  console.log('Roster cache accepts legacy files, preserves relationships and rejects malformed networks PASS')

  await writeFile(join(dir,'niji.json'),JSON.stringify({...base,network:[['テスト一','テスト二']]}))
  const book=new SceneBook(dir)
  const catalog=book.catalog()
  assert.deepEqual(catalog.suggestions['テスト一'],['テスト二'])
  assert.ok(catalog.connections.some(group=>group.includes('テスト二')&&group.includes('テスト一')))
  console.log('Offline catalog exposes cached relationships without a network request PASS')

  // Exercise the two real updater paths with compact synthetic pages. The
  // downloader is injected, matching how the rest of the desktop tests work.
  const n=Array.from({length:100},(_,i)=>'テストN'+String(i).padStart(3,'0'))
  const nTerms=n.map(name=>[name,name,'','','name'])
  const allLivers=n.map(name=>({name,enName:'',profile:{affiliation:'にじさんじ'}}))
  const nMain='<script id="__NEXT_DATA__" type="application/json">'+JSON.stringify({props:{pageProps:{allLivers}}})+'</script>'
  const nCollab='<table>'+Array.from({length:24},(_,i)=>
    '<tr><td>2</td><td>Pair '+i+'</td><td></td><td>'+n[i]+' , '+n[i+1]+'</td></tr>').join('')+'</table>'
  const nijiDownload=async url=>url===directories.niji?nMain:url.includes('コラボ一覧表')?nCollab:''
  const first=await updateRoster('niji',new AbortController().signal,{folder:dir,download:nijiDownload})
  assert.equal(first.networkUpdated,true)
  assert.equal(first.network.length,24)
  const cached=readRoster('niji',dir)
  assert.equal(cached.network.length,24)
  assert.deepEqual(cached.network[0],[n[0],n[1]])
  const fallback=await updateRoster('niji',new AbortController().signal,{folder:dir,download:async url=>url===directories.niji?nMain:''})
  assert.equal(fallback.networkUpdated,false)
  assert.equal(fallback.network.length,24)
  assert.deepEqual(readRoster('niji',dir).network,cached.network)
  console.log('Roster updater stores fresh relationships and keeps the previous graph when a source fails PASS')
  const received=[],signal=new AbortController().signal
  const day=new Date(Date.now()-86400000)
  const daily={folder:dir,download:async url=>{received.push(url);return schedule(day,...n)}}
  assert.equal(dailyPolicy(dir).enabled,false)
  await refreshDaily(signal,daily)
  assert.deepEqual(received,[])
  await setDailyEnabled(true,dir)
  assert.ok((await refreshDaily(signal,daily)).recentUpdated)
  assert.equal(await refreshDaily(signal,daily),null)
  assert.deepEqual(received,['https://wikiwiki.jp/nijisanji/配信済みリスト'])
  const before=readRoster('niji',dir)
  assert.equal(before.recent.length,1)
  const offline={...daily,now:Date.now()+86400000,download:async()=>{throw Error('offline')}}
  await assert.rejects(refreshDaily(signal,offline))
  assert.equal(await refreshDaily(signal,offline),null)
  assert.deepEqual(readRoster('niji',dir),before)
  await setDailyEnabled(false,dir)
  assert.equal(dailyPolicy(dir).enabled,false)
  console.log('Default off, fixed shared directory URL, one attempt per day, offline retention and opt-out PASS')

  const h=Array.from({length:40},(_,i)=>'テストH'+String(i).padStart(3,'0'))
  const hMain=h.map(name=>h3(name,'Test '+name)).join('')
  let relationPages=0
  const hDownload=async url=>{
    if(url===directories.holo)return hMain
    if(!url.includes('?gp='))return ''
    const i=relationPages++
    return i<12?[h[i],h[i+1],h[i+2]].map(name=>h3(name)).join(''):''
  }
  const holo=await updateRoster('holo',new AbortController().signal,{folder:dir,download:hDownload})
  assert.equal(holo.networkUpdated,true)
  assert.equal(holo.network.length,12)
  assert.deepEqual(holo.network[0],[h[0],h[1],h[2]])
  console.log('Hololive updater reads official generation/unit pages into a cached relationship graph PASS')
}finally{
  await rm(dir,{recursive:true,force:true})
}
console.log('ROSTER NETWORK TESTS PASS')
