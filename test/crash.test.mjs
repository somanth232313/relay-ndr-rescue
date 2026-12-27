import test from 'node:test'
import assert from 'node:assert/strict'
import {fork} from 'node:child_process'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {randomBytes} from 'node:crypto'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {Engine} from '../engine.mjs'
import {Store} from '../store.mjs'
import {TMS} from '../tms.mjs'

const start=Date.parse('2026-12-21T12:00:00+05:30')
const event={awb:'SHIP1',ndr_id:'CASE1',brand:'Example',reason_code:'CUSTOMER_NOT_REACHABLE'}
function open({file,key,baseUrl},time) {
  const store=new Store(file,Buffer.from(key,'hex'))
  const clock={now:()=>time}
  return new Engine(store,{now:clock.now,client:opts=>new TMS({...opts,baseUrl,clock})})
}

if(process.argv[2]==='--booking-child' && process.send) {
  const [options]=await once(process,'message')
  const engine=open(options,start)
  const {id}=await engine.start('local',event,'local-test')
  await engine.message(id,'tomorrow evening')
  await engine.message(id,'no, morning instead')
  // The parent withholds its HTTP response. Exit without closing the DB,
  // running a transport error handler or storing a local acknowledgement.
  process.once('message',signal=>{if(signal==='committed') process.exit(86)})
  await engine.message(id,'yes')
  assert.fail('first process received a reply')
} else test('a process exit after HTTP commit recovers one corrected booking with the identical key', {timeout:15000}, async t=>{
  const attempts=[],ledger=new Map()
  let child
  const server=createServer(async(req,res)=>{
    let body=''
    for await(const part of req) body+=part
    const key=req.headers['idempotency-key']
    attempts.push({key,method:req.method,path:req.url,body})
    if(!ledger.has(key)) ledger.set(key,body)
    if(attempts.length===1) return child.send('committed')
    res.writeHead(200,{'Content-Type':'application/json'})
    res.end('{"ok":true}')
  })
  t.after(()=>{server.closeAllConnections();server.close()})
  try {await once(server.listen(0,'127.0.0.1'),'listening')}
  catch(err) {
    if(err.code==='EPERM') return t.skip('Loopback listening blocked by this environment')
    throw err
  }
  const dir=mkdtempSync(join(tmpdir(),'relay-exit-'))
  const options={file:join(dir,'db.sqlite'),key:randomBytes(32).toString('hex'),
    baseUrl:'http://127.0.0.1:'+server.address().port}
  let engine
  t.after(()=>{
    engine?.store.close()
    rmSync(dir,{recursive:true,force:true})
  })
  child=fork(new URL(import.meta.url),['--booking-child'],{execArgv:[],timeout:10000})
  const exit=once(child,'exit')
  child.send(options)
  assert.deepEqual(await exit,[86,null])
  assert.equal(attempts.length,1)
  engine=open(options,start+61000)
  const read=()=>engine.store.byEvent('local',event.ndr_id)
  const interrupted=read()
  assert.ok(attempts[0].key)
  assert.equal(interrupted.job.id,attempts[0].key)
  assert.equal(interrupted.acceptedSlot,undefined)
  assert.equal(interrupted.messages.at(-1).role,'customer')
  await engine.tick()
  await engine.tick()
  assert.equal(attempts.length,2)
  assert.deepEqual(attempts[1],attempts[0])
  assert.equal(attempts[0].method,'POST')
  assert.equal(attempts[0].path,'/v1/shipments/SHIP1/reattempt')
  assert.equal(ledger.size,1)
  const {date,slot}=JSON.parse(ledger.get(attempts[0].key))
  assert.deepEqual({date,slot},{date:'2026-12-22',slot:'morning'})
  const recovered=read()
  assert.equal(recovered.status,'resolved')
  assert.deepEqual(recovered.acceptedSlot,{date,slot})
  assert.equal(recovered.messages.length,interrupted.messages.length+1)
  assert.equal(recovered.timeline.filter(e=>e.kind==='write').length,1)
})
