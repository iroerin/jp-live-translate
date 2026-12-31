import assert from 'node:assert/strict'
import {mkdtemp,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {directories,parseCollabNetwork,parseHoloNetwork,readRoster,updateRoster} from '../desktop/rosters.js'
import {SceneBook,relationshipGraph} from '../desktop/scenes.js'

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
