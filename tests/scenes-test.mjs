import {readFileSync} from 'node:fs'
import {once} from 'node:events'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {setTimeout as delay} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {SceneBook,sceneIds,parsePack} from '../desktop/scenes.js'
import {PersonalStyle} from '../personal.js'
import {parseDirectory,readRoster,updateRoster} from '../desktop/rosters.js'

const b=new SceneBook(null)
b.restore()
assert.equal(b.id,'live')
for(const id of sceneIds){
  const terms=parsePack(readFileSync(new URL('../packs/'+id+'.json',import.meta.url),'utf8'))
  b.edit({op:'choose',id})
  assert.equal(b.rows.length,terms.length)
}
b.edit({op:'choose',id:'niji'})
const names=b.prepare('にじさんじ所属のつきのみとです。')
assert.equal(names.input,'VT01所属のVT02です。')
assert.equal(names.fill('我是VT01的V T02。'),'我是彩虹社的月之美兔。')
assert.equal(b.prepare('夢が叶うといいね。'),null)
assert.equal(b.prepare('叶えたい。'),null)
assert.equal(b.prepare('くろのわとろふまおです。').direct,'是ChroNoiR和ROF-MAO。')
assert.equal(b.prepare('クズハと叶さんが好きです。').fill('ＶＴ０１和VT02。'),'葛叶和叶。')
assert.equal(b.prepare('二次3時所属の星川原です。').fill('VT01的VT02。'),'彩虹社的星川莎拉。')
assert.equal(b.prepare('二時三時に帰宅した。'),null)
assert.equal(b.prepare('明日は金苗さんが来ます。'),null)
assert.equal(b.prepare('クズはと金苗さんの配信。').fill('VT01和VT02。'),'葛叶和叶。')
assert.equal(b.prepare('鏡隼人さんと兼持徹也さんです。').direct,'是加贺美隼人和剑持刀也。')
const n=new SceneBook(null)
n.restore(null,'niji')
for(const input of ['NIJISANJI','Niji San Ji','にじ さんじ','ニジサンジ','虹さんじ'])assert.equal(n.prepare(input).direct,'彩虹社')
for(const input of ['町田駅で乗り換えます','町田市です','まちたに行こう','ちまちま進める','やっちまった','二時三時ごろに寝た','にじさんじごろ帰る','医学を勉強する'])assert.equal(n.prepare(input),null,input)
assert.equal(n.prepare('二時三時のライバー').fill('Ｖ Ｔ ０ １的VT02'),'彩虹社的主播')
assert.equal(n.prepare('にじさんじ所属のまちたちまです。',null,false).direct,'我是彩虹社的町田千麻。')
assert.equal(n.speaker,null)
assert.equal(n.prepare('にじさんじのライバーがたくさんいるね。').direct,'彩虹社有很多主播。')
assert.equal(n.prepare('ドライバーを探している。'),null)
assert.equal(n.prepare('二次三次所属の町田、チマです。').direct,'我是彩虹社的町田千麻。')
assert.equal(n.prepare('まちたはね、今日も元気。').fill('VT01今天也很有精神。'),'我今天也很有精神。')
assert.equal(n.prepare('町田はね、って言われた。').fill('VT01'),'町田千麻')
assert.equal(n.prepare('ちまちゃん、今日もかわいい！').direct,'町田千麻今天也好可爱！')
assert.equal(n.prepare('ちま、スパチャありがとう。').direct,'谢谢町田千麻的醒目留言！')
assert.equal(n.prepare('スパチャ、ちまちゃん頑張って。').fill('VT01，VT02加油。'),'醒目留言，町田千麻加油。')
assert.equal(n.prepare('ちまちま直します'),null)
assert.equal(n.prepare('町田駅に着きます'),null)
n.edit({op:'choose',id:'vspo'})
assert.equal(n.speaker,null)
assert.equal(n.prepare('花芽さんです。'),null)
n.edit({op:'focus',source:'花芽すみれ'})
assert.equal(n.prepare('花芽さんです。').fill('VT01'),'花芽すみれ')
assert.ok(!JSON.stringify(n.data()).includes('花芽'))
n.resetSpeaker()
assert.equal(n.prepare('花芽さんです。'),null)
n.edit({op:'choose',id:'holo'})
assert.equal(n.prepare('すいせいちゃんの配信。').fill('VT01的直播。'),'星街彗星的直播。')
n.edit({op:'choose',id:'live'})
assert.equal(n.prepare('NIJISANJIの皆さん').direct,'彩虹社的各位')
n.edit({op:'set',source:'空色テスト',target:'空色测试',guard:'そらっち|そらて'})
assert.equal(n.prepare('そらてさんです。').fill('VT01'),'空色测试')
n.edit({op:'choose',id:'meeting'})
assert.equal(n.prepare('そらてさんです。'),null)
assert.equal(n.prepare('にじさんじ所属の町田ちまです。'),null)
console.log('Self-introductions, SC, nicknames, shared names and false positives PASS')
const personal=new PersonalStyle()
personal.edit({op:'enabled',value:true})
personal.begin('demo')
assert.equal(b.prepare('かなえと話した。',personal),null)
for(let n=0;n<3;n++)personal.noteNames(b.prepare('叶さんです。').known,personal.generation)
assert.ok(b.prepare('かなえと話した。',personal))
assert.equal(b.prepare('夢を叶えたい。',personal),null)
personal.edit({op:'clear'})
assert.equal(b.prepare('かなえと話した。',personal),null)
const pack=JSON.stringify({format:'jp-live-pack/1',terms:[['こめつぶ先生','米粒老师'],['テスト組','测试组','てすとぐみ','','group']]})
b.edit({op:'import',text:pack})
assert.equal(b.prepare('てすとぐみのこめつぶ先生です。').fill('VT01的VT02'),'测试组的米粒老师')
const cnt=b.items.length
for(const bad of ['{}','null','<script>',JSON.stringify({format:'jp-live-pack/1',terms:[['おはよう','<bad>']]}),pack.repeat(65536)]){
  assert.throws(()=>b.edit({op:'import',text:bad}))
  assert.equal(b.items.length,cnt)
}
b.edit({op:'set',source:'葛葉',target:'测试指定译名'})
assert.equal(b.prepare('くずは').direct,'测试指定译名')
const clone=new SceneBook(null)
clone.restore(JSON.parse(JSON.stringify(b.data())))
assert.equal(clone.prepare('くずは').direct,'测试指定译名')
clone.edit({op:'remove',source:'葛葉'})
assert.equal(clone.prepare('くずは').direct,'葛叶')
b.edit({op:'choose',id:'meeting'})
assert.equal(b.prepare('こめつぶ先生'),null)
assert.equal(b.prepare('お疲れ様です。').direct,'各位辛苦了。')
assert.equal(b.prepare('議事録の確認をお願いします。').fill('请确认VT01。'),'请确认会议纪要。')
b.edit({op:'choose',id:'study'})
assert.equal(b.prepare('お疲れ様です。').direct,'辛苦了。')
assert.match(b.hint('行ってもいいですか。'),/许可/u)
assert.match(b.hint('行かなくてもいいです。'),/不必/u)
assert.throws(()=>parseDirectory('niji','<html></html>'))
assert.equal(readRoster('invalid',null),null)
await assert.rejects(updateRoster('meeting',new AbortController().signal))
console.log('Six packs, kana and unit names, ambiguity, opt-in familiarity, isolation, correction, imports and fallback PASS')

