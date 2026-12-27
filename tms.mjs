import {Buffer} from 'node:buffer'
// The sandbox deduplicates writes only when every replay uses the original key.
import { createHash } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

const SANDBOX = 'https://d2fx6o52qv8n2b.cloudfront.net'
const MINUTE = 60_000
const attempts = 5
const quotas = new Map()
const systemClock = { now: Date.now, sleep }

export class TMSError extends Error {
  constructor(message, status = 502, retryable = false) {
    super(message)
    this.name = 'TMSError'
    this.status = status
    this.retryable = retryable
  }
}

function requireField(condition) {
  if (!condition) throw new TMSError('Invalid TMS request fields', 400)
}
function token(value, max = 256) {
  return typeof value === 'string' && value.length <= max && /^[!-~]+$/.test(value)
}
function shipmentPath(awb) {
  requireField(typeof awb === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(awb))
  return '/v1/shipments/' + awb
}

function deliveryBody(event, action, now) {
  switch (action?.type) {
    case 'reattempt': {
      const { date, slot } = action
      requireField(typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date))
      const chosen = new Date(date + 'T00:00:00Z')
      const ist = new Date(now + 330 * MINUTE)
      const delta = chosen.getTime() - ist.setUTCHours(0, 0, 0, 0)
      requireField(delta >= 0 && delta <= 3 * 86400000 &&
        chosen.toISOString().slice(0, 10) === date && chosen.getUTCDay() !== 0)
      requireField(['morning', 'afternoon', 'evening'].includes(slot))
      return ['reattempt', { date, slot, note: 'Customer confirmed in delivery chat' }]
    }
    case 'address_update': {
      const { line1, landmark, pincode } = action
      const city = event.address?.city ?? event.city
      requireField([line1, landmark, city].every(s => typeof s === 'string' &&
        s.trim().length > 0 && s.length <= 512 && !/[\x00-\x1f]/.test(s)))
      requireField(/^[1-9]\d{5}$/.test(pincode))
      return ['address', { line1, landmark, city, pincode: String(pincode) }]
    }
    case 'prepaid': return ['payment-mode', { mode: 'prepaid' }]
    case 'rto': return ['rto', { reason: 'Customer confirmed refusal in delivery chat' }]
    case 'opt_out': return ['opt-out', {}]
    default: throw new TMSError('Unsupported TMS action', 400)
  }
}

function retryDelay(value, now) {
  if (!value) return 0
  const delay = /^\d+(\.\d+)?$/.test(value) ? Number(value) * 1000 : Date.parse(value) - now
  return Number.isFinite(delay) ? Math.max(0, Math.ceil(delay)) : 0
}

// A receipt may omit the shipment. Any shipment fields that it does echo
// must agree across the envelope and the record inside it.
export function consistentReceipt(body,awb,expectedSlot) {
  for (const row of [body,body?.data,body?.shipment,body?.data?.shipment]) {
    if (awb && row?.awb!=null && row.awb!==awb) return false
    const slot=row?.next_attempt
    if (expectedSlot && slot &&
        ((slot.date!=null && slot.date!==expectedSlot.date) || (slot.slot!=null && slot.slot!==expectedSlot.slot)))
      return false
    // PREPAID_PENDING indicates a link request. Plain pending is inconclusive.
    const state=String(row?.status??'').trim().toLowerCase()
    if (row===false || row?.ok===false || row?.success===false || row?.accepted===false ||
        row?.error || /^(?:pending|queued|processing|in_progress|failed|error|rejected|declined)$/.test(state))
      return false
  }
  return true
}

// Charge *all* attempts including retries. Taking a slot is synchronous between
// awaits so that concurrent callers cannot take the same slot in one process.
async function reserve(key, clock, limit, shared) {
  const start = clock.now()
  while (true) {
    const now = clock.now()
    if (!shared && !quotas.has(key)) quotas.set(key, { times: [], cooldown: 0 })
    const bucket = shared ?? quotas.get(key)
    while (bucket.times.length && bucket.times[0] <= now - MINUTE) bucket.times.shift()
    const availableAt = bucket.times.length >= limit ? bucket.times.at(-limit) + MINUTE : now
    const until = Math.max(availableAt, bucket.cooldown)
    if (bucket.cooldown - now > MINUTE + 5000 || until - start > 2 * MINUTE + 5000) throw new TMSError('TMS quota delayed', 429, true)
    if (until <= now) {
      bucket.times.push(now)
      return bucket
    }
    await clock.sleep(until - now)
  }
}

