// One opt-in, bounded profile for the Windows user. Only the desktop's
// private pipe can configure or export it. Never serialize it in /state.
const LIMIT=96
const endings=[
  ['だよね','对吧'],['ですよね','对吧'],['だよな','是吧'],['でしょう','吧'],
  ['でしょ','吧'],['じゃん','嘛'],['なのだ','啦'],['だぞ','哦'],['だぜ','哦'],
  ['ですわ','呀'],['だわ','呀'],['かもね','吧'],['だにぇ','呢'],['にゃ','喵'],
]
const normalize=value=>String(value||'').normalize('NFKC').replace(/[\s。!！、，,.…〜~]+$/gu,'').trim()
const safe=/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}々ー？！、。!?…，,～〜~ ]+$/u
const sensitive=/メール|アドレス|パスワード|カード|住所|電話|暗証|本名|番号|口座|コード|個人情報|生年月日/
const count=x=>Number.isSafeInteger(x)?Math.max(0,Math.min(x,999999)):0
const cleanPair=(s,t)=>typeof s==='string' && typeof t==='string' && s.length>0 && t.length>0 &&
  s.length<=32 && t.length<=48 && safe.test(s) && !sensitive.test(s) &&
  /^[\p{Letter}\p{Number} ー・？！，。、…！？,.!?~～]+$/u.test(t)
// A guessed question mark does not make a one-kana fragment a phrase.
const singleSound=s=>s.replace(/[^\p{Letter}\p{Number}]|[ーっッ]/gu,'').length<2
const blocked=row=>!row.manual && !row.tone && singleSound(row.source)
const shortPair=(s,t)=>!singleSound(s) && cleanPair(s,t) && s.length>=2 && s.length<=12 && t.length<=18 &&
  /[ぁ-んァ-ヶ]/u.test(s) && /[一-龯]/u.test(t) && !/[ぁ-んァ-ヶ]/u.test(t) &&
  !/[、，。!！]/.test(s) && !/^(はい|うん|ええ|そう|いい|いや|ああ|ほんと|ありがとう|またね|です|大丈夫|これ|それ|なに|えっと)$/.test(s)
const ready=row=>!!row && !blocked(row) && (row.manual || (row.count>=3 && row.votes>=2))
const keyOf=(source,tone=false)=>(tone?'t':'p')+source

export class PersonalStyle {
  constructor(){
    this.revision=this.generation=0
    this.session=''
    this.counted=false
    this.names=new Map()
    this.rows=new Map()
    this.pending=new Map()
    this.enabled=false
    this.sessions=this.uses=0
  }

  restore(saved) {
    this.names.clear()
    for(const row of (Array.isArray(saved?.names)?saved.names:[]).slice(0,64)){
      if (typeof row?.name==='string' && row.name.length<=46) this.names.set(row.name,count(row.count))
    }
    this.rows.clear()
    this.pending.clear()
    this.counted=false
    this.enabled=saved?.enabled===true
    this.sessions=count(saved?.sessions)
    this.uses=count(saved?.uses)
    for(const row of (Array.isArray(saved?.rows)?saved.rows:[]).slice(0,LIMIT)) {
      if (!row || !cleanPair(row.source,row.target)) continue
      const tone=row.tone===true, manual=row.manual===true
      if (tone && !endings.some(([s,t])=>s===row.source && t===row.target)) continue
      const item={source:row.source,target:row.target,tone,manual:manual&&!tone,
        count:count(row.count),votes:Math.min(8,count(row.votes))}
      this.rows.set(keyOf(row.source,tone),item)
    }
    this.generation++
    this.revision++
  }

  snapshot() {
    return {enabled:this.enabled,sessions:this.sessions,uses:this.uses,
      ...(this.names.size?{names:[...this.names].map(([name,count])=>({name,count}))}:{}),
      rows:[...this.rows.values()].map(row=>({...row,ready:ready(row),blocked:blocked(row)}))}
  }

  familiar(name){return this.enabled && this.session && (this.names.get(name)||0)>=3}
  noteNames(list,generation){
    if(!this.enabled || !this.session || !list?.length || generation!==this.generation)return
    for(const name of new Set(list)){
      this.names.set(name,count((this.names.get(name)||0)+1))
      if(this.names.size>64)this.names.delete(this.names.keys().next().value)
    }
    this.revision++
  }

