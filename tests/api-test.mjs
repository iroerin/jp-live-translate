// Local fixtures only. No service account, private content or network spending.
import assert from 'node:assert/strict'
import {Cloud,cloudSettings} from '../desktop/cloud.js'
import {createServer} from 'node:http'
import {once} from 'node:events'
const key='fixture-private-value'
const fail=message=>{assert.ok(!String(message).includes(key));return true}
let auth=[],probeCalls=0,requests=[]
const service=createServer(async(req,res)=>{
  let body=''
  for await(const b of req)body+=b
  const data=JSON.parse(body)
  auth.push([req.url,req.headers.authorization,req.headers['x-api-key']])
  requests.push({url:req.url,body:data})
  if(data.model==='redirect'){res.writeHead(307,{Location:'/sink'});res.end();return}
  if(data.model==='bad'){res.writeHead(401);res.end(key);return}
  if(data.model==='leak'){res.end(JSON.stringify({choices:[{message:{content:key}}]}));return}
  const seen=requests.filter(r=>r.body.model===data.model).length
  if(data.model==='no-temp'){
    if('temperature' in data){res.writeHead(400,{'Content-Type':'application/json'});res.end('{"error":{"message":"Unsupported parameter: temperature"}}');return}
    res.end(JSON.stringify({choices:[{message:{content:'已兼容。'}}]}));return
  }
  if(/^retry-(429|502|503|504|503-always)$/.test(data.model)){
    const status=Number(data.model.includes('503-always')?'503':data.model.slice(6))
    if(data.model.endsWith('always')||seen===1){res.writeHead(status,{'Content-Type':'application/json'});res.end('{"error":"busy"}');return}
    res.end(JSON.stringify({choices:[{message:{content:'重试成功。'}}]}));return
  }
  if(data.model==='reset-once'){
    if(seen===1){req.socket.destroy();return}
    res.end(JSON.stringify({choices:[{message:{content:'重连成功。'}}]}));return
  }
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
  assert.equal(requests[0].body.temperature,0.2)
  cloud.set(cloudSettings({...config,protocol:'anthropic',url:url+'/messages/'}))
  assert.equal(await cloud.translate('こんにちは'),'你好')
  assert.deepEqual(auth[1],['/v1/messages',undefined,key])
  assert.equal(requests[1].body.temperature,0.2)
  for(const model of ['no-temp']) {
    const before=requests.length
    await cloud.test({...config,model})
    const calls=requests.slice(before).filter(r=>r.body.model===model)
    assert.equal(calls.length,2)
    assert.equal(calls[0].body.temperature,0.2)
    assert.equal('temperature' in calls[1].body,false)
  }
  for(const status of [429,502,503,504]) {
    const model='retry-'+status,before=requests.length
    await cloud.test({...config,model})
    assert.equal(requests.slice(before).filter(r=>r.body.model===model).length,2)
  }
  await assert.rejects(cloud.test({...config,model:'retry-503-always'}),/API 503/)
  assert.equal(requests.filter(r=>r.body.model==='retry-503-always').length,2)
  const beforeReset=requests.length
  await cloud.test({...config,model:'reset-once'})
  assert.equal(requests.slice(beforeReset).filter(r=>r.body.model==='reset-once').length,2)
  const originalFetch=globalThis.fetch
  try {
    for(const [code,expectedCalls] of [['ENOTFOUND',2],['ECONNREFUSED',2],['CERT_HAS_EXPIRED',1]]) {
      let calls=0
      globalThis.fetch=async()=>{calls++;const error=new TypeError('fetch failed');error.cause=Object.assign(new Error('secret '+key),{code});throw error}
      await assert.rejects(cloud.test({...config,model:'network'}),error=>{
        assert.ok(error.message.includes(code));assert.ok(!error.message.includes(key));assert.ok(!error.message.includes(url));return true
      })
      assert.equal(calls,expectedCalls)
    }
    cloud.set(cloudSettings({...config,model:'abort'}))
    let abortedCalls=0
    globalThis.fetch=async(uri,options)=>{abortedCalls++;return new Promise((resolve,reject)=>{
      const abort=()=>reject(Object.assign(new Error('This operation was aborted'),{name:'AbortError'}))
      if(options.signal.aborted)abort();else options.signal.addEventListener('abort',abort,{once:true})
    })}
    const controller=new AbortController(),pending=cloud.translate('こんにちは',controller.signal)
    setTimeout(()=>controller.abort(),20)
    await assert.rejects(pending,/操作已取消/)
    assert.equal(abortedCalls,1)
  } finally {globalThis.fetch=originalFetch}
  for(const model of ['bad','leak','redirect']) await assert.rejects(cloud.test({...config,model}),fail)
  assert.equal(probeCalls,0)
  // The retired fingerprint fallback and AI song guessing must stay gone.
  assert.equal('suggest' in cloud,false)
  assert.equal('songAssist' in cloudSettings({...config,songAssist:true}),false)
  console.log('API compatibility, safe errors, temperature fallback and retries PASS')
}finally{service.closeAllConnections();service.close()}
