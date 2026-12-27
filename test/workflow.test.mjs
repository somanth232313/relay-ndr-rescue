import test from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Store} from '../store.mjs'
import {createApp,httpAdapter} from '../server.mjs'
import {Engine} from '../engine.mjs'
import {TMS} from '../tms.mjs'
import {Readable} from 'node:stream'

const base=Date.parse('2026-12-21T03:00:00Z')
const event=(awb,phone='9999999999')=>({awb,ndr_id:'NDR'+awb,customer:{phone,preferred_language:'en'},
  brand:'Plum',reason_code:'CUSTOMER_NOT_REACHABLE',address:{city:'Chennai',line1:'Private Street'},payment_mode:'COD'})
const store=t=>{const s=new Store(':memory:',randomBytes(32)); t.after(()=>s.close());return s}
function api(handle) {
  return async (path,data,headers={},status=200)=>{
    const response=await handle(new Request('http://localhost'+path,{method:data==null?'GET':'POST',
      headers:{'Content-Type':'application/json',...headers},body:data==null?undefined:JSON.stringify(data)}))
    const result=await response.json()
    assert.equal(response.status,status,JSON.stringify(result.error))
    return result
  }
}
const endpoint='/api/eval/conversations'
test('exact hooks through TMS adapter handle two simultaneous confirmations and a lost ACK',async t=>{
  const db=store(t)
  let time=base
  const clock={now:()=>time,sleep:async ms=>time+=ms}
  const keys=new Set()
  const sent=[]
  const key=randomBytes(32).toString('hex')
  const client=opts=>new TMS({...opts,clock,fetchImpl:async(url,init)=>{
    assert.equal(init.headers.Authorization,'Bearer '+key)
    const u=new URL(url)
    if (u.pathname==='/v1/ndr') return Response.json({items:[event(u.searchParams.get('awb'))]})
    assert.equal(u.pathname,'/v1/shipments/A1/reattempt')
    keys.add(init.headers['Idempotency-Key'])
    sent.push(JSON.parse(init.body))
    if(sent.length===1) throw Error('simulated response loss')
    return Response.json({ok:true})
  }})
  const app=createApp(db,{EVAL_ENABLED:'true'},{client,now:clock.now})
  const request=api(app.handle)
  const payload={awb:'A1',tms_api_key:key}
  const start=await request(endpoint,payload)
  assert.deepEqual(Object.keys(start).sort(),['conversation_id','messages'])
  assert.equal((await request(endpoint,payload)).conversation_id,start.conversation_id)
  const send=text=>request(endpoint+'/'+start.conversation_id+'/messages',{text})
  assert.match((await send('tomorrow morning')).messages[0].text,/2026-12-22/)
  assert.match((await send('No, evening instead')).messages[0].text,/evening/)
  assert.equal(sent.length,0)
  const responses=await Promise.all([send('Yes'),send('Yes')])
  assert.deepEqual(responses.map(r=>r.messages.length),[1,0])
  assert.equal(sent.length,2)
  assert.equal(keys.size,1)
  assert.deepEqual(sent[0],sent[1])
  assert.equal(sent[0].slot,'evening')
  const c=db.get(start.conversation_id)
  assert.equal(c.status,'resolved')
  assert.equal(c.timeline.filter(x=>x.kind==='transport').length,2)
  const visible=JSON.stringify(app.engine.detail(c))
  for(const secret of [key,'9999999999','Private Street']) assert.ok(!visible.includes(secret))
  assert.ok(!Buffer.from(db.db.prepare('SELECT payload FROM cases').get().payload).includes(key))
})

