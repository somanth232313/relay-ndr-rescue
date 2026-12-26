import test from 'node:test'
import assert from 'node:assert/strict'
import {respond, isOptOut} from '../agent.mjs'

const now = new Date('2026-12-21T03:00:00Z') // Monday in India
const event = {reason_code:'CUSTOMER_NOT_REACHABLE', payment_mode:'COD'}
const send = (text, state, extra={}) => respond({event, text, state, now, checkPin:async()=>true, ...extra})

async function rejectsDraft(text, state, extra) {
  const result = await send(text, state, extra)
  assert.equal(result.state.pending, undefined, text)
  assert.equal((await send('yes', result.state)).action, undefined, text)
}

test('withdrawal includes polite, mixed-language and regional phrases, without matching landmarks', async()=>{
  const {state} = await send('tomorrow morning')
  for (const text of ['stop pls','hey STOP!', 'please do not send messages', 'no more WhatsApp messages',
    'stop notifications','please stop these messages','STOP delivery updates','mujhe msg mat karo',
    'कृपया संदेश भेजना रोकें','தயவு செய்து நிறுத்துங்கள்','எனக்கு தகவல் அனுப்பாதீர்கள்']) {
    const result = await send(text,state)
    assert.equal(result.action?.type,'opt_out',text)
    assert.deepEqual((await send('yes',result.state)).messages,[])
  }
  for (const text of ['stop at gate 3', 'near the old bus stop', 'near Bus Stop, PIN 600020', 'please stop wasting time']) {
    assert.equal(isOptOut(text),false,text)
  }
})

test('a negation, conflicting day or clock time cannot reuse the prior booking draft', async()=>{
  const {state} = await send('tomorrow morning')
  for (const text of ['today and tomorrow evening','next Monday','last week morning',
    'Thursday, tomorrow evening', 'Wednesday / Thursday afternoon','Tuesday 23 Dec morning',
    'tomorrow at 8pm','tomorrow 15:30', 'today afternoon except Tuesday','tomorrow is impossible',
    'kal mat aana','kal subah nahi','mat bhejna kal','कल मत आना','நாளை வர வேண்டாம்']) {
    await rejectsDraft(text,state)
  }
})

test('STOP overrides combined cancellation and confirmation requests', async()=>{
  const {state}=await send('return the parcel')
  for(const text of ['STOP and cancel it','yes and STOP','stop sending']) {
    assert.equal((await send(text,state)).action?.type,'opt_out',text)
  }
})

test('matching day descriptions agree across year boundaries, conflicts never inherit a stale day', async()=>{
  const start = (await send('tomorrow morning')).state
  const days = ['Monday','Tuesday','Wednesday','Thursday']
  for (const [i,a] of days.entries()) {
    for (const [j,b] of ['today','tomorrow','day after tomorrow','in three days'].entries()) {
      const result = await send(a+', '+b+' evening',start)
      assert.equal(result.state.pending?.date,i===j?'2026-12-'+(21+i):undefined,a+' '+b)
    }
  }
  for (const text of ['01/01 evening','Friday Jan 1 evening','tomorrow 2027-01-01 evening']) {
    const result = await send(text,undefined,{now:new Date('2026-12-31T03:00:00Z')})
    assert.equal(result.state.pending?.date,'2027-01-01',text)
  }
})

test('negative payment or return statements, prior payments and competing requests do not create a write', async()=>{
  for(const text of ['I cannot do UPI','I am unable to pay online','I already paid online',
    'I do not want return','I do not want to return it','Wednesday morning or pay online?',
    'cancel or send a UPI link','do not send this back','I have already paid via UPI']) {
    await rejectsDraft(text)
  }
})

test('disputed address fields and ambiguous PINs invalidate the draft before serviceability', async()=>{
  const {state}=await send('Flat 1, Park Road, near Bus Stop, pin 600020')
  assert.equal(state.pending?.type,'address_update')
  for(const text of ['wrong landmark','landmark is wrong','wrong house number','wrong flat',
    'not near Lake Park','PIN 600020 or 600 021','600 020 / 600 021','pin 600021X','ZIP 600021A']) {
    await rejectsDraft(text,state,{checkPin:()=>assert.fail('ambiguous PIN sent upstream')})
  }
  const r=await send('change landmark to Zoo',state)
  assert.deepEqual(r.state.pending,{...state.pending,landmark:'Zoo'})
})

test('a rejected Sunday shows eligible dates and lets the customer select one before confirming', async()=>{
  const friday={now:new Date('2026-12-25T03:00:00Z')}
  const bad=await send('परसों शाम',undefined,friday)
  assert.equal(bad.state.pending,undefined)
  assert.deepEqual(bad.messages[0].match(/2026-12-\d+/g),['2026-12-25','2026-12-26','2026-12-28'])
  assert.equal((await send('हाँ',bad.state,friday)).action,undefined)
  const revised=await send('सोमवार',bad.state,friday)
  assert.equal(revised.action,undefined)
  assert.deepEqual((await send('हाँ',revised.state,friday)).action,{type:'reattempt',date:'2026-12-28',slot:'evening'})
})

test('payment details cannot become postal PINs or a request for prepaid conversion', async()=>{
  const {state}=await send('Flat 4, Park Road, near Bike Shop')
  for(const text of ['My OTP is 600020','UPI PIN 600020','My CVV is 600020',
    'My password is 600020','ओटीपी ६०००२०','ஓடிபி ௬௦௦௦௨௦']) {
    const r=await send(text,state,{checkPin:()=>assert.fail('payment secret sent as PIN')})
    assert.equal(r.state.pending,undefined)
    assert.equal(r.action,undefined)
    assert.doesNotMatch(r.messages[0],/\p{N}/u)
  }
  assert.equal((await send('STOP, OTP 600020',state)).action.type,'opt_out')
})

