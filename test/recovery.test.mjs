import test from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes,randomUUID} from 'node:crypto'
import {Engine} from '../engine.mjs'
import {Store} from '../store.mjs'
import {TMS} from '../tms.mjs'

const base=Date.parse('2026-12-21T08:00:00+05:30')
const event=(awb,attempt=1)=>({awb,ndr_id:randomUUID(),attempt_no:attempt,
  attempted_at:new Date(base-90*60000).toISOString(),brand:'Example',customer:{phone:'9999999999'},
  address:{city:'Delhi'},reason_code:'CUSTOMER_NOT_REACHABLE',payment_mode:'COD'})
function fixture(t,options={}) {
  const store=new Store(':memory:',randomBytes(32))
  t.after(()=>store.close())
  const calls=[]
  let time=base
  const engine=new Engine(store,{now:()=>time,client:()=>({
    write:async(e,a,k)=>{calls.push({a,k});return {status:200}},...options
  })})
  return {store,engine,calls,advance:ms=>time+=ms}
}

test('one booking across distinct event IDs for one attempt, later attempts retain a tenant-scoped audit',async t=>{
  const {engine,store,calls}=fixture(t)
  const [first,replay]=await Promise.all([engine.start('one',event('A')),engine.start('one',event('A'))])
  assert.equal(first.id,replay.id)
  await engine.message(first.id,'Tomorrow morning')
  await Promise.all([engine.message(first.id,'yes'),engine.message(replay.id,'yes')])
  assert.equal(calls.length,1)
  const next=await engine.start('one',event('A',2))
  assert.notEqual(next.id,first.id)
  assert.deepEqual(engine.detail(store.get(first.id)).acceptedSlot,{date:'2026-12-22',slot:'morning'})
  const history=engine.detail(next).shipmentHistory
  assert.equal(history.length,1)
  assert.equal(history[0].attempt,1)
  assert.match(history[0].timeline.find(x=>x.kind==='write').detail,/2026-12-22 morning/)
  assert.deepEqual(engine.detail(await engine.start('two',event('A'))).shipmentHistory,[])
  await assert.rejects(engine.start('one',{...first.event,awb:'B'}),{status:502})
  assert.equal((await engine.start('one',event('A',1))).id,next.id)
  await engine.message(next.id,'tomorrow evening')
  await engine.start('one',event('A',3))
  assert.equal(store.get(next.id).status,'closed')
  await engine.message(next.id,'yes')
  assert.equal(calls.length,1)
})

test('STOP preserves the uncertain job, blocks siblings and retries only opt-out with the original key',async t=>{
  const attempts=[]
  const {store,engine,advance}=fixture(t,{write:async(e,a,k)=>{
    attempts.push({type:a.type,k})
    if(attempts.length<=2) throw Error('lost response')
    return {status:200}
  }})
  const {id}=await engine.start('one',event('A'))
  const sibling=await engine.start('one',event('B'))
  await engine.message(sibling.id,'today evening')
  await engine.message(id,'tomorrow morning')
  await engine.message(id,'yes')
  const ambiguous=store.get(id).job
  assert.equal(ambiguous.action.type,'reattempt')
  const stop=await engine.message(id,'STOP')
  assert.equal(stop.length,1)
  const c=store.get(id)
  assert.deepEqual(c.interrupted,ambiguous)
  assert.equal(c.job.action.type,'opt_out')
  assert.equal(engine.detail(c).retryable,true)
  assert.ok(c.timeline.some(x=>x.kind==='review' && x.detail.includes(ambiguous.id.slice(0,10))))
  assert.equal(store.get(sibling.id).status,'suppressed')
  assert.equal(store.get(sibling.id).state.pending,undefined)
  assert.deepEqual(await engine.message(sibling.id,'yes'),[])
  advance(180000)
  await engine.tick()
  assert.equal(store.get(id).messages.length,c.messages.length)
  assert.equal(engine.detail(store.get(id)).retryable,false)
  assert.deepEqual(attempts.map(x=>x.type),['reattempt','opt_out','opt_out'])
  assert.equal(attempts[1].k,attempts[2].k)
  assert.equal((await engine.start('one',event('C'))).opening.length,0)
  assert.equal(engine.list('one',{}).metrics.contacted,2)
})

