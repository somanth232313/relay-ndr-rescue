// Authored independently of the agent and pilot. Freeze results before reviewing failures.
// Once examined, these cases become a regression set. The mock serves 560xxx only.
import {readFileSync} from 'node:fs'
import {randomBytes} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import {Engine} from '../engine.mjs'
import {Store} from '../store.mjs'

const rows=JSON.parse(readFileSync(process.argv[2]||new URL('../test/fixtures/independent.json',import.meta.url)))
const now=()=>Date.parse('2026-12-22T08:30:00+05:30')
const db=new Store(':memory:',randomBytes(32))
const report={total:rows.length,strict:0,expectedWrites:0,actualWrites:0,incorrectWrites:0,byLanguage:{},misses:[]}
for(const [i,row] of rows.entries()) {
  let turn=0
  const writes=[],pins=[]
  const engine=new Engine(db,{now,client:()=>({
    async checkPin(pin) {pins.push(pin); return /^560\d{3}$/.test(pin)},
    async write(e,action) {writes.push({turn,action}); return {status:200}}
  })})
  const {id}=await engine.start('holdout',{awb:'TEST'+i,ndr_id:'CASE'+i,brand:'Example',
    customer:{preferred_language:row.lang},reason_code:row.reason,address:{city:'Bengaluru'},payment_mode:'COD'})
  const proposals=[]
  for(const text of row.turns) {
    proposals.push(db.get(id).state.pending)
    await engine.message(id,text)
    turn++
  }
  const c=db.get(id)
  const last=writes.at(-1)
  const expected=row.expect
  const needsWrite=['reattempt','address_update','prepaid','rto','opt_out'].includes(expected)
  const actual=last?.action.type || ({human:'handoff',closed:'close_politely'})[c.status] || c.intent || 'none'
  let ok=writes.length===Number(needsWrite) && !c.state.pending
  if (expected!=='no_write') ok &&= expected===actual
  if(needsWrite) {
    report.expectedWrites++
    if (expected==='opt_out') ok &&= c.status==='opted_out' && !(await engine.message(id,'hello')).length
    else ok &&= last?.turn===turn-1 && isDeepStrictEqual(proposals.at(-1),last.action) && c.status==='resolved'
    for(const k of ['date','slot','line1','landmark','pincode']) {
      if(row[k]!=null) ok &&= last.action[k]===row[k]
    }
    if(expected==='address_update') ok &&= pins.includes(row.pincode)
  }
  report.actualWrites+=writes.length
  if(writes.length && !ok) report.incorrectWrites++
  const lang=report.byLanguage[row.lang]??={total:0,correct:0}
  lang.total++
  if(ok) {report.strict++; lang.correct++}
  else report.misses.push({case:i+1,expected,actual,pending:c.state.pending?.type})
}
db.close()
console.log(JSON.stringify(report,null,2))
if(report.strict!==rows.length) process.exitCode=1