test('an acknowledgement cannot double as an address landmark', async()=>{
  const {state}=await send('Flat 4, PIN 600020')
  for(const text of ['yes','haan','हाँ','சரி','no landmark','landmark unknown','none','I don’t know']) {
    const r=await send(text,state)
    assert.equal(r.state.pending,undefined,text)
    assert.equal((await send('yes',r.state)).action,undefined,text)
    assert.equal((await send('City Mall',r.state)).state.pending?.landmark,'City Mall',text)
  }
})

test('a cash shortage can clarify payment but never asserts an unknown failure or authorizes a conversion',async()=>{
  const first=await send('I have no cash')
  assert.equal(first.state.suggestion.intent,'prepaid')
  assert.match(first.messages[0],/pay online/)
  assert.doesNotMatch(first.messages[0],/wasn’t ready/)
  assert.equal(first.state.pending,undefined)
  assert.equal((await send('yes',first.state)).action,undefined)
  assert.equal((await send('I have no cash',{}, {policy:{allowedActions:['rto']}})).action.type,'handoff')
  assert.equal((await send('I have no money')).action.type,'redirect')
  assert.equal((await send('பணத்தை திருப்பித் தரவும்')).action.type,'no_promise')
})

test('a rejected option can be replaced explicitly, without retaining an ambiguous date or slot',async()=>{
  const {state}=await send('tomorrow morning')
  for(const change of ['not morning, evening please','evening, not morning','सुबह नहीं, शाम','காலை வேண்டாம், மாலை']) {
    const next=await send(change,state)
    assert.deepEqual(next.state.pending,{type:'reattempt',slot:'evening',date:'2026-12-22'},change)
  }
  for(const change of ['not tomorrow, evening','not tomorrow morning, evening','not tomorrow, Tuesday or Wednesday',
    'tomorrow evening if I can','maybe today morning']) await rejectsDraft(change,state)
})

test('natural affirmative replies still require a pending proposal and a complete answer',async()=>{
  const {state}=await send('naalaikku maalai')
  assert.equal(state.lang,'ta')
  assert.deepEqual(state.pending,{type:'reattempt',date:'2026-12-22',slot:'evening'})
  for(const yes of ['हाँ कर दीजिए','haan ji','yes please proceed','जी बिल्कुल','ok kar do','ஆம் செய்யுங்கள்','சரிதான்']) {
    assert.equal((await send(yes,state)).action.type,'reattempt',yes)
    assert.equal((await send(yes)).action,undefined,yes)
    assert.equal((await send(yes+'?',state)).action,undefined,yes)
  }
})

test('cash refusal differs from rejecting a parcel, a refund or a request to talk to staff',async()=>{
  for(const text of ['I do not want COD','COD nahi chahiye','payment nahi kiya']) await rejectsDraft(text)
  assert.equal((await send('paise wapas karo')).action.type,'no_promise')
  assert.equal((await send('agent se baat karni hai')).action.type,'handoff')
  const cod={event:{...event,reason_code:'COD_NOT_READY'}}
  assert.equal((await send('send me the link',{},cod)).state.pending.type,'prepaid')
  assert.equal((await send('send me the link')).state.pending,undefined)
  for(const text of ['maine kuch nahi mangaya','मैंने नहीं मंगाया','நான் ஆர்டர் பண்ணல']) {
    assert.equal((await send(text)).state.pending?.type,'rto',text)
  }
})

test('agreement with an instruction only approves the matching proposal',async()=>{
  const cases=[
    ['tomorrow morning','Yes book that slot','reattempt'],
    ['please return it','yes cancel the order','rto'],
    ['send me a UPI link','yes send me a payment link','prepaid'],
    ['Flat 3, Hill Road, near Park, PIN 560078','yes save this address','address_update']
  ]
  for(const [instruction,confirmation,type] of cases) {
    const {state}=await send(instruction)
    for(const [,other] of cases) {
      const r=await send(other,state)
      assert.equal(r.action?.type===type,confirmation===other,other+' after '+type)
    }
    for(const suffix of ['?', ' but wait',' if you can promise it',' unless I call',' 560017']) {
      const r=await send(confirmation+suffix,state)
      assert.notEqual(r.action?.type,type)
    }
  }
})

test('house, landmark and replacement PIN stay separate across languages',async()=>{
  const extra={event:{...event,reason_code:'ADDRESS_ISSUE',address:{city:'Chennai'}}}
  const first=await send('புதிய முகவரி 22 Rose Street, near the City Library, Chennai 600021',{},extra)
  const fixed=await send('பின் கோடு 600008',first.state,extra)
  assert.deepEqual(fixed.state.pending,{type:'address_update',line1:'22 Rose Street',landmark:'City Library',pincode:'600008'})
  assert.deepEqual((await send('ஆம், முகவரி சரி',fixed.state,extra)).action,fixed.state.pending)
})

test('regional month names observe the same civil-day constraints as numeric dates',async()=>{
  for (const date of ['२२ दिसंबर','டிசம்பர் 22','22 டிசம்பர் 2026']) {
    const r=await send(date+' morning')
    assert.equal(r.state.pending.date,'2026-12-22')
  }
  await rejectsDraft('२५ दिसंबर शाम')
  await rejectsDraft('23 டிசம்பர் 2025 காலை')
})