  begin(id) {
    if (this.session===id) return
    this.session=id
    this.generation++
    this.counted=!!(this.enabled && id)
    if (this.counted) {this.sessions=count(this.sessions+1);this.revision++}
  }

  edit(cmd) {
    if(cmd.op==='enabled' && typeof cmd.value==='boolean') {
      if(!this.counted && cmd.value && this.session) {
        this.sessions=count(this.sessions+1)
        this.counted=true
      }
      this.enabled=cmd.value
      this.pending.clear()
    } else if (cmd.op==='clear') {
      this.restore(null)
      return
    } else if (cmd.op==='forget') {
      const s=normalize(cmd.source)
      this.rows.delete(keyOf(s,cmd.tone===true))
      this.pending.delete(s)
    } else if (cmd.op==='set') {
      if (!this.enabled) throw Error('请先开启个人学习。')
      const source=normalize(cmd.source)
      const target=String(cmd.target||'').trim()
      if (!cleanPair(source,target)) throw Error('请填写日文短语和中文译法，不要包含网址、账号或特殊符号。')
      const key=keyOf(source)
      const row=this.rows.get(key)
      if (!row && !this.makeRoom()) throw Error('已保存 96 条固定译法，请先删除不需要的条目。')
      this.rows.set(key,{source,target,count:row?.count||0,manual:true,tone:false,votes:0})
      this.pending.delete(source)
    } else throw Error('无效的个人学习设置。')
    // Invalidate unfinished jobs and cached translations before any edit.
    this.generation++
    this.revision++
  }

  makeRoom() {
    if (this.rows.size<LIMIT) return true
    let weakest
    for (const [key,row] of this.rows) {
      if (!row.manual && (!weakest || row.count<weakest.count)) weakest={key,count:row.count}
    }
    if (!weakest) return false
    this.rows.delete(weakest.key)
    return true
  }

  plan(source) {
    if(!this.enabled || !this.session) return null
    const s=normalize(source)
    const row=this.rows.get(keyOf(s))
    const ending=endings.find(([suffix])=>s.endsWith(suffix))
    const tone=ending && this.rows.get(keyOf(ending[0],true))
    return {generation:this.generation,source:s,ending,exact:ready(row)?row.target:'',
      tone:ready(tone)?tone.target:'', manual:row?.manual===true}
  }

  finish(plan,translation) {
    if (!plan || !this.enabled || !this.session || plan.generation!==this.generation) return translation
    const {source,ending,tone,exact}=plan
    if (ending) {
      const [suffix,target]=ending, key=keyOf(suffix,true)
      const row=this.rows.get(key)
      if (row) {row.count=count(row.count+1);row.votes=Math.min(8,row.votes+1)}
      else if(this.makeRoom()) this.rows.set(key,{source:suffix,target,count:1,votes:1,tone:true,manual:false})
      this.revision++
    }
    const key=keyOf(source)
    const row=this.rows.get(key)
    const target=String(translation||'').trim()
    if (exact) {
      if (row) row.count=count(row.count+1)
      this.uses=count(this.uses+1)
      this.revision++
      return exact
    }
    if (!ending && shortPair(source,target)) {
      if (row) {
        if (row.target===target) row.votes=Math.min(8,row.votes+1)
        else if (--row.votes<=0) {row.target=target;row.votes=1}
        row.count=count(row.count+1)
        this.revision++
      } else if (this.pending.get(source)===target && this.makeRoom()) {
        this.pending.delete(source)
        this.rows.set(key,{source,target,count:2,votes:2,manual:false,tone:false})
        this.revision++
      } else {
        // First sightings never leave memory.
        this.pending.set(source,target)
        if (this.pending.size>100) this.pending.delete(this.pending.keys().next().value)
      }
    }
    if (tone && !/[?？]/.test(target) && /[一-龯]/.test(target) && target.length<=64) {
      const stem=target.replace(/[。！!…,.，]+$/u,'')
      if (stem && /[一-龯]$/u.test(stem) && !/[啊呀嘛啦吧呢哟喵哦噢耶呐吗么哈哇的了诶哎]$/u.test(stem)) {
        this.uses=count(this.uses+1);this.revision++
        return stem+(['对吧','是吧'].includes(tone)?'，':'')+tone+target.slice(stem.length)
      }
    }
    return translation
  }
}
