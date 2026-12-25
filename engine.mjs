import {randomUUID} from 'node:crypto'
import {respond, notice, isOptOut} from './agent.mjs'
import {TMS} from './tms.mjs'

const actions = ['reattempt','address_update','prepaid','rto']
const allowed = (values, choices) => Array.isArray(values) && values.every(x=>choices.includes(x))
const minute = 60000
const iso = t => new Date(t).toISOString()
const output = messages => messages.map(text=>({text}))
export function requireThat(condition, status=400, message='Invalid request') {
  if (!condition) throw Object.assign(new Error(message),{status,public:true})
}

function record(c,kind,detail) {
  c.timeline.push({kind,detail,at:iso(c.updated)})
}
function say(c,role,text) {
  c.messages.push({role,text,at:iso(c.updated)})
  record(c,'message',({human:'Operator',agent:'Agent',customer:'Customer'})[role]+' · message '+c.messages.length)
}
function summarize(c) {
  const e = c.event
  return {id:c.id, awb:e.awb,brand:e.brand,reason:e.reason_code,city:e.address.city,
    lang:c.state.lang,status:c.status,action:c.outcome||c.job?.action.type||c.state.pending?.type||null,
    updatedAt:iso(c.updated),createdAt:iso(c.created),lastMessage:c.messages.at(-1)?.text||'',
    attempt:e.attempt_no,amount:e.cod_amount}
}

// Never persist the raw phone number or the original street address.
function minimal(event) {
  const {ndr_id,awb,brand,reason_code,attempted_at,attempt_no,cod_amount,payment_mode}=event
  requireThat([ndr_id,awb,brand,reason_code].every(x=>typeof x==='string' && x.length>0 && x.length<=128),502,'Invalid NDR')
  return {ndr_id,awb,brand,reason_code,attempted_at,attempt_no,cod_amount,payment_mode,
    address:{city:event.address?.city || event.city || ''},
    customer:{preferred_language:event.customer?.preferred_language ?? event.language}}
}

export class Engine {
  constructor(store,{now=Date.now, client=opts=>new TMS(opts), reminder=30*minute, handoff=60*minute}={}) {
    this.store=store
    this.now=now
    this.client=client
    this.reminder=reminder
    this.handoff=handoff
    this.sync={lastAt:null,error:null}
    this.locks=new Map()
  }

  async serial(id,fn) {
    const prev = this.locks.get(id) ?? Promise.resolve()
    const next = prev.catch(()=>{}).then(fn)
    this.locks.set(id,next)
    try { return await next } finally { if (this.locks.get(id)===next) this.locks.delete(id) }
  }
  token(c) { return this.store.hash('chat',c.id,c.scope) }
  detail(c) {
    return {...summarize(c),messages:c.messages,timeline:c.timeline,pending:c.state.pending||null,
      policy:this.store.policy(c),chatToken:this.token(c)}
  }
  list(scope,params) {
    const result=this.store.query(scope,params)
    return {...result,items:result.items.map(summarize),mode:scope.startsWith('demo:')?'demo':'sandbox',sync:this.sync}
  }
  remote(c) {
    return this.client({key:c.key,scope:c.scope,onAttempt:({operation,attempt,status})=>{
      record(c,'transport',operation+' · try '+attempt+' · status '+status)
    }})
  }
  async poll(key) {
    if (this.polling) return
    this.polling=true
    try {
      const scope='tms:'+this.store.hash(key)
      for await (const page of this.client({key,scope}).pages()) {
        for (const event of page) await this.start(scope,event,key)
      }
      this.sync={lastAt:iso(this.now()),error:null}
    } catch {
      this.sync.error='Sync interrupted. Previously read cases are safe. Try again.'
    } finally { this.polling=false }
  }

  async evaluate(awb,key) {
    const scope='tms:'+this.store.hash(key)
    return this.serial(scope+':'+awb,async()=>{
      const event=await this.client({scope,key}).find(awb)
      requireThat(event,404,'No open NDR found')
      const c=await this.start(scope,event,key)
      if (!c.evalAccess) { c.evalAccess=true; this.store.save(c) }
      return {conversation_id:c.id,messages:this.store.blocked(c)?[]:output(c.opening)}
    })
  }

