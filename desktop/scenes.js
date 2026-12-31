import {readFileSync} from 'node:fs'
import {directories,readRoster,updateRoster} from './rosters.js'

export const sceneIds=['live','niji','holo','tsuzuri','vspo','study','meeting','vtuber']
const packs=Object.fromEntries(sceneIds.map(id=>[id,JSON.parse(readFileSync(new URL('../packs/'+id+'.json',import.meta.url),'utf8'))]))
const fold=x=>x.normalize('NFKC').toLowerCase().replace(/[ァ-ヶ]/gu,c=>String.fromCharCode(c.charCodeAt(0)-96))
const bare=x=>fold(x).replace(/[ 。、，,.！!？?…]+$/gu,'')
const kinds=['name','group','term','exact','hint','unit']
const ruleText=/^[\p{Letter}\p{Mark}\p{Number} 、，,。.…!！?？〜～~・·＆&☆★♥＋+'’()（）-]{1,46}$/u
const usable=x=>typeof x==='string' && ruleText.test(x)&&/\p{Letter}/u.test(x)
const aliases=x=>x?x.split('|').map(s=>s.trim()).filter(Boolean):[]
const normalizeRule=([source,target,alias='',guard='',kind='term'])=>{
  if(!usable(source)||!usable(target)||!kinds.includes(kind)||![alias,guard].every(s=>typeof s==='string'&&s.length<=160&&aliases(s).every(usable)))
    throw Error('请检查原文、译名和别名。每项最多 46 字，不支持网址、代码或控制符。')
  return {source:source.trim(),target:target.trim(),alias,guard,kind}
}
export function parsePack(text) {
  if(typeof text!=='string'||text.length>131072)throw Error('词表大小不能超过 128 KB。')
  let data
  try {data=JSON.parse(text.replace(/^\uFEFF/u,''))}catch{throw Error('需要 UTF-8 编码的 JSON 词表。')}
  if(data?.format!=='jp-live-pack/1'||!Array.isArray(data.terms)||data.terms.length>128||!data.terms.length)
    throw Error('需要 jp-live-pack/1 格式的词表，每个场景最多 128 条自定义词。')
  return data.terms.map(row=>{
    if(!Array.isArray(row)||row.length<2||row.length>5)throw Error('词条格式不正确，未导入。')
    return normalizeRule(row)
  })
}
const vowels='aiueo'
const syllables={shi:'し',chi:'ち',tsu:'つ',fu:'ふ',ji:'じ',sha:'しゃ',shu:'しゅ',sho:'しょ',cha:'ちゃ',chu:'ちゅ',cho:'ちょ',ja:'じゃ',ju:'じゅ',jo:'じょ',ya:'や',yu:'ゆ',yo:'よ',wa:'わ',wo:'を'}
for(const [k,s] of Object.entries({'':'あいうえお',k:'かきくけこ',s:'さしすせそ',t:'たちつてと',n:'なにぬねの',h:'はひふへほ',m:'まみむめも',r:'らりるれろ',g:'がぎぐげご',z:'ざじずぜぞ',d:'だぢづでど',b:'ばびぶべぼ',p:'ぱぴぷぺぽ'})){
  for(let i=0;i<5;i++)syllables[k+vowels[i]]=s[i]
  if(k)for(const [a,y] of [['a','ゃ'],['u','ゅ'],['o','ょ']])syllables[k+'y'+a]=s[1]+y
}
// A reading derived from a romanized full name is only a candidate. No
// approximate substitution of arbitrary short Japanese words.
function kana(en,min=5) {
  if(!/^[A-Za-z ]{2,38}$/u.test(en))return ''
  let out=''
  for(let s of en.toLowerCase().split(' ')){
    while(s){
      if(/^n(?:$|[^aiueoy])/u.test(s)){out+='ん';s=s.slice(1);continue}
      if(/^([^aeioun])\1/u.test(s)){out+='っ';s=s.slice(1);continue}
      const match=[3,2,1].find(n=>s.length>=n && Object.hasOwn(syllables,s.slice(0,n)))
      if(!match)return ''
      out+=syllables[s.slice(0,match)];s=s.slice(match)
    }
  }
  return out.length>=min?out:''
}
// Derive guarded short forms from official separate romanized words and
// clear Japanese script boundaries. Do not guess where to split kanji.
function shortNames(row) {
  const names=new Set()
  if (row.kind!=='name') return []
  const split=row.source.match(/^([\p{Script=Han}々ヶノ]{1,10})([ぁ-んァ-ヶー]{2,12})$/u)
  if (split) { names.add(split[1]); names.add(split[2]) }
  if (row.source.includes('・')) for (const part of row.source.split('・')) names.add(part)
  for (const alias of aliases(row.alias)) {
    if (!/^[a-z]+ [a-z]+$/iu.test(alias)) continue
    const parts=alias.split(' ').map(p=>kana(p,2))
    for (const p of parts) if(p) names.add(p)
  }
  return [...names].filter(s=>s.length>=2 && s.length<=14 && fold(s)!==fold(row.source))
}
const nameEnding=/^(?:さん|さま|様|ちゃん|ちゃま|くん|君|先輩|せんぱい|氏|殿|たん|ちゅわん)/u
const selfSubject=/^(?:は(?:ね|さ|今日|今|もう|ちょっと|あの|やっぱ|[、。])|も(?:ね|さ|今日|今|そう|[、。])|的には|としては)/u
const honor=/^(?:さん|ちゃん|くん|君|先輩|様|さま|せんぱい|です|だよ|と(?:一緒|コラボ|こらぼ|配信)|の(?:配信|枠|動画|切り抜き|歌枠|らいぶ|歌声|歌ってみた|すぱちゃ))/u
const unitWords=/ユニット|コラボ|コンビ|メンバー|推し|グループ|組み合わせ|同時視聴/u
const terminal=/^[。!！?？、, …]*$/u
// Typical ASR substitutions are not aliases. Require independent evidence
// in this sentence; a time, a wish or a real surname alone is insufficient.
function nijiReadings(text) {
  const normalized=text
    .replace(/(?<![a-zA-Z])niji[\s-]*san[\s-]*ji(?![a-zA-Z])/giu,'にじさんじ')
    .replace(/(?:にじ|ニジ|虹)[ ・]*(?:さんじ|サンジ)(?!頃|ごろ|半|ぐらい|くらい|まで|あたり)/gu,'にじさんじ')
    .replace(/(?:二次|二時|2時|2次|にじ|ニジ|虹)[ 、・]*(?:(?:3|三)(?:次|時|じ)|惨事|さんじ|サンジ)(?=\s*(?:所属|公式|甲子園|フェス|プロジェクト|ライバー|(?:の|っていう|って|から|を|で|は|が)?(?:ライバー|配信|メンバー|みんな|皆|先輩|後輩|オーディション|事務所|デビュー|新人|オタク|推し|グッズ|ファン|切り抜き|卒業)))/gu,'にじさんじ')
    .replace(/にじさんじ[\s、]*(?:に?所属)[ 、]*/gu,'にじさんじ所属')
    .replace(/(?:町田|まちた|まちだ)[ 、・]*(?:ちま|チマ|千麻)(?!ちま|チマ)/gu,'町田ちま')
  const affiliation=/にじさんじ(?:プロジェクト)?所属/u.test(normalized)
  const pair=/(?:鏡隼人|加賀美|かがみはやと).{0,11}(?:兼持|剣持|けんもち)|(?:兼持|剣持|けんもち).{0,11}(?:鏡隼人|加賀美|かがみはやと)/u.test(normalized)
  let s=normalized
  if(affiliation||/(?:葛葉|くずは|クズは|クズハ|クロノワール|くろのわ)/u.test(s))
    s=s.replace(/(?:金苗|金江|加奈恵|カナエ)(?=さん|くん|君|です|と一緒|の配信)/gu,'かなえ')
  if(affiliation||pair)
    s=s.replace(/鏡隼人/gu,'加賀美ハヤト').replace(/(?:兼持|剣持)(?:徹也|冬夜|東弥|刀也)/gu,'剣持刀也')
  if(affiliation)s=s.replace(/星川原(?=です|だよ|さん|と申します)/gu,'星川サラ')
  return s
}
// Whole callouts only. A direction, a count or a map term inside a longer
// sentence can belong to ordinary conversation. Preserve questions and
// avoid supplying a player or an enemy where none was mentioned.
const playerCount=new Map(['一|1|ひとり','二|2|ふたり','三|3|さんにん','四|4|よにん','五|5|ごにん']
  .flatMap((words,i)=>words.split('|').map(w=>[w,'一两三四五'[i]])))
const locations={右:'右边',左:'左边',後ろ:'后面',裏:'后面',上:'上面',下:'下面',みっど:'中路',へぶん:'高台',ろんぐ:'长道',しょーと:'短道'}
function gameCall(text,book) {
  const key=bare(text), question=/[?？][!！。 ]*$/u.test(text)
  const row=book.exact.get(key)
  if (row && !question) return row.target
  if (question && /^(?:うると|すぱいく)(?:ある|あります|持ってる)$/u.test(key))
    return key.startsWith('うると')?'有大招吗？':'带包了吗？'
  if (question && /^あと(?:一人|1人|ひとり)$/u.test(key)) return '还剩一个吗？'
  if (question) return ''
  const place=key.replaceAll(' ','').match(/^([abc](?:さいと|ろんぐ|しょーと|めいん)?|[えびし]ーさいと|右|左|後ろ|裏|上|下|みっど|へぶん|ろんぐ|しょーと)(?:に|側に?)?(?:敵が?)?([一二三四五1-5]人|ひとり|ふたり|さんにん|よにん|ごにん)(?:いる|いるよ|います|いた|来てる|きてる)?$/u)
  if (place) {
    const point=place[1].replace(/^[えびし]ー/u,s=>({'えー':'a','びー':'b','しー':'c'})[s])
    const n=playerCount.get(place[2].replace(/人$/u,''))
    const loc=locations[point] || point[0].toUpperCase()+({'ろんぐ':'长道','しょーと':'短道','めいん':'大','さいと':'点','':'点'})[point.slice(1)]
    const verb=/(?:来てる|きてる)$/u.test(key)?'来了':key.endsWith('いた')?'刚才有':'有'
    return loc+verb+n+'个！'
  }
  const count=key.match(/^(?:敵を?)?([一二三四五1-5]人|ひとり|ふたり|さんにん|よにん|ごにん)(?:やった|倒した|落とした|抜いた|だうん取った)$/u)
  if (count) return (key.includes('だうん')?'击倒':'拿下')+playerCount.get(count[1].replace(/人$/u,''))+'个！'
  const move=key.match(/^([abc])(?:さいと)?(?:に|へ)?(行こう|いこう|行く|いく|寄って|来て|来てる|きてる|らっしゅ)$/u)
  if (move) {
    const site=move[1].toUpperCase()+'点'
    if (/てる$/u.test(key))return '来'+site+'了！'
    if (/らっしゅ$/u.test(key))return '冲'+site+'！'
    return (move[2]==='寄って'?'往'+site+'靠':move[2]==='来て'?'来'+site:'去'+site)+'！'
  }
  return ''
}

function gameReadings(raw) {
  return raw
    .replace(/(?:鈴鳴|鈴名|鈴菜|すずな|スズナ)[ 、・]*(?:つ[づず]り|ツ[ヅズ]リ|綴り?)/gu,'鈴鳴つづり')
    .replace(/(?:あそび|アソビ|遊び)[★☆ ・]*(?:まわりたい|回りたい|マワリタイ)(?=の(?:鈴鳴|つづり|めら|そぴあ|キョーコ|メンバー)|所属|[!！]?の?よしよし担当)/gu,'アソビまわり隊')
}

const agencies=['niji','holo','vspo']
function viewerSettings(value) {
  const list=(items,accept)=>Array.isArray(items)?[...new Set(items.filter(accept))].slice(0,128):[]
  const groups=list(value?.groups,id=>agencies.includes(id)),hosts=list(value?.hosts,usable)
  const related=list(value?.related,s=>usable(s)&&!hosts.includes(s))
  return {groups,hosts,related,context:value?.context===true}
}

// Built-in names plus the user's existing public roster cache. No network
// requests when opening the wizard, applying a profile or changing speaker.
function directory(folder) {
  const people=new Map()
  for(const group of agencies){
    const own=group==='holo'?[...packs.tsuzuri.terms,...packs.holo.terms]:packs[group].terms
    for(const [source,target,alias='',guard='',kind] of own)if(kind==='name')
      people.set(source,{group,source,target,alias,guard})
    for(const [source,target,en] of (readRoster(group,folder)?.terms||[]).filter(t=>t[4]==='name')){
      const prev=people.get(source)
      const alias=[prev?.alias,en,kana(en)].filter(Boolean).join('|')
      people.set(source,{group,source,target:prev?.target||target,alias,guard:prev?.guard||'',fromRoster:!prev})
    }
  }
  return people
}

function viewerTerms(viewer,people,game) {
  const {groups,hosts,related,context}=viewer
  const terms=[], selected=new Set([...hosts,...related])
  const included=new Set(groups)
  for (const name of selected) if (people.has(name)) included.add(people.get(name).group)
  for (const group of included) {
    for(const row of packs[group].terms)
      if(row[4]==='group' || (context && row[4]!=='name'))terms.push(row)
  }
  // Selecting just an agency loads its roster. A named shortlist narrows
  // that agency to the people chosen; other agencies stay independent.
  const narrowed=new Set(hosts.map(s=>people.get(s)?.group))
  for (const p of people.values()) if(groups.includes(p.group)&&!narrowed.has(p.group))selected.add(p.source)
  for (const name of selected){
    const p=people.get(name)
    terms.push([name,p?.target||name,p?.alias||'',context?p?.guard||'':'','name',p?.fromRoster])
  }
  if(included.has('holo'))terms.push(packs.tsuzuri.terms.find(t=>t[0]==='アソビ★まわり隊！'))
  if(context){
    terms.push(...packs.vtuber.terms)
    if(game)terms.push(...packs.tsuzuri.terms.filter(t=>t[4]!=='name'))
  }
  return terms
}

export class SceneBook {
  constructor(folder){
    this.id='live';this.folder=folder
    this.viewer=viewerSettings()
    this.items=[];this.revision=0;this.busy=false;this.message=''
    this.rebuild()
  }
  get quiet(){return this.id==='study'||this.id==='meeting'}
  get personalized(){return this.id==='vtuber'}
  get gaming(){return this.id==='tsuzuri'||(this.personalized&&this.viewer.context&&this.speaker?.source===packs.tsuzuri.host)}
  get defaultHost(){return this.personalized && this.viewer.hosts.length===1 ? this.viewer.hosts[0] : packs[this.id].host}
  get songDisabled(){return this.quiet||this.gaming}
  get meeting(){return this.id==='meeting'}
  get title(){return packs[this.id].title}
  get roster(){return packs[this.id].roster||this.id}
  get online(){return Object.hasOwn(directories,this.roster)}
  restore(saved,initial='live'){
    this.viewer=viewerSettings(saved?.viewer)
    this.id=sceneIds.includes(saved?.active)?saved.active:sceneIds.includes(initial)?initial:'live'
    this.items=[]
    if(Array.isArray(saved?.items))for(const row of saved.items.slice(0,sceneIds.length*128)){
      if(!sceneIds.includes(row?.pack))continue
      try{this.items.push({pack:row.pack,...normalizeRule([row.source,row.target,row.alias||'',row.guard||'',row.kind||'term'])})}catch{}
    }
    this.rebuild()
    this.revision++
  }
  data(){return {active:this.id,items:this.items,viewer:this.viewer}}
  catalog(){
    this.people=directory(this.folder)
    return {people:[...this.people.values()],connections:packs.vtuber.connections}
  }
  async refreshCatalog(groups,signal) {
    const ids=viewerSettings({groups}).groups
    if(!ids.length||this.busy)throw Error('请先选择要更新的社团。')
    this.busy=true
    this.message='正在读取所选社团的公开名单…'
    try{
      const results=await Promise.allSettled(ids.map(id=>updateRoster(id,signal,{folder:this.folder})))
      const ok=results.filter(r=>r.status==='fulfilled').length
      this.message=ok===ids.length?'已更新所选公开名单。':'已更新 '+ok+' 个社团，其余沿用本机名单。'
      return this.catalog()
    }finally{this.busy=false}
  }
  snapshot(){
    const names=this.rows.filter(r=>r.kind==='name').length
    const groups=this.rows.filter(r=>['unit','group'].includes(r.kind)).length
    const examples=this.gaming ? packs.tsuzuri.examples.map(ja=>({ja,zh:this.prepare(ja,null,false)?.direct})).filter(e=>e.zh) : undefined
    return {prefs:this.data(),speaker:this.speaker?.source||'',pinned:this.pinned,host:this.defaultHost||'',examples,rows:this.rows,title:this.title,description:packs[this.id].description,
      date:this.at?new Date(this.at).toLocaleDateString('zh-CN'):'',names,groups,online:this.online}
  }
  rebuild(keepSpeaker=false,requested){
    const prior=requested!==undefined ? requested : keepSpeaker && this.speaker?.source
    const pinned=this.pinned
    const data=readRoster(this.roster,this.folder)
    this.at=data?.at
    const rows=new Map()
    for(const [s,t,en,g,k] of data?.terms||[]){
      const alt=k==='name'?[en,kana(en)].filter(Boolean).join('|'):''
      rows.set(fold(s),{source:s,target:t,alias:alt,guard:g,kind:k})
    }
    const scoped=this.personalized ? viewerTerms(this.viewer,this.people??=directory(this.folder),
      this.viewer.context && (prior||this.defaultHost)===packs.tsuzuri.host) : packs[this.id].terms
    for(const [source,target,alias='',guard='',kind='term',fromRoster] of scoped){
      const old=rows.get(fold(source))
      rows.set(fold(source),{source,target:target===source&&old?.target?old.target:target,
        alias:[alias,old?.alias].filter(Boolean).join('|'),guard,kind,builtin:!fromRoster})
    }
    for(const row of this.items)if(row.pack===this.id) {
      const old=rows.get(fold(row.source))
      rows.set(fold(row.source),{...row,custom:true,alias:row.alias||old?.alias||'',
        guard:[row.guard,old?.guard].filter(Boolean).join('|'),extra:row.guard})
    }
    for (const row of rows.values()) {
      row.shortNames=this.personalized&&!this.viewer.context&&!row.custom?[]:shortNames(row)
      row.extra=row.extra||''
    }
    this.rows=[...rows.values()].sort((a,b)=>(!!b.custom-!!a.custom)||(!!b.builtin-!!a.builtin))
    this.speaker=this.rows.find(r=>r.kind==='name'&&r.source===this.defaultHost)||null
    this.pinned=!!this.speaker && !this.personalized
    if (prior){
      const row=this.rows.find(r=>r.kind==='name'&&r.source===prior)
      if (row) {this.speaker=row;this.pinned=pinned}
    }
    this.match=new Map();this.exact=new Map()
    const words=new Map()
    for(const row of this.rows) {
      if(row.kind==='hint')continue
      for(const [alias,weak] of [[row.source,false],...aliases(row.alias).map(x=>[x,false]),...[...aliases(row.guard),...row.shortNames].map(x=>[x,true])]){
        if(row.kind==='exact'){if(!this.exact.has(bare(alias)))this.exact.set(bare(alias),row);continue}
        const word=fold(alias)
        if(!word)continue
        const first=word[0],set=this.match.get(first)||[]
        const entry={row,word,weak:weak||word.length===1||(!row.custom&&!row.builtin&&word.length<=3)}
        const old=words.get(word)
        if(old){
          if(old.row===row || !old.weak) continue
          if(entry.weak){
            // Shared nicknames never default to whichever roster row came first.
            old.others ||= []
            if(!old.others.includes(row))old.others.push(row)
            continue
          }
          set.splice(set.indexOf(old),1)
        }
        words.set(word,entry)
        set.push(entry)
        this.match.set(first,set)
      }
    }
    for(const set of this.match.values())set.sort((a,b)=>b.word.length-a.word.length)
  }
  resetSpeaker(){
    if(this.personalized){this.rebuild();return}
    const host=this.defaultHost
    this.speaker=host && this.rows.find(r=>r.kind==='name'&&r.source===host)||null
    this.pinned=!!this.speaker
  }
  // Only a clean, final introduction can switch the current streamer.
  // A guest included for terminology or a quoted SC can never take focus.
  observe(text){
    if(!this.personalized || this.pinned || !this.viewer.hosts.length || text.length>96 ||
        !/(?:です|だよ|でございます|と申します)[。!！ …〜～ー]*$/u.test(text) ||
        /[「『"“]|(?:すぱちゃ|スパチャ|コメント|お便り|と言|って言|読み上げ|紹介します|ゲスト)/iu.test(text))return false
    const source=this.prepare(text,null,false)?.introduced
    if(!this.viewer.hosts.includes(source)||source===this.speaker?.source)return false
    this.rebuild(false,source)
    this.revision++
    return true
  }
  edit(cmd) {
    if(cmd.op==='focus'){
      const row=this.rows.find(r=>r.source===cmd.source && r.kind==='name')
      if(!row&&cmd.source)throw Error('请在名单中选择一位主播。')
      if(row){if(this.personalized)this.rebuild(false,row.source);else this.speaker=row;this.pinned=true}
      else this.resetSpeaker()
      this.message=row?'本场主播已设为'+row.target+'，停止翻译后恢复默认。':
        this.speaker?'已恢复默认主播'+this.speaker.target+'。':'本场恢复自动判断。'
      this.revision++
      return
    }
    const scoped=this.items.filter(r=>r.pack===this.id)
    const other=this.items.filter(r=>r.pack!==this.id)
    if(cmd.op==='choose'||cmd.op==='configure'){
      if(!sceneIds.includes(cmd.id))throw Error('未知场景。')
      if(cmd.op==='configure'){
        const prefs=viewerSettings(cmd.viewer)
        if(cmd.id==='vtuber'&&!prefs.groups.length&&!prefs.hosts.length)throw Error('请至少选择一个社团或一位主播。')
        this.viewer=prefs
      }
      this.id=cmd.id
      this.message='已切换到'+this.title+'。'
    }else if(cmd.op==='clear'||cmd.op==='remove'){
      this.items=other.concat(cmd.op==='remove'?scoped.filter(r=>r.source!==cmd.source):[])
      this.message='已恢复原有词表。'
    }else if(cmd.op==='import'||cmd.op==='set'){
      const current=new Map(scoped.map(r=>[fold(r.source),r]))
      const old=this.rows.find(r=>r.source===cmd.source)
      const list=cmd.op==='import'?parsePack(cmd.text):[normalizeRule([cmd.source,cmd.target,old?.custom?old.alias:'',cmd.guard??(old?.custom?old.extra:''),old?.kind||(cmd.guard&&!this.quiet?'name':'term')])]
      for(const row of list)current.set(fold(row.source),{...row,pack:this.id})
      if(current.size>128)throw Error('当前场景最多 128 条自定义词。')
      this.items=other.concat([...current.values()])
      this.message='已保存 '+list.length+' 条自定义词。'
    }else throw Error('未知操作。')
    this.rebuild(cmd.op!=='choose');this.revision++
  }
  async sync(signal){
    if(this.busy || !this.online)throw Error('请先选择社团。')
    const id=this.id
    this.busy=true;this.message='正在读取公开名单…'
    try{
      const data=await updateRoster(this.roster,signal,{folder:this.folder})
      if(id!==this.id)return
      this.rebuild(true);this.revision++
      this.message=data.partial?'官方名单已更新，部分中文名或组合名单暂不可用。':'已更新公开名单，下次打开仍可离线使用。'
    }finally{this.busy=false}
  }
  hint(text){
    if(this.id==='study'){
      const row=this.rows.find(r=>r.kind==='hint'&&text?.includes(r.source))
      if(row)return row.source+'    ·    '+row.target
      if(text && /(?:[一-龯]|ここ|そこ|あそこ|みんな)で(?!す|し[たょ]|も|は)/u.test(text))return 'で    ·    可表示动作发生的地点、手段或承接前文，结合后面的动词判断。'
    }
    return packs[this.id].description
  }
  prepare(text,personal,commit=true){
    const direct=this.exact.get(bare(text))
    if(direct && (!this.gaming || direct.custom || !/[?？]/u.test(text)))return {direct:direct.target,known:[]}
    if(/VT\s*\d/iu.test(text))return null
    const raw=text.normalize('NFKC')
    const names=this.id==='niji'||this.id==='live'||this.personalized?nijiReadings(raw):raw
    const original=this.gaming||this.personalized?gameReadings(names):names,src=fold(original)
    if(src.length!==original.length)return null
    if(this.gaming && raw.length<=85){
      // Never translate only part of an utterance. A failed clause sends
      // the entire original through the normal translation path.
      const parts=raw.split(/(?:[、,。!]+|(?<=\?)\s+)/u).map(s=>s.trim()).filter(Boolean)
      if(parts.length && parts.length<=5){
        const calls=parts.map(s=>gameCall(s,this))
        if(calls.every(Boolean))return {direct:calls.join(''),known:[]}
      }
    }
    let input='',i=0
    const targets=[],known=[],entities=[]
    const sc=/(?:すぱちゃ|すーぱーちゃっと|(?:^|\s)sc(?:[、\s]|$)|赤すぱ|投げ銭|お便り|こめんと読)/u.test(src)
    const quote=sc || /[「『]|(?:って|と)言(?:って|われ|った)/u.test(src)
    const inStream=/所属|らいばー|歌枠|配信|推し|こらぼ|切り抜き/u.test(src)
    let picked
    while(i<src.length&&targets.length<8) {
      const token=this.match.get(src[i])?.find(({word,row,weak,others})=>{
        if(!src.startsWith(word,i))return false
        const next=src.slice(i+word.length)
        const prev=src.slice(0,i)
        if(others){
          if(!this.speaker || (row!==this.speaker&&!others.includes(this.speaker)))return false
          row=this.speaker
        }
        if(row.source==='ライバー' && prev.endsWith('ど'))return false
        if(this.gaming && row.source==='鈴鳴つづり' && /^(?:つ[づず]り|綴り?|tsuzuri)$/u.test(word) &&
            (/(?:英語|名前|単語|ろーま字|すぺる|あるふぁべっと|文字|漢字|めーるあどれす)(?:の|の正しい)?$/u.test(prev) ||
             /^(?:を(?:書|教|確認|間違)|は(?:どう書|何文字|合って|正し|間違)|方|字|の(?:意味|書き方|間違い|確認))/u.test(next)))return false
        if(this.gaming && ((word==='うると' && /^(?:ら|れ|き|ころ)/u.test(next)) ||
            (word==='すもーく' && /^(?:さーもん|ちーず|べーこん)/u.test(next)) ||
            (word==='まりか' && nameEnding.test(next)) || (word==='あーまー' && next.startsWith('どこあ')) ||
            (word==='くらっち' && next.startsWith('ばっぐ'))))return false
        if(row.source==='にじさんじ' && /^(?:頃|ごろ|半|ぐらい|くらい|まで|あたり|に帰|に寝)/u.test(next))return false
        if(row.source==='町田ちま' && /^(?:町田|まちた|まちだ|ちま)$/u.test(word) &&
            (/^(?:駅|市|線|街道|商店街|に行|に住|に帰|の駅|から新宿|ちま)/u.test(next) ||
             (word==='ちま' && /(?:ちま|し|っ|や|い|ま|見|ちゃ)$/u.test(prev))))return false
        if((/^[a-z]/u.test(word)&&/[a-z0-9]/iu.test(src[i-1]||''))||(/[a-z]$/u.test(word)&&/^[a-z0-9]/iu.test(next)))return false
        if(this.id==='niji' && word==='くずは' && !/^(?:$|[、。！!？?]|と|が|さん|くん|君|です|の配信|の歌|の枠|の動画|先輩|様)/u.test(next))return false
        if(row.kind==='unit' && !unitWords.test(original.slice(Math.max(0,i-12),i+word.length+14)))return false
        if(weak){
          const start=!prev || /(?:[、。・ !?「『]|の|と|所属|でも|今日|えっと|やっぱり|すぱちゃ|こめんと|じゃあ|[ぁ-ん]から)$/u.test(prev)
          const address=start && (nameEnding.test(next)||honor.test(next))
          const familiar=personal?.familiar(row.source)||row===this.speaker
          const vocative=/^(?:[、!?]|[ 　]|大好き|おはよう|こんにちは|こんばんは|かわいい|可愛い|頑張|ありがとう|お疲れ)/u.test(next)
          const context=start && row.kind==='name' &&
            ((sc && vocative) || (row===this.speaker && (vocative || /^(?:は|も|が|の|です|だよ|[。]|$)/u.test(next))) ||
             (inStream && /^(?:が|の|と|に|も)/u.test(next)) || (selfSubject.test(next) && word.length>=2 && row.builtin))
          if(!address&&!context && !(familiar && /^(?:と話|が来|も来|と遊|の歌|を見)/u.test(next)))return false
        }
        picked=row
        return true
      })
      if(!token){input+=original[i++];continue}
      const {word}=token,row=picked
      if(['name','group','unit'].includes(row.kind))known.push(row.source)
      i+=word.length
      const rest=src.slice(i)
      const gameSelf=this.gaming && /^(?:が|は|も)(?:すぱいく|[abc]|先に|ここ|いく|行く|行き|持つ|やる|見る|うると|かばー|前に|後ろ|右|左|裏|今|今日|さっき|好き|使う|やりたい)/u.test(rest)
      const self=(!this.personalized||this.viewer.context) && row.kind==='name' && row===this.speaker && !quote && (gameSelf||selfSubject.test(rest)||/^は(?:歌|思|言|行|好き|昨日|明日|嬉|そう|初|これ|それ|まだ)/u.test(rest)) &&
        /^(?:(?:でも|あの|えっと|今日|じゃあ|やっぱり)[、 ]*)?$/u.test(src.slice(0,i-word.length))
      entities.push(row)
      targets.push(self?'我':row.target)
      input+='VT'+String(targets.length).padStart(2,'0')
    }
    if(!targets.length)return null
    input+=original.slice(i)
    if(!this.quiet && !this.personalized && commit && !quote && !this.pinned && entities.at(-1)?.kind==='name' &&
       /^(?:(?:みなさん|皆さん|どうも|こんにちは|こんばんは|はい|初めまして)[、 !。]*)*(?:VT01(?:所属|所属の|の)VT02|VT01)(?:です|だよ|でございます|と申します)[。! …]*$/u.test(input) &&
       (entities.length===1 || entities[0].kind==='group') && this.speaker!==entities.at(-1)){
      this.speaker=entities.at(-1)
      this.revision++
    }
    let directText
    if(this.gaming) {
      if(entities[0].kind==='name' && /^VT01(?:です|だよ|と申します)[。! …]*$/u.test(input))directText='我是'+targets[0]+'。'
      if(entities[0].source==='配達員のみんな' && /^VT01[、, ]*(?:こんにちは|こんばんは|おはよう)[!。 ]*$/u.test(input))
        directText=targets[0]+'，'+(input.includes('こんばんは')?'晚上好':input.includes('おはよう')?'早上好':'大家好')+'！'
      if (targets[0]==='我' && /^vt01[がは]すぱいくを?持つ[ねよ]?[。! ]*$/u.test(fold(input)))
        directText='我来带包。'
    }
    if(entities[0].kind==='group' && entities[1]?.kind==='name' &&
       /^(?:みなさん|皆さん|どうも|こんにちは|こんばんは|はい|初めまして)?[、 !。]*VT01(?:所属の?|の)VT02(?:です|だよ|でございます|と申します)[。! …]*$/u.test(input)) {
      const greeting=/こんばんは/u.test(input)?'晚上好，':/こんにちは|皆さん|みなさん|どうも/u.test(input)?'大家好，':/^初めまして/u.test(input)?'初次见面，':''
      directText=greeting+'我是'+targets[0]+'的'+targets[1]+'。'
    }
    if(entities[0].kind==='name' && /^VT01(?:さん|くん|ちゃん|様|先輩)?(?:、| )*(?:VT02|スパチャ|スーパーチャット|SC)(?:どうも|本当に)?ありがと(?:う|ー)?(?:ございます|ございました)?[。! ]*$/iu.test(input) &&
       (!entities[1]||entities[1].source==='スパチャ')) directText='谢谢'+targets[0]+'的'+(targets[1]||'醒目留言')+'！'
    if(entities[0].kind==='name' && /^VT01(?:さん|くん|ちゃん|様|先輩)?[、 ]*(?:今日も)?(?:かわいい|可愛い)[ねよ!。 ]*$/u.test(input))
      directText=targets[0]+(input.includes('今日も')?'今天也':'')+'好可爱！'
    if(entities[0].kind==='group' && entities[1]?.source==='ライバー' &&
       /^VT01の?VT02が(?:たくさん|いっぱい|沢山)い(?:ます|る)(?:ね|よ)?[。! ]*$/u.test(input))
      directText=targets[0]+'有很多'+targets[1]+'。'
    if(entities[0].kind==='group' && /^VT01の(?:皆さん|みなさん|みんな)[。! ]*$/u.test(input))
      directText=targets[0]+'的各位'
    if(entities[0].kind==='group' && /^VT01の(?:皆さん|みなさん|みんな)[、 ]*こんにちは[。! ]*$/u.test(input))
      directText=targets[0]+'的各位，大家好！'
    if(input.startsWith('VT01')&&terminal.test(input.slice(4)))return {direct:targets[0]+input.slice(4),known}
    if(this.id==='niji'&&/^VT01所属の[。…]*$/u.test(input)&&known[0]==='にじさんじ')return {direct:'来自'+targets[0]+'…',known}
    if(known.length===2 && /^VT01(?:さん|くん|ちゃん)?とVT02(?:さん|くん|ちゃん)?です[。!！]*$/u.test(input))
      return {direct:'是'+targets[0]+'和'+targets[1]+'。',known}
    if(this.meeting && /^VT01のVT02を確認したい(?:です|と思います)?[。]*$/u.test(input))
      return {direct:'想确认一下'+targets[0]+'的'+targets[1]+'。',known}
    const introduced=this.personalized && !quote && entities.at(-1)?.kind==='name' &&
      entities.slice(0,-1).every(row=>row.kind==='group') &&
      /^(?:(?:皆さん|みなさん|どうも|こんにちは|こんばんは|はい|初めまして|おはようございます|私は|私が)[、, !。]*)*(?:VT0[12](?:所属の?|の)[ 、,]*){0,2}(?:よしよし担当の)?VT0[123](?:です|だよ|でございます|と申します)[。! …〜~ー]*$/u.test(input)
      ? entities.at(-1).source : undefined
    return {input,known,direct:directText,introduced,fill(value){
      // No user-provided target string is sent to a model. Handle spacing
      // inserted by translation models, including full-width ASCII.
      const result=value.replace(/[ＶｖＴｔ０-９]/gu,c=>c.normalize('NFKC'))
        .replace(/V[\s._-]*T[\s._-]*(?:[0o]\s*)*([1-9])(?![0-9])/giu,(_,n)=>targets[+n-1]||'')
      let out=result.replace(/VT\s*0\d/giu,'').replace(/([一-龯]) +(?=[一-龯])/gu,'$1')
      if(known.includes('にじさんじ'))out=out.replace(/彩虹社(?:所属的|旗下的)/gu,'彩虹社的').replace(/彩虹社的(?:大家们|所有人们)/gu,'彩虹社的各位')
      if(targets[0]==='我')out=out.replace(/^我(?:酱|桑|小姐|先生)/u,'我')
      return out

    }}
  }
}