test('STOP transaction rolls back sibling changes, block and outbox together on storage failure',async t=>{
  const {engine,store,calls}=fixture(t)
  const first=await engine.start('one',event('A'))
  const other=await engine.start('one',event('B'))
  store.db.exec(`CREATE TRIGGER refuse BEFORE UPDATE ON cases WHEN NEW.status='opted_out'
    BEGIN SELECT RAISE(ABORT,'disk unavailable'); END`)
  await assert.rejects(engine.message(first.id,'STOP'),/disk unavailable/)
  assert.equal(store.blocked(first),false)
  for(const c of [first,other]) assert.deepEqual(store.get(c.id).messages,c.messages)
  assert.equal(store.get(other.id).status,'waiting')
  assert.equal(calls.length,0)
})

test('a slow PIN check cannot reopen a sibling or send a proposal after STOP',async t=>{
  const started=Promise.withResolvers(),pin=Promise.withResolvers()
  const {engine,store}=fixture(t,{checkPin:async()=>{started.resolve();return pin.promise}})
  const a=await engine.start('one',event('A'))
  const b=await engine.start('one',event('B'))
  const pending=engine.message(a.id,'Flat 1, Lake Road, near Mall, PIN 110001')
  await started.promise
  await engine.message(b.id,'STOP')
  pin.resolve(true)
  assert.deepEqual(await pending,[])
  assert.equal(store.get(a.id).status,'suppressed')
  assert.ok(!store.get(a.id).state.pending)
})

test('metrics count actual openings and include pre-ingestion time, independently of queue filters',async t=>{
  const {engine,advance}=fixture(t)
  const {id}=await engine.start('one',event('A'))
  await engine.start('one',{...event('B'),attempted_at:new Date(base-1800000).toISOString()})
  await engine.start('one',{...event('C'),attempted_at:'unknown'})
  await engine.message(id,'pay online')
  advance(300000)
  await engine.message(id,'yes')
  const {metrics,total}=engine.list('one',{status:'human'})
  assert.equal(total,0)
  assert.deepEqual(metrics,{contacted:3,timed:2,onTime:1,resolved:1,rescued:1,rescuedPct:33.3,attention:0,
    medianMinutes:95,waiting:2,human:0})
})

test('human takeover blocks multilingual concessions, links and formatted phone numbers',async t=>{
  const {engine}=fixture(t)
  const {id}=await engine.start('one',event('A'))
  await engine.operate(id,'takeover')
  for(const text of ['We can give you 10% off','Delivery is on us','Paise wapas milenge',
    'पैसे वापस मिलेंगे','பணத்தை திருப்பித் தருவோம்','+91 99999 99999','re\u200bfund','www.example.com']) {
    await assert.rejects(engine.operate(id,'reply',{text}),{status:400})
  }
  await engine.operate(id,'reply',{text:'I am checking with dispatch.'})
})

test('sync flags malformed records and ingests the rest, without exposing sync errors to demos',async t=>{
  const {engine,store}=fixture(t)
  const key=randomUUID()
  engine.client=opts=>new TMS({...opts,fetchImpl:async()=>Response.json({
    items:[null,{...event('A'),brand:null},event('B')],next_page:null
  })})
  await engine.poll(key)
  assert.match(engine.sync.error,/2 invalid/)
  assert.equal(engine.list('tms:'+store.hash(key),{}).total,1)
  assert.equal(engine.list('demo:other',{}).sync.error,null)
})

test('AWB lookup follows cursors with the same filter, ignores unrelated records',async()=>{
  const seen=[]
  const client=new TMS({key:randomUUID(),fetchImpl:async url=>{
    const params=new URL(url).searchParams
    seen.push([params.get('awb'),params.get('page')])
    return Response.json(seen.length===1?{items:[event('B')],next_page:2}:{items:[event('A')]})
  }})
  assert.equal((await client.find('A')).awb,'A')
  assert.deepEqual(seen,[['A','1'],['A','2']])
})