  async start(scope,event,key='') {
    const e=minimal(event)
    return this.serial(scope+'/'+e.ndr_id,async()=>{
      const existing=this.store.byEvent(scope,e.ndr_id)
      if (existing) return existing
      const now=this.now()
      const phone=String(event.customer?.phone??'').replace(/\D/g,'').slice(-10)
      const c={id:randomUUID(),scope,key,contact:this.store.hash('customer',phone||e.awb),
        event:e,created:now,updated:now,timeline:[],messages:[],opening:[],state:{},
        due:now+this.reminder,status:'waiting'}
      record(c,'ndr',e.reason_code.replaceAll('_',' ')+' · attempt '+(e.attempt_no??1))
      if (this.store.blocked(c)) this.suppress(c)
      else {
        const result=await respond({event:e,text:null,now:new Date(now),policy:this.store.policy(c)})
        c.state=result.state
        c.opening=result.messages
        if (result.action?.type==='handoff') { c.status='human'; c.due=null }
        for(const text of c.opening) say(c,'agent',text)
      }
      this.store.save(c)
      return c
    })
  }

  suppress(c) {
    c.status='suppressed'
    c.due=null
    c.state={lang:c.state.lang}
    record(c,'opt_out','Contact suppressed by a prior STOP')
  }

  async message(id,text) {
    requireThat(typeof text==='string' && text.trim().length && text.length<=1500,400,'Enter 1–1500 characters')
    return this.serial(id,async()=>{
      const c=this.store.get(id)
      requireThat(c,404,'Unknown conversation')
      if (this.store.blocked(c)) return []
      const stop=isOptOut(text)
      if (!stop && !['waiting','human'].includes(c.status)) return []
      requireThat(stop || c.messages.length<250,409,'Conversation limit reached')
      c.updated=this.now()
      c.due=null
      c.replied=true
      say(c,'customer',text.trim())
      if (c.status==='human' && !stop) { this.store.save(c); return [] }
      const policy=this.store.policy(c)
      const checkPin=async pin=>{
        const valid=await this.remote(c).checkPin(pin)
        record(c,'pincode',valid?'PIN serviceable':'PIN rejected')
        return valid
      }
      let result
      if (stop) {
        result={state:{lang:c.state.lang},action:{type:'opt_out'},messages:[notice(c.state.lang,'opt_out')]}
      } else {
        try {
          result=await respond({event:c.event,state:c.state,text:text.trim(),now:new Date(c.updated),policy,checkPin})
        } catch {
          record(c,'error','Validation unavailable · no shipment change')
          result={state:{lang:c.state.lang},action:{type:'handoff'},messages:[notice(c.state.lang,'handoff')]}
        }
      }
      if (this.store.blocked(c)) { this.suppress(c); this.store.save(c); return [] }
      c.state=result.state
      const type=result.action?.type
      c.intent=type
      if (stop || actions.includes(type)) {
        const current=this.store.policy(c)
        if (!stop && (!current.allowedActions.includes(type) || !current.languages.includes(c.state.lang))) {
          c.status='human'
          result.messages=[notice(c.state.lang,'handoff')]
          record(c,'handoff','Brand policy requires staff review')
        } else {
          record(c,stop?'opt_out':'confirmed',stop?'STOP received · contact blocked':'Customer approved '+type)
          // Commit the immutable command before any attempt. Recovery uses the same ID.
          c.job={id:this.store.hash('write',c.event.ndr_id,c.event.awb,type),action:result.action,
            messages:result.messages,tries:0}
          c.status=stop?'opted_out':'failed'
          c.due=this.now()+minute
          if (stop) this.store.optOut(c)
          else this.store.save(c)
          return this.dispatch(c)
        }
      } else if (type==='close_politely') {
        c.status='closed'
        record(c,'closed','Ended politely · no write')
      } else if (type==='handoff') {
        c.status='human'
        record(c,'handoff','Assigned to desk')
      } else if (c.state.pending) record(c,'proposal','Awaiting confirmation · '+c.state.pending.type)
      else record(c,'dialogue',type || 'Collecting details')
      for(const msg of result.messages) say(c,'agent',msg)
      this.store.save(c)
      return output(result.messages)
    })
  }

