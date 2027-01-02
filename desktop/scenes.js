import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {directories,readRoster,updateRoster,activityAge,dailyPolicy,setDailyEnabled,refreshDaily} from './rosters.js'

// These are the immutable packs shipped with the application. Everything
// else in the scene chooser belongs to the user and can be removed again.
export const sceneIds=['live','niji','holo','vspo','study','meeting','vtuber']
const packs=Object.fromEntries(sceneIds.map(id=>[id,JSON.parse(readFileSync(new URL('../packs/'+id+'.json',import.meta.url),'utf8'))]))
export const customSceneLimit=24
const customTitleLength=40
const customDescriptionLength=160
const customIdPattern=/^custom-[a-z0-9]{6,24}$/
const cleanLine=(value,max)=>typeof value==='string'?value.replace(/[\r\n\t]+/g,' ').replace(/\s+/g,' ').trim().slice(0,max):''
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
function parseDocument(text) {
  if(typeof text!=='string'||text.length>131072)throw Error('词表大小不能超过 128 KB。')
  let data
  try {data=JSON.parse(text.replace(/^\uFEFF/u,''))}catch{throw Error('需要 UTF-8 编码的 JSON 词表。')}
  if(data?.format!=='jp-live-pack/1'||!Array.isArray(data.terms)||data.terms.length>128||!data.terms.length)
    throw Error('需要 jp-live-pack/1 格式的词表，每个场景最多 128 条自定义词。')
  return data
}
export function parsePack(text) {
  const data=parseDocument(text)
  return data.terms.map(row=>{
    if(!Array.isArray(row)||row.length<2||row.length>5)throw Error('词条格式不正确，未导入。')
    return normalizeRule(row)
  })
}
// A user-created scene uses the same portable jp-live-pack/1 document as a
// downloadable pack, with its own title and optional description. Nothing is
// written into the bundled packs directory; the scene lives in the user's
// saved preferences alongside their custom terms.
export function parseScenePack(text) {
  const data=parseDocument(text)
  const title=cleanLine(data.title,131072)
  if(!title||title.length>customTitleLength)throw Error('自定义场景需要 1–40 字的标题。')
  const description=cleanLine(data.description,131072)
  if(description.length>customDescriptionLength)throw Error('场景说明不能超过 160 字。')
  return {title,description:description||'用户自定义场景。',terms:data.terms.map(row=>{
    if(!Array.isArray(row)||row.length<2||row.length>5)throw Error('词条格式不正确，未导入。')
    return normalizeRule(row)
  })}
}
function normalizeCustomScene(raw) {
  if(!raw||typeof raw!=='object'||!customIdPattern.test(raw.id||''))return null
  const title=cleanLine(raw.title,131072)
  if(!title||title.length>customTitleLength||!Array.isArray(raw.terms)||raw.terms.length>128)return null
  try{
    const terms=raw.terms.map(row=>{
      if(Array.isArray(row))return normalizeRule(row)
      if(!row||typeof row!=='object')throw Error('bad')
      return normalizeRule([row.source,row.target,row.alias||'',row.guard||'',row.kind||'term'])
    })
    return {id:raw.id,title,description:cleanLine(raw.description,customDescriptionLength)||'用户自定义场景。',terms}
  }catch{return null}
}
const vowels='aiueo'
const syllables={shi:'し',chi:'ち',tsu:'つ',fu:'ふ',ji:'じ',sha:'しゃ',shu:'しゅ',sho:'しょ',cha:'ちゃ',chu:'ちゅ',cho:'ちょ',ja:'じゃ',ju:'じゅ',jo:'じょ',ya:'や',yu:'ゆ',yo:'よ',wa:'わ',wo:'を'}
for(const [k,s] of Object.entries({'':'あいうえお',k:'かきくけこ',s:'さしすせそ',t:'たちつてと',n:'なにぬねの',h:'はひふへほ',m:'まみむめも',r:'らりるれろ',g:'がぎぐげご',z:'ざじずぜぞ',d:'だぢづでど',b:'ばびぶべぼ',p:'ぱぴぷぺぽ'})){
  for(let i=0;i<5;i++)syllables[k+vowels[i]]=s[i]
  if(k)for(const [a,y] of [['a','ゃ'],['u','ゅ'],['o','ょ']])syllables[k+'y'+a]=s[1]+y
}
// Conservative sound-alike neighbours for a locked speaker's guarded short
// name: voicing/handaku changes and vowel drift within the same mora row.
// Shared-vowel pairs across unrelated rows (e.g. ま/は) are deliberately not
// included, because those collide with far too many ordinary words.
const kanaNeighbours=new Map()
const linkKana=(a,b)=>{
  for(const [x,y] of [[a,b],[b,a]]){
    const set=kanaNeighbours.get(x)||new Set()
    set.add(y);kanaNeighbours.set(x,set)
  }
}
for(const row of ['あいうえお','かきくけこ','がぎぐげご','さしすせそ','ざじずぜぞ','たちつてと','だぢづでど','なにぬねの','はひふへほ','ばびぶべぼ','ぱぴぷぺぽ','まみむめも','やゆよ','らりるれろ','わをん'])
  for(let i=0;i<row.length;i++)for(let j=i+1;j<row.length;j++)linkKana(row[i],row[j])
