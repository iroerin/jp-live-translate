// Local fixtures only. No service account, private content or network spending.
import assert from 'node:assert/strict'
import {Cloud,cloudSettings} from '../desktop/cloud.js'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {SongSession} from '../song-session.js'
import {identify} from '../song-catalog.js'
const key='fixture-private-value'
const fail=message=>{assert.ok(!String(message).includes(key));return true}
let auth=[],probeCalls=0
const service=createServer(async(req,res)=>{
  let body=''
  for await(const b of req)body+=b
  const data=JSON.parse(body)
  auth.push([req.url,req.headers.authorization,req.headers['x-api-key']])
  if(data.model==='redirect'){res.writeHead(307,{Location:'/sink'});res.end();return}
  if(data.model==='bad'){res.writeHead(401);res.end(key);return}
  if(data.model==='leak'){res.end(JSON.stringify({choices:[{message:{content:key}}]}));return}
  if(req.url==='/v1/messages'){
    assert.ok(data.system && req.headers['anthropic-version'])
    res.end(JSON.stringify({content:[{type:'text',text:'你好'}]}));return
  }
  if(req.url==='/sink')probeCalls++
  const answer=data.messages[0].content.includes('曲名')?'{"title":"駅の案内","artist":"テスト"}':'欢迎大家。'
  res.end(JSON.stringify({choices:[{message:{content:answer}}]}))
})
service.listen(0,'127.0.0.1')
await once(service,'listening')
try{
  const url='http://127.0.0.1:'+service.address().port+'/v1'
  const config={model:'demo',url,key}
  const cloud=new Cloud()
  for(const value of ['http://example.invalid','https://bad:account@example.invalid','https://example.invalid?k=key','file:///secret']) {
    assert.throws(()=>cloudSettings({...config,url:value}))
  }
  await cloud.test(config)
  assert.deepEqual(auth[0],['/v1/chat/completions','Bearer '+key,undefined])
  cloud.set(cloudSettings({...config,protocol:'anthropic',url:url+'/messages/'}))
  assert.equal(await cloud.translate('こんにちは'),'你好')
  assert.deepEqual(auth[1],['/v1/messages',undefined,key])
  for(const model of ['bad','leak','redirect']) await assert.rejects(cloud.test({...config,model}),fail)
  assert.equal(probeCalls,0)
  assert.equal(await cloud.suggest(['fixture'],new AbortController().signal),null)
  cloud.set(cloudSettings({...config,songAssist:true}))
  const row={title:'駅の案内',artist:'テスト',lrc:'[00:00]駅の入口はこちらです\n[00:06]今日の案内を始めます\n[00:18]通路を空けてください'}
  const simulate=async(match)=>{
    const session=new SongSession({changed(){},display(){},assistEnabled:()=>true,
      recognize:async()=>null,lookup:async()=>[row],suggest:(lines,sig)=>cloud.suggest(lines,sig)})
    session.setMode('auto')
    session.singing=true
    session.clock=7000
    session.transcript('どの場所が良いですか',2)
    session.clock=9300
    session.transcript(match?'今日の案内を始めます':'全く関係のない文章です',2)
    await session.query({},9300)
    assert.equal(session.info().synced,match)
    if(match)assert.equal(session.current.title,row.title)
    else assert.equal(session.info().results.length,1)
    session.setMode('off')
  }
  await simulate(true);await simulate(false)
  const local=new SongSession({changed(){},display(){}})
  local.setMode('local');local.load([row]);local.startSelected()
  assert.equal(local.current.title,row.title);local.setMode('off')
  const orig=globalThis.fetch
  try {
    globalThis.fetch=async()=>Response.json({track:{title:'テスト'},matches:[{offset:100,timeskew:.15}]})
    const hit=await identify({uri:'data:audio/vnd.shazam.sig;base64,AAAA',samplems:9000},new AbortController().signal)
    assert.equal(hit.title,'テスト');assert.equal(hit.position,null)
  }finally{globalThis.fetch=orig}
  console.log('API compatibility, safe errors, opt-in assist, verified cover and tempo change PASS')
}finally{service.closeAllConnections();service.close()}