test('recheck civil date after quota wait or retry across IST midnight',async()=>{
  for(const fill of [true,false]) {
    let now=Date.parse('2026-12-25T23:59:30+05:30'),writes=0
    const client=new TMS({key:randomUUID(),clock:{now:()=>now,sleep:async ms=>now+=ms},
      fetchImpl:async(url,req)=>{
        if(req.method==='GET') return Response.json({})
        writes++
        return new Response(null,{status:503,headers:{'Retry-After':'45'}})
      }})
    if(fill) for(let i=0;i<30;i++) await client.shipment('A')
    await assert.rejects(client.write(event('A'),{type:'reattempt',date:'2026-12-25',slot:'evening'},'same'),
      {status:400,retryable:false})
    assert.equal(writes,fill?0:1)
  }
})

test('labeled payment secrets never enter stored chat, previews or operator replies, even during takeover',async t=>{
  const {engine,store}=fixture(t)
  const {id}=await engine.start('one',event('A'))
  const [notice]=await engine.message(id,'OTP 123456')
  assert.match(notice.text,/private/)
  await engine.operate(id,'takeover')
  assert.deepEqual(await engine.message(id,'UPI PIN 123456'),[])
  assert.doesNotMatch(JSON.stringify(engine.list('one',{})),/123456/)
  await assert.rejects(engine.operate(id,'reply',{text:'Please share your UPI PIN'}))
  await engine.message(id,'STOP, OTP 123456')
  assert.doesNotMatch(JSON.stringify(store.get(id)),/123456/)
  assert.equal(store.get(id).status,'opted_out')
})

test('inbox totals follow commits and opt-outs across filters and isolated workspaces',async t=>{
  const {engine}=fixture(t)
  const metrics=(scope='a')=>engine.list(scope,{status:'failed'}).metrics
  assert.equal(metrics().contacted,0)
  const a=await engine.start('a',event('A'))
  assert.equal(metrics().waiting,1)
  await engine.start('a',event('B'))
  assert.equal(metrics().waiting,2)
  await engine.start('b',event('A'))
  assert.equal(metrics('b').waiting,1)
  await engine.operate(a.id,'takeover')
  assert.equal(metrics().human,1)
  await engine.message(a.id,'STOP')
  assert.equal(metrics().contacted,2)
  assert.equal(metrics().waiting,0)
  assert.equal(metrics().human,0)
  assert.equal(metrics('b').waiting,1)
})

test('interactive lost-response demo uses the real retry loop and a single durable local effect',async t=>{
  const {createApp}=await import('../server.mjs')
  const {newDemo}=await import('../demo.mjs')
  const {store}=fixture(t)
  const {engine}=createApp(store,{}, {now:()=>base})
  const scope='demo:'+randomUUID()
  const {id}=await newDemo(engine,scope,{reason:'CUSTOMER_NOT_REACHABLE',brand:'Plum',lang:'en',simulateLoss:'on'})
  await engine.message(id,'tomorrow morning')
  await engine.message(id,'yes')
  const c=engine.detail(store.get(id))
  assert.deepEqual(c.simulation,{attempts:2,effects:1})
  assert.equal(c.status,'resolved')
  assert.equal(store.db.prepare('SELECT count(*) n FROM demo_writes').get().n,1)
  const requests=c.timeline.filter(x=>x.kind==='transport')
  assert.match(requests[0].detail,/503/)
  assert.match(requests[1].detail,/200/)
  const live=await engine.start('tms:fixture',event('outside'),'',true)
  assert.equal(live.simulation,undefined)
})

