import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {setTimeout as pause} from 'node:timers/promises'
import {SpeechContext} from '../speech-context.js'
import {Recognition} from '../recognition.js'
import {PersonalStyle} from '../personal.js'
import {mount} from '../index.js'

const c=new SpeechContext()
const at=(text,endedAt,args={})=>c.accept(text,{endedAt,local:true,...args})
for (const s of ['て？','と？','て。','と','で','で。','で？','で！','で、','でぇー…','で、で。','で?']) {
  c.reset()
  assert.equal(at(s,100),null)
  assert.equal(c.audio(0,2200),null)
  assert.equal(at('明日また話します。',3900).source,'明日また話します。')
}
for (const s of ['学校で勉強します。','なんで？','それで？','でしょ？','できるかな？','電話で話した。','でかい！','です。','でぇす。','本当やで。','でも','一人で','「で」って何？','どうしたの？','待って。','みんなで遊ぼう。']) {
  c.reset()
  assert.deepEqual(at(s,300),{source:s,contextual:false})
}
c.reset()
at('学校。',120)
assert.equal(at('で？',600),null)
assert.equal(c.audio(0,1490),null)
assert.deepEqual(at('待ち合わせよう。',1900),{source:'学校で待ち合わせよう。',contextual:true})
at('駅。',2100)
assert.equal(at('で？',2500),null)
assert.equal(at('待ち合わせしよう。',4000,{local:false}).source,'待ち合わせしよう。')
at('昨日は映画を見ました。',4500)
at('で？',5600)
assert.equal(c.audio(0,1100),null)
assert.equal(c.audio(.025,120),null)
assert.equal(c.audio(0,2000),null)
assert.equal(at('次は本の話です。',9900,{startedAt:5880}).source,'で、次は本の話です。')
at('で？',10500)
assert.equal(c.audio(0,2299),null)
assert.deepEqual(c.audio(0,1),{source:'で？',translation:'然后呢？'})
assert.equal(c.audio(0,8000),null)
assert.equal(at('で？これを押すと。',11800).source,'で、これを押すと。')
assert.equal(at('昨日は話しました。で？',12300).source,'昨日は話しました。')
assert.equal(at('で？',12500,{type:'draft'}),null)
assert.equal(at('次は',13000,{type:'draft'}).source,'で、次は')
assert.equal(at('次はゲームです。',14000).source,'で、次はゲームです。')
at('で。',14100)
assert.equal(at('どうしたの？',15000).source,'どうしたの？')
at('で？',16200)
assert.equal(c.audio(0,2000),null)
c.reset()
assert.equal(at('で、どうしたの？',17100).source,'で、どうしたの？')
assert.equal(at('大丈夫です。で？次はどうする？',18300).source,'大丈夫です。で、次はどうする？')
console.log('Isolated particle, adjacent clauses, explicit follow-up, interruption, long final and genuine questions PASS')

// Inject recognizer results in this test process only. The real desktop
// pipeline performs grouping, caching, learning, translation and display.
let decoder,handler,stop,input,view
const original=Recognition.prototype.start
Recognition.prototype.start=function(){decoder=this;this.phase='ready'}
const server=createServer((req,res)=>handler(req,res))
server.listen(0,'127.0.0.1')
await once(server,'listening')
const base='http://127.0.0.1:'+server.address().port
const requests=[]
const personal=new PersonalStyle()
personal.edit({op:'enabled',value:true})
const cloud={enabled:true,version:1,async translate(text){
  requests.push(text)
  return text==='どうしたの？'?'怎么了？':'模拟翻译。'
}}
mount({cloud,personal,localInstalled:true,trusted:()=>true,
 connect(get,accept){view=get;input=accept},
 webServer:{getOrigin:()=>base,register(spec){handler=spec.handler;return ()=>{}}},
 effect(fn){stop=fn()}
},true)
const post=async(path,body)=>{
 const result=await fetch(base+'/api/jp-live-translate'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
 assert.equal(result.status,200)
 await result.body.cancel()
}
try {
 const sessionId='particle_test_session'
 await post('/settings',{engine:'cloud',translate:true,captionMode:'live'})
 await post('/capture/register',{sessionId,songMode:'off'})
 let id=1
 const speak=async(text,type='segment')=>{
    decoder.onResult({text,type,id,seconds:.45,event:'<|Speech|>'})
    if(type==='segment')id++
    await pause(5)
 }
 await speak('昨日は映画を見ました。')
 const first=JSON.stringify(view().entries[0])
 await speak('と？')
 await speak('て？')
 await speak('で？','draft')
 await speak('で？')
 assert.equal(requests.length,1)
 assert.equal(view().entries.length,1)
 await speak('今日は本を読みます。')
 assert.equal(requests.at(-1),'で、今日は本を読みます。')
 const snapshot=await (await fetch(base+'/api/jp-live-translate/state')).json()
 assert.equal(snapshot.entries.length,2)
 assert.equal(JSON.stringify(snapshot.entries[0]),first)
 await speak('で？')
 input(sessionId,Buffer.alloc(2400*32))
 assert.equal(view().entries.at(-1).translation,'然后呢？')
 assert.equal(requests.length,2)
 await speak('学校。')
 await speak('で。')
 await speak('待ち合わせよう。')
 assert.equal(requests.at(-1),'待ち合わせよう。')
 await speak('で？')
 await post('/clear',{})
 await speak('どうしたの？')
 assert.equal(view().entries.at(-1).translation,'怎么了？')
 await speak('で。')
 decoder.onGap()
 await speak('昼ご飯にします。')
 assert.equal(requests.at(-1),'昼ご飯にします。')
 assert.ok(!requests.some(t=>/^で[。！？?.、]*$/u.test(t)))
 assert.deepEqual(personal.snapshot().rows,[])
 await post('/settings',{translate:false})
 await speak('で？')
 assert.equal(view().entries.at(-1).source,'で？')
 console.log('Desktop: no orphan request, no profile pollution, stable previous subtitle, private API input, source-only mode PASS')
} finally {
 stop();server.closeAllConnections();server.close()
 Recognition.prototype.start=original
}
