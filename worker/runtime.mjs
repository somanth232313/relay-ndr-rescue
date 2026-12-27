import {Buffer} from 'node:buffer'
import {Workspace} from './store.mjs'
import {createApp,quota} from '../app.mjs'
import {TMS} from '../tms.mjs'
import {demoClient} from '../demo.mjs'

const writes=quota(150),sessions=quota(20)
const failure=status=>Response.json({error:'Service unavailable. Please retry shortly.'},
  {status,headers:{'Cache-Control':'no-store'}})

function application(db,key,env,asset,fetchImpl) {
  const store=new Workspace(db,key)
  const {engine,handle}=createApp(store,{NODE_ENV:'production',EVAL_ENABLED:env.EVAL_ENABLED},{
    client:opts=>opts.scope.startsWith('demo:') ? demoClient(store,opts) :
      new TMS({...opts,bucket:store.bucket,fetchImpl})
  },{
    asset,writes,sessions,
    health:()=>db.prepare('SELECT 1 FROM workspace LIMIT 1').first(),
    async load(options) {
      await store.load(options)
      // A write can cancel overdue work. Let the inbound turn or takeover go first.
      if(!options.write && store.owner && store.due(Date.now()).length) {
        await engine.tick()
        await store.checkpoint(true)
      }
    }
  })
  return {store,engine,handle}
}

// Sweep bounded work even if the customer closed their tab. The same timers
// also run on workspace access, including the desk's normal refresh cycle.
async function sweep(db,key,env,fetchImpl,onlyScope) {
  const now=Date.now()
  const scopes=onlyScope?[{scope:onlyScope}]:(await db.prepare(`SELECT scope FROM workspace
    WHERE due<=? AND until_ms<=? ORDER BY due LIMIT 4`).bind(now,now).all()).results
  for(const {scope} of scopes) {
    const {store,engine}=application(db,key,env,undefined,fetchImpl)
    try {
      await store.load({scope,write:true})
      await engine.tick()
      await store.checkpoint(true)
    } finally { await store.unlock() }
  }
}

export function worker(asset,fetchImpl) {
  return {
    async fetch(request,env,ctx) {
      if(!env.DB || !/^[a-f0-9]{64}$/i.test(env.DATA_KEY??'')) return failure(503)
      const key=Buffer.from(env.DATA_KEY,'hex')
      const db=env.DB
      const {store,handle}=application(db,key,env,asset,fetchImpl)
      try {
        if(request.method==='POST') {
          if(Number(request.headers.get('content-length'))>16384)
            return Response.json({error:'Request too large'},{status:413})
          const parts=[]
          let bytes=0
          for await (const part of request.body??[]) {
            if((bytes+=part.byteLength)>16384) return Response.json({error:'Request too large'},{status:413})
            parts.push(part)
          }
          request=new Request(request.url,{headers:request.headers,method:'POST',body:Buffer.concat(parts)})
        }
        const response=await handle(request,request.headers.get('CF-Connecting-IP')||'shared')
        const pending=response.ok && request.method==='POST' && store.owner && store.due(Date.now()).length
        if(response.ok) await store.checkpoint(true)
        else await store.saveBudget()
        if(pending || (request.method==='GET' && new URL(request.url).pathname==='/healthz')) {
          ctx.waitUntil(sweep(db,key,env,fetchImpl,pending?store.scope:null).catch(()=>console.error('Timer sweep deferred')))
        }
        return response
      } catch (error) {
        return failure(error.public?error.status:503)
      } finally { await store.unlock().catch(()=>{}) }
    }
  }
}
