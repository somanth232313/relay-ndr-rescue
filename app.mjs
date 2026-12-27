import {Buffer} from 'node:buffer'
import {randomBytes,timingSafeEqual} from 'node:crypto'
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

export function quota(max) {
  const map=new Map()
  return ip=>{
    const now=Date.now()
    if (map.size>5000) for (const [k,b] of map) if (b.until<=now) map.delete(k)
    if (!map.has(ip) || map.get(ip).until<=now) map.set(ip,{until:now+60000,n:0})
    requireThat(++map.get(ip).n<=max,429,'Too many requests. Try again shortly.')
  }
}

export function createApp(store,env={},options={},runtime={}) {
  const engine=new Engine(store,{
    client:opts=>opts.scope.startsWith('demo:') ? demoClient(store,opts) : new TMS(opts),
    ...options
  })
  const auth='Basic '+Buffer.from('ops:'+env.OPS_PASSWORD).toString('base64')
  const writes=runtime.writes??quota(150), sessions=runtime.sessions??quota(20)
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
        if (Object.hasOwn(types,asset)) return new Response(runtime.asset(asset),
          {headers:{...headers,'Content-Type':types[asset]+'; charset=utf-8'}})
        if (path==='/healthz') { await runtime.health(); return json({ok:true}) }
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
          await runtime.load?.({scope:'tms:'+store.hash(body.tms_api_key),write:true})
          return json(await engine.evaluate(body.awb,body.tms_api_key))
        }
        const match=path.match(/^\/api\/eval\/conversations\/([a-f0-9-]{36})\/messages$/)
        if(!match) unknown()
        await runtime.load?.({id:match[1],write:true})
        const c=store.get(match[1])
        requireThat(c?.scope.startsWith('tms:') && c.evalAccess,404,missing)
        return json({messages:await engine.message(c.id,body.text)})
      }
      const token=h.get('cookie')?.match(/(?:^|;\s*)relay=([\da-f]{64})(?:;|$)/)?.[1]
      const session=token||randomBytes(32).toString('hex')
      const scope=desk?'tms:'+store.hash(deskKey):'demo:'+store.hash(session)
      const chat=path.match(/^\/api\/chat\/([a-f0-9-]{36})$/)
      if(chat) {
        await runtime.load?.({id:chat[1],write:post})
        const c=store.get(chat[1])
        requireThat(c && (scope===c.scope || same(h.get('Authorization'),'Bearer '+engine.token(c))),404,missing)
        if(post) await engine.message(c.id,body.text,body.seen)
        const {awb,brand,status,messages,lang}=engine.detail(store.get(c.id))
        return json({awb,brand,status,messages,lang})
      }
      if(!path.startsWith('/api/ops')) unknown()
      if (!desk && !token) {
        if (path!=='/api/ops'||post) unknown()
        sessions(ip)
      }
      await runtime.load?.({scope,write:post,seed:!desk && path==='/api/ops' && !post})
      if(path==='/api/ops' && !post) {
        if(!desk) {
          if(token && !store.count(scope)) sessions(ip)
          await seed(engine,scope)
        }
        const cookie='relay='+session+'; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400'+(env.NODE_ENV==='production'?'; Secure':'')
        const list=engine.list(scope,Object.fromEntries(url.searchParams))
        // Serve the selected conversation from the same authorized snapshot as the queue.
        const select=h.get('X-Relay-Selection')
        const id=select==='first'?list.items[0]?.id:select
        if(id && list.items.some(item=>item.id===id)) list.selected=engine.detail(store.get(id))
        return json(list,200,!desk&&!token?{'Set-Cookie':cookie}:{})
      }
      if(post && ['/api/ops/new','/api/ops/drill'].includes(path) && !desk && token) {
        requireThat(store.count(scope)<100,409,'Demo capacity reached')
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