for(const [a,b] of ['かが','きぎ','くぐ','けげ','こご','さざ','しじ','すず','せぜ','そぞ','ただ','ちぢ','つづ','てで','とど','はば','ひび','ふぶ','へべ','ほぼ','はぱ','ひぴ','ふぷ','へぺ','ほぽ','うゔ'])linkKana(a,b)
// Ordinary words that a one-mora drift could otherwise turn into a streamer's
// short name. Kept intentionally broad; it only applies to speculative near
// matches, never to an exact guarded alias.
const nearKanaWords=new Set(('あいま あきた あした あそび あなた あのね あぶない あんまり いいえ いえ いかが いけない いこう いそが いたい いただく いち いちばん いつ いつか いつも いま いまは いや いよいよ いらない いろいろ うえ うそ うた うたう うち うまい うみ うれしい えいご えがお ええ おいしい おおきい おかし おかしい おきる おく おくる おそい おちゃ おと おとな おなか おはよう おもう おもしろい おやすみ およぐ おりる かお かがい かがみ かがむ かかる かぎ かく かこ かす かぜ かぞく かたい かたち かなしい かならず かね かばん かみ から からだ かりる かわ かわいい かんがえる かんたん きいろ きく きこえる きず きた きのう きぼう きみ きもち きょう きる きれい くうき くさい くさ くすり くだもの くち くつ くに くび くま くも くらい くる くるま くろ けさ けしき けす けっこう けれど こえ こおり こく ここ こと ことば この こまかい こまる これ こんや さかな さがす さく さくら さけ ささやか さしみ さむい さようなら さがす さびしい さる さわぐ しかく しかた しごと しずか しぜん しつ しつもん しない しば しま しみ しめる しゃしん しゅみ しる しろ しんぱい すう すき すきま すぎる すくない すぐ すごい すし すず すずしい すてる すな すべる すむ する せいかつ せかい せき せなか せんせい そう そうだね そこ そと そば それ たいせつ たいへん たかい たから たけ ただ ただし たのしい たのむ たばこ たま たまご ためる だれ だんめん ちいさい ちか ちかい ちがう ちから ちず ちば ちゃ ちゅう ちゅうい ちょうど つかう つかれる つぎ つぐ つくる つける つま つめたい つよい つる であう でかける できる でぐち ですから でも でる とい という とうい とうや とうり とおい とき ときどき とけい ところ とし とだな とどく となり とぶ とまる ともだち とる どく どこ どちら とても どようび ない なおす なか なかなか ながい なぞ なつ なつかしい なに なにか なみ なみだ ならう ならぶ なる なれる にがい にがて にく にげる にじ にっき にています にほん にほんご にる にわ ぬるい ねこ ねだん ねむい ねる のこる のぞむ のど のどか のびる のぼる のみもの のむ はあ はい はがき はこ はし はしる はじめて はず はずかしい はた はたらく はち はっきり はな はなす はなみ はね はは はやい はやく はやて はら はる はれる はんたい ばあ ばか ばしょ ばんごはん ひ ひき ひぐれ ひこうき ひさしぶり ひじ ひだり ひどい ひま ひも ひゃく ひょう ひる ひるま ひるね ひろい ふう ふかい ふく ふくろ ふしぎ ふつう ふとい ふとる ふね ふゆ ふるい ふろ へいわ へた へや へる へん ほか ほし ほしい ほそい ほん ほんとう ほんやく まあ まいあさ まいにち まいばん まえ まがる まくら まける まご まさか まじめ まち まちがう まつ まつり まど まどぐち まなぶ まね まぶしい まま まもる まよう まわる みえる みかん みぎ みぎて みじかい みず みせ みせる みぞ みた みち みつ みっつ みて みと みどり みなさん みなと みなみ みみ みる みんな むかし むかう むく むし むしろ むずかしい むね むら むり めいわく めがね めずらしい めだつ めでたい めも もくてき もぐ もじ もつ もっと もどる もの もも もらう もる もん やおや やがて やきゅう やく やくそく やける やさい やさしい やすいい やすい やすみ やせる やつ やっと やね やはり やぶ やま やむ やめる やる やわらかい ゆうがた ゆうき ゆうびん ゆか ゆく ゆず ゆび ゆめ ゆるい ゆれる よあけ ようい ようき ようこそ よかった よく よこ よごす よし よてい よなか よのなか よぶ よむ より よる よわい らく らん りえき りかい りく りそう りと りに りま りゆう りょう りんご れい れきし れんしゅう ろく わから わかる わけ わすれる わたし わたり わらう わるい わかい わかす わく わける わざ わざわざ わが わら わん').split(' '))
for(const word of ['どうや','どうやって','とうや','とおや'])nearKanaWords.add(word)
const nearKanaStop=word=>nearKanaWords.has(word)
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
const selfSubject=/^(?:は(?:ね|さ|今日|今|もう|ちょっと|あの|やっぱ|[、。])|も(?:ね|さ|今日|今|そう|[、。])|的には|としては|って(?:さ|ね|よ|は|も)?(?!(?:何|なに|誰|だれ|どこ|いつ|どう|どんな|なんで|言|いう|こと|のみ|ばかり))|(?:です|だよ|だね|とか|まで|から))/u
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
    .replace(/(?:町田|まちた|まちだ|松田|まつた|まつだ)[ 、・]*(?:ちま|チマ|千麻)(?!ちま|チマ)/gu,'町田ちま')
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
// A locked Chima stream frequently hears the short self-reference "chima" as
// the ordinary surname "Matsuda". Correct only a leading self-reference with
// a clear topic/casual suffix, and leave questions and quotations untouched.
const matsudaLead=/^[\s　、。,.…!?！？]*(?:(?:あのう?|あのー|えっと|ええと|えーと|ねえ|まあ|そのう?|あー|えー)[、, ]*)?/u
function matsudaSelfReference(text,speaker){
  if(speaker?.source!=='町田ちま')return text
  const lead=text.match(matsudaLead)?.[0]||''
  const rest=text.slice(lead.length)
  const heard=rest.match(/^(?:松田|まつだ|まつた)(?=(?:的には|は|も|って))/u)
  if(!heard)return text
  const after=rest.slice(heard[0].length)
  if(after.startsWith('って')) {
    const tail=after.slice(2)
    if(/^[\s　]*(?:何|なに|誰|だれ|どこ|いつ|どう|どんな|なんで|なぜ|言|いう|いっ|聞|き|教|おし|呼|よ|読|思|おも|考|かんが|知|し|分|わ|の|名前|なまえ|こと|意味|感じ|人|ひと|曲|歌|番組|動画|会社|事務所|歌手|「|『|"|“)/u.test(tail))return text
  }
  return lead+'町田ちま'+after
}
const agencies=['niji','holo','vspo']
function viewerSettings(value) {
  const list=(items,accept)=>Array.isArray(items)?[...new Set(items.filter(accept))].slice(0,128):[]
  const groups=list(value?.groups,id=>agencies.includes(id)),hosts=list(value?.hosts,usable)
  const related=list(value?.related,s=>usable(s)&&!hosts.includes(s))
  const suggested=list(value?.suggested,s=>related.includes(s))
  const dismissed=list(value?.dismissed,s=>usable(s)&&!related.includes(s))
  return {groups,hosts,related,suggested,dismissed,context:value?.context===true}
}

// Built-in names plus the user's existing public roster cache. No network
// requests when opening the wizard, applying a profile or changing speaker.
function directory(folder) {
  const people=new Map()
  for(const group of agencies){
    const own=packs[group].terms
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

// An undated unit is weak evidence, even if it occurs in many older lists.
// Count a pair at most once per day. Prefer smaller, more recent appearances.
export function relationshipGraph(network=[],builtin=[],recent=[],now=Date.now()){
  const groups=[],seen=new Set(),peers=new Map()
  function add(raw,kind,day){
    if(!Array.isArray(raw)||raw.length>12)return
    const list=[...new Set(raw.filter(name=>typeof name==='string'&&name.length>0))]
    if(list.length<2)return
    const age=day?activityAge(day,now):0
    if(!Number.isFinite(age))return
    const id=JSON.stringify([...list].sort())
    if(seen.has(id)&&!day)return
    if(!seen.has(id)){seen.add(id);groups.push(list)}
    for(const name of list){
      let row=peers.get(name)
      if(!row){row=new Map();peers.set(name,row)}
      for(const other of list)if(other!==name){
        // An old Nornis cache is not evidence of a new appearance. Explicit
        // dated co-appearances still count for both of the former members.
        if(!day && ((name==='町田ちま'&&other==='戌亥とこ')||(name==='戌亥とこ'&&other==='町田ちま')))continue
        const e=row.get(other)||{base:0,days:new Map()}
        if(day){
          const weight=16*Math.pow(0.5,age/21)/Math.sqrt(list.length-1)
          e.days.set(day,Math.max(e.days.get(day)||0,weight))
        }else e.base=Math.min(5,e.base+(kind==='builtin'?3:1))
        row.set(other,e)
      }
    }
  }
  for(const list of builtin)add(list,'builtin')
  for(const list of network)add(list,'group')
  for(const record of recent)if(record?.day)add(record.members,'recent',record.day)
  const suggestions=Object.create(null),latest=Object.create(null)
  for(const [name,row] of peers){
    const ranked=[...row].map(([peer,e])=>({peer,score:[...e.days.values()].reduce((n,x)=>n+x,e.base),
      day:[...e.days.keys()].sort().at(-1)})).sort((a,b)=>b.score-a.score).slice(0,16)
    suggestions[name]=ranked.map(e=>e.peer)
    latest[name]=Object.fromEntries(ranked.filter(e=>e.day).map(e=>[e.peer,e.day]))
  }
  return {connections:groups,suggestions,latest}
}

function viewerTerms(viewer,people,locked='') {
  const {groups,hosts,related,context}=viewer
  const terms=[], selected=new Set([...hosts,...related])
  const explicitHosts=new Set(hosts)
  if(locked)explicitHosts.add(locked)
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
    // A host the user explicitly picked keeps their guarded short name even
    // when the broader proprietary-context switch is off. Other selected
    // people (including automatic relationship suggestions) still respect it.
    terms.push([name,p?.target||name,p?.alias||'',context||explicitHosts.has(name)?p?.guard||'':'','name',p?.fromRoster])
  }
  // General VOCALOID vocabulary is safe in every karaoke stream, so it stays
  // active in the personalized scene even while proprietary context is off.
  const sharedVocaloid=new Set(['VOCALOID','ボカロ','ボカロ曲','ボカロP'])
  for(const row of packs.vtuber.terms) if(context||sharedVocaloid.has(row[0]))terms.push(row)
  return terms
}

// Speculative kana correction is limited to a locked speaker at the very start
// of a self-reference. Returns {word,row} for the original spelling when one
// guarded alias differs by exactly one permitted sound shift.
function nearSpeakerPrefix(src,speaker){
  if(!speaker||speaker.kind!=='name')return null
  for(const alias of aliases(speaker.guard)){
    const word=fold(alias)
    if(word.length<2||word.length>14||!/^[ぁ-んー]+$/u.test(word))continue
    const heard=src.slice(0,word.length)
    if(heard.length!==word.length||heard===word||!/^[ぁ-んー]+$/u.test(heard)||nearKanaStop(heard))continue
    if(!/^(?:的には|って(?!(?:何|なに|誰|だれ|どこ|いつ|どう|どんな|なんで|言|いう|こと|のみ|ばかり))|は|も)/u.test(src.slice(word.length)))continue
    let diff=0
    for(let i=0;i<word.length;i++)if(word[i]!==heard[i]){
      diff++
      if(diff>1||!kanaNeighbours.get(word[i])?.has(heard[i]))break
    }
    if(diff===1)return {word:heard,row:speaker}
  }
  return null
}

export class SceneBook {
  constructor(folder){
    this.id='live';this.folder=folder
    this.viewer=viewerSettings()
    this.custom=[]
    this.items=[];this.revision=0;this.busy=false;this.message=''
    this.rebuild()
  }
  findScene(id){return packs[id]||this.custom.find(scene=>scene.id===id)}
  get pack(){return this.findScene(this.id)}
  get customScene(){return this.findScene(this.id)}
  get isCustom(){return this.custom.some(scene=>scene.id===this.id)}
  get quiet(){return this.id==='study'||this.id==='meeting'}
  get personalized(){return this.id==='vtuber'}
  get defaultHost(){return this.personalized && this.viewer.hosts.length===1 ? this.viewer.hosts[0] : (packs[this.id]?.host||'')}
  get songDisabled(){return this.quiet}
  get meeting(){return this.id==='meeting'}
  get title(){return this.pack?.title||this.id}
  get description(){return this.pack?.description||'用户自定义场景。'}
  get roster(){return packs[this.id]?.roster||this.id}
  get online(){return Object.hasOwn(directories,this.roster)}
  allIds(){return [...sceneIds,...this.custom.map(scene=>scene.id)]}
  titleOf(id){return this.findScene(id)?.title||id}
  allTitles(){return this.allIds().map(id=>this.titleOf(id))}
  customData(){
    return this.custom.map(scene=>({id:scene.id,title:scene.title,description:scene.description,
      terms:scene.terms.map(row=>({source:row.source,target:row.target,alias:row.alias,guard:row.guard,kind:row.kind}))}))
  }
  restore(saved,initial='live'){
    this.viewer=viewerSettings(saved?.viewer)
    this.custom=[]
    const reserved=new Set(sceneIds.map(id=>packs[id].title))
    if(Array.isArray(saved?.custom))for(const raw of saved.custom.slice(0,customSceneLimit*2)){
      const scene=normalizeCustomScene(raw)
      if(!scene||this.custom.length>=customSceneLimit||reserved.has(scene.title)||
        this.custom.some(item=>item.id===scene.id||item.title===scene.title))continue
      this.custom.push(scene)
    }
    const allowed=this.allIds()
    this.id=allowed.includes(saved?.active)?saved.active:allowed.includes(initial)?initial:'live'
    this.items=[]
    if(Array.isArray(saved?.items))for(const row of saved.items.slice(0,allowed.length*128)){
      if(!allowed.includes(row?.pack))continue
      try{this.items.push({pack:row.pack,...normalizeRule([row.source,row.target,row.alias||'',row.guard||'',row.kind||'term'])})}catch{}
    }
    this.rebuild()
    this.revision++
  }
  data(){return {active:this.id,items:this.items,viewer:this.viewer,custom:this.customData()}}
  catalog(){
    this.people=directory(this.folder)
    const network=[],recent=[]
    for(const group of agencies){
      const data=readRoster(group,this.folder)
      if(data?.network?.length)network.push(...data.network)
      if(data?.recent?.length)recent.push(...data.recent)
    }
    return {people:[...this.people.values()],...relationshipGraph(network,packs.vtuber.connections,recent)}
  }
  async refreshCatalog(groups,signal) {
    const ids=viewerSettings({groups}).groups
    if(!ids.length||this.busy)throw Error('请先选择要更新的社团。')
    this.busy=true
    this.message='正在读取所选社团的公开名单与联动关系…'
    try{
      const results=await Promise.allSettled(ids.map(id=>updateRoster(id,signal,{folder:this.folder})))
      const ok=results.filter(r=>r.status==='fulfilled').length
      const relations=results.filter(r=>r.status==='fulfilled'&&r.value?.networkUpdated).length
      const latest=results.find(r=>r.value?.recentUpdated)?.value.recent[0]?.day
      if(ok!==ids.length)this.message='已更新 '+ok+' 个社团，其余沿用本机名单。'
      else if(relations===ids.length)this.message='已更新所选公开名单和联动关系网。'
      else if(relations>0)this.message='已更新所选公开名单；'+relations+' 个社团的联动关系已同步。'
      else this.message='已更新所选公开名单；联动关系沿用本机缓存或内置组合。'
      if(latest)this.message+=' 最近同台记录至 '+latest+'。'
      this.revision++
      return this.catalog()
    }finally{this.busy=false}
  }
  snapshot(){
    const names=this.rows.filter(r=>r.kind==='name').length
    const groups=this.rows.filter(r=>['unit','group'].includes(r.kind)).length
    return {prefs:this.data(),speaker:this.speaker?.source||'',pinned:this.pinned,host:this.defaultHost||'',rows:this.rows,title:this.title,description:this.description,
      sceneIds:this.allIds(),sceneTitles:this.allTitles(),deletable:this.isCustom,
      daily:dailyPolicy(this.folder).enabled,latestDay:readRoster('niji',this.folder)?.recent?.[0]?.day||'',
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
    // Bundled packs and roster entries are compact tuples; user scenes are
    // stored as named rule objects in the preferences document.
    const scoped=this.personalized ? viewerTerms(this.viewer,this.people??=directory(this.folder),this.pinned?prior:'') :
      this.isCustom ? (this.pack?.terms||[]).map(r=>[r.source,r.target,r.alias,r.guard,r.kind]) :
      this.pack?.terms||[]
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
      if(row){
        if(this.personalized){this.pinned=true;this.rebuild(false,row.source)}
        else {this.speaker=row;this.pinned=true}
      }
      else this.resetSpeaker()
      this.message=row?'本场主播已设为'+row.target+'，停止翻译后恢复默认。':
        this.speaker?'已恢复默认主播'+this.speaker.target+'。':'本场恢复自动判断。'
      this.revision++
      return
    }
    if(cmd.op==='addScene'){
      if(this.custom.length>=customSceneLimit)throw Error('最多可添加 '+customSceneLimit+' 个自定义场景。')
      const document=parseScenePack(cmd.text)
      if(this.allTitles().includes(document.title))throw Error('已有同名场景，请修改词表标题。')
      let id
      do{id='custom-'+randomUUID().replaceAll('-','').slice(0,12)}while(this.allIds().includes(id))
      this.custom.push({id,title:document.title,description:document.description,terms:document.terms})
      this.id=id
      this.message='已添加并切换到自定义场景「'+document.title+'」。'
      this.rebuild();this.revision++
      return
    }
    if(cmd.op==='deleteScene'){
      const target=cmd.id||this.id
      const index=this.custom.findIndex(scene=>scene.id===target)
      if(index<0)throw Error(sceneIds.includes(target)?'基础场景不可删除。':'找不到这个自定义场景。')
      const [removed]=this.custom.splice(index,1)
      this.items=this.items.filter(row=>row.pack!==target)
      if(this.id===target){
        this.id='live';this.pinned=false
        this.message='已删除自定义场景「'+removed.title+'」，已切换到通用直播。'
      }else this.message='已删除自定义场景「'+removed.title+'」。'
      this.rebuild();this.revision++
      return
    }
    const scoped=this.items.filter(r=>r.pack===this.id)
    const other=this.items.filter(r=>r.pack!==this.id)
    if(cmd.op==='choose'||cmd.op==='configure'){
      if(!this.allIds().includes(cmd.id))throw Error('未知场景。')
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
  async toggleDaily(enabled){
    await setDailyEnabled(enabled,this.folder)
    this.revision++
    this.message=enabled?'已开启每日彩虹社联动更新。':'已关闭每日更新，保留本机名单和记录。'
  }
  async daily(signal,idle){
    if(this.busy||!dailyPolicy(this.folder).enabled)return
    this.busy=true
    try{
      const data=await refreshDaily(signal,{folder:this.folder})
      if(!data)return
      if(idle()&&(this.id==='niji'||this.personalized))this.rebuild(true)
      this.revision++
      this.message=data.recentUpdated?'彩虹社同台记录已更新至 '+data.recent[0].day+'。':'近期记录暂不可用，保留上次联动数据。'
      return true
    }finally{this.busy=false}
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
      if(data.recentUpdated)this.message=(data.refreshed?'已更新名单，':'保留原名单，')+'同台记录至 '+data.recent[0].day+'。'
      else if(this.roster==='niji')this.message+=' 近期同台记录沿用本机缓存。'
    }finally{this.busy=false}
  }
  hint(text){
    if(this.id==='study'){
      const row=this.rows.find(r=>r.kind==='hint'&&text?.includes(r.source))
      if(row)return row.source+'    ·    '+row.target
      if(text && /(?:[一-龯]|ここ|そこ|あそこ|みんな)で(?!す|し[たょ]|も|は)/u.test(text))return 'で    ·    可表示动作发生的地点、手段或承接前文，结合后面的动词判断。'
    }
    return this.description
  }
  prepare(text,personal,commit=true){
    const direct=this.exact.get(bare(text))
    if(direct)return {direct:direct.target,known:[]}
    if(/VT\s*\d/iu.test(text))return null
    const raw=text.normalize('NFKC')
    const corrected=matsudaSelfReference(raw,this.speaker)
    const names=this.id==='niji'||this.id==='live'||this.personalized?nijiReadings(corrected):corrected
    const original=names,src=fold(original)
    if(src.length!==original.length)return null
    let input='',i=0
    const targets=[],known=[],entities=[]
    const sc=/(?:すぱちゃ|すーぱーちゃっと|(?:^|\s)sc(?:[、\s]|$)|赤すぱ|投げ銭|お便り|こめんと読)/u.test(src)
    const quote=sc || /[「『]|(?:って|と)言(?:って|われ|った)/u.test(src)
    const inStream=/所属|らいばー|歌枠|配信|推し|こらぼ|切り抜き/u.test(src)
    let picked
    while(i<src.length&&targets.length<8) {
      let token=this.match.get(src[i])?.find(({word,row,weak,others})=>{
        if(!src.startsWith(word,i))return false
        const next=src.slice(i+word.length)
        const prev=src.slice(0,i)
        if(others){
          if(!this.speaker || (row!==this.speaker&&!others.includes(this.speaker)))return false
          row=this.speaker
        }
        if(row.source==='ライバー' && prev.endsWith('ど'))return false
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
            ((sc && vocative) || (row===this.speaker && (vocative || /^(?:は|も|が|の|に|を|って|と|で|から|まで|だって|じゃない|とか|です|だよ|的には|[。、！!？?]|$)/u.test(next))) ||
             (inStream && /^(?:が|の|と|に|も)/u.test(next)) || (selfSubject.test(next) && word.length>=2 && row.builtin))
          if(!address&&!context && !(familiar && /^(?:と話|が来|も来|と遊|の歌|を見)/u.test(next)))return false
        }
        picked=row
        return true
      })
      if(!token && i===0 && !targets.length && !quote && (!this.personalized || this.viewer.context)){
        const near=nearSpeakerPrefix(src,this.speaker)
        if(near){
          picked=near.row;i+=near.word.length
          known.push(near.row.source);entities.push(near.row);targets.push('我')
          input+='VT01'
          continue
        }
      }
      if(!token){input+=original[i++];continue}
      const {word}=token,row=picked
      if(['name','group','unit'].includes(row.kind))known.push(row.source)
      i+=word.length
      const rest=src.slice(i)
      const self=(!this.personalized||this.viewer.context) && row.kind==='name' && row===this.speaker && !quote && (selfSubject.test(rest)||/^は(?:歌|思|言|行|好き|昨日|明日|嬉|そう|初|これ|それ|まだ)/u.test(rest)) &&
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
    if(entities.length===1&&entities[0].source==='スパチャ'&&!this.quiet){
      // 読み here is an on-stream reading segment, not pronunciation.
      if(/^VT01(?:読みは?|は|を)?(?:あと|後)で(?:読む|読みます|やる|やります)(?:ね|よ)?[。！!]*$/u.test(input))
        directText='等会儿再读'+targets[0]+'。'
      else if(/^VT01読み(?:を)?(?:始めます|始める|します|する)(?:ね|よ)?[。！!]*$/u.test(input))
        directText='现在开始读'+targets[0]+'。'
      else input=input.replace(/VT01読み(?=[はをがもに、。]|$)/gu,'VT01を読むこと')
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
    // さん does not specify gender. Do not turn an ordinary stream address
    // into Mr/Ms. Titles actually present in the source are kept.
    const casualNames=entities.map((entity,i)=>!this.quiet&&entity.kind==='name'&&input.includes('VT0'+(i+1)+'さん'))
    return {input,known,direct:directText,introduced,fill(value){
      // No user-provided target string is sent to a model. Handle spacing
      // inserted by translation models, including full-width ASCII.
      const result=value.replace(/[ＶｖＴｔ０-９]/gu,c=>c.normalize('NFKC'))
        .replace(/V[\s._-]*T[\s._-]*(?:[0o]\s*)*([1-9])(?![0-9])(\s*(?:先生|女士|小姐|さん|桑))?/giu,
          (_,n,title)=>(targets[+n-1]||'')+(casualNames[+n-1]?'':title||''))
      let out=result.replace(/VT\s*0\d/giu,'').replace(/([一-龯]) +(?=[一-龯])/gu,'$1')
      if(known.includes('にじさんじ'))out=out.replace(/彩虹社(?:所属的|旗下的)/gu,'彩虹社的').replace(/彩虹社的(?:大家们|所有人们)/gu,'彩虹社的各位')
      if(targets[0]==='我')out=out.replace(/^我(?:酱|桑|小姐|先生)/u,'我')
      return out

    }}
  }
}