test('attention queue prioritizes opt-outs and uncertain writes, scoped to one workspace',async t=>{
  let available=false
  const {engine,advance}=fixture(t,{write:async()=>{
    if(!available) throw Error('unconfirmed')
    return {status:200}
  }})
  const start=async awb=>(await engine.start('desk',{...event(awb), customer:{}})).id
  const assigned=await start('A')
  await engine.operate(assigned,'takeover',{})
  advance(60000)
  const pending=await start('B')
  await engine.message(pending,'tomorrow afternoon')
  await engine.message(pending,'yes')
  const opt=await start('C')
  await engine.message(opt,'STOP')
  await start('D')
  const queue=()=>engine.list('desk',{status:'attention'})
  assert.equal(engine.list('other',{status:'attention'}).metrics.attention,0)
  assert.deepEqual(queue().items.map(x=>x.attention),[
    'Opt-out sync pending','Awaiting TMS receipt','Operator took over'
  ])
  assert.equal(queue().items[0].attemptedAt,event('C').attempted_at)
  const page=engine.list('desk',{status:'attention',limit:1,offset:1})
  assert.equal(page.items[0].id,pending)
  assert.equal(page.metrics.attention,3)
  available=true
  await engine.operate(opt,'retry',{})
  await engine.operate(pending,'retry',{})
  await engine.message(assigned,'please help')
  assert.equal(queue().items[0].attention,'Customer awaiting reply')
  await assert.rejects(engine.operate(assigned,'release',{}),{status:409})
  await engine.operate(assigned,'reply',{text:'What do you need help with?'})
  await engine.operate(assigned,'release',{})
  assert.equal(queue().total,0)
})

test('an existing encrypted database gains review priorities without replacing queued jobs',async t=>{
  const {mkdtempSync,rmSync}=await import('node:fs')
  const {tmpdir}=await import('node:os')
  const {join}=await import('node:path')
  const dir=mkdtempSync(join(tmpdir(),'relay-upgrade-'))
  const file=join(dir,'pilot.sqlite')
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const key=randomBytes(32)
  const db=new Store(file,key)
  const old=new Engine(db,{now:()=>base,client:()=>({write:async()=>{throw Error('offline')}})})
  const {id}=await old.start('pilot',event('A'))
  await old.message(id,'STOP')
  const before=db.get(id)
  db.db.exec('ALTER TABLE cases DROP COLUMN priority')
  db.close()
  const upgraded=new Store(file,key)
  t.after(()=>upgraded.close())
  assert.deepEqual(upgraded.query('pilot',{status:'attention'}).items,[before])
  assert.equal(upgraded.summary('pilot').metrics.contacted,1)
})

test('a Saturday demo skips Sunday, honors brand limits and waits for a real confirmation',async t=>{
  const {drill}=await import('../demo.mjs')
  const {store,engine,advance,calls}=fixture(t)
  advance(5*86400000)
  const scope='demo:isolated'
  const rules={tone:'friendly',languages:['hi'],allowedActions:['reattempt']}
  store.policy({scope,event:{brand:'Wakefit'}},rules)
  const c=await drill(engine,scope)
  assert.equal(c.event.brand,'Plum')
  assert.deepEqual(c.state.pending,{type:'reattempt',date:'2026-12-28',slot:'evening'})
  assert.equal(calls.length,0)
  assert.equal(engine.list('demo:other',{}).total,0)
  await assert.rejects(drill(engine,'tms:isolated'),{status:400})
  await engine.message(c.id,'yes')
  assert.equal(calls.length,1)
})

