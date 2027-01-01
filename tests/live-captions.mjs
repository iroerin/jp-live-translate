import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {setImmediate as tick} from 'node:timers/promises'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'

const load=file=>import(pathToFileURL(resolve(process.env.JP_APP_ROOT||'.',file)))
const {mount}=await load('index.js')
const {Recognition}=await load('recognition.js')
const {SakuraService}=await load('translator.js')
const originals=[Recognition.prototype.start,SakuraService.prototype.start,SakuraService.prototype.translate]
let decoder,handler,stop,view
const requests=[]
Recognition.prototype.start=function(){this.phase='ready';decoder=this}
SakuraService.prototype.start=async function(){this.phase='ready';this.device='cpu';return true}
// Deliberately finish cancelled calls too. A real server may be slow to abort.
SakuraService.prototype.translate=(text,{history,signal})=>new Promise((finish,fail)=>{
  requests.push({text,history,signal,finish,fail})
})
const server=createServer((req,res)=>handler(req,res))
server.listen(0,'127.0.0.1')
await once(server,'listening')
const base='http://127.0.0.1:'+server.address().port
mount({localInstalled:true,packs:()=>['hy'],trusted:()=>true,
  connect(get){view=get},
  webServer:{getOrigin:()=>base,register(spec){handler=spec.handler;return ()=>{}}},
  effect(fn){stop=fn()}
},true)
const request=async(path,body)=>{
  const res=await fetch(base+'/api/jp-live-translate'+path,body&&{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
  })
  assert.equal(res.status,200)
  return res.json()
}
const latest=async()=>(await request('/lyrics/live')).latest
let id=1
const say=async(text,type='draft')=>{
  decoder.onResult({text,type,id,seconds:1.4,event:'<|Speech|>'})
  if(type==='segment')id++
  await tick()
}
const finish=async translation=>{requests.at(-1).finish(translation);await tick()}
const pair=async(zh,ja,draft)=>{
  const line=await latest(),row=view().entries[0]
  assert.deepEqual([line.primary,line.secondary,line.draft],[zh,ja,draft])
  assert.deepEqual([row.translation,row.source,row.draft],[zh,ja,draft])
  if(view().settings.captionMode==='live'){
    const helper=(await request('/state')).liveCaption
    assert.deepEqual([helper.translation,helper.source,helper.draft],[zh,ja,draft])
  }
}
try{
  await request('/settings',{engine:'hy',translate:true,captionMode:'live'})
  await request('/capture/register',{sessionId:'test_cpu_live_caption',songMode:'off'})
  await say('今日は晴れ')
  assert.equal(requests.length,1,'CPU translates drafts before the sentence ends')
  assert.equal(await latest(),null)
  assert.deepEqual(view().entries,[])
  await say('今日は晴れで')
  await finish('今天晴天')
  await pair('今天晴天','今日は晴れ',true)
  assert.equal(requests.length,1,'short continuations wait')
  await say('今日は晴れで外に出ます')
  await pair('今天晴天','今日は晴れ',true)
  await say('今日は晴れで外に出ます。','segment')
  assert.equal(requests.at(-1).signal.aborted,false)
  await finish('今天晴天，要出门。')
  await pair('今天晴天，要出门。','今日は晴れで外に出ます。',false)
  assert.equal(requests.length,2,'in-flight draft reused')
  assert.equal(view().translation.history,1)

  await say('明日は雨です')
  assert.equal(requests.at(-1).history.length,1)
  await pair('今天晴天，要出门。','今日は晴れで外に出ます。',false)
  await finish('明天下雨。')
  await say('明日は雨です。','segment')
  await pair('明天下雨。','明日は雨です。',false)
  assert.equal(requests.length,3,'completed draft reused')
  assert.equal(view().translation.history,2)

  await say('これは赤い')
  await say('これは赤い自転車です')
  await say('これは赤い自転車ですけど今は')
  await finish('这是红色的')
  assert.equal(requests.length,5)
  assert.equal(requests.at(-1).text,'これは赤い自転車ですけど今は')
  await say('これは青い自転車です。','segment')
  assert.equal(requests.at(-1).signal.aborted,true)
  await finish('错误的旧结果')
  assert.notEqual((await latest()).primary,'错误的旧结果')
  assert.equal(requests.at(-1).text,'これは青い自転車です。')
  await finish('这是一辆蓝色的自行车。')
  await pair('这是一辆蓝色的自行车。','これは青い自転車です。',false)
  assert.equal((await request('/state')).entries.length,3)
  assert.equal(view().translation.pending,0)
  assert.equal(view().translation.skipped,0)

  await say('昨日の予定')
  await request('/settings',{contextLines:5})
  await finish('旧上下文')
  await finish('昨天的安排')
  await pair('昨天的安排','昨日の予定',true)
  await say('昨日の予定。','segment')
  await pair('昨天的安排','昨日の予定。',false)
  // Keep finals ahead of a newer draft during a short CPU stall.
  const burst=Array.from({length:7},(_,i)=>'今日は第'+(i+1)+'試合です。')
  const offset=requests.length
  for(const line of burst)await say(line,'segment')
  for(const text of ['これから','これから準備します','これから準備しますのでお待ちください'])await say(text)
  assert.equal(view().translation.pending,burst.length+1)
  for(const [i,text] of burst.entries()){
    assert.equal(requests.at(-1).text,text)
    await finish('今天是第'+(i+1)+'场比赛。')
  }
  assert.equal(requests.at(-1).text,'これから準備しますのでお待ちください')
  await finish('现在开始准备，请稍候。')
  await say('これから準備しますのでお待ちください。','segment')
  assert.equal(requests.length,offset+burst.length+1)
  assert.equal(view().translation.skipped,0)
  assert.equal(view().translation.pending,0)
  const previous=await latest(),before=requests.length
  await say('今日は遊びません')
  await finish('今日は遊びません。')
  assert.deepEqual(await latest(),previous,'echoing draft did not replace the last pair')
  await say('今日は遊びません。','segment')
  assert.equal(requests.at(-1).history.length,0,'invalid draft bypasses contaminated context on final')
  await finish('今天不玩了。')
  await pair('今天不玩了。','今日は遊びません。',false)
  assert.equal(requests.length,before+2,'one local repair, no normal retry loop')
  await say('もう始めます。','segment')
  await finish('もう始めます。')
  await finish('もう始めます。')
  await pair('今天不玩了。','今日は遊びません。',false)
  assert.equal(view().translation.pending,0)
  assert.equal(requests.length,before+4)
  await say('ひ。','segment')
  assert.equal(requests.length,before+4,'isolated ASR fragment is not expanded')
  await say('続けましょう。','segment')
  assert.ok(!requests.at(-1).history.some(e=>e.source==='もう始めます。'))
  await finish('继续吧。')
  await pair('继续吧。','続けましょう。',false)
  await say('次の場所です')
  await say('次の場所です。','segment')
  await finish('次の場所です。')
  assert.equal(requests.at(-1).history.length,0)
  await finish('下一个地方。')
  await pair('下一个地方。','次の場所です。',false)
  await request('/clear',{})
  await request('/settings',{captionMode:'final'})
  const count=requests.length
  await say('夜ご飯を食べます')
  assert.equal(requests.length,count)
  assert.equal(await latest(),null)
  await say('夜ご飯を食べます。','segment')
  await finish('我要吃晚饭。')
  await pair('我要吃晚饭。','夜ご飯を食べます。',false)
  await request('/settings',{captionMode:'live',translate:false})
  await say('今から出かけます')
  assert.equal((await latest()).primary,'今から出かけます')
  assert.equal(requests.length,count+1)
  console.log('Live CPU drafts, bilingual rows, delayed results, coalescing, reuse, correction, context and mode changes PASS')
} finally {
  stop();server.closeAllConnections();server.close()
  ;[Recognition.prototype.start,SakuraService.prototype.start,SakuraService.prototype.translate]=originals
}
