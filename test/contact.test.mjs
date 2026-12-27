import test from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {Engine} from '../engine.mjs'
import {Store} from '../store.mjs'
import {respond,isOptOut,notice} from '../agent.mjs'

const now=Date.parse('2026-12-21T09:30:00+05:30')
const event={reason_code:'CUSTOMER_NOT_REACHABLE',brand:'Demo',awb:'A',ndr_id:'E',payment_mode:'COD'}
const examples={
  en:['Please call back tomorrow morning','Can you return my call?', 'I don’t want any more phone calls','I missed your call. Deliver tomorrow morning.'],
  hinglish:['Kal subah call kar dena', 'mujhe callback chahiye','calls band karo please','call miss ho gaya, kal subah bhej dena'],
  hi:['कल सुबह फोन करना','मुझे वापस कॉल कीजिए','फ़ोन मत करना','मेरी कॉल छूट गई। कल सुबह डिलीवरी करना।'],
  ta:['நாளை காலை போன் பண்ணுங்க','திரும்ப கால் பண்ணவும்','எனக்கு போன் வேண்டாம்','நேற்று போன் எடுக்க முடியவில்லை. நாளை காலை கொண்டு வாங்க']
}
for(const [lang,[timed,request,decline,missed]] of Object.entries(examples)) {
  test(lang+' callback and opt-out take priority over a pending instruction',async t=>{
    const store=new Store(':memory:',randomBytes(32))
    t.after(()=>store.close())
    const writes=[]
    const engine=new Engine(store,{now:()=>now,client:()=>({write:async(e,a)=>{
      writes.push(a.type)
      return {status:200}
    }})})
    const {id}=await engine.start('tenant',{...event,customer:{preferred_language:lang}})
    await engine.message(id,'Pay online')
    assert.equal(store.get(id).state.pending.type,'prepaid')
    const output=await engine.message(id,timed)
    assert.equal(store.get(id).status,'human')
    assert.equal(store.get(id).state.pending,undefined)
    assert.equal(output[0].text,notice(lang,'callback'))
    assert.equal(engine.list('tenant',{}).items[0].attention,'Callback requested')
    assert.deepEqual(await engine.message(id,'yes'),[])
    assert.deepEqual(writes,[])
    assert.equal((await engine.message(id,decline)).length,1)
    assert.equal(store.get(id).status,'opted_out')
    assert.deepEqual(await engine.message(id,request),[])
    assert.deepEqual(writes,['opt_out'])
  })

  test(lang+' distinguish callback from missed-call explanation',async()=>{
    const send=text=>respond({event,text,now:new Date(now)})
    const r=await send(request)
    assert.equal(r.reason,'Callback requested')
    assert.equal(r.action?.type,'handoff')
    assert.equal(isOptOut(missed),false)
    assert.deepEqual((await send(missed)).state.pending,{type:'reattempt',date:'2026-12-22',slot:'morning'})
    assert.equal((await send('STOP, '+timed)).action?.type,'opt_out')
  })
}

test('contact preferences and a wrong recipient cannot authorize a return',async()=>{
  for (const text of ['I do not want calls','no more calls','Please stop calling me',
    'फोन नहीं चाहिए, कॉल मत करो','இனி கால் பண்ணாதீங்க']) assert.equal(isOptOut(text),true,text)
  for (const text of ['Wrong number','You have contacted the wrong person','गलत नंबर है','தவறான எண்']) {
    const result=await respond({event,text})
    assert.equal(result.action?.type,'handoff',text)
    assert.equal(result.state.pending,undefined)
  }
  for (const text of ['my phone was off','near the phone shop','the call dropped','phone cover nahi chahiye']) {
    assert.equal(isOptOut(text),false,text)
  }
})

test('a silent phone or missing messages describe the failed attempt, not a withdrawal',async()=>{
  for (const [report,time] of [
    ['I received no calls','tomorrow morning'],['I got no messages','tomorrow morning'],
    ['Calls nahi aaye','kal subah'],['Phone band tha','kal subah'],
    ['फ़ोन बंद था','कल सुबह'],['कॉल नहीं आया','कल सुबह'],['मैसेज नहीं मिला','कल सुबह'],
    ['போன் எடுக்க முடியவில்லை','நாளை காலை']
  ]) {
    const text=report+'. '+time
    assert.equal(isOptOut(text),false,text)
    assert.deepEqual((await respond({event,text,now:new Date(now)})).state.pending,
      {type:'reattempt',date:'2026-12-22',slot:'morning'},text)
  }
})

test('opt-out respects negated commands without ignoring a later withdrawal',async()=>{
  for (const text of ['I do not want to opt out','Please don’t unsubscribe me',
    'Do not stop sending me messages','Please don’t stop messaging me']) {
    assert.equal(isOptOut(text),false,text)
    const r=await respond({event,text:text+'. Deliver tomorrow evening.',now:new Date(now)})
    assert.deepEqual(r.state.pending,{type:'reattempt',date:'2026-12-22',slot:'evening'},text)
    assert.equal(r.action,undefined)
    assert.equal(isOptOut(text+'. Actually, STOP!'),true,text)
  }
  for(const text of ['Please stop sending me any more messages','stop sending any more updates',
    'I do not want any more WhatsApp messages','Please stop sending me more texts',
    "Don't unsubscribe me from email, but stop sending WhatsApp updates"]) {
    assert.equal(isOptOut(text),true,text)
    assert.equal((await respond({event,text})).action?.type,'opt_out')
  }
})
