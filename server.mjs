import {createServer} from 'node:http'
import {randomBytes} from 'node:crypto'
import {mkdirSync,existsSync,readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {Store} from './store.mjs'
import {createApp as createHandler} from './app.mjs'
export function createApp(store,env={},options={}) {
  return createHandler(store,env,options,{
    health:()=>store.db.prepare('SELECT 1').get(),
    asset:path=>readFileSync(new URL('./public'+path, import.meta.url))
  })
}
// Keep the HTTP adapter thin so the same request handler is testable in-process.
export function httpAdapter(handle) {
  return async (req,res)=>{
    try {
      let size=0
      const chunks=[]
      for await (const part of req) {
        size+=part.length
        if (size>16384) {
          res.writeHead(413,{'Content-Type':'application/json',Connection:'close'})
          res.end('{"error":"Request too large"}')
          return
        }
        chunks.push(part)
      }
      const request=new Request('http://relay.local'+req.url,{method:req.method,headers:req.headers,
        body:chunks.length?Buffer.concat(chunks):undefined})
      const response=await handle(request,req.socket.remoteAddress)
      res.writeHead(response.status,Object.fromEntries(response.headers))
      res.end(Buffer.from(await response.arrayBuffer()))
    } catch {
      if (!res.headersSent) res.writeHead(400)
      res.end()
    }
  }
}

function boot(env) {
  const dir=resolve(env.DATA_DIR||'data')
  mkdirSync(dir,{recursive:true,mode:0o700})
  let key=env.DATA_KEY
  if(!key && env.NODE_ENV!=='production') {
    const file=resolve(dir,'local.key')
    if(!existsSync(file)) writeFileSync(file,randomBytes(32).toString('hex'),{flag:'wx',mode:0o600})
    key=readFileSync(file,'utf8').trim()
  }
  if(!/^[0-9a-f]{64}$/i.test(key||'')) throw new Error('DATA_KEY must be 32 random bytes encoded as hex')
  const store=new Store(resolve(dir,'relay.sqlite'),Buffer.from(key,'hex'))
  const {handle,engine}=createApp(store,env)
  const server=createServer(httpAdapter(handle))
  const port=Number(env.PORT||3000)
  const host=env.HOST||'127.0.0.1'
  const runTimers=async()=>{
    try { await engine.tick() } catch { console.error('Scheduler error · retrying next pass') }
    setTimeout(runTimers,10000).unref()
  }
  server.listen(port,host,()=>{
    console.log('Relay listening on port '+port)
    runTimers()
    if(env.TMS_API_KEY) {
      void engine.poll(env.TMS_API_KEY)
      setInterval(()=>engine.poll(env.TMS_API_KEY),300000).unref()
    }
  })
}
if(import.meta.main) boot(process.env)
