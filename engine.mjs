import {randomUUID} from 'node:crypto'
import {respond, notice, isOptOut, containsPaymentSecret} from './agent.mjs'
import {TMS,consistentReceipt} from './tms.mjs'
import {needsReply} from './records.mjs'
import {eligibleDates,today,validDate} from './schedule.mjs'

const actions = ['reattempt','address_update','prepaid','rto']
const allowed = (values, choices) => Array.isArray(values) && values.every(x=>choices.includes(x))
const minute = 60000
const iso = t => new Date(t).toISOString()
const output = messages => messages.map(text=>({text}))
const shipmentLock = (scope,awb) => JSON.stringify([scope,awb])

function interrupt(c,reason='unconfirmed') {
  if (!c.job) return
  c.interrupted=c.job
  c.job=null
  record(c,'review',c.interrupted.action.type+' '+reason+' · reconcile with dispatch · ref '+c.interrupted.id.slice(0,10))
}

function restrictedReply(text) {
  const normalized=text.normalize('NFKC').replace(/\p{Cf}/gu,'').replace(/\s+/g,' ')
  const prices=/discount|refund|cashback|free|waiv|money back|coupon|promo|chhoot|muft|complimentary|on us|no (?:delivery )?charge|%|percent off|paise? wa+pa+s|छूट|रिफंड|मुफ़?्त|पैसे वापस|தள்ளுபடி|இலவச|பணம் திரும்ப|பணத்தை(?:த்)? திருப்பி/iu
  const reduction=/\b(?:lower|reduce|cut|drop|decrease)(?:d|ing)? (?:the |your )?(?:delivery |shipping )?(?:fee|price|amount|cost|charge|total)\b|\p{Nd}\s*(?:rs\.?|rupees?|inr)?\s*(?:off\b|kam kar)|कटौती|(?:रुपये|रुपए|रु\.?) कम|राशि घटा|ரூபாய் குறை/iu
  return prices.test(normalized) || reduction.test(normalized) || containsPaymentSecret(normalized) ||
    /https?:|www\.|(?:\p{Nd}[\s().-]*){10}/iu.test(normalized)
}
export function requireThat(condition, status=400, message='Invalid request') {
  if (!condition) throw Object.assign(new Error(message),{status,public:true})
}

// Messages are append-only. A policy edit or transport event alone leaves a draft valid.
function checkDraft(c,seen) {
  requireThat(seen===undefined || seen===c.messages.length,409,'New messages arrived. Review them before sending.')
}

function record(c,kind,detail,fields) {
  c.timeline.push({kind,detail,at:iso(c.updated),...fields})
}
function bookingStep(c,kind,label,action) {
  if (action.type!=='reattempt') return record(c,kind,label+action.type)
  const {date,slot}=action
  record(c,kind,label+'reattempt · '+date+' '+slot,{booking:{date,slot},message:c.messages.length})
}
function say(c,role,text) {
  c.messages.push({role,text,at:iso(c.updated)})
  record(c,'message',({human:'Operator',agent:'Agent',customer:'Customer'})[role]+' · message '+c.messages.length)
}
function attention(c) {
  if (c.job && c.due==null) return c.job.action.type==='opt_out'?'Opt-out needs dispatch review':'Check with dispatch'
  if (c.job?.action.type==='opt_out') return 'Opt-out sync pending'
  if (c.job) return 'Awaiting TMS receipt'
  if (c.interrupted) return 'Reconcile earlier change'
  if (c.bookingIssue) return 'Slot mismatch · check with dispatch'
  if (c.status!=='human') return null
  if (c.messages.at(-1)?.role==='customer') return 'Customer awaiting reply'
  if (c.messages.at(-1)?.role==='human') return 'Operator replied'
  if (c.reminded && !c.replied) return 'No reply after reminder'
  return c.handoffReason || 'With operator'
}
function summarize(c) {
  const e = c.event
  const attemptedAt=Date.parse(e.attempted_at)
  return {id:c.id, awb:e.awb,brand:e.brand,reason:e.reason_code,city:e.address.city,
    attemptedAt:Number.isFinite(attemptedAt) && attemptedAt<=c.created ? iso(attemptedAt):null,attention:attention(c),
    lang:c.state.lang,status:c.status,needsReply:needsReply(c),
    action:c.outcome||c.job?.action.type||c.state.pending?.type||(c.bookingIssue?'reattempt':null),
    updatedAt:iso(c.updated),createdAt:iso(c.created),lastMessage:c.messages.at(-1)?.text||'',
    attempt:e.attempt_no,amount:e.cod_amount,retryable:!!c.job && c.due!=null}
}