const child=spawn(process.execPath,['--max-old-space-size=144','desktop/host.js'],{
  windowsHide:true,env:{...process.env,JP_TRANSLATE_TEST_OFFSCREEN:'1',JP_INITIAL_SCENE:''},stdio:['pipe','pipe','inherit']})
const exited=once(child,'exit')
let current,info
createInterface({input:child.stdout}).on('line',line=>{
  current=JSON.parse(line)
  if(current.sceneInfo)info=current.sceneInfo
})
const data=obj=>child.stdin.write('data '+Buffer.from(JSON.stringify(obj)).toString('base64')+'\n')
async function wait(fn){
 for(let i=0;i<160;i++){if(current && fn(current))return;await delay(50)}
 throw Error('Scene change timed out '+current?.sceneId+' '+current?.sceneMessage)
}
try{
 await wait(s=>s.base)
 data({action:'preferences',song:'netease-cover',engine:'source',lines:2,showSource:true})
 await wait(s=>info && s.song==='netease-cover' && s.translation==='source')
 assert.equal(info.prefs.active,'live')
 async function edit(op,props){
   const seq=current.sceneSave
   data({action:'scenes',op,...props})
   await wait(s=>s.sceneSave===seq+1)
 }
 await edit('choose',{id:'niji'})
 await edit('focus',{source:'町田ちま'})
 assert.equal(info.speaker,'町田ちま')
 assert.ok(!info.prefs.speaker)
 await edit('set',{source:'リスナーさん',target:'私有指定译法测试'})
 const api=current.base+'/api/jp-live-translate'
 const state=await (await fetch(api+'/state')).text()
 assert.ok(!state.includes('私有指定译法测试')&&!state.includes('sceneInfo'))
 await edit('choose',{id:'meeting'})
 assert.equal(current.song,'off')
 assert.equal(current.liveSong,'netease-cover')
 for(const engine of ['cloud','bing']){
   const response=await fetch(api+'/settings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({engine})})
   assert.equal(response.status,400);await response.body.cancel()
 }
 child.stdin.write('engine bing\n')
 await wait(s=>s.notice.includes('离线')||s.notice.includes('本地'))
 assert.notEqual(current.translation,'bing')
 await edit('choose',{id:'study'})
 assert.equal(current.song,'off')
 assert.ok(!info.rows.some(r=>r.target==='私有指定译法测试'))
 await edit('choose',{id:'niji'})
 assert.equal(current.song,'netease-cover')
 assert.ok(info.rows.some(r=>r.target==='私有指定译法测试'))
 console.log('Desktop scene switching, protected meeting mode, no private terms in state, restored song preference PASS')
}finally{child.stdin.end('quit\n');await exited}