async function decode(response, isWrite) {
  if (isWrite && response.status === 204) return null
  if (!response.body) throw new TMSError('Missing TMS response', 502, true)
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    if (size > 1024 * 1024) throw new TMSError('Oversized TMS response')
    chunks.push(chunk)
  }
  if (isWrite && size === 0) return null
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new TMSError('Invalid TMS response', 502, true)
  }
}

// The brief specifies next_page but leaves the envelope unspecified.
function eventPage(body,onInvalid) {
  const data = body?.data ?? body
  const events = Array.isArray(data) ? data :
    data?.events ?? data?.items ?? data?.ndrs ?? data?.results ?? data?.records ??
    (data?.awb ? [data] : data?.ndr?.awb ? [data.ndr] : null)
  if (!Array.isArray(events)) throw new TMSError('Invalid TMS event list')
  const valid=events.filter(e=>{
    if(e && typeof e.awb==='string' && typeof e.reason_code==='string' && e.reason_code &&
      (e.status==null || typeof e.status==='string')) return true
    if(!onInvalid) throw new TMSError('Invalid TMS event list')
    onInvalid()
    return false
  })
  const next = body?.next_page ?? data?.next_page ?? body?.pagination?.next_page ??
    data?.pagination?.next_page ?? null
  return { events:valid, next }
}

export class TMS {
  #key
  #quota
  #shared
  #base
  #onAttempt
  #clock
  #fetch
  #timeout
  #canWrite

