// Inject final speech text into a loopback-only desktop instance. No
// external ASR, game media, real viewers, captured audio or model keys.
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {setTimeout as pause} from 'node:timers/promises'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
const local=file=>import(pathToFileURL(resolve(process.env.JP_APP_ROOT||'.',file)))
const {SceneBook}=await local('desktop/scenes.js')
const {Recognition}=await local('recognition.js')
const {mount}=await local('index.js')
const t='鈴鳴つづり', n='町田ちま', guest='常闇トワ'
const prefs={groups:['niji','holo'],hosts:[t,n],related:[guest,'戌亥とこ'],context:true}
const book=new SceneBook(null)
book.edit({op:'choose',id:'tsuzuri'})
assert.equal(book.speaker.source,t)
assert.ok(book.songDisabled && !book.quiet && book.online)
const examples=book.snapshot().examples
assert.equal(examples.length,8)
for(const [input,expected] of [
  ['すずなつづりです。','我是铃鸣缀。'],['アソビまわり隊の鈴菜つずりです。','我是玩乐队的铃鸣缀。'],
  ['つづりちゃん今日も可愛い！','铃鸣缀今天也好可爱！'],['Ｂサイトに２人いる！','B点有两个！'],
  ['Aに三人来てる！','A点来了三个！'],['ヘブンひとり','高台有一个！'],['ミッド一人、あと1人','中路有一个！还剩一个！'],
  ['一人やった','拿下一个！'],['アーマー割った！','破甲了！'],['ウルトない！','没大招。'],
  ['ウルトある？','有大招吗？'],['あと一人？','还剩一个吗？'],['ヴァロラント','无畏契约'],
  ['モンハンワイルズ','怪物猎人荒野'],['時オカ','时之笛'],['マリカ','马力欧卡丁车']
])assert.equal(book.prepare(input)?.direct,expected,input)
for(const value of ['英語のつづりはどう書くの？','名前の綴りを教えて','公園で遊び回りたい','スモークサーモンを食べたい',
  'ウルトラマン','クラッチバッグ','落ち着いて本のカバーをかける','裏面を見て','夏は一人で行こう','ナイスな選択だね'])
  assert.equal(book.prepare(value),null,value)
assert.ok(!book.prepare('右に二人、でもまだ分からない')?.direct)
assert.equal(book.prepare('つづりが今から行く。').fill('VT01这就过去。'),'我这就过去。')
assert.equal(book.prepare('スパチャ、つづりが行く。').fill('VT01，VT02去。'),'醒目留言，铃鸣缀去。')
assert.equal(book.prepare('トワ先輩とそぴあちゃんです。').fill('VT01和VT02'),'常暗永远和宙科そぴあ')
book.edit({op:'set',source:'ナイス',target:'漂亮啊！'})
assert.equal(book.prepare('ナイス！').direct,'漂亮啊！')
book.edit({op:'choose',id:'niji'})
assert.equal(book.prepare('ナイス！'),null)
console.log('Game callouts, counts, negation, address forms, self-reference, chat and custom terms PASS')

