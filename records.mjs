import {Buffer} from 'node:buffer'
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto'

// A locally blocked contact can still need an opt-out receipt from the TMS.
export const priority = c => c.job?.action.type==='opt_out' ? 3 :
  c.job || c.interrupted ? 2 : c.status==='human' ? 1 : 0

export class Records {
  constructor(key) {this.key=key}
  hash(...parts) {
    return createHmac('sha256', this.key).update(JSON.stringify(parts)).digest('hex')
  }

  seal(c) {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.key, iv)
    cipher.setAAD(Buffer.from(c.id))
    const body = cipher.update(Buffer.from(JSON.stringify(c), 'utf8'))
    return Buffer.concat([iv, body, cipher.final(), cipher.getAuthTag()])
  }

  open(row) {
    if (!row) return null
    const b = row.payload
    const cipher = createDecipheriv('aes-256-gcm', this.key, b.slice(0,12))
    cipher.setAAD(Buffer.from(row.id))
    cipher.setAuthTag(b.slice(-16))
    return JSON.parse(Buffer.concat([cipher.update(b.slice(12,-16)), cipher.final()]))
  }

  delay(c) {
    const elapsed=c.created-Date.parse(c.event.attempted_at)
    return Number.isFinite(elapsed) && elapsed>=0 ? elapsed : null
  }

}

export const defaultPolicy=()=>({tone:'friendly', languages:['en','hi','hinglish','ta'],
      allowedActions:['reattempt','address_update','prepaid','rto']})

export function metrics(all) {
    const times = all.filter(c => c.duration!=null).map(c=>c.duration+(c.delay??0)).sort((a,b)=>a-b)
    const n = times.length
    const rescued = all.filter(c=>['reattempt','address_update','prepaid'].includes(c.outcome)).length
    const contacted = all.filter(c=>c.contacted).length
    const timed = all.filter(c=>c.contacted && c.delay!=null)
    const unique = k=>[...new Set(all.map(c=>c[k]))].sort()
    return {brands:unique('brand'), reasons:unique('reason'),
      metrics:{contacted, resolved:n, rescued, rescuedPct: Math.round(1000*rescued/(contacted||1))/10,
        attention:all.filter(c=>c.priority>0).length,
        timed:timed.length,onTime:timed.filter(c=>c.delay<=1800000).length,
        medianMinutes:n ? Math.round((times[Math.floor((n-1)/2)]+times[Math.floor(n/2)])/120000) : 0,
        waiting:all.filter(c=>c.status==='waiting').length, human:all.filter(c=>c.status==='human').length}}
}
