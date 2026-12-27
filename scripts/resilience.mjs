// Run with node scripts/resilience.mjs. No network, credentials or input files.
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Engine} from '../engine.mjs'
import {Store} from '../store.mjs'
import {TMS} from '../tms.mjs'

// Drain runnable work before advancing to the next deadline. Simultaneous
// sleepers share time, so 30 requests waiting a minute cost one minute.
const start=Date.parse('2026-12-21T09:00:00+05:30')
let now=start, sleepers=[]
const clock={now:()=>now,sleep:ms=>new Promise(resolve=>{
  if(!sleepers.length) setImmediate(advance)
  sleepers.push({at:now+ms,resolve})
})}
function advance() {
  now=Math.min(...sleepers.map(s=>s.at))
  const ready=sleepers.filter(s=>s.at===now)
  sleepers=sleepers.filter(s=>s.at>now)
  if(sleepers.length) setImmediate(advance)
  for(const s of ready) s.resolve()
}

const scenarios=[
  ['CUSTOMER_NOT_REACHABLE','tomorrow morning','reattempt','reattempt',
    {date:'2026-12-22',slot:'morning',note:'Customer confirmed in delivery chat'}],
  ['ADDRESS_ISSUE','Flat 7, Lake Road, near SBI ATM, PIN 560038','address_update','address',
    {line1:'Flat 7, Lake Road',landmark:'SBI ATM',city:'Bengaluru',pincode:'560038'}],
  ['COD_NOT_READY','pay online','prepaid','payment-mode',{mode:'prepaid'}],
  ['CUSTOMER_REFUSED','I never ordered this','rto','rto',{reason:'Customer confirmed refusal in delivery chat'}],
  ['FUTURE_DELIVERY_REQUESTED',null,'opt_out','opt-out',{}]
]
// Deliberately reuse shipment and event IDs across tenants.
const events=Array.from({length:50},(_,i)=>({awb:'A'+i,ndr_id:'N'+i,attempt_no:1,
  brand:'Example',reason_code:scenarios[i%5][0],payment_mode:'COD',address:{city:'Bengaluru'}}))
const tenants=['local-a','local-b','local-c','local-d']
const calls=new Map(tenants.map(key=>[key,[]])), writes=new Map(), effects=new Set()
let reopened=false, lost=0
const faults={429:0,503:0}
function reject(status) {
  faults[status]++
  return new Response(null,{status,headers:status===429?{'Retry-After':'3'}:{}})
}
function courier(key,url,{method,headers,body}) {
  const path=new URL(url).pathname
  const times=calls.get(key)
  times.push(now)
  if(times.length===1) return reject(429)
  if(path==='/v1/ndr') return Response.json({data:events,next_page:null})
  if(path==='/v1/pincodes/560038') return Response.json({pincode:'560038',serviceable:true})
  const awb=path.split('/')[3], operation=key+'/'+awb
  if(!writes.has(operation)) writes.set(operation,[])
  const attempts=writes.get(operation)
  const id=headers['Idempotency-Key']
  attempts.push({method,path,id,body})
  if(awb==='A2' && attempts.length===1) return reject(503)
  effects.add(id) // The simulated provider deduplicates by idempotency key.
  if((!reopened && ['A0','A4'].includes(awb)) || (awb==='A1' && attempts.length===1)) {
    lost++
    throw Error('Response lost after commit')
  }
  return Response.json({ok:true})
}

const dir=mkdtempSync(join(tmpdir(),'relay-recovery-'))
const file=join(dir,'cases.sqlite'), secret=randomBytes(32)
const options={now:clock.now,client:opts=>new TMS({...opts,clock,
  fetchImpl:(url,request)=>courier(opts.key,url,request)})}
const began=performance.now()
let db=new Store(file,secret)
try {
  const engine=new Engine(db,options), cases=[]
  for(const key of tenants) {
    await engine.poll(key)
    assert.equal(engine.sync.error,null)
    const scope='tms:'+db.hash(key)
    for(const [i,{awb,ndr_id}] of events.entries()) {
      const {id}=db.byEvent(scope,ndr_id)
      cases.push({id,awb,operation:key+'/'+awb,scenario:scenarios[i%5]})
    }
  }
  await Promise.all(cases.map(async({id,scenario:[,text,type]})=>{
    if(text) {
      await engine.message(id,text)
      assert.equal(db.get(id).state.pending?.type,type)
    }
  }))
  assert.equal(writes.size,0)
  await Promise.all(cases.flatMap(({id,scenario:[,text]})=>
    [1,2].map(()=>engine.message(id,text?'yes':'STOP'))))
  const queued=cases.filter(c=>db.get(c.id).job)
  assert.equal(queued.length,tenants.length*2)
  assert.equal(effects.size,cases.length)
  db.close()
  db=new Store(file,secret)
  reopened=true
  for(const {id,awb,operation} of queued) {
    const c=db.get(id)
    assert.ok(['A0','A4'].includes(awb) && c.due!=null && !c.outcome)
    assert.equal(c.job.id,writes.get(operation)[0].id)
    assert.equal(db.blocked(c),awb==='A4')
    now=Math.max(now,c.due)
  }
  const recovered=new Engine(db,options)
  await Promise.all([recovered.tick(),recovered.tick()])
  for(const {id,awb,operation,scenario:[,,type,endpoint,payload]} of cases) {
    const c=db.get(id), attempts=writes.get(operation), first=attempts[0]
    assert.equal(attempts.length,['A0','A4'].includes(awb)?6:['A1','A2'].includes(awb)?2:1)
    assert.ok(first.id && effects.has(first.id))
    assert.equal(first.method,'POST')
    assert.equal(first.path,'/v1/shipments/'+awb+'/'+endpoint)
    assert.deepEqual(JSON.parse(first.body),payload)
    for(const attempt of attempts) assert.deepEqual(attempt,first)
    assert.equal(c.job,null)
    assert.equal(c.status,type==='opt_out'?'opted_out':'resolved')
    if(type!=='opt_out') assert.equal(c.outcome,type)
    assert.equal(c.timeline.filter(x=>x.kind==='write').length,1)
  }
  assert.equal(effects.size,cases.length)
  let peakPerKeyPerMinute=0
  for(const times of calls.values()) {
    assert.equal(times[1]-times[0],3000)
    for(let i=0,left=0;i<times.length;i++) {
      while(times[i]-times[left]>=60000) left++
      peakPerKeyPerMinute=Math.max(peakPerKeyPerMinute,i-left+1)
    }
  }
  assert.equal(peakPerKeyPerMinute,30)
  console.log(JSON.stringify({node:process.version,tenants:tenants.length,cases:cases.length,
    requests:[...calls.values()].flat().length,posts:[...writes.values()].flat().length,
    faults,lostResponses:lost,recovered:queued.length,effects:effects.size,peakPerKeyPerMinute,
    virtualMs:now-start,wallMs:Math.round(performance.now()-began)},null,2))
} finally {
  db.close()
  rmSync(dir,{recursive:true,force:true})
}