  async dispatch(c) {
    const job=c.job
    const type=job.action.type
    const stop=type==='opt_out'
    job.tries++
    let replies=[]
    try {
      const receipt=await this.remote(c).write(c.event,job.action,job.id)
      c.updated=this.now()
      record(c,'write',type+' accepted · '+receipt.status+' · ref '+job.id.slice(0,10))
      if (!stop) {
        c.outcome=type
        c.status='resolved'
        c.duration=c.updated-c.created
      }
      c.due=null
      c.job=null
      if (!this.store.blocked(c) || (stop && job.tries===1)) replies=job.messages
    } catch(error) {
      c.updated=this.now()
      const retry=error.retryable !== false && (stop || job.tries<4)
      c.due=retry ? c.updated+Math.min(60,2**job.tries)*minute : null
      record(c,'error',type+' unconfirmed · '+(retry?'retry queued':'review required')+' · ref '+job.id.slice(0,10))
      if (job.tries===1 && !stop && !this.store.blocked(c)) replies=[notice(c.state.lang,'error')]
      if (stop && job.tries===1) replies=job.messages
    }
    for (const text of replies) say(c,'agent',text)
    this.store.save(c)
    return output(replies)
  }

  async tick() {
    for (const {id} of this.store.due(this.now())) {
      await this.serial(id,async()=>{
        const c=this.store.get(id)
        if (!c || c.due==null || c.due>this.now()) return
        if (c.job) return this.dispatch(c)
        c.updated=this.now()
        if (this.store.blocked(c)) this.suppress(c)
        else if (!c.reminded) {
          c.reminded=true
          c.due=c.updated+this.handoff
          say(c,'agent',notice(c.state.lang,'reminder'))
          record(c,'reminder','Single reminder sent')
        } else {
          c.status='human'
          c.due=null
          record(c,'handoff','No response after one reminder')
        }
        this.store.save(c)
      })
    }
  }

  async operate(id,verb,body) {
    if (verb==='message') return this.message(id,body.text)
    return this.serial(id,async()=>{
      const c=this.store.get(id)
      requireThat(c,404,'Unknown case')
      c.updated=this.now()
      if (verb==='policy') {
        requireThat(['formal','friendly'].includes(body.tone) && allowed(body.languages,['en','hi','hinglish','ta']) &&
          body.languages.length && allowed(body.allowedActions,actions))
        this.store.policy(c,{tone:body.tone,languages:body.languages,allowedActions:body.allowedActions})
        record(c,'policy','Brand rules updated')
      } else if (verb==='retry' && c.job) {
        return this.dispatch(c)
      } else {
        requireThat(!this.store.blocked(c),409,'Contact opted out')
        if (verb==='takeover' && c.status==='waiting') {
          c.status='human'
          c.state={lang:c.state.lang}
          c.due=null
          record(c,'handoff','Desk took over · agent paused')
        } else if (verb==='release' && c.status==='human') {
          c.status='waiting'
          record(c,'release','Agent resumed · waiting for a new customer message')
        } else if (verb==='reply' && c.status==='human') {
          requireThat(typeof body.text==='string' && body.text.trim() && body.text.length<=1500 && c.messages.length<250)
          requireThat(!/discount|refund|cashback|free|waiv|money back|coupon|promo|chhoot|muft|छूट|रिफंड|मुफ़?्त|तள்ளுபடி|தள்ளுபடி|இலவச|பணம் திரும்ப|https?:|\d{10}/iu.test(body.text.normalize('NFKC')),
            400,'Pricing, refunds, links and phone numbers are restricted.')
          say(c,'human',body.text.trim())
        } else requireThat(false,409,'Action unavailable in this state')
      }
      this.store.save(c)
    })
  }
}