// Never persist the raw phone number or the original street address.
function minimal(event) {
  const {ndr_id,awb,brand,reason_code,attempted_at,attempt_no,cod_amount,payment_mode}=event
  const city=event.address?.city || event.city || ''
  requireThat([ndr_id,awb,brand,reason_code].every(x=>typeof x==='string' && x.trim() && x.length<=128)
    && /^[A-Za-z0-9_-]+$/.test(awb) && typeof city==='string' && city.length<=128
    && (attempt_no==null || Number.isSafeInteger(attempt_no) && attempt_no>0),502,'Invalid NDR')
  return {ndr_id,awb,brand,reason_code,attempted_at,attempt_no,cod_amount,payment_mode,
    address:{city},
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
    this.incomingStops=new Set()
  }

  async serial(id,fn) {
    const prev = this.locks.get(id) ?? Promise.resolve()
    const next = prev.catch(()=>{}).then(fn)
    this.locks.set(id,next)
    try { return await next } finally { if (this.locks.get(id)===next) this.locks.delete(id) }
  }
  token(c) { return this.store.hash('chat',c.id,c.scope) }
  withCase(id,fn) {
    const row=this.store.caseScope(id)
    requireThat(row,404,'Unknown conversation')
    return this.serial(shipmentLock(row.scope,row.awb),()=>fn(this.store.get(id)))
  }
  // Return only the customer's chat. Shortcuts create ordinary text drafts.
  // The agent revalidates the date, consent and current policy on submission.
  chat(c) {
    const {event:{awb,brand,reason_code},status,messages,state:{lang,pending,schedule,address}}=c
    const view={awb,brand,status,messages,lang}
    if (status!=='waiting') return view
    const policy=this.store.policy(c)
    if (!policy.languages.includes(lang)) return view
    const allowed=type=>policy.allowedActions.includes(type)
    const base=today(this.now())
    if (pending && (!pending.date || validDate(pending.date,base))) {
      if (allowed(pending.type)) view.choices={confirm:true}
    } else if (!address && (reason_code!=='ADDRESS_ISSUE' || schedule)) {
      const days=allowed('reattempt')?eligibleDates(base).filter(d=>d>base):[]
      const pay=reason_code==='COD_NOT_READY' && allowed('prepaid') && !schedule
      if (schedule?.date && validDate(schedule.date,base) && allowed('reattempt')) view.choices={slots:true}
      else view.choices={days, pay, slots:!schedule?.slot}
    }
    return view
  }
  detail(c) {
    const shipmentHistory=this.store.shipment(c.scope,c.event.awb,c.id).map(other=>{
      const {id,attempt,reason,status,updatedAt,action}=summarize(other)
      return {id,attempt,reason,status,updatedAt,action,timeline:other.timeline}
    })
    return {...summarize(c),messages:c.messages,timeline:c.timeline,pending:c.state.pending||null,
      shipmentHistory,acceptedSlot:c.acceptedSlot??null,simulation:c.simulation,bookingCheck:c.bookingCheck,
      canVerify:!!c.acceptedSlot && ['resolved','failed'].includes(c.status) &&
        !shipmentHistory.some(other=>other.attempt>c.event.attempt_no),
      policy:this.store.policy(c),chatToken:this.token(c)}
  }
  list(scope,params) {
    const result=this.store.query(scope,params)
    const demo=scope.startsWith('demo:')
    return {...result,items:result.items.map(summarize),mode:demo?'demo':'sandbox',
      sync:demo?{lastAt:null,error:null}:this.sync}
  }
  stopping(c) { return this.incomingStops.has(c.id) || this.store.blocked(c) }
  remote(c) {
    return this.client({key:c.key,scope:c.scope,simulateLoss:!!c.simulation,now:this.now,
      canWrite:()=>!this.stopping(c),onAttempt:({operation,attempt,status})=>{
      c.updated=this.now()
      record(c,'transport',operation+' · try '+attempt+' · status '+status)
    }})
  }
  async poll(key) {
    if (this.polling) return
    this.polling=true
    try {
      const scope='tms:'+this.store.hash(key)
      let skipped=0
      for await (const page of this.client({key,scope}).pages(()=>skipped++)) {
        for (const event of page) {
          try { await this.start(scope,event,key) }
          catch(error) {
            if(!error.public || error.status!==502) throw error
            skipped++
          }
        }
      }
      this.sync={lastAt:iso(this.now()),error:skipped?skipped+' invalid NDR records skipped. Review the feed.':null}
    } catch {
      this.sync.error='Sync interrupted. Previously read cases are safe. Try again.'
    } finally { this.polling=false }
  }

  async evaluate(awb,key) {
    const scope='tms:'+this.store.hash(key)
    return this.serial(scope+':'+awb,async()=>{
      const event=await this.client({scope,key}).find(awb)
      requireThat(event,404,'No open NDR found')
      const {id}=await this.start(scope,event,key)
      return this.withCase(id,c=>{
        if (!c.evalAccess) { c.evalAccess=true; this.store.save(c) }
        return {conversation_id:c.id,messages:this.store.blocked(c)?[]:output(c.opening)}
      })
    })
  }

  async start(scope,event,key='',simulateLoss=false) {
    const e=minimal(event)
    return this.serial(shipmentLock(scope,e.awb),async()=>{
      const existing=this.store.byEvent(scope,e.ndr_id)
      if (existing) {
        requireThat(existing.event.awb===e.awb,502,'Conflicting NDR')
        return existing
      }
      // A feed replay can assign a different NDR ID to the same failed attempt.
      // Require positive evidence of a newer attempt before opening another chat.
      const previous=this.store.shipment(scope,e.awb).at(-1)
      if (previous && !(e.attempt_no>previous.event.attempt_no)) return previous
      const now=this.now()
      const phone=String(event.customer?.phone??'').replace(/\D/g,'').slice(-10)
      const c={id:randomUUID(),scope,key,contact:this.store.hash('customer',phone||e.awb),
        event:e,created:now,updated:now,timeline:[],messages:[],opening:[],state:{},
        due:now+this.reminder,status:'waiting'}
      if(this.store.delay(c)!=null) c.timeline.push({kind:'attempt',detail:'Failed delivery',at:iso(now-this.store.delay(c))})
      record(c,'ndr',e.reason_code.replaceAll('_',' ')+' · attempt '+(e.attempt_no??1))
      if(scope.startsWith('demo:') && simulateLoss) {
        c.simulation={attempts:0,effects:0}
        record(c,'simulation','Local courier will drop the first response after recording a shipment change')
      }
      if (this.store.blocked(c)) this.suppress(c)
      else {
        const result=await respond({event:e,text:null,now:new Date(now),policy:this.store.policy(c)})
        if (this.store.blocked(c)) this.suppress(c)
        else {
          c.state=result.state
          c.opening=result.messages
          if (result.action?.type==='handoff') {
            c.status='human'; c.due=null
            c.handoffReason='Language outside brand rules'
            record(c,'handoff',c.handoffReason)
          }
          for(const text of c.opening) say(c,'agent',text)
        }
      }
      const old=previous && this.store.get(previous.id)
      if (old && ['waiting','human','failed'].includes(old.status)) {
        old.updated=now
        interrupt(old)
        old.due=null
        old.status='closed'
        old.state={lang:old.state.lang}
        record(old,'closed','Superseded by a later delivery attempt')
        this.store.transaction(()=>{this.store.save(old);this.store.save(c)})
      } else this.store.save(c)
      return c
    })
  }

  suppress(c) {
    interrupt(c)
    c.status='suppressed'
    c.due=null
    c.state={lang:c.state.lang}
    record(c,'opt_out','Contact suppressed by a prior STOP')
  }

  async message(id,text,seen) {
    requireThat(typeof text==='string' && text.trim().length && text.length<=1500,400,'Enter 1–1500 characters')
    const stop=isOptOut(text)
    // Signal an in-progress write immediately. Only the serialized handler
    // commits the block and queues the durable opt-out instruction.
    if (stop) this.incomingStops.add(id)
    try { return await this.withCase(id,c=>this.#receive(c,text,stop,seen)) }
    finally { if (stop) this.incomingStops.delete(id) }
  }

  async #receive(c,text,stop,seen) {
    if (this.store.blocked(c) || (!stop && this.incomingStops.has(c.id))) return []
    if (!stop) checkDraft(c,seen)
    if (!stop && !['waiting','human'].includes(c.status)) return []
    requireThat(stop || c.messages.length<250,409,'Conversation limit reached')
    c.updated=this.now()
    c.due=null
    c.replied=true
    say(c,'customer',containsPaymentSecret(text)?'[Sensitive details withheld]':text.trim())
    if (c.status==='human' && !stop) { this.store.save(c); return [] }
    const policy=this.store.policy(c)
    const checkPin=async pin=>{
      const valid=await this.remote(c).checkPin(pin)
      record(c,'pincode',valid?'PIN serviceable':'PIN rejected')
      return valid
    }
    let result
    try {
      result=await respond({event:c.event,state:c.state,text:text.trim(),now:new Date(c.updated),policy,checkPin})
    } catch {
      if (stop) result={state:{lang:c.state.lang},action:{type:'opt_out'},messages:[notice(c.state.lang,'opt_out')]}
      else {
        record(c,'error','Validation unavailable · no shipment change')
        result={state:{lang:c.state.lang},action:{type:'handoff'},reason:'Validation unavailable',
          messages:[notice(c.state.lang,'handoff')]}
      }
    }
    if (this.store.blocked(c)) { this.suppress(c); this.store.save(c); return [] }
    if (!stop && this.incomingStops.has(c.id)) { this.store.save(c); return [] }
    c.state=result.state
    const type=result.action?.type
    c.intent=type
    if (stop || actions.includes(type)) {
      const current=this.store.policy(c)
      if (!stop && (!current.allowedActions.includes(type) || !current.languages.includes(c.state.lang))) {
        c.status='human'
        c.handoffReason='Brand rules require review'
        result.messages=[notice(c.state.lang,'handoff')]
        record(c,'handoff','Brand policy requires staff review')
      } else {
        if (stop) record(c,'opt_out','STOP received · contact blocked')
        else bookingStep(c,'confirmed','Customer approved ',result.action)
        // Commit the immutable command before any attempt. Recovery uses the same ID.
        if(stop) interrupt(c)
        c.job={id:this.store.hash('write',c.scope,c.event.ndr_id,c.event.awb,type),action:result.action,
          messages:result.messages,tries:0}
        c.status=stop?'opted_out':'failed'
        c.due=this.now()+minute
        if (stop) this.store.optOut(c,other=>this.suppress(other))
        else this.store.save(c)
        return this.dispatch(c)
      }
    } else if (type==='close_politely') {
      c.status='closed'
      record(c,'closed','Ended politely · no write')
    } else if (type==='handoff') {
      c.status='human'
      c.handoffReason=result.reason || c.handoffReason || 'Staff review requested'
      record(c,'handoff',c.handoffReason)
    } else if (c.state.pending) bookingStep(c,'proposal','Awaiting confirmation · ',c.state.pending)
    else if(c.state.suggestion) record(c,'dialogue','Local intent hint · '+c.state.suggestion.intent+' · clarification only')
    else record(c,'dialogue',type || 'Collecting details')
    for(const msg of result.messages) say(c,'agent',msg)
    this.store.save(c)
    return output(result.messages)
  }

  async dispatch(c) {
    const job=c.job
    const type=job.action.type
    const stop=type==='opt_out'
    if (!stop && this.store.blocked(c)) {
      this.suppress(c)
      this.store.save(c)
      return []
    }
    // An asynchronous store must durably checkpoint before the courier call.
    // Demo receipts live inside the same snapshot, so they commit atomically.
    if (!c.scope.startsWith('demo:')) await this.store.checkpoint?.()
    job.tries++
    let replies=[]
    try {
      const receipt=await this.remote(c).write(c.event,job.action,job.id)
      c.updated=this.now()
      if (!stop && this.stopping(c)) {
        // A POST already on the wire cannot be retracted. Keep the receipt
        // for dispatch reconciliation and do not count this as a rescue.
        record(c,'write',type+' accepted during opt-out · '+receipt.status+' · ref '+job.id.slice(0,10))
        interrupt(c,'accepted during opt-out')
        c.due=null
        if (this.store.blocked(c)) this.suppress(c)
        this.store.save(c)
        return []
      }
      if(c.simulation && !stop) {
        c.simulation={attempts:receipt.attempts,effects:receipt.effects}
        record(c,'simulation',receipt.attempts+' requests · '+receipt.effects+' new courier records')
      }
      if (type==='reattempt') {
        c.acceptedSlot={date:job.action.date,slot:job.action.slot}
        if (c.scope.startsWith('demo:')) c.demoReceipt=job.id
      }
      const slot=type==='reattempt'?' · '+job.action.date+' '+job.action.slot:''
      const ref=job.id.slice(0,10)
      record(c,'write',type+' accepted · '+receipt.status+slot+' · ref '+ref,
        type==='reattempt'?{booking:c.acceptedSlot,ref,httpStatus:receipt.status}:undefined)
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
      if (job.tries===1 && !stop && !this.stopping(c)) replies=[notice(c.state.lang,'error')]
      if (stop && job.tries===1) replies=job.messages
    }
    if (!stop && this.store.blocked(c)) this.suppress(c)
    for (const text of replies) say(c,'agent',text)
    this.store.save(c)
    return output(replies)
  }

  async tick() {
    for (const {id} of this.store.due(this.now())) {
      await this.withCase(id,async c=>{
        if (!c || c.due==null || c.due>this.now() || this.incomingStops.has(id)) return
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

  // A courier GET is an observation, never a second write or a message.
  // A missing slot can mean the trip already ended. Flag only a proven conflict.
  async verifyBooking(c) {
    requireThat(c.acceptedSlot && ['resolved','failed'].includes(c.status) &&
      this.store.shipment(c.scope,c.event.awb).at(-1)?.id===c.id,409,'Check the latest booked attempt.')
    let result={status:'unavailable'}
    try {
      const response=await this.remote(c).shipment(c.event.awb,c.demoReceipt)
      const shipment=response?.data??response
      const {date,slot}=shipment?.next_attempt??{}
      if (shipment?.awb===c.event.awb && consistentReceipt(response,c.event.awb,shipment.next_attempt) &&
          typeof date==='string' && /^\d{4}-\d\d-\d\d$/.test(date) &&
          ['morning','afternoon','evening'].includes(slot) && Number.isFinite(Date.parse(date)) &&
          new Date(date).toISOString().slice(0,10)===date) {
        const match=date===c.acceptedSlot.date && slot===c.acceptedSlot.slot
        result={status:match?'match':'different',date,slot}
      }
    } catch { /* Preserve the last known outcome when the read fails. */ }
    // A sibling shipment can suppress a disputed case during this read.
    if (this.store.get(c.id).status!==c.status) return
    c.updated=this.now()
    c.bookingCheck={...result,at:iso(c.updated)}
    if (result.status==='different') {
      c.bookingIssue=true
      c.status='failed'
      c.outcome=c.duration=null
    } else if (result.status==='match' && c.bookingIssue) {
      delete c.bookingIssue
      c.status='resolved'
      c.outcome='reattempt'
      c.duration=c.updated-c.created
    }
    record(c,'verification','Courier slot · '+result.status+(result.slot?' · '+result.date+' '+result.slot:''))
    this.store.save(c)
  }

  async operate(id,verb,body) {
    if (verb==='message') return this.message(id,body.text,body.seen)
    return this.withCase(id,async c=>{
      c.updated=this.now()
      if (verb==='verify') return this.verifyBooking(c)
      if (verb==='policy') {
        requireThat(['formal','friendly'].includes(body.tone) && allowed(body.languages,['en','hi','hinglish','ta']) &&
          body.languages.length && allowed(body.allowedActions,actions))
        this.store.policy(c,{tone:body.tone,languages:body.languages,allowedActions:body.allowedActions})
        record(c,'policy','Brand rules updated')
      } else if (verb==='retry' && c.job) {
        requireThat(c.due!=null,409,'Check the shipment with dispatch before trying another change.')
        return this.dispatch(c)
      } else {
        requireThat(!this.store.blocked(c),409,'Contact opted out')
        if (verb==='takeover' && c.status==='waiting') {
          c.status='human'
          c.handoffReason='Operator took over'
          c.state={lang:c.state.lang}
          c.due=null
          record(c,'handoff','Desk took over · agent paused')
        } else if (verb==='release' && c.status==='human') {
          requireThat(!needsReply(c),409,'Reply to the customer before releasing this chat.')
          c.status='waiting'
          delete c.handoffReason
          record(c,'release','Agent resumed · waiting for a new customer message')
        } else if (verb==='reply' && c.status==='human') {
          checkDraft(c,body.seen)
          const room=c.messages.length<250 || (c.messages.length===250 && needsReply(c))
          requireThat(typeof body.text==='string' && body.text.trim() && body.text.length<=1500 && room)
          requireThat(!restrictedReply(body.text),
            400,'Pricing, refunds, links and phone numbers are restricted.')
          say(c,'human',body.text.trim())
        } else requireThat(false,409,'Action unavailable in this state')
      }
      this.store.save(c)
    })
  }
}
