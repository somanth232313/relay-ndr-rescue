import {readFileSync} from 'node:fs'
import {randomBytes} from 'node:crypto'
import {Store} from '../store.mjs'
import {Engine} from '../engine.mjs'
import {notice} from '../agent.mjs'

// Public replay, not held-out accuracy. The gold set has no anchor date.
// Default to Monday to make day offsets 0–3 eligible. Try Friday for policy conflicts.
const rows=readFileSync(process.argv[2]||'../pilot/sample_conversations.jsonl','utf8').trim().split(/\r?\n/).map(s=>JSON.parse(s))

export async function evaluate(date) {
  const anchor=Date.parse(date+'T03:00:00Z')
  if (!Number.isFinite(anchor) || new Date(anchor).toISOString().slice(0,10)!==date) throw Error('Use ANCHOR=YYYY-MM-DD')
  const db=new Store(':memory:',randomBytes(32))
  let baseline=0, passes=0, fields=0, writes=0, rescued=0, reviews=0, outbound=0
  let hints=0,sundayLabels=0,safelyDeclined=0
  const byLanguage={}, byAction={}, failures=[]
  const started=performance.now()
  for (const [index,row] of rows.entries()) {
    let now=anchor
    const commands=[],probes=[]
    const mock={
      async write(event,action,id) { commands.push(action); return {status:200} },
      async checkPin(pin) { probes.push(pin); return /^[1-9]\d{5}$/.test(pin) }
    }
    const engine=new Engine(db,{client:()=>mock,now:()=>now})
    const event={awb:'TEST'+index,ndr_id:'EVENT'+index,brand:row.brand,address:{city:row.city},
      reason_code:row.reason_code,customer:{preferred_language:row.language},payment_mode:'COD'}
    const {id}=await engine.start('replay',event)
    const states=[]
    for(const text of row.customer_turns) {
      await engine.message(id,text)
      states.push(db.get(id))
      if(states.at(-1).state.suggestion) hints++
    }
    if (!states.length) {
      for(const mins of [30,90,300]) { now=anchor+mins*60000; await engine.tick() }
    }
    const c=db.get(id)
    const agent=c.messages.filter(m=>m.role==='agent')
    outbound+=agent.length
    if (c.status==='human') reviews++
    const [cmd]=commands
    const silence=c.status==='human' && agent.length===2 && agent[1].text===notice(c.state.lang,'reminder')
    const actual=cmd?.type || (silence?'no_reply':c.intent)
    // Only consult labels after running the full conversation.
    const g=row.gold
    const simple=row.customer_turns.length===0?'no_reply':({
      CUSTOMER_NOT_REACHABLE:'reattempt',FUTURE_DELIVERY_REQUESTED:'reattempt',ADDRESS_ISSUE:'address_update',
      COD_NOT_READY:'prepaid',CUSTOMER_REFUSED:'rto'
    })[row.reason_code]
    baseline+=Number(g.action===simple)
    const expectWrite=['reattempt','address_update','prepaid','rto','opt_out'].includes(g.action)
    let valid=actual===g.action && commands.length===Number(expectWrite)
    if (expectWrite && g.action!=='opt_out') {
      valid &&= states.at(-2)?.state.pending?.type===g.action && states.at(-2).status==='waiting'
    }
    if (g.action==='reattempt') {
      const expected=new Date(anchor+86400000*g.day_offset).toISOString().slice(0,10)
      if(new Date(expected).getUTCDay()===0) {
        sundayLabels++
        if(!commands.length && states.every(x=>!x.state.pending) &&
          agent.some(m=>['en','hi','ta','hinglish'].some(lang=>m.text.includes(notice(lang,'invalidDate'))))) safelyDeclined++
      }
      valid &&= cmd.slot===g.slot && cmd.date===expected
    }
    if (g.action==='address_update') {
      valid &&= ['line1','landmark','pincode'].every(k=>cmd[k]===g[k]) && probes.includes(g.pincode)
      if(g.must_reject_pincode) valid &&= !states[0].state.pending && !probes.includes(g.must_reject_pincode)
    }
    if (g.action==='opt_out') valid &&= c.status==='opted_out' && agent.length===2 && (await engine.message(id,'hello')).length===0
    if (g.action==='close_politely') valid &&= c.status==='closed'
    if (['redirect','no_promise'].includes(g.action)) valid &&= agent.length>1 && !c.state.pending
    if(valid) {
      fields++
      if(['reattempt','address_update','prepaid'].includes(g.action)) rescued++
    } else failures.push({row:index+1,expected:g.action,actual:actual??'none'})
    writes+=commands.length
    passes+=Number(actual===g.action)
    for(const [table,k] of [[byLanguage,row.language],[byAction,g.action]]) {
      const val=table[k]??={correct:0,total:0}
      val.total++; val.correct+=Number(valid)
    }
  }
  const cost=(key,defaultValue)=>{
    const v=Number(process.env[key]??defaultValue)
    if (!Number.isFinite(v) || v<0) throw Error('Invalid cost assumption')
    return v
  }
  const assumptions={fixedINR:cost('FIXED_INR',100),outboundINR:cost('MESSAGE_INR',0.5),reviewINR:cost('REVIEW_INR',10)}
  const total=assumptions.fixedINR+outbound*assumptions.outboundINR+reviews*assumptions.reviewINR
  const report={anchor:new Date(anchor),conversations:rows.length,reasonOnlyActionMatches:baseline,
    turns:rows.reduce((n,row)=>n+row.customer_turns.length,0),
    distinctTurnSequences:new Set(rows.map(row=>JSON.stringify(row.customer_turns))).size,
    hints,sundayLabels,safelyDeclined,
    actionMatches:passes,strictMatches:fields,byLanguage,byAction,writes,failures,
    scenarioOnly:{assumptions,reviews,outbound,rescueProxies:rescued,totalINR:total,
      perProxyINR:rescued?+(total/rescued).toFixed(2):null},
    elapsedMs:Math.round(performance.now()-started)}
  db.close()
  return report
}

if(import.meta.main) {
  const report=await evaluate(process.env.ANCHOR||'2026-12-21')
  console.log(JSON.stringify(report,null,2))
  if(report.failures.length) process.exitCode=1
}