test('single reminder, durable handoff, operator pause, contact-wide STOP and no further reminders',async t=>{
  const db=store(t)
  const calls=[]
  let now=base
  const engine=new Engine(db,{now:()=>now,reminder:100,handoff:100,client:()=>({
    write:async(e,a)=>{calls.push(a.type); return {status:200}}
  })})
  const {id}=await engine.start('one',event('A'))
  now+=100
  await Promise.all([engine.tick(),engine.tick()])
  assert.equal(db.get(id).messages.length,2)
  now+=100
  await engine.tick()
  assert.equal(db.get(id).status,'human')
  assert.deepEqual(await engine.message(id,'tomorrow evening'),[])
  await assert.rejects(engine.operate(id,'reply',{text:'Free delivery'}))
  await engine.operate(id,'reply',{text:'Checking with our team.'})
  const other=await engine.start('one',event('B'))
  assert.equal((await engine.message(id,'STOP')).length,1)
  assert.deepEqual(await engine.message(id,'STOP'),[])
  await assert.rejects(engine.operate(id,'reply',{text:'hi'}))
  now+=200
  await engine.tick()
  assert.deepEqual(calls,['opt_out'])
  assert.equal(db.get(other.id).messages.length,1)
  assert.equal((await engine.start('one',event('C'))).opening.length,0)
  assert.equal((await engine.start('two',event('C'))).opening.length,1)
})

test('persistent retry reuses identical command after store restart and reports no premature success',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'relay-test-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const path=join(dir,'db.sqlite'), key=randomBytes(32)
  let now=base
  const jobs=[]
  const opts={now:()=>now,client:()=>({write:async(e,a,k)=>{
    jobs.push({a,k})
    if (jobs.length===1) throw Object.assign(Error('timeout'),{retryable:true})
    return {status:200}
  }})}
  const first=new Store(path,key)
  const before=new Engine(first,opts)
  const {id}=await before.start('tenant',event('ship'),'test-secret')
  await before.message(id,'online payment')
  await before.message(id,'yes')
  assert.equal(first.get(id).status,'failed')
  assert.ok(!first.get(id).outcome)
  first.close()
  assert.throws(()=>new Store(path,randomBytes(32)),/Wrong data/)
  const second=new Store(path,key)
  now+=150000
  await new Engine(second,opts).tick()
  assert.equal(second.get(id).outcome,'prepaid')
  assert.equal(jobs.length,2)
  assert.deepEqual(jobs[0],jobs[1])
  second.close()
})

test('demo is isolated, bearer chat cannot operate the desk, brand rules bind stale drafts',async t=>{
  const db=store(t)
  const {handle}=createApp(db)
  const request=api(handle)
  const res=await handle(new Request('http://relay/api/ops'))
  const auth={Cookie:res.headers.get('Set-Cookie').split(';')[0]}
  const list=await res.json(), id=list.items[0].id
  assert.equal(list.mode,'demo')
  assert.equal(list.metrics.contacted,12)
  assert.equal(list.items[0].action,'reattempt')
  const path='/api/ops/'+id
  const d=await request(path,null,auth)
  const token={Authorization:'Bearer '+d.chatToken}
  await request(path,null,token,404)
  await request('/api/chat/'+id,null,{},404)
  await request('/api/ops?status=waiting&limit=1',null,auth).then(x=>assert.equal(x.items.length,1))
  await request(path+'/policy',{...d.policy,allowedActions:['prepaid']},auth)
  const updated=await request('/api/chat/'+id,{text:'Yes'},token)
  assert.equal(updated.status,'human')
  assert.ok(!('timeline' in updated))
  await request(path+'/reply',{text:'Let me check'},auth)
  await request(path+'/release',{},auth)
  await request(path+'/takeover',{},auth)
  const c=await request('/api/ops/new',{reason:'COD_NOT_READY',lang:'ta',brand:'Plum'},auth)
  assert.match(c.messages[0].text,/\p{Script=Tamil}/u)
  await request(endpoint+'/'+id+'/messages',{text:'yes'},auth,404)
})

test('desk authentication, eval gating, malformed input and oversized request rejection',async t=>{
  const db=store(t)
  const env={OPS_PASSWORD:'test-only-operator-phrase',TMS_API_KEY:'local-fixture'}
  const {handle}=createApp(db,env)
  const request=api(handle)
  await request('/api/ops',null,{'X-Relay-Desk':'1'},401)
  const desk=await request('/api/ops',null,{'X-Relay-Desk':'1',Authorization:'Basic '+Buffer.from('ops:'+env.OPS_PASSWORD).toString('base64')})
  assert.equal(desk.mode,'sandbox')
  assert.equal(desk.total,0)
  await request(endpoint,{}, {},404)
  await request(endpoint,{'text':'x'.repeat(20000)}, {},413)
  await request(endpoint,{}, {'Sec-Fetch-Site':'cross-site'},403)
  await request(endpoint,{}, {'Content-Type':'text/plain'},415)
  const enabled=api(createApp(db,{EVAL_ENABLED:'true'}).handle)
  await enabled(endpoint,{awb:'../A',tms_api_key:'no'}, {},400)
  await enabled(endpoint,{awb:'safe',tms_api_key:'x\nY'}, {},400)
  await enabled(endpoint,[],{},400)
})

