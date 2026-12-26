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
