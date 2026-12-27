import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {randomBytes,randomUUID} from 'node:crypto'
import {worker} from '../worker/runtime.mjs'
import {Workspace} from '../worker/store.mjs'

// Run the actual migration, lease SQL and transactions using a local D1-shaped adapter.
function database(t) {
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  db.exec(readFileSync(new URL('../drizzle/0000_workspace.sql',import.meta.url),'utf8'))
  const prepare=(sql,args=[])=>{
    const s=db.prepare(sql)
    return {bind:(...args)=>prepare(sql,args),first:()=>s.get(...args)??null,
      all:()=>({results:s.all(...args)}),run:()=>({meta:s.run(...args)})}
  }
  return {prepare,batch(statements){
    db.exec('BEGIN')
    try {
      const changes=statements.map(s=>s.run())
      db.exec('COMMIT')
      return changes
    } catch(e) {db.exec('ROLLBACK');throw e}
  }}
}

function fixture(t,remote) {
  const DB=database(t)
  const key=randomBytes(32)
  const env={DATA_KEY:key.toString('hex'),EVAL_ENABLED:'true',DB}
  const pending=[]
  async function request(path,body,cookie='') {
    const req=new Request('https://relay.example'+path,{
      method:body?'POST':'GET',headers:{cookie,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined})
    // Construct a fresh Worker every time; nothing can rely on process memory.
    const res=await worker(()=>'',remote).fetch(req,env,{waitUntil:p=>pending.push(p)})
    return {status:res.status,cookie:res.headers.get('set-cookie')?.split(';')[0],body:await res.json()}
  }
  return {request,DB,key,pending}
}

async function makeDue({DB,key},id) {
  const store=new Workspace(DB,key)
  await store.load({id,write:true})
  const c=store.get(id)
  c.due=Date.now()-1
  store.save(c)
  await store.checkpoint(true)
}

test('a STOP arriving after a crash interrupts a due courier command before any replay',async t=>{
  const calls=[]
  let loseReceipt=false
  const f=fixture(t,async(url,options)=>{
    if(options.method==='GET') return Response.json({data:[{awb:'A',ndr_id:'test',brand:'Example',
      reason_code:'COD_NOT_READY',payment_mode:'COD'}]})
    const action=new URL(url).pathname.split('/').at(-1)
    calls.push(action)
    if(calls.length===1) loseReceipt=true
    return Response.json({ok:true})
  })
  const batch=f.DB.batch.bind(f.DB)
  f.DB.batch=statements=>{
    if(loseReceipt) { loseReceipt=false; throw Error('crash after courier accepted') }
    return batch(statements)
  }
  const root='/api/eval/conversations'
  const {body:{conversation_id:id}}=await f.request(root,{awb:'A',tms_api_key:randomUUID()})
  const path=root+'/'+id+'/messages'
  await f.request(path,{text:'pay online'})
  assert.equal((await f.request(path,{text:'yes'})).status,503)
  await makeDue(f,id)
  assert.equal((await f.request(path,{text:'STOP'})).status,200)
  assert.deepEqual(calls,['payment-mode','opt-out'])
  const after=new Workspace(f.DB,f.key)
  await after.load({id})
  const c=after.get(id)
  assert.equal(c.status,'opted_out')
  assert.equal(c.interrupted.action.type,'prepaid')
  assert.equal(c.outcome,undefined)
  assert.equal(c.due,null)
})

test('inbound chat, demo messages and takeover cancel a stale reminder before it is posted',async t=>{
  const f=fixture(t)
  const {cookie,body:{items}}=await f.request('/api/ops')
  const other=items.find(c=>c.status==='waiting'&&!c.action)
  for(const action of ['chat','message','takeover']) {
    const {body:{id}}=await f.request('/api/ops/new',{brand:'Plum',reason:'COD_NOT_READY',lang:'en'},cookie)
    await makeDue(f,id)
    if(action==='chat') await makeDue(f,other.id)
    const path='/api/ops/'+id
    const response=await f.request(action==='chat'?'/api/chat/'+id:path+'/'+action,
      action==='takeover'?{}:{text:'STOP'},cookie)
    assert.equal(response.status,200)
    await Promise.all(f.pending)
    const after=new Workspace(f.DB,f.key)
    await after.load({id:other.id})
    assert.equal(after.get(other.id).timeline.filter(x=>x.kind==='reminder').length,1)
    const {body}=await f.request(path,null,cookie)
    assert.equal(body.status,action==='takeover'?'human':'opted_out')
    assert.equal(body.timeline.some(x=>x.kind==='reminder'),false)
  }
})

test('failed lookups charge the tenant and preserve Retry-After across fresh Workers',async t=>{
  let calls=0
  const f=fixture(t,async()=>{
    if(++calls===1) return Response.json({data:[]})
    if(calls===2) return Response.json({data:[{awb:'A',ndr_id:'test',brand:'Example',
      reason_code:'COD_NOT_READY',payment_mode:'COD'}]})
    return new Response(null,{status:429,headers:{'Retry-After':'180'}})
  })
  const token=randomUUID()
  const lookup=awb=>f.request('/api/eval/conversations',{awb,tms_api_key:token})
  assert.equal((await lookup('B')).status,404)
  const {body:{conversation_id:id}}=await lookup('A')
  assert.equal((await lookup('C')).status,429)
  assert.equal((await lookup('D')).status,429)
  assert.equal(calls,3)
  const after=new Workspace(f.DB,f.key)
  await after.load({id})
  assert.equal(after.bucket.times.length,3)
  assert.ok(after.bucket.cooldown>Date.now()+120000)
  assert.equal(after.count(after.scope),1)
  assert.equal(after.get(id).event.awb,'A')
})

test('saving the request budget after an error publishes no partial case or route',async t=>{
  const {DB,key}=fixture(t)
  const scope='tms:isolated', store=new Workspace(DB,key)
  await store.load({scope,write:true})
  store.save({id:'saved',scope,due:123})
  await store.checkpoint()
  store.save({id:'saved',scope,due:null})
  store.save({id:'unfinished',scope})
  store.bucket.times.push(Date.now())
  await store.saveBudget()
  const after=new Workspace(DB,key)
  await after.load({id:'saved',write:true})
  assert.equal(after.bucket.times.length,1)
  assert.equal(after.get('saved').due,123)
  assert.equal(after.count(scope),1)
  assert.equal(DB.prepare('SELECT due FROM workspace').first().due,123)
  assert.equal(DB.prepare("SELECT id FROM route WHERE id='unfinished'").first(),null)
  await after.unlock()
})

test('worker preserves encrypted isolated workspaces, recovery drill and timer handoff between requests',async t=>{
  const {request,DB,key,pending}=fixture(t)
  const {body:initial,cookie}=await request('/api/ops')
  assert.equal(initial.total,12)
  const drill=await request('/api/ops/drill',{},cookie)
  assert.equal(drill.body.pending.type,'reattempt')
  const url='/api/ops/'+drill.body.id
  const second=await request('/api/ops')
  assert.equal((await request(url,null,second.cookie)).status,404)
  const result=await request(url+'/message',{text:'yes'},cookie)
  assert.deepEqual(result.body.simulation,{attempts:2,effects:1})
  assert.equal((await request(url,null,cookie)).body.status,'resolved')
  const store=new Workspace(DB,key)
  await store.load({id:drill.body.id,write:true})
  const c=store.all().find(x=>x.status==='waiting'&&!x.replied)
  c.due=Date.now()-1
  store.save(c)
  await store.checkpoint(true)
  await request('/healthz')
  await Promise.all(pending)
  const updated=(await request('/api/ops/'+c.id,null,cookie)).body
  assert.equal(updated.timeline.filter(x=>x.kind==='reminder').length,1)
  for(const row of DB.prepare('SELECT payload FROM workspace').all().results)
    assert.ok(!Buffer.from(row.payload).includes(drill.body.awb))
})

test('worker eval holds the write lease through TMS acknowledgement and persists the intent first',async t=>{
  const token=randomUUID()
  let count=0,queued
  const {request,DB,key}=fixture(t,async(url,opts)=>{
    if(opts.headers.Authorization!=='Bearer '+token) return Response.json({},{status:401})
    if(opts.method==='GET') return Response.json({events:[{awb:'TEST1',brand:'Example',ndr_id:'test',
      reason_code:'COD_NOT_READY',payment_mode:'COD',customer:{preferred_language:'ta'}}]})
    const observer=new Workspace(DB,key)
    await observer.load({id})
    queued=observer.get(id).job
    count++
    await new Promise(r=>setTimeout(r,50))
    return Response.json({ok:true})
  })
  const root='/api/eval/conversations'
  const start=await request(root,{awb:'TEST1',tms_api_key:token})
  const id=start.body.conversation_id
  assert.equal(start.status,200)
  const path=root+'/'+id+'/messages'
  await request(path,{text:'Can I pay online?'})
  assert.equal(count,0)
  const replies=await Promise.all([request(path,{text:'Yes'}),request(path,{text:'Yes'})])
  assert.equal(count,1)
  assert.equal(queued.action.type,'prepaid')
  assert.deepEqual(replies.map(r=>r.status),[200,200])
  assert.equal(replies.flatMap(r=>r.body.messages).length,1)
  const observer=new Workspace(DB,key)
  await observer.load({id})
  assert.equal(observer.get(id).status,'resolved')
  assert.equal(observer.bucket.times.length,2)
  assert.ok(!Buffer.from(DB.prepare('SELECT payload FROM workspace').first().payload).includes(token))
})

test('an expired worker lease cannot overwrite a newer owner or publish a dangling route',async t=>{
  const {DB,key}=fixture(t)
  const a=new Workspace(DB,key),b=new Workspace(DB,key)
  await a.load({scope:'demo:old',write:true})
  a.save({id:'expired',scope:a.scope})
  DB.prepare('UPDATE workspace SET until_ms=0').run()
  await b.load({scope:a.scope,write:true})
  b.save({id:'current',scope:b.scope})
  await b.checkpoint(true)
  await assert.rejects(a.checkpoint(true),{status:503})
  assert.deepEqual(DB.prepare('SELECT id FROM route').all().results.map(x=>x.id),['current'])
})

test('old key-only demo receipts still deduplicate, and new slot records survive another Worker',async t=>{
  const {DB,key}=fixture(t)
  const scope='demo:historical',writer=new Workspace(DB,key)
  await writer.load({scope,write:true})
  writer.commands=new Set(['old-key'])
  await writer.checkpoint(true)
  const restored=new Workspace(DB,key)
  await restored.load({scope,write:true})
  assert.equal(restored.demoWrite('old-key','new'),0)
  assert.equal(restored.demoReceipt('old-key'),null)
  assert.equal(restored.demoWrite('fresh-key','morning'),1)
  await restored.checkpoint(true)
  const reader=new Workspace(DB,key)
  await reader.load({scope})
  assert.equal(reader.demoReceipt('fresh-key'),'morning')
  assert.equal(reader.demoReceipt('old-key'),null)
})