test('server adapter serves page assets, chat shell, health, and blocks private files',async t=>{
  const {handle}=createApp(store(t))
  for(const path of ['/','/chat/dummy','/app.js','/pattern.svg','/style.css','/healthz','/.env','/data/relay.sqlite']) {
    const req=Object.assign(Readable.from([]),{method:'GET',headers:{},url:path,socket:{}})
    let status,body
    await httpAdapter(handle)(req,{writeHead(code){status=code},end(data){body=data}})
    assert.equal(status,path==='/.env'||path.startsWith('/data/')?404:200,path)
    assert.ok(body?.length>0)
  }
})

test('inbox and selected detail share one snapshot without leaking other workspaces or reordering on first refresh',async t=>{
  const db=store(t)
  const {handle,engine}=createApp(db)
  const headers={'X-Relay-Selection':'first'}
  const page=await handle(new Request('http://relay/api/ops',{headers}))
  const {selected,items}=await page.json()
  assert.equal(selected.id,items[0].id)
  assert.equal(selected.pending.type,'reattempt')
  assert.equal(db.due(Date.now()).length,0)
  await engine.tick()
  const auth={Cookie:page.headers.get('Set-Cookie').split(';')[0]}
  const request=api(handle)
  const again=await request('/api/ops',null,{...headers,...auth})
  assert.equal(again.selected.id,selected.id)
  const hidden={'X-Relay-Selection':selected.id}
  assert.equal((await request('/api/ops',null,hidden)).selected,undefined)
  assert.equal((await request('/api/ops?status=human',null,{...hidden,...auth})).selected,undefined)
})

test('a draft cannot confirm a different proposal in either customer view',async t=>{
  const db=store(t)
  const {handle}=createApp(db,{}, {now:()=>base})
  const request=api(handle)
  const res=await handle(new Request('http://relay/api/ops'))
  const auth={Cookie:res.headers.get('Set-Cookie').split(';')[0]}
  for(const desk of [true,false]) {
    const d=await request('/api/ops/drill',{},auth)
    const seen=d.messages.length
    const chat='/api/chat/'+d.id
    const bearer={Authorization:'Bearer '+d.chatToken}
    const path='/api/ops/'+d.id
    const [corrected,stale]=await Promise.all([
      request(chat,{text:'Cancel it',seen},bearer),
      request(desk?path+'/message':chat,{text:'Yes, correct',seen},desk?auth:bearer,409)
    ])
    assert.match(stale.error,/Review/)
    assert.equal(db.get(d.id).state.pending.type,'rto')
    assert.equal(db.get(d.id).job,undefined)
    assert.equal(db.get(d.id).messages.length,corrected.messages.length)
    await request(chat,{text:'yes',seen:String(corrected.messages.length)},bearer,409)
    const stopped=await request(chat,{text:'STOP',seen},bearer)
    assert.equal(stopped.status,'opted_out')
    assert.ok(!db.get(d.id).outcome)
  }
})

test('a stale operator reply requires review, while timeline-only policy changes keep its version',async t=>{
  const db=store(t),engine=new Engine(db,{now:()=>base})
  const {id}=await engine.start('pilot',event('A'))
  await engine.operate(id,'takeover',{})
  const draft={text:'How can I help?',seen:db.get(id).messages.length}
  await engine.message(id,'I have a question')
  await assert.rejects(engine.operate(id,'reply',draft),{status:409})
  assert.equal(db.get(id).messages.at(-1).role,'customer')
  draft.seen=db.get(id).messages.length
  await engine.operate(id,'policy',db.policy(db.get(id)))
  await engine.operate(id,'reply',draft)
  assert.equal(db.get(id).messages.at(-1).text,draft.text)
})

