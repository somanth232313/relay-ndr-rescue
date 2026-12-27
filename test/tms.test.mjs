import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { TMS, TMSError } from '../tms.mjs'

const fixture = {
  awb: 'PKG-A_1', reason_code: 'ADDRESS_ISSUE', ndr_id: 'NDR1',
  address: { city: 'Pune', line1: 'private' }
}
const action = { type: 'reattempt', date: '2026-12-26', slot: 'morning' }
const start = Date.parse('2026-12-25T00:00:00+05:30')
const json = Response.json

function mock(responder, initial = start) {
  let time = initial
  const waits = [], calls = [], attempts = []
  const clock = {
    now: () => time,
    async sleep(ms) {
      waits.push(ms)
      const until = time + ms
      await setImmediate()
      time = Math.max(until, time)
    }
  }
  const options = {
    clock, key: 'test-' + crypto.randomUUID(),
    onAttempt(event) { attempts.push(event) },
    async fetchImpl(url, options) {
      const request = new Request(url, options)
      calls.push({ at: time, url: new URL(url), request })
      return responder(request, calls.length)
    }
  }
  return { client: new TMS(options), options, waits, calls, attempts, clock }
}

test('a lost response, 500 and truncated reply replay one booking with the same key and payload', async () => {
  const bookings = new Map()
  const { client, attempts, waits, calls, options } = mock(async (request, n) => {
    const key = request.headers.get('Idempotency-Key')
    if (!bookings.has(key)) bookings.set(key, await request.clone().json())
    if (n === 1) throw new TypeError('connection reset after commit')
    if (n === 2) return json({ info: 'private' }, { status: 500 })
    if (n === 3) return new Response('{"ok":')
    return json({ shipment: fixture, phone: 'private' }, {status: 201})
  })
  const receipt = await client.write(fixture, action, 'original-key')
  assert.deepEqual(receipt, { operation: 'reattempt', status: 201, attempts: 4 })
  assert.deepEqual(attempts.map(a => a.status), [503, 500, 502, 201])
  assert.equal(waits.length, 3)
  for (let i = 0; i < waits.length; i++) {
    assert.ok(waits[i] >= 200 * 2 ** i && waits[i] < 200 * 2 ** i + 150)
  }
  await new TMS(options).write(fixture, action, 'original-key')
  assert.equal(calls.length, 5)
  assert.equal(bookings.size, 1)
  for (const { url, request } of calls) {
    assert.equal(request.method, 'POST')
    assert.equal(request.headers.get('authorization'), 'Bearer ' + options.key)
    assert.equal(request.headers.get('idempotency-key'), 'original-key')
    assert.equal(request.headers.get('content-type'), 'application/json')
    assert.equal(url.pathname, '/v1/shipments/PKG-A_1/reattempt')
    assert.deepEqual(await request.json(), bookings.get('original-key'))
  }
  assert.equal(bookings.get('original-key').date, action.date)
  assert.equal(bookings.get('original-key').slot, action.slot)
  assert.ok(bookings.get('original-key').note)
  assert.doesNotMatch(JSON.stringify([client, attempts, receipt]), /private|original-key|test-/)
})

test('send only fields in the API contract, including original city', async () => {
  const {client, calls} = mock(() => new Response(null, {status: 204}))
  const address = { line1: 'B-21, Apartments', landmark: 'Gate 3', pincode: '411004' }
  for (const [type, endpoint, body] of [
    ['address_update', 'address', { ...address, city: 'Pune' }],
    ['prepaid', 'payment-mode', {mode:'prepaid'}],
    ['rto', 'rto', {reason:'Customer confirmed refusal in delivery chat'}],
    ['opt_out', 'opt-out', {}]
  ]) {
    await client.write(fixture, {type, ...address, city: 'changed', extra: 'private'}, 'key-' + type)
    const {url, request} = calls.at(-1)
    assert.equal(url.pathname, '/v1/shipments/PKG-A_1/' + endpoint)
    assert.deepEqual(await request.json(), body)
  }
})

test('reject malformed fields before sending or consuming quota, including IST day boundary', async () => {
  const {client, calls} = mock(() => json({}))
  for (const payload of [
    {type:'not_supported'}, {type:'address_update', line1:'bad', landmark:'', pincode:'1'},
    {...action, date:'2026-12-24'}, // UTC still the 24th
    {...action, date:'2026-12-27'}, // Sunday
    {...action, date:'2026-12-29'}, {...action, date:'not-a-date'}, {...action, slot:'now'}
  ]) await assert.rejects(client.write(fixture, payload, 'key'), {status:400, retryable:false})
  await assert.rejects(client.write(fixture, action, ''), {status:400})
  await assert.rejects(client.shipment('../bad'), {status:400})
  assert.throws(() => new TMS({key:'abc\r\n'}), TMSError)
  assert.throws(() => new TMS({key:'abc',baseUrl:'http://example.com'}), TMSError)
  assert.equal(calls.length, 0)
  await client.write(fixture, {...action,date:'2026-12-25'}, 'today')
  await client.write(fixture, {...action,date:'2026-12-28'}, 'last')
})