  constructor({ key, bucket, baseUrl = SANDBOX, onAttempt = () => {}, clock = systemClock,
    fetchImpl = globalThis.fetch, timeoutMs = 8000, canWrite = () => true }) {
    requireField(token(key, 1024))
    const url = URL.parse(baseUrl)
    requireField(url && !url.username && !url.password && !url.search && !url.hash &&
      (url.protocol === 'https:' || (url.protocol === 'http:' &&
        ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))))
    this.#base = url.href.replace(/\/$/, '')
    this.#key = key
    this.#shared = bucket
    this.#quota = createHash('sha256').update(key).digest('hex')
    this.#onAttempt = onAttempt
    this.#clock = clock
    this.#fetch = fetchImpl.bind(globalThis)
    this.#timeout = timeoutMs
    this.#canWrite = canWrite
    if (quotas.size >= 128) TMS.prune(clock.now())
  }

  static prune(now = Date.now()) {
    for (const [id, bucket] of quotas) {
      if (bucket.cooldown <= now && (bucket.times.at(-1) ?? 0) <= now - MINUTE) quotas.delete(id)
    }
  }

  async #request(operation, path, payload, idempotencyKey, awb) {
    const write = payload !== undefined
    const headers = { Authorization: 'Bearer ' + this.#key, Accept: 'application/json' }
    if (write) {
      requireField(token(idempotencyKey))
      headers['Idempotency-Key'] = idempotencyKey
      headers['Content-Type'] = 'application/json'
    }
    const request = { method: write ? 'POST' : 'GET', headers,
      body: JSON.stringify(payload), redirect: 'manual' }
    for (let attempt = 1; ; attempt++) {
      // Reserve capacity for confirmations and opt-outs during a long sync.
      const bucket = await reserve(this.#quota, this.#clock, operation === 'list' ? 25 : 30, this.#shared)
      // A sibling chat may have received STOP during a quota wait or retry backoff.
      // Check immediately before sending. A skipped call is not a transport attempt.
      if (write && operation!=='opt_out' && !this.#canWrite()) throw new TMSError('Contact suppressed',409)
      let hint = 0
      let status = 0
      let error
      try {
        // A quota wait or retry can cross midnight in India. Never shift a date.
        if (operation==='reattempt') deliveryBody(null,{type:operation,...payload},this.#clock.now())
        const response = await this.#fetch(this.#base + path,
          { ...request, signal: AbortSignal.timeout(this.#timeout) })
        status = response.status
        if (!response.ok) {
          hint = retryDelay(response.headers.get('retry-after'), this.#clock.now())
          if (status === 429 || hint) {
            bucket.cooldown = Math.max(bucket.cooldown, this.#clock.now() + (hint || 1000))
          }
          await response.body?.cancel().catch(() => {})
          if (status < 400) throw new TMSError('Unexpected TMS redirect')
          throw new TMSError('TMS returned HTTP ' + status, status,
            status === 408 || status === 429 || status >= 500)
        }
        const body = await decode(response, write)
        if (write && (status===202 || !consistentReceipt(body,awb,operation==='reattempt'?payload:null)))
          throw new TMSError('TMS write unconfirmed')
        if (body?.success === false || body?.ok === false)
          throw new TMSError('TMS did not accept request')
        if (operation === 'synthetic') {
          const created = body?.data ?? body
          const awb = created?.awb ?? created?.ndr?.awb ?? created?.event?.awb ?? created?.shipment?.awb
          if (typeof awb !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(awb))
            throw new TMSError('Missing synthetic AWB')
          return awb
        }
        return write ? { operation, status, attempts: attempt } : body
      } catch (cause) {
        // Provider messages and network exceptions may contain PII or credentials.
        error = cause instanceof TMSError ? cause : new TMSError('TMS unavailable', 503, true)
      } finally {
        try { this.#onAttempt({ operation, attempt, status: error?.status ?? status }) }
        catch { /* Telemetry failures cannot change write semantics. */ }
      }
      if (!error.retryable || attempt === attempts || hint > MINUTE + 5000) throw error
      const backoff = 200 * (2 ** (attempt - 1)) + Math.floor(Math.random() * 150)
      await this.#clock.sleep(Math.max(hint, backoff))
    }
  }

  async find(awb) {
    shipmentPath(awb)
    for await (const events of this.pages(undefined,awb)) {
      const match=events.find(e=>e.awb===awb)
      if (match) return match
    }
    return null
  }

  async *pages(onInvalid,awb) {
    for (let page = 1; ; ) {
      const query = new URLSearchParams({ status: 'open', page: String(page), per_page: '50' })
      if(awb) query.set('awb',awb)
      const { events, next } = eventPage(await this.#request(awb?'find':'list', '/v1/ndr?' + query),onInvalid)
      yield events.filter(e => e.status?.toLowerCase() !== 'closed')
      if (next == null) return
      if (!/^\d+$/.test(next) || !Number.isSafeInteger(+next) || +next <= page || +next > 10000)
        throw new TMSError('Invalid TMS page cursor')
      page = +next
    }
  }

  async checkPin(pincode) {
    if (!/^[1-9]\d{5}$/.test(pincode)) return false
    try {
      const response = await this.#request('pincode', '/v1/pincodes/' + pincode)
      const result = response?.data ?? response
      const served = result?.serviceable ?? result?.is_serviceable ?? result?.served ?? result
      // The wrapper and the payload must describe the same PIN and service.
      // A contradictory success flag is an integration failure, not coverage.
      for (const row of [response,result]) {
        const flags=[row?.serviceable,row?.is_serviceable,row?.served]
        if (typeof served !== 'boolean' || flags.some(v=>v!=null && v!==served) ||
            (row?.pincode != null && String(row.pincode) !== String(pincode)) ||
            (served && (row?.valid === false || row?.ok === false || row?.success === false)))
          throw new TMSError('Invalid TMS serviceability result')
      }
      return served
    } catch (error) {
      if (error.status === 404) return false
      throw error
    }
  }

  async write(event, action, idempotencyKey) {
    const path = shipmentPath(event?.awb)
    const [endpoint, body] = deliveryBody(event, action, this.#clock.now())
    return this.#request(action.type, path + '/' + endpoint, body, idempotencyKey, event.awb)
  }

  async shipment(awb) {
    return this.#request('shipment', shipmentPath(awb))
  }

  // Used exclusively by the opt-in smoke test. Never reached via a client route.
  async createSyntheticNdr(idempotencyKey) {
    return this.#request('synthetic', '/v1/sandbox/ndr', {
      reason_code: 'CUSTOMER_NOT_REACHABLE', language: 'en', customer_name: 'Synthetic Test'
    }, idempotencyKey)
  }
}