test('customer shortcuts share the IST calendar, carry no desk fields and respect takeover and brand policy',async t=>{
  const db=store(t)
  const {handle}=createApp(db,{}, {now:()=>Date.parse('2026-12-26T11:00:00+05:30')})
  const request=api(handle)
  const res=await handle(new Request('http://relay/api/ops'))
  const auth={Cookie:res.headers.get('Set-Cookie').split(';')[0]}
  for(const [lang,slot,yes,human] of [
    ['hi','सुबह','हाँ, सही है','इंसान से बात करनी है'],
    ['hinglish','subah','Haan sahi hai','Operator se baat karni hai'],
    ['ta','காலை','ஆம், சரி','உதவியாளர் வேண்டும்'],
    ['en','morning','Yes, correct','Talk to an agent']
  ]) {
    const create=()=>request('/api/ops/new',{brand:'Wakefit',reason:'CUSTOMER_NOT_REACHABLE',lang},auth)
    const d=await create()
    const path='/api/chat/'+d.id, bearer={Authorization:'Bearer '+d.chatToken}
    const start=await request(path,null,bearer)
    assert.deepEqual(Object.keys(start).sort(),['awb','brand','choices','lang','messages','status'])
    assert.deepEqual(start.choices.days,['2026-12-28','2026-12-29'])
    const text=start.choices.days[0]+' '+slot
    const proposal=await request(path,{text,seen:start.messages.length},bearer)
    assert.equal(proposal.lang,lang)
    assert.equal(proposal.status,'waiting')
    assert.deepEqual(proposal.choices,{confirm:true})
    assert.equal(db.get(d.id).outcome,undefined)
    const closed=await request(path,{text:yes,seen:proposal.messages.length},bearer)
    assert.equal(closed.status,'resolved')
    assert.ok(!closed.choices)
    assert.deepEqual(db.get(d.id).acceptedSlot,{date:'2026-12-28',slot:'morning'})
    const other=await create()
    const transfer=await request('/api/chat/'+other.id,{text:human},auth)
    assert.equal(transfer.status,'human')
    assert.ok(!transfer.choices)
  }
  const d=await request('/api/ops/new',{brand:'Wakefit',reason:'COD_NOT_READY',lang:'en'},auth)
  const path='/api/chat/'+d.id
  assert.equal((await request(path,null,auth)).choices.pay,true)
  await request('/api/ops/'+d.id+'/policy',{...d.policy,allowedActions:[]},auth)
  const restricted=await request(path,null,auth)
  assert.equal(restricted.choices.pay,false)
  assert.deepEqual(restricted.choices.days,[])
})

test('only the authenticated desk may read back a live booking, without exposing the shipment payload',async t=>{
  const db=store(t),seen=[]
  const env={OPS_PASSWORD:'operator-for-local-test',TMS_API_KEY:crypto.randomUUID(),EVAL_ENABLED:'true'}
  const app=createApp(db,env,{now:()=>base,client:opts=>new TMS({...opts,clock:{now:()=>base,sleep:async()=>{}},
    fetchImpl:async(url,req)=>{
      const path=new URL(url).pathname
      seen.push(req.method+' '+path)
      if (path==='/v1/ndr') return Response.json({data:[event('CHECK')]})
      if (req.method==='POST') return Response.json({ok:true})
      return Response.json({awb:'CHECK',next_attempt:{date:'2026-12-22',slot:'morning'},
        phone:'9999999999',address:'Private detail'})
    }})})
  const run=api(app.handle)
  const {conversation_id:id}=await run(endpoint,{awb:'CHECK',tms_api_key:env.TMS_API_KEY})
  for(const text of ['tomorrow morning','yes']) await run(endpoint+'/'+id+'/messages',{text})
  const path='/api/ops/'+id+'/verify'
  await run(path,{}, {},404)
  await run(path,{}, {'X-Relay-Desk':'1'},401)
  const checked=await run(path,{}, {'X-Relay-Desk':'1',Authorization:'Basic '+Buffer.from('ops:'+env.OPS_PASSWORD).toString('base64')})
  assert.equal(checked.bookingCheck.status,'match')
  assert.doesNotMatch(JSON.stringify(checked),/9999999999|Private detail/)
  assert.deepEqual(seen,['GET /v1/ndr','POST /v1/shipments/CHECK/reattempt','GET /v1/shipments/CHECK'])
})