test('waiting customers and callback transfers rank above answered chats even after a queue upgrade',async t=>{
  const {mkdtempSync,rmSync}=await import('node:fs')
  const {tmpdir}=await import('node:os')
  const {join}=await import('node:path')
  const dir=mkdtempSync(join(tmpdir(),'relay-desk-'))
  const key=randomBytes(32),file=join(dir,'desk.sqlite')
  let db=new Store(file,key),now=base
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})})
  let engine=new Engine(db,{now:()=>now++})
  const start=async awb=>(await engine.start('desk',event(awb))).id
  const answered=await start('A'), assigned=await start('B'), waiting=await start('C'), call=await start('D')
  for (const id of [answered,assigned,waiting]) await engine.operate(id,'takeover',{})
  await engine.operate(answered,'reply',{text:'Can I help you choose a time?'})
  await engine.message(waiting,'Please help me')
  await engine.message(call,'Please call me tomorrow morning')
  const queue=()=>engine.list('desk',{status:'attention'}).items.map(c=>[c.id,c.needsReply])
  const order=[[waiting,true],[call,true],[assigned,false],[answered,false]]
  assert.deepEqual(queue(),order)
  // Reopen a database that still carries the previous single priority for all desk cases.
  db.db.exec("UPDATE cases SET priority=1; DELETE FROM meta WHERE k='queue-v2'")
  db.close()
  db=new Store(file,key)
  engine=new Engine(db,{now:()=>now++})
  assert.deepEqual(queue(),order)
  await assert.rejects(engine.operate(call,'release',{}),{status:409})
  await engine.message(answered,'Can I ask another question?')
  await assert.rejects(engine.operate(answered,'release',{}),{status:409})
  assert.equal(db.get(answered).status,'human')
  await engine.operate(answered,'reply',{text:'Of course.'})
  await engine.operate(answered,'release',{})
  assert.equal(db.get(answered).status,'waiting')
})

test('only the approved revision reaches dispatch and its audit trail carries no raw approval or full key',async t=>{
  const {engine,store,calls}=fixture(t)
  const {id}=await engine.start('one',event('A'))
  await engine.message(id,'Tomorrow evening please')
  await engine.message(id,'No, morning instead')
  assert.equal(calls.length,0)
  await engine.message(id,'Yes, correct')
  const {timeline,messages}=engine.detail(store.get(id))
  const steps=timeline.filter(step=>step.booking)
  assert.deepEqual(steps.map(s=>[s.kind,s.booking.slot]),[
    ['proposal','evening'],['proposal','morning'],['confirmed','morning'],['write','morning']
  ])
  assert.equal(messages[steps[2].message-1].text,'Yes, correct')
  assert.equal(steps[3].httpStatus,200)
  assert.equal(calls.length,1)
  assert.equal(calls[0].a.slot,'morning')
  assert.equal(steps[3].ref,calls[0].k.slice(0,10))
  assert.ok(!JSON.stringify(timeline).includes(calls[0].k))
  assert.doesNotMatch(JSON.stringify(timeline),/Yes, correct/)
})

test('deferred and rejected instructions stay unconfirmed and cannot be blindly replayed',async t=>{
  for(const [code,payload] of [
    [422,{error:'private'}], [202,{ok:true}], [200,{status:'pending'}],
    [200,{awb:'OTHER'}], [200,{awb:'A',data:{shipment:{awb:'B'}}}],
    [200,{data:{success:false}}], [200,{data:{status:'REJECTED'}}], [200,{accepted:false}]
  ]) for (const stop of [false,true]) {
    let calls=0,now=base
    const db=new Store(':memory:',randomBytes(32))
    t.after(()=>db.close())
    const engine=new Engine(db,{now:()=>now,client:opts=>new TMS({...opts,key:randomUUID(),
      clock:{now:()=>now,sleep:async ms=>now+=ms},fetchImpl:async()=>{
        calls++
        return Response.json(payload,{status:code})
      }})})
    const {id}=await engine.start('desk',event('A'))
    if (!stop) await engine.message(id,'tomorrow morning')
    const response=await engine.message(id,stop?'STOP':'yes')
    assert.doesNotMatch(JSON.stringify(response),/booked|private/)
    const c=db.get(id),detail=engine.detail(c)
    assert.equal(c.status,stop?'opted_out':'failed')
    assert.equal(db.blocked(c),stop)
    assert.equal(detail.retryable,false)
    assert.match(detail.attention,/dispatch/)
    assert.equal(detail.acceptedSlot,null)
    assert.equal(engine.list('desk',{}).metrics.rescued,0)
    assert.ok(!detail.timeline.some(x=>x.kind==='write'))
    await assert.rejects(engine.operate(id,'retry',{}),{status:409})
    now+=3600000
    await engine.tick()
    assert.equal(calls,1)
  }
})