test('find uses direct AWB filter and never picks the first unrelated or closed NDR', async () => {
  const {client, calls} = mock(() => json({data:[
    {...fixture, awb:'other'}, fixture, {...fixture, awb:'closed',status:'CLOSED'}
  ],next_page:null}))
  assert.equal(await client.find('unknown'), null)
  assert.equal(await client.find('closed'), null)
  assert.deepEqual(await client.find(fixture.awb), fixture)
  assert.equal(calls.at(-1).url.searchParams.get('awb'), fixture.awb)
  assert.equal(calls.at(-1).url.searchParams.get('status'), 'open')
})

test('iterate all 2,000 events in 40 pages with quota held back for interactive actions', async () => {
  const { client, calls, waits } = mock((request, n) => json({
    data: { items: Array.from({length:50}, (_, i) => ({...fixture, awb:'batch-' + (n*50+i)})) },
    next_page: n < 40 ? String(n+1) : null
  }))
  const awbs = new Set()
  for await (const page of client.pages()) for (const event of page) awbs.add(event.awb)
  assert.equal(awbs.size, 2000)
  assert.equal(calls.length, 40)
  for (const [index, {url}] of calls.entries()) {
    assert.equal(url.pathname, '/v1/ndr')
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      status:'open', page:String(index+1), per_page:'50'
    })
  }
  assert.deepEqual(waits, [60000])
  assert.equal(calls[24].at, start)
  assert.equal(calls[25].at, start + 60000)
})

test('reject malformed pages and cursor loops instead of reporting a successful sync', async () => {
  for (const page of [{}, {events:[{}]}, {events:[fixture],next_page:1}, {items:[],next_page:'https://bad.invalid/'}]) {
    const {client, calls} = mock(() => json(page))
    await assert.rejects(Array.fromAsync(client.pages()), {status:502, retryable:false})
    assert.equal(calls.length, 1)
  }
})

test('two instances share a rolling quota, separate keys are independent', async () => {
  const { client, calls, options } = mock(() => json({data:fixture}))
  const second = new TMS(options)
  const unrelated = new TMS({...options,key:'another-test'})
  await Promise.all([
    ...Array.from({length:65}, (_, i) => (i%2 ? client : second).shipment(fixture.awb)),
    unrelated.shipment(fixture.awb)
  ])
  const times = calls.filter(c => c.request.headers.get('Authorization') === 'Bearer ' + options.key).map(c => c.at)
  assert.equal(times.length, 65)
  for (let i = 30; i < times.length; i++) assert.ok(times[i] - times[i-30] >= 60000)
  assert.equal(calls.filter(c => c.at === start).length, 31)
  TMS.prune(start + 3*60000)
})

test('per-key cooldown honors Retry-After in seconds and HTTP dates, even after the last retry', async () => {
  const {client, waits, options, calls} = mock((request, n) => {
    const delay = n === 1 ? '3' : n === 2 ? new Date(start + 8000).toUTCString() : '2'
    return n <= 5 ? new Response('private', {status:429,headers:{'Retry-After':delay}}) : json({})
  })
  await assert.rejects(client.shipment(fixture.awb), {status:429, retryable:true})
  assert.deepEqual(waits, [3000,5000,2000,2000])
  await new TMS(options).shipment(fixture.awb)
  assert.equal(calls[5].at - calls[4].at, 2000)
})

test('bad credentials, redirects, rejected actions and long cooldowns never spin or leak bodies', async () => {
  for (const status of [302,401,403,404,409,422,429]) {
    const {client,calls,attempts} = mock(() => new Response('private', {
      status, headers:{location:'https://unrelated.invalid/', 'retry-after':'7200'}
    }))
    await assert.rejects(client.shipment(fixture.awb), error => {
      assert.equal(error.status, status === 302 ? 502 : status)
      assert.equal(error.retryable, status === 429)
      assert.doesNotMatch(error.message + JSON.stringify(attempts), /private|test-/)
      return true
    })
    assert.equal(calls.length, 1)
    assert.equal(calls[0].request.redirect, 'manual')
  }
})

test('conflicting PIN evidence cannot approve an address', async () => {
  for (const body of [
    {valid:false,serviceable:true},
    {data:{serviceable:true,ok:false}},
    {serviceable:true,is_serviceable:false},
    {pincode:'400001',data:{pincode:'411004',serviceable:true}},
    {served:false,data:{is_serviceable:true}}
  ]) {
    const {client}=mock(()=>json(body))
    await assert.rejects(client.checkPin('411004'),{status:502})
  }
})

test('serviceability distinguishes an unserved PIN from an unavailable or malformed response', async () => {
  const {client,calls} = mock((request, n) => [
    json({serviceable:true}), json({data:{serviceable:false}}), new Response('',{status:404}),
    json({serviceable:'false'}), json({pincode:'400001',serviceable:true})
  ][n-1] ?? new Response('',{status:503}))
  assert.equal(await client.checkPin('00'), false)
  assert.equal(calls.length, 0)
  assert.equal(await client.checkPin('411004'), true)
  assert.equal(calls[0].url.pathname, '/v1/pincodes/411004')
  assert.equal(await client.checkPin('411004'), false)
  assert.equal(await client.checkPin('411004'), false)
  await assert.rejects(client.checkPin('411004'), {status:502})
  await assert.rejects(client.checkPin('411004'), {status:502})
  await assert.rejects(client.checkPin('411004'), {status:503, retryable:true})
  assert.equal(calls.length, 10)
})

test('native fetch recovers from socket loss after commit over loopback', async t => {
  const writes = new Set()
  let attempts = 0
  const server = createServer(async (req,res) => {
    for await (const _ of req) { /* drain before committing */ }
    writes.add(req.headers['idempotency-key'])
    if (++attempts === 1) req.socket.destroy()
    else res.end('{"ok":true}')
  })
  server.listen(0, '127.0.0.1')
  try { await once(server, 'listening') }
  catch (error) {
    if (error.code === 'EPERM') return t.skip('Loopback listening blocked by this environment')
    throw error
  }
  t.after(() => server.close())
  const client = new TMS({ key:'socket-test', baseUrl:'http://127.0.0.1:' + server.address().port })
  await client.write(fixture, {type:'opt_out'}, 'same-key')
  assert.equal(attempts, 2)
  assert.deepEqual([...writes], ['same-key'])
})

test('opt-in smoke flow verifies both hooks and cross-checks TMS before and after approval', async () => {
  const {smoke} = await import('../scripts/smoke.mjs')
  const baseUrl = 'http://127.0.0.1:8080'
  const key = 'smoke-fake'
  const path = '/api/eval/conversations'
  const envelope = text => json({conversation_id:'case-1',messages:[{text}]})
  const urls = []
  let approved = false
  const fetchImpl = async (url, options) => {
    const {pathname, origin} = new URL(url)
    const body = options.body && JSON.parse(options.body)
    urls.push(pathname)
    if (origin === baseUrl) {
      if (pathname === path) {
        assert.deepEqual(body, {awb:fixture.awb, tms_api_key:key})
        return envelope('Hello')
      }
      if (body.text === 'Yes, correct') {
        approved = true
        return envelope('Rescheduled')
      }
      return envelope(body.text)
    }
    if (pathname === '/v1/sandbox/ndr') return json({ndr:fixture})
    if (pathname === '/v1/ndr') return json({events:approved ? [] : [fixture]})
    return json({shipment:fixture, timeline:approved ? [{...action, slot:'afternoon'}] : []})
  }
  await assert.rejects(smoke({key,baseUrl:'https://example.org',fetchImpl}), /loopback/)
  assert.equal(urls.length,0)
  await smoke({key,baseUrl,fetchImpl,now:start})
  const shipment = '/v1/shipments/' + fixture.awb
  const messagePath = path+'/case-1/messages'
  assert.deepEqual(urls, ['/v1/sandbox/ndr',shipment,path,messagePath,'/v1/ndr',messagePath,shipment])
})

test('a stalled response times out, then retries with bounded backoff', async () => {
  const {options,waits} = mock((req,i) => i === 1 ? new Promise((_,reject) => {
    req.signal.addEventListener('abort', () => reject(req.signal.reason), {once:true})
  }) : json(fixture))
  const client = new TMS({...options,timeoutMs:15})
  const keepAlive = setTimeout(() => {}, 1000)
  try {
    assert.deepEqual(await client.shipment(fixture.awb),fixture)
    assert.equal(waits.length,1)
  } finally { clearTimeout(keepAlive) }
})

test('Worker fetch receives its global receiver, never the client instance',async()=>{
  const tms=new TMS({key:'binding-fixture',fetchImpl:async function(){
    if(this!==globalThis)throw new TypeError('Illegal invocation')
    return Response.json({data:[{awb:'FIXTURE',reason_code:'ADDRESS_ISSUE'}],next_page:null})
  }})
  assert.equal((await tms.find('FIXTURE')).awb,'FIXTURE')
})

test('a completed link request can have an unpaid shipment status',async()=>{
  const {client}=mock(()=>json({data:{status:'PREPAID_PENDING',success:true}}))
  assert.equal((await client.write(fixture,{type:'prepaid'},'link')).status,200)
})

test('an explicit contradictory booking in a successful HTTP response needs reconciliation',async()=>{
  for(const next_attempt of [{slot:'evening'}, {date:'2026-12-25'}]) {
    const {client,calls}=mock(()=>json({ok:true,data:{shipment:{next_attempt}}}))
    await assert.rejects(client.write(fixture,action,'only-once'),{retryable:false,status:502})
    assert.equal(calls.length,1)
  }
  const {client}=mock(()=>json({next_attempt:{date:action.date,slot:action.slot}}))
  assert.equal((await client.write(fixture,action,'only-once')).status,200)
})
