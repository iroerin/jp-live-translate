import {readFileSync} from 'node:fs'
import {directories,readRoster,updateRoster} from './rosters.js'

export const sceneIds=['live','niji','holo','vspo','study','meeting']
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
export class SceneBook {
  constructor(folder){
    this.id='live';this.folder=folder
    this.items=[];this.revision=0;this.busy=false;this.message=''
    this.rebuild()
  }
  get quiet(){return this.id==='study'||this.id==='meeting'}
  get meeting(){return this.id==='meeting'}
  get title(){return packs[this.id].title}
  get online(){return Object.hasOwn(directories,this.id)}
  restore(saved,initial='live'){
    this.id=sceneIds.includes(saved?.active)?saved.active:sceneIds.includes(initial)?initial:'live'
    this.items=[]
    if(Array.isArray(saved?.items))for(const row of saved.items.slice(0,768)){
      if(!sceneIds.includes(row?.pack))continue
      try{this.items.push({pack:row.pack,...normalizeRule([row.source,row.target,row.alias||'',row.guard||'',row.kind||'term'])})}catch{}
    }
    this.rebuild()
    this.revision++
  }
  data(){return {active:this.id,items:this.items}}
  snapshot(){
    const names=this.rows.filter(r=>r.kind==='name').length
    const groups=this.rows.filter(r=>['unit','group'].includes(r.kind)).length
    return {prefs:this.data(),speaker:this.speaker?.source||'',rows:this.rows,title:this.title,description:packs[this.id].description,
      date:this.at?new Date(this.at).toLocaleDateString('zh-CN'):'',names,groups,online:this.online}
  }
  rebuild(keepSpeaker=false){
    const prior=keepSpeaker && this.speaker?.source
    const pinned=this.pinned
    const data=readRoster(this.id,this.folder)
    this.resetSpeaker()
    this.at=data?.at
    const rows=new Map()
    for(const [s,t,en,g,k] of data?.terms||[]){
      const alt=k==='name'?[en,kana(en)].filter(Boolean).join('|'):''
      rows.set(fold(s),{source:s,target:t,alias:alt,guard:g,kind:k})
    }
    for(const [source,target,alias='',guard='',kind='term'] of packs[this.id].terms){
      const old=rows.get(fold(source))
      rows.set(fold(source),{source,target:target===source&&old?.target?old.target:target,
        alias:[alias,old?.alias].filter(Boolean).join('|'),guard,kind,builtin:true})
    }
    for(const row of this.items)if(row.pack===this.id) {
      const old=rows.get(fold(row.source))
      rows.set(fold(row.source),{...row,custom:true,alias:row.alias||old?.alias||'',
        guard:[row.guard,old?.guard].filter(Boolean).join('|'),extra:row.guard})
    }
    for (const row of rows.values()) {
      row.shortNames=shortNames(row)
      row.extra=row.extra||''
    }
    this.rows=[...rows.values()].sort((a,b)=>(!!b.custom-!!a.custom)||(!!b.builtin-!!a.builtin))
    if (prior){
      this.speaker=this.rows.find(r=>r.kind==='name'&&r.source===prior)||null
      this.pinned=!!this.speaker&&pinned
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
    this.speaker=null
    this.pinned=false
  }
  edit(cmd) {
    if(cmd.op==='focus'){
      const row=this.rows.find(r=>r.source===cmd.source && r.kind==='name')
      if(!row&&cmd.source)throw Error('请在名单中选择一位主播。')
      this.speaker=row||null
      this.pinned=!!row
      this.message=row?'本场主播已设为'+row.target+'，停止翻译后恢复自动判断。':'本场恢复自动判断。'
      this.revision++
      return
    }
    const scoped=this.items.filter(r=>r.pack===this.id)
    const other=this.items.filter(r=>r.pack!==this.id)
    if(cmd.op==='choose'){
      if(!sceneIds.includes(cmd.id))throw Error('未知场景。')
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
      const data=await updateRoster(id,signal,{folder:this.folder})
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
    if(direct)return {direct:direct.target,known:[]}
    if(/VT\s*\d/iu.test(text))return null
    const raw=text.normalize('NFKC')
    const original=this.id==='niji'||this.id==='live'?nijiReadings(raw):raw,src=fold(original)
    if(src.length!==original.length)return null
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
      const self=row.kind==='name' && row===this.speaker && !quote && (selfSubject.test(rest)||/^は(?:歌|思|言|行|好き|昨日|明日|嬉|そう|初|これ|それ|まだ)/u.test(rest)) &&
        /^(?:(?:でも|あの|えっと|今日|じゃあ|やっぱり)[、 ]*)?$/u.test(src.slice(0,i-word.length))
      entities.push(row)
      targets.push(self?'我':row.target)
      input+='VT'+String(targets.length).padStart(2,'0')
    }
    if(!targets.length)return null
    input+=original.slice(i)
    if(!this.quiet && commit && !quote && !this.pinned && entities.at(-1)?.kind==='name' &&
       /^(?:(?:みなさん|皆さん|どうも|こんにちは|こんばんは|はい|初めまして)[、 !。]*)*(?:VT01(?:所属|所属の|の)VT02|VT01)(?:です|だよ|でございます|と申します)[。! …]*$/u.test(input) &&
       (entities.length===1 || entities[0].kind==='group') && this.speaker!==entities.at(-1)){
      this.speaker=entities.at(-1)
      this.revision++
    }
    let directText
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
    return {input,known,direct:directText,fill(value){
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
