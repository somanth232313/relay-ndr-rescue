// Explicit opt-in only. Use a disposable sandbox tenant and your own local app.
import { randomUUID } from 'node:crypto'
import { TMS, TMSError } from '../tms.mjs'

class CheckFailed extends Error {}
function check(condition, message) {
  if (!condition) throw new CheckFailed(message)
}

export async function smoke({ key, baseUrl, fetchImpl = globalThis.fetch, now = Date.now() }) {
  const app = URL.parse(baseUrl)
  check(app && ['localhost', '127.0.0.1','[::1]'].includes(app.hostname) &&
    app.protocol === 'http:' && !app.username && !app.password && app.pathname === '/' &&
    !app.search && !app.hash, 'SMOKE_URL must be an HTTP loopback origin.')
  check(key, 'Set SMOKE_TMS_KEY to a disposable sandbox tenant key.')
  const tms = new TMS({key, fetchImpl})
  const awb = await tms.createSyntheticNdr(randomUUID())
  const before = JSON.stringify(await tms.shipment(awb))
  async function post(path, payload) {
    const response = await fetchImpl(app.origin + '/api/eval/conversations' + path, {
      method:'POST', redirect:'error', headers:{'Content-Type':'application/json'},
      body:JSON.stringify(payload), signal:AbortSignal.timeout(150000)
    })
    check(response.ok, 'Local evaluation hook returned HTTP ' + response.status)
    const reply = await response.json()
    check(Array.isArray(reply.messages) && reply.messages.length &&
      reply.messages.every(m => typeof m?.text === 'string' && m.text.trim()),
    'Evaluation hook returned no usable messages.')
    return reply
  }

  const {conversation_id} = await post('', {awb, tms_api_key:key})
  check(typeof conversation_id === 'string' && /^[a-zA-Z0-9_-]+$/.test(conversation_id),
    'Evaluation hook returned an invalid conversation ID.')
  const path = '/' + conversation_id + '/messages'
  const next = new Date(now + 330 * 60000 + 86400000)
  if (next.getUTCDay() === 0) next.setUTCDate(next.getUTCDate() + 1)
  const date = next.toISOString().slice(0, 10)
  const offer = await post(path, {text:'Please deliver on ' + date + ' in the afternoon.'})
  check(offer.messages.some(m => m.text.includes(date) && /afternoon/i.test(m.text)),
    'Expected a date and slot confirmation. No approval was sent.')
  check(await tms.find(awb), 'NDR no longer open before confirmation.')
  await post(path, {text:'Yes, correct'})
  const after = JSON.stringify(await tms.shipment(awb))
  check(before !== after && after.includes(date) && /afternoon/i.test(after),
    'Could not verify the date and slot in the shipment. Inspect the sandbox timeline privately.')
}

if (import.meta.main) {
  try {
    check(process.argv.includes('--write-sandbox'),
      'No requests sent. Read docs/tms.md before using --write-sandbox.')
    await smoke({key:process.env.SMOKE_TMS_KEY,baseUrl:process.env.SMOKE_URL})
    console.log('Verified a new sandbox NDR, both eval hooks, open state before approval and requested slot on read-back.')
  } catch (error) {
    if (error instanceof CheckFailed || error instanceof TMSError) console.error(error.message)
    else console.error('Smoke test interrupted. Check the local server and sandbox connectivity.')
    process.exitCode = 1
  }
}
