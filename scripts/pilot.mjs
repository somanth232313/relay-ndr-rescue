import {readFileSync, mkdtempSync, rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {randomBytes} from 'node:crypto'
import assert from 'node:assert/strict'
import {Engine} from '../engine.mjs'
import {Store} from '../store.mjs'
import {TMS} from '../tms.mjs'

const events=readFileSync(process.argv[2]||'../pilot/ndr_events.jsonl','utf8').trim().split(/\r?\n/).map(x=>JSON.parse(x))
assert.ok(events.length>0)
const dir=mkdtempSync(join(tmpdir(),'relay-pilot-'))
const db=new Store(join(dir,'bench.sqlite'),randomBytes(32))
try {
  let calls=0, simulatedMs=0
  const clock={now:()=>simulatedMs,sleep:async ms=>simulatedMs+=ms}
  const client=opts=>new TMS({...opts,clock,fetchImpl:async url=>{
    const params=new URL(url).searchParams
    const page=Number(params.get('page')), per=Number(params.get('per_page'))
    assert.equal(per,50)
    calls++
    return Response.json({events:events.slice((page-1)*per,page*per),next_page:page*per<events.length?page+1:null})
  }})
  const key=randomBytes(16).toString('hex')
  const engine=new Engine(db,{client})
  const scope='tms:'+db.hash(key)
  const run=async()=>{
    const start=performance.now()
    await engine.poll(key)
    assert.equal(engine.sync.error,null)
    return Math.round(performance.now()-start)
  }
  const ingestMs=await run(), replayMs=await run()
  const latency=[]
  for(let i=0;i<60;i++){
    const start=performance.now()
    const list=engine.list(scope,{limit:40,offset:40*(i%10)})
    assert.equal(list.total,events.length)
    latency.push(performance.now()-start)
  }
  const rows=db.db.prepare('SELECT id, payload FROM cases').all()
  assert.ok(rows.every(row=>db.open(row).messages.length===1))
  assert.equal(calls,Math.ceil(events.length/50)*2)
  latency.sort((a,b)=>a-b)
  console.log(JSON.stringify({node:process.version,uniqueNdrs:rows.length,openings:rows.length,calls,simulatedMs,
    ingestMs,replayMs,listP50Ms:+latency[29].toFixed(2),listP95Ms:+latency[56].toFixed(2),
    peakRssMiB:Math.round(process.resourceUsage().maxRSS/1024)},null,2))
} finally {
  db.close()
  rmSync(dir,{recursive:true,force:true})
}