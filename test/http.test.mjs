import assert from 'node:assert/strict'
import {randomBytes,randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {createServer} from 'node:http'
import test from 'node:test'
import {createApp,httpAdapter} from '../server.mjs'
import {Store} from '../store.mjs'
import {TMS} from '../tms.mjs'

async function listen(t,handler) {
  const server=createServer(handler).listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>{server.closeAllConnections(); server.close()})
  return 'http://127.0.0.1:'+server.address().port
}

test('both HTTP hooks through native fetch to a separate simulated TMS, with read-back and response loss',async t=>{
  const key=randomUUID()
  const shipments={
    A:['CUSTOMER_NOT_REACHABLE','hi'], B:['ADDRESS_ISSUE','en'], C:['CUSTOMER_REFUSED','hinglish'],
    D:['COD_NOT_READY','ta'], E:['FUTURE_DELIVERY_REQUESTED','en']
  }
  const ledger=new Map(),pins=[]
  let first=true,posts=0,baseUrl
  try {
    baseUrl=await listen(t,async(req,res)=>{
      const url=new URL(req.url,'http://local')
      const send=(value,status=200)=>{
        res.writeHead(status,{'Content-Type':'application/json'})
        res.end(JSON.stringify(value))
      }
      if(req.headers.authorization!=='Bearer '+key) return send({error:'private'},401)
      if(url.pathname==='/v1/ndr') {
        const awb=url.searchParams.get('awb')
        const [reason_code,preferred_language]=shipments[awb]
        return send({events:[{awb,ndr_id:'ndr-'+awb,attempt_no:1,reason_code,brand:'Sample',
          address:{city:'Bengaluru'},payment_mode:'COD',customer:{preferred_language}}],next_page:null})
      }
      if(url.pathname.startsWith('/v1/pincodes/')) {
        const pin=url.pathname.split('/').at(-1)
        pins.push(pin)
        return send({pincode:pin,serviceable:pin==='560038'})
      }
      const [,,,awb,endpoint]=url.pathname.split('/')
      if(req.method==='GET') return send({timeline:[...ledger.values()].filter(x=>x.awb===awb)})
      const id=req.headers['idempotency-key']
      if(!id) return send({},400)
      let body=''
      for await(const data of req) body+=data
      posts++
      const item={awb,endpoint,body:JSON.parse(body)}
      if(ledger.has(id) && JSON.stringify(ledger.get(id))!==JSON.stringify(item)) return send({},409)
      ledger.set(id,item)
      // The courier action exists even though the caller receives no HTTP response.
      if(first) {first=false; return req.socket.destroy()}
      send({ok:true})
    })
  } catch(err) {
    if(err.code==='EPERM') return t.skip('Loopback listening blocked by this environment')
    throw err
  }
  const db=new Store(':memory:',randomBytes(32))
  t.after(()=>db.close())
  const now=()=>Date.parse('2026-12-21T08:30:00+05:30')
  const clock={now,sleep:ms=>new Promise(r=>setTimeout(r,ms))}
  const app=createApp(db,{EVAL_ENABLED:'true'},{now,client:opts=>new TMS({...opts,baseUrl,clock})})
  const api=await listen(t,httpAdapter(app.handle))+'/api/eval/conversations'
  const post=async(url,data)=>{
    const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})
    assert.equal(response.status,200)
    const result=await response.json()
    assert.ok(result.messages.every(m=>typeof m.text==='string'))
    return result
  }
  const auditor=new TMS({key,baseUrl,clock})
  for(const [awb,turns,endpoint] of [
    ['A',['कल शाम','कल सुबह','हाँ'],'reattempt'],
    ['B',['Flat 8, Lake Road, near SBI ATM, PIN 56003','560039','560038','Yes'],'address'],
    ['C',['Wapas bhejo','Haan'],'rto'],
    ['D',['ஆன்லைனில் பணம் செலுத்தலாமா?','ஆம்'],'payment-mode'],
    ['E',['STOP'],'opt-out']
  ]) {
    const start=await post(api,{awb,tms_api_key:key})
    assert.equal(start.messages.length,1)
    const message=text=>post(api+'/'+start.conversation_id+'/messages',{text})
    for(const turn of turns.slice(0,-1)) {
      assert.ok((await message(turn)).messages.length)
      assert.equal(ledger.size,Object.keys(shipments).indexOf(awb))
    }
    const replies=await Promise.all([message(turns.at(-1)),message(turns.at(-1))])
    assert.equal(replies.flatMap(x=>x.messages).length,1)
    const {timeline}=await auditor.shipment(awb)
    assert.equal(timeline.length,1)
    assert.equal(timeline[0].endpoint,endpoint)
    const {body}=timeline[0]
    if(awb==='A') {assert.equal(body.date,'2026-12-22');assert.equal(body.slot,'morning')}
    if(awb==='B') assert.deepEqual(body,{line1:'Flat 8, Lake Road',city:'Bengaluru',landmark:'SBI ATM',pincode:'560038'})
    if(awb==='D') assert.deepEqual(body,{mode:'prepaid'})
    if(awb==='E') assert.deepEqual((await message('hello')).messages,[])
  }
  assert.deepEqual(pins,['560039','560038'])
  assert.equal(posts,6)
  assert.equal(ledger.size,5)
})
