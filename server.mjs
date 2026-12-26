import {createServer} from 'node:http'
import {randomBytes,timingSafeEqual} from 'node:crypto'
import {mkdirSync,existsSync,readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {Store} from './store.mjs'
import {Engine,requireThat} from './engine.mjs'
import {TMS,TMSError} from './tms.mjs'
import {demoClient,newDemo,seed,drill} from './demo.mjs'

const headers={
  'Content-Security-Policy':"default-src 'self'; connect-src 'self'; img-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','Cache-Control':'no-store'
}
function json(body,status=200,extra={}) {
  return Response.json(body,{status,headers:{...headers,...extra}})
}
function same(a,b) {
  const x=Buffer.from(a||''), y=Buffer.from(b||'')
  return x.length===y.length && timingSafeEqual(x,y)
}
const types={'/index.html':'text/html','/app.js':'text/javascript','/style.css':'text/css','/pattern.svg':'image/svg+xml'}
const unknown=()=>requireThat(false,404,'Not found')
const missing='Unknown conversation'

function quota(max) {
  const map=new Map()
  return ip=>{
    const now=Date.now()
    if (map.size>5000) for (const [k,b] of map) if (b.until<=now) map.delete(k)
    if (!map.has(ip) || map.get(ip).until<=now) map.set(ip,{until:now+60000,n:0})
    requireThat(++map.get(ip).n<=max,429,'Too many requests. Try again shortly.')
  }
}

export function createApp(store,env={},options={}) {
  const engine=new Engine(store,{
    client:opts=>opts.scope.startsWith('demo:') ? demoClient(store,opts) : new TMS(opts),
    ...options
  })
  const auth='Basic '+Buffer.from('ops:'+env.OPS_PASSWORD).toString('base64')
  const writes=quota(150), sessions=quota(20)
  const deskKey=env.TMS_API_KEY
  if (deskKey && !(env.OPS_PASSWORD?.length>=16)) throw new Error('Set OPS_PASSWORD (16+ characters)')
  async function handle(request,ip='testing') {
    try {
      const url=new URL(request.url)
      const path=url.pathname
      const post=request.method==='POST'
      const h=request.headers
      requireThat(post || request.method==='GET',405,'Method not allowed')
      const desk=path==='/desk' || (path.startsWith('/api/ops') && h.get('X-Relay-Desk')==='1')
      if (desk) {
        if(!deskKey) unknown()
        if(!same(h.get('Authorization'),auth)) return json({error:'Operator access required'},401,{'WWW-Authenticate':'Basic realm="Relay"'})
      }
      if (!post) {
        const asset=path==='/' || path==='/desk' || /^\/chat\/[\w-]+\/?$/.test(path) ? '/index.html':path
        if (Object.hasOwn(types,asset)) return new Response(readFileSync(new URL('./public'+asset, import.meta.url)),
          {headers:{...headers,'Content-Type':types[asset]+'; charset=utf-8'}})
        if (path==='/healthz') { store.db.prepare('SELECT 1').get(); return json({ok:true}) }
      }
      let body={}
      if (post) {
        writes(ip)
        requireThat(h.get('sec-fetch-site')!=='cross-site',403,'Cross-site request refused')
        requireThat(h.get('content-type')?.split(';')[0].trim()==='application/json',415,'Expected application/json')
        const input=await request.text()
        requireThat(Buffer.byteLength(input)<=16384,413,'Request too large')
        try { body=JSON.parse(input) } catch { requireThat(false,400,'Invalid JSON') }
        requireThat(body && typeof body==='object' && !Array.isArray(body))
      }
      if(path.startsWith('/api/eval/')) {
        if (!post || env.EVAL_ENABLED!=='true') unknown()
        if(path==='/api/eval/conversations') {
          requireThat(typeof body.awb==='string' && /^[A-Za-z0-9_-]{1,128}$/.test(body.awb) &&
            typeof body.tms_api_key==='string' && /^[!-~]{1,1024}$/.test(body.tms_api_key))
          return json(await engine.evaluate(body.awb,body.tms_api_key))
        }
        const match=path.match(/^\/api\/eval\/conversations\/([a-f0-9-]{36})\/messages$/)
        if(!match) unknown()
        const c=store.get(match[1])
        requireThat(c?.scope.startsWith('tms:') && c.evalAccess,404,missing)
        return json({messages:await engine.message(c.id,body.text)})
      }
      const token=h.get('cookie')?.match(/(?:^|;\s*)relay=([\da-f]{64})(?:;|$)/)?.[1]
      const session=token||randomBytes(32).toString('hex')
      const scope=desk?'tms:'+store.hash(deskKey):'demo:'+store.hash(session)
      const chat=path.match(/^\/api\/chat\/([a-f0-9-]{36})$/)
      if(chat) {
        const c=store.get(chat[1])
        requireThat(c && (scope===c.scope || same(h.get('Authorization'),'Bearer '+engine.token(c))),404,missing)
        if(post) await engine.message(c.id,body.text)
        const {awb,brand,status,messages,lang}=engine.detail(store.get(c.id))
        return json({awb,brand,status,messages,lang})
      }
      if(path==='/api/ops' && !post) {
        if(!desk) {
          if(!token || !store.db.prepare('SELECT 1 FROM cases WHERE scope=? LIMIT 1').get(scope)) sessions(ip)
          await seed(engine,scope)
        }
        const cookie='relay='+session+'; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400'+(env.NODE_ENV==='production'?'; Secure':'')
        return json(engine.list(scope,Object.fromEntries(url.searchParams)),200,!desk&&!token?{'Set-Cookie':cookie}:{})
      }
      if(post && ['/api/ops/new','/api/ops/drill'].includes(path) && !desk && token) {
        requireThat(store.db.prepare('SELECT count(*) n FROM cases WHERE scope=?').get(scope).n<100,409,'Demo capacity reached')
        const c=path==='/api/ops/drill'?await drill(engine,scope):await newDemo(engine,scope,body)
        return json(engine.detail(c))
      }
      if(post && desk && path==='/api/ops/sync') {
        void engine.poll(deskKey)
        return json({ok:true},202)
      }
      const ops=path.match(/^\/api\/ops\/([a-f0-9-]{36})(?:\/(message|takeover|release|reply|retry|policy))?$/)
      if(!ops || post!==!!ops[2]) unknown()
      const c=store.get(ops[1])
      requireThat(c?.scope===scope,404,missing)
      if(post) {
        requireThat(!desk || ops[2]!=='message',403,'Use the customer chat link')
        await engine.operate(c.id,ops[2],body)
      }
      return json(engine.detail(store.get(c.id)))
    } catch(e) {
      if(e.public) return json({error:e.message},e.status)
      if(e instanceof TMSError) return json({error:e.message},e.status>=400 && e.status<=599?e.status:502)
      console.error('Request failed · internal error')
      return json({error:'Request failed. Refresh and try again.'},500)
    }
  }
  return {engine,handle}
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
