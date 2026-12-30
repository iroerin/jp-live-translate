// ASR often turns a pause after で into a question mark. Resolve it before
// translation. A published caption is never changed or queued a second time.
const single=/^(?:で[ーぇえ〜～~… 、。，,.!?！？]*)+$/u
const lead=/^で[ーぇえ〜～~]*[… 、。，,.!?！？]+(?=.)/u
const tail=/^(.+?[。！!…])\s*((?:で[ーぇえ〜～~… 、。，,.!?！？]*)+)$/u
const full=/(?:でした|ました|です|ます|ません|ない|なかった|だった|だよ|だね|だな|した|った|いた|れた|きた|てる|ている|思う|する|だ|た|よ|ね)$/u
// Only a short, unambiguous noun can be carried into local inference.
// No prior utterance is appended to a network request.
const noun=/^(?:(?:お|自分の|友達の|うちの)?(?:家|部屋|学校|教室|会社|駅前?|公園|会場|店|カフェ|ホテル|自宅|キッチン|コンビニ|スタジオ|電車|バス|車|自転車|スマホ|パソコン|マイク|箸|手|ペン|ゲーム内)|ここ|そこ|あそこ|みんな|皆|一人|二人|三人|ひとり|ふたり|日本|東京|大阪|京都)$/u
const newTurn=/^(?:はい|うん|ううん|えっ|いや|あれ|あの[、。]|違う|どうした|なんで|何で|ありがとう|ごめん|じゃあ|さて|ところで|それで|その後|だから|でも|では|で[。！？、]|えっと|おはよう|こんばんは|おつかれ|お疲れ)/u
const clearTail=s=>s.replace(/[。、，, .!?！？…〜～~]+$/u,'')
const linkMs=2300

function previous(text,at) {
  const part=clearTail(text).split(/[。！？?!、，,]/u).at(-1).trim()
  const anchor=noun.test(part)?part:''
  const complete=!anchor && part.length>=3 && !/[?？]$/u.test(text) && full.test(part)
  return {at,anchor,complete}
}

export class SpeechContext {
  constructor(){this.reset()}
  reset(){this.last=null;this.pending=null}

  hold(s,prior,end) {
    this.pending={at:end,anchor:prior?.anchor||'',complete:!!prior?.complete,
      ask:!!prior?.complete && /[?？]/u.test(s),quiet:0}
    this.last=null
  }

  accept(text,{type='segment',startedAt,endedAt=Date.now(),local=false}={}) {
    const draft=type==='draft'
    const start=Number.isFinite(startedAt)?Math.min(startedAt,endedAt):endedAt
    const prior=this.last && start-this.last.at<=linkMs ? this.last : null
    const held=this.pending && start-this.pending.at<=linkMs ? this.pending : null
    // Short consonants next to a pause are often misheard as a separate
    // て or と question. Do not let that fragment create a new caption.
    if (/^[てと][ー… 、。，,.!?！？]*$/u.test(text)) {
      if(!draft)this.pending=null
      return null
    }
    if(single.test(text)){
      if(!draft) this.hold(text,held||prior,endedAt)
      return null
    }
    // SenseVoice can also emit "で？次は…" or "…した。で？" as one result.
    const split=tail.exec(text)
    let source=split?split[1]:text
    const grouped=source.replace(/([。！!…])で[?？。]+(?=[^?？。、！!])/gu,'$1で、')
    let contextual=!!split || grouped!==source
    source=grouped
    const initial=lead.test(source)
    const link=held || (initial?prior:null)
    const body=initial?source.replace(lead,''):source
    if (initial || held) {
      contextual=true
      if (link?.anchor && local && !newTurn.test(body) && !body.startsWith('で')) {
        source=link.anchor+'で'+body
      } else if(initial || (link?.complete && !newTurn.test(body) && !body.startsWith('で'))) {
        source='で、'+body
      }
    }
    if(!draft) {
      this.pending=null
      this.last=previous(source,endedAt)
      if(split)this.hold(split[2],this.last,endedAt)
    }
    return {source,contextual}
  }

  // Count real quiet audio, not a wall-clock timer. A long next sentence can
  // be in the recognizer for seconds before the first final result arrives.
  audio(rms,ms) {
    const part=this.pending
    if (!part?.ask) return null
    if (rms>.0035) {part.ask=false;return null}
    part.quiet+=ms
    if (part.quiet<linkMs) return null
    this.reset()
    return {source:'で？',translation:'然后呢？'}
  }
}