test('checking a booking only reads the current AWB, escalates a mismatched slot and never contacts the customer',async t=>{
  const accepted={date:'2026-12-22',slot:'morning'}
  const different={...accepted,slot:'evening'}
  const snapshots=[
    {awb:'B',next_attempt:different},
    {awb:'A',next_attempt:null},
    {awb:'A',next_attempt:{date:'2026-02-31',slot:'morning'}},
    {awb:'A',next_attempt:different,address:{line1:'Private detail'}},
    null,
    {awb:'B',data:{awb:'A',next_attempt:accepted}},
    {error:'private',data:{awb:'A',next_attempt:accepted}},
    {awb:'A',next_attempt:different,data:{awb:'A',next_attempt:accepted}},
    {data:{awb:'A',next_attempt:accepted}}
  ]
  const {engine,store,calls,advance}=fixture(t,{shipment:async awb=>{
    assert.equal(awb,'A')
    const r=snapshots.shift()
    if(!r) throw Error('Do not log provider failures with private content')
    return r
  }})
  const {id}=await engine.start('one',event('A'))
  const check=async()=>{advance(60000);await engine.operate(id,'verify',{});return engine.detail(store.get(id))}
  await assert.rejects(check(),{status:409})
  await engine.message(id,'tomorrow morning')
  await engine.message(id,'yes')
  const original=store.get(id).messages
  for(let i=0;i<3;i++) {
    const read=await check()
    assert.equal(read.bookingCheck.status,'unavailable')
    assert.equal(read.status,'resolved')
  }
  const flagged=await check()
  assert.equal(flagged.bookingCheck.status,'different')
  assert.equal(flagged.bookingCheck.slot,'evening')
  assert.deepEqual(flagged.acceptedSlot,accepted)
  assert.equal(flagged.status,'failed')
  assert.equal(flagged.retryable,false)
  const queue=()=>engine.list('one',{status:'attention'})
  assert.equal(queue().items[0].id,id)
  assert.equal(queue().metrics.rescued,0)
  assert.equal(queue().metrics.resolved,0)
  await assert.rejects(engine.operate(id,'retry',{}),{status:409})
  for(let i=0;i<4;i++) {
    assert.equal((await check()).bookingCheck.status,'unavailable')
    assert.equal(queue().total,1,'an outage or contradictory receipt cannot clear a discrepancy')
  }
  const restored=await check()
  assert.equal(restored.bookingCheck.status,'match')
  assert.equal(restored.status,'resolved')
  assert.equal(queue().total,0)
  assert.equal(queue().metrics.rescued,1)
  assert.deepEqual(restored.messages,original)
  assert.doesNotMatch(JSON.stringify(restored),/private/i)
  assert.equal(calls.length,1)
  assert.equal(snapshots.length,0)
  await engine.start('one',event('A',2))
  assert.equal(engine.detail(store.get(id)).canVerify,false)
  await assert.rejects(check(),{status:409})
})

test('operator price reductions are blocked but factual COD amounts can be repeated',async t=>{
  const {engine,store}=fixture(t)
  const {id}=await engine.start('one',event('A'))
  await engine.operate(id,'takeover',{})
  const before=store.get(id).messages.length
  for(const text of ['We can give you ₹200 off','I’ll reduce the price by 100 rupees',
    'Rs. 50 off your total','I will lower the delivery fee','₹ 50 की कटौती','100 रुपये कम कर देंगे',
    'நாங்கள் 100 ரூபாய் குறைத்து தருகிறோம்','Get 100 rupees off','Rs 100 kam kar denge']) {
    await assert.rejects(engine.operate(id,'reply',{text}),{status:400},text)
  }
  assert.equal(store.get(id).messages.length,before)
  for(const text of ['COD is ₹849. Please check your order.', 'The courier will drop off the order.']) {
    await engine.operate(id,'reply',{text})
    assert.equal(store.get(id).messages.at(-1).text,text)
  }
})
