// Optional runtime check. A local Worker uses real D1 bindings and an in-memory courier.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {randomBytes,randomUUID} from 'node:crypto'
import {Miniflare} from 'miniflare'

const key=randomUUID()
const writes=new Set()
const mf=new Miniflare({
  script:readFileSync('dist/server/index.js','utf8'),modules:true,
  compatibilityDate:'2026-04-01',compatibilityFlags:['nodejs_compat'],
  d1Databases:['DB'],bindings:{EVAL_ENABLED:'true',DATA_KEY:randomBytes(32).toString('hex')},
  async outboundService(req) {
    if(req.headers.get('Authorization')!=='Bearer '+key) return Response.json({},{status:401})
    const url=new URL(req.url)
    if(req.method==='GET' && url.pathname==='/v1/ndr') {
      return Response.json({data:[{awb:'TEST',ndr_id:'SYNTHETIC',brand:'Example',reason_code:'COD_NOT_READY',
        payment_mode:'COD',customer:{preferred_language:'ta'}}],next_page:null})
    }
    if(req.method==='POST' && url.pathname==='/v1/shipments/TEST/payment-mode') {
      const id=req.headers.get('Idempotency-Key')
      if(!id || (await req.json()).mode!=='prepaid') return Response.json({},{status:400})
      writes.add(id)
      return Response.json({ok:true})
    }
    return Response.json({},{status:404})
  }
})
try {
  const db=await mf.getD1Database('DB')
  for(const sql of readFileSync('drizzle/0000_workspace.sql','utf8').split('--> statement-breakpoint'))
    await db.prepare(sql).run()
  let cookie=''
  async function call(path,body) {
    const r=await mf.dispatchFetch('https://relay.example'+path,{
      headers:{cookie,'content-type':'application/json','X-Relay-Selection':'first'},
      ...body?{method:'POST',body:JSON.stringify(body)}:{}})
    assert.equal(r.status,200,path)
    cookie=r.headers.get('set-cookie')?.split(';')[0]??cookie
    return r.json()
  }
  const inbox=await call('/api/ops')
  assert.equal(inbox.total,12)
  assert.equal((await call('/api/ops')).selected.id,inbox.selected.id)
  const drill=await call('/api/ops/drill',{})
  const done=await call('/api/ops/'+drill.id+'/message',{text:'Yes, correct'})
  assert.deepEqual(done.simulation,{attempts:2,effects:1})
  const verified=await call('/api/ops/'+drill.id+'/verify',{})
  assert.equal(verified.bookingCheck.status,'match')
  assert.equal(verified.bookingCheck.slot,done.acceptedSlot.slot)
  assert.equal(verified.bookingCheck.date,done.acceptedSlot.date)
  const root='/api/eval/conversations'
  const {conversation_id}=await call(root,{awb:'TEST',tms_api_key:key})
  const path=root+'/'+conversation_id+'/messages'
  const proposal=await call(path,{text:'ஆன்லைனில் பணம் செலுத்தலாமா?'})
  assert.match(proposal.messages[0].text,/இணைய/)
  assert.equal(writes.size,0)
  await call(path,{text:'ஆம்'})
  assert.equal(writes.size,1)
  assert.deepEqual((await call(path,{text:'ஆம்'})).messages,[])
  console.log('Workers runtime passed inbox persistence, replay, evaluation, Tamil payment and duplicate approval.')
} finally {
  await mf.dispose()
}
