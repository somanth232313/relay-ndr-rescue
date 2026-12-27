// Each stop races the genuine transport, with a paused test clock instead of an external courier.
import test from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes,randomUUID} from 'node:crypto'
import {Store} from '../store.mjs'
import {Engine} from '../engine.mjs'
import {TMS} from '../tms.mjs'

for (const wait of ['quota', 'backoff', 'response']) {
  for (const same of [false,true]) {
    test('STOP during '+wait+' on '+(same?'the same':'a sibling')+' shipment blocks new payment attempts',async t=>{
      const db=new Store(':memory:',randomBytes(32))
      t.after(()=>db.close())
      const paused=Promise.withResolvers(), resume=Promise.withResolvers()
      const key=randomUUID()
      let time=Date.parse('2026-12-22T11:30:00+05:30')
      const clock={now:()=>time,sleep:async ms=>{
        if(wait!=='response') {
          paused.resolve()
          await resume.promise
        }
        time+=ms
      }}
      const requests=[]
      const fetchImpl=async (url,request)=>{
        if(request.method==='GET') return Response.json({})
        const action=url.split('/').at(-1)
        requests.push(action)
        if(action==='payment-mode') {
          if(wait==='backoff' && requests.length===1) return new Response(null,{status:500})
          if(wait==='response') { paused.resolve(); await resume.promise }
        }
        return Response.json({ok:true})
      }
      const client=opts=>new TMS({...opts,clock,fetchImpl})
      const engine=new Engine(db,{now:clock.now,client})
      const start=awb=>engine.start('tenant',{awb,ndr_id:awb,reason_code:'COD_NOT_READY',brand:'Pilot',
        payment_mode:'COD',customer:{phone:'9000000000'}},key)
      const first=await start('FIRST')
      const other=same?first:await start('SECOND')
      await engine.message(first.id,'send a payment link')
      if(wait==='quota') {
        const transport=client({key})
        for(let i=0;i<30;i++) await transport.shipment('FIRST')
      }
      const booking=engine.message(first.id,'yes')
      await paused.promise
      const stop=engine.message(other.id,'STOP')
      // Let the sibling record suppression before releasing the in-flight request.
      await new Promise(resolve=>setImmediate(resolve))
      if (!same) assert.equal(db.blocked(first),true)
      resume.resolve()
      const [replies,ack]=await Promise.all([booking,stop])
      assert.deepEqual(requests.filter(a=>a==='payment-mode'),wait==='quota'?[]:['payment-mode'])
      assert.equal(requests.filter(a=>a==='opt-out').length,1)
      assert.deepEqual(replies,[])
      assert.equal(ack.length,1)
      const c=db.get(first.id)
      assert.equal(c.status,same?'opted_out':'suppressed')
      assert.equal(c.job,null)
      assert.equal(c.interrupted.action.type,'prepaid')
      assert.equal(engine.list('tenant',{}).metrics.rescued,0)
      if(wait==='response') assert.ok(c.timeline.some(e=>e.kind==='write' && /accepted/.test(e.detail)))
      time+=600000
      await engine.tick()
      assert.deepEqual(await engine.message(first.id,'yes'),[])
      assert.equal(requests.length,wait==='quota'?1:2)
    })
  }
}

test('a queued STOP preempts a pending response on the same chat after a slow PIN check',async t=>{
  const db=new Store(':memory:',randomBytes(32))
  t.after(()=>db.close())
  const lookingUp=Promise.withResolvers(),resume=Promise.withResolvers()
  const writes=[]
  const engine=new Engine(db,{client:()=>({
    checkPin:async()=>{ lookingUp.resolve(); await resume.promise; return true },
    write:async(e,a)=>{writes.push(a.type);return {status:200}}
  })})
  const {id}=await engine.start('tenant',{awb:'A',ndr_id:'E',reason_code:'ADDRESS_ISSUE',brand:'Demo'})
  const draft=engine.message(id,'House 9, Birch Lane, near Pond, 560030')
  await lookingUp.promise
  const stop=engine.message(id,'STOP')
  resume.resolve()
  assert.deepEqual(await draft,[])
  assert.equal((await stop).length,1)
  assert.deepEqual(writes,['opt_out'])
  assert.equal(db.get(id).status,'opted_out')
  assert.equal(engine.incomingStops.size,0)
})