const catalog=book.catalog()
assert.ok(catalog.connections.some(c=>c.includes(t)&&c.includes(guest)))
assert.ok(catalog.people.some(p=>p.source==='花芽すみれ'))
book.edit({op:'configure',id:'vtuber',viewer:{...prefs,context:false}})
assert.ok(book.observe('鈴鳴つづりです。'))
assert.ok(!book.gaming && !book.songDisabled)
assert.equal(book.prepare('右に二人！'),null)
assert.equal(book.prepare('すずなつづり').direct,'铃鸣缀')
assert.equal(book.prepare('スパチャ'),null)
assert.equal(book.prepare('葛葉'),null)
assert.equal(book.prepare(guest).direct,'常暗永远')
assert.throws(()=>book.edit({op:'configure',id:'vtuber',viewer:{groups:['nosuch'],hosts:['<invalid>']}}))
book.edit({op:'configure',id:'vtuber',viewer:{hosts:['テスト放送局'],groups:[]}})
assert.equal(book.speaker.source,'テスト放送局')
book.edit({op:'configure',id:'vtuber',viewer:prefs})
assert.equal(book.speaker,null)
assert.ok(book.observe('にじさんじ所属のまちたちまです。'))
for(const quoted of ['鈴鳴つづりさんとコラボします','「鈴鳴つづりです」','鈴鳴つづりですって言ってた','スパチャ、鈴鳴つづりです','常闇トワです。','戌亥とこです。']){
  assert.ok(!book.observe(quoted))
  assert.equal(book.speaker.source,n)
}
const restored=new SceneBook(null)
assert.ok(book.observe('みなさん、こんにちは！ホロライブ所属、アソビまわり隊の鈴鳴つづりです！'))
assert.ok(book.gaming)
assert.ok(!book.observe('鈴鳴つづりの町田ちまです。'))
assert.ok(!book.observe('町田ちまさんです。'))
assert.ok(book.observe('にじさんじ所属の町田ちまです〜'))
assert.equal(book.speaker.source,n)
restored.restore(JSON.parse(JSON.stringify(book.data())))
assert.deepEqual(restored.viewer,prefs)
assert.equal(restored.speaker,null)
assert.ok(!restored.gaming)
console.log('Opt-in, shortlist, name-only, related guest isolation, manual additions and restore PASS')

let decoder,handler,stop,view,apply
const original=Recognition.prototype.start
Recognition.prototype.start=function(){decoder=this;this.phase='ready'}
const server=createServer((req,res)=>handler(req,res))
server.listen(0,'127.0.0.1')
await once(server,'listening')
const base='http://127.0.0.1:'+server.address().port
const api=base+'/api/jp-live-translate'
const calls=[]
const cloud={enabled:true,version:1,async translate(text,signal,domain){
  calls.push(domain)
  return '模拟译文。'
}}
mount({cloud,scenes:restored,localInstalled:true,trusted:()=>true,
 connect(get,accept,change){view=get;apply=change},
 webServer:{getOrigin:()=>base,register(spec){handler=spec.handler;return ()=>{}}},
 effect(fn){stop=fn()}
},true)
const post=async(path,body,status=200)=>{
 const r=await fetch(api+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
 assert.equal(r.status,status)
 await r.body.cancel()
}
try {
 const sessionId='scene_callout_test_session'
 await post('/settings',{engine:'cloud',translate:true,captionMode:'final'})
 await post('/lyrics/settings',{lines:2,showSource:true})
 await post('/capture/register',{sessionId,songMode:'netease-cover'})
 let id=0
 const say=async(text,type='segment')=>{
   decoder.onResult({text,type,id:++id,seconds:1.1,event:'<|Speech|>'})
   await pause(5)
 }
 await say('鈴鳴つづりです。','draft')
 assert.equal(restored.speaker,null)
 await say('アソビまわり隊の鈴鳴つづりです。')
 assert.equal(view().song.mode,'off')
 await post('/song',{sessionId,action:'mode',mode:'netease'},400)
 for(const row of examples){
    await say(row.ja)
    const latest=(await (await fetch(api+'/lyrics/live')).json()).latest
    assert.equal(latest.primary,row.zh,row.ja)
    assert.equal(latest.secondary,row.ja)
 }
 assert.deepEqual(calls,[])
 await say('これは今日の対戦です。')
 assert.equal(calls.at(-1),'tsuzuri')
 await say('にじさんじ所属の町田ちまです。')
 assert.equal(view().song.mode,'netease-cover')
 restored.edit({op:'focus',source:t});apply()
 await say('にじさんじ所属の町田ちまです。')
 assert.equal(restored.speaker.source,t)
 assert.equal(view().song.mode,'off')
 restored.edit({op:'focus',source:''});apply()
 assert.equal(view().song.mode,'netease-cover')
 await say('鈴鳴つづりです。')
 assert.ok(restored.gaming)
 await post('/capture/stop',{sessionId})
 assert.ok(!restored.gaming && !restored.speaker)
 console.log('Final introductions, game BGM isolation, bilingual overlay, no model call for examples, manual priority and recovery PASS')
} finally {
 stop();server.closeAllConnections();server.close()
 Recognition.prototype.start=original
}
