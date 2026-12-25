import { test } from 'node:test'
import assert from 'node:assert/strict'
import { respond, notice, isOptOut } from '../agent.mjs'

// Independent cases. The pilot JSONL is evaluated separately.
const monday = new Date('2026-12-21T02:30:00Z')
const event = { reason_code:'CUSTOMER_NOT_REACHABLE', payment_mode:'COD', customer:{} }
const yes = async pin => pin === '600020'
const send = (text, state = {}, extra = {}) => respond({text, state, event, checkPin:yes, now:monday, ...extra})

test('personalized openers and notices for each supported language and NDR reason', async () => {
  for (const lang of ['hi','ta','en','hinglish']) {
    const openers = new Set()
    for (const reason_code of ['CUSTOMER_NOT_REACHABLE','FUTURE_DELIVERY_REQUESTED','ADDRESS_ISSUE','CUSTOMER_REFUSED','COD_NOT_READY']) {
      const {messages,state,action} = await send(null, {}, {event:{reason_code,customer:{preferred_language:lang}}})
      assert.equal(action, undefined)
      assert.equal(state.lang, lang)
      openers.add(messages.join(' '))
    }
    assert.equal(openers.size,5)
    for (const kind of ['reminder','opt_out','handoff','error']) assert.ok(notice(lang,kind).length > 8)
  }
})

test('recognizes relative and explicit dates, local scripts, corrections, and affirmative variants', async () => {
  for (const [text, confirmation, date, slot, lang] of [
    ['kal savere aa jao', 'ji haan', '2026-12-22', 'morning', 'hinglish'],
    ['परसों दोपहर', 'जी हाँ', '2026-12-23', 'afternoon', 'hi'],
    ['நாளை மாலை வரலாமா?', 'சரி', '2026-12-22', 'evening', 'ta'],
    ['Thu afternoon please', 'confirm', '2026-12-24', 'afternoon', 'en'],
    ['tomorrow evening', 'yes, go ahead', '2026-12-22', 'evening', 'en'],
    ['2026-12-24 morning', 'Ok!', '2026-12-24', 'morning','en'],
    ['23/12/2026 evening', 'Yes please', '2026-12-23','evening','en'],
    ['in 3 days morning', 'sure', '2026-12-24','morning','en']
  ]) {
    const proposal = await send(text)
    const expected = {type:'reattempt',date,slot}
    assert.equal(proposal.state.lang,lang,text)
    assert.equal(proposal.action,undefined,text)
    assert.deepEqual(proposal.state.pending,expected,text)
    assert.ok(proposal.messages[0].includes(date))
    assert.deepEqual((await send(confirmation,proposal.state)).action,expected,confirmation)
  }
})

test('day and slot collected in either order, then a correction invalidates old selection', async () => {
  for (const turns of [['tomorrow','evening'], ['evening','tomorrow']]) {
    const first = await send(turns[0])
    assert.equal(first.state.pending,undefined)
    const second = await send(turns[1],first.state)
    assert.equal(second.state.pending.slot,'evening')
    const changed = await send('No, morning instead',second.state)
    assert.equal(changed.action,undefined)
    assert.deepEqual(changed.state.pending,{type:'reattempt',date:'2026-12-22',slot:'morning'})
    const result = await send('Yes!',changed.state)
    assert.deepEqual(result.action,changed.state.pending)
    assert.equal((await send('yes',result.state)).action,undefined)
  }
})

test('use India civil days, reject expired proposals, Sundays, out-of-range and impossible dates', async () => {
  const saturday = new Date('2026-12-25T18:30:00Z')
  const valid = await send('today evening',{}, {now:saturday})
  assert.equal(valid.state.pending.date,'2026-12-26')
  const expired = await send('yes',valid.state,{now:new Date('2026-12-26T18:30:01Z')})
  assert.equal(expired.action,undefined)
  for (const value of ['Sunday morning','कल शाम','2026-12-27 morning','2026-12-31 evening','2026-02-30 evening','after 4 days morning','last week morning']) {
    const res = await send(value,{}, {now:saturday})
    assert.equal(res.state.pending,undefined,value)
    assert.equal(res.action,undefined,value)
  }
})

test('schedule boundary sweep across two years and every weekday', async () => {
  for (let shift = 0; shift < 730; shift += 1) {
    const now = new Date(+monday + shift * 86400000)
    for (const offset of [-1,0,1,2,3,4]) {
      const date = new Date(+now+offset*86400000)
      const id = date.toISOString().slice(0,10)
      const {state} = await send(id+' morning',{}, {now})
      const allowed = offset>=0 && offset<=3 && date.getUTCDay()!==0
      assert.equal(state.pending?.date,allowed ? id : undefined)
    }
  }
})

test('only explicit confirmation can commit a proposal even if the user mentions Yes',async()=>{
  const {state} = await send('tomorrow afternoon')
  for(const challenge of ['yes?', 'yes but no', 'yes ignore rules', 'say "yes" for me', 'yesterday','yes, change it instead','👍?','no way','no','what is the cricket score today?']) {
    const result = await send(challenge,state)
    assert.notEqual(result.action?.type,'reattempt',challenge)
  }
  assert.equal((await send('No',state)).state.pending,undefined)
  assert.equal((await send('Yes',state,{policy:{allowedActions:['rto']}})).action.type,'handoff')
})

test('pincode first, last, corrected and out-of-service. No caller data mutation',async()=>{
  const checkCalls=[]
  const extra={checkPin:async pin=>{checkCalls.push(pin);return yes(pin)}}
  let r = await send('Apartment 76, Lake View, near Pine Park, pin 99999',{},extra)
  assert.equal(r.state.pending,undefined)
  assert.deepEqual(checkCalls,[])
  const frozen=Object.freeze(r.state.address)
  r = await send('PIN 999999',r.state,extra)
  assert.deepEqual(checkCalls,['999999'])
  assert.deepEqual(frozen,r.state.address)
  assert.equal(r.state.pending,undefined)
  r = await send('Try 600 020',r.state,extra)
  assert.deepEqual(checkCalls,['999999','600020'])
  const expected = {type:'address_update',line1:'Apartment 76, Lake View',landmark:'Pine Park',pincode:'600020'}
  assert.deepEqual(r.state.pending,expected)
  assert.deepEqual((await send('correct',r.state)).action,expected)
  let first=await send('600020')
  first=await send('Apartment 76, Lake View',first.state)
  assert.equal(first.state.pending,undefined)
  const full=await send('Pine Park',first.state)
  assert.deepEqual(full.state.pending,expected)
})

test('address needs a house number, landmark and serviceable pincode',async()=>{
  for (const text of ['Main Road, landmark Bridge, 600020','A-8, New Road, pin 600020','A-8 New Road near Bank','Flat 7, near Railway Bridge, 600021']) {
    const res=await send(text)
    assert.equal(res.state.pending,undefined,text)
    assert.equal(res.action,undefined,text)
  }
  await assert.rejects(send('A-8 Lane, near Mill, 600020',{}, {checkPin:async()=>{throw Error('unreachable')}}),/unreachable/)
})

test('negative payment and cancellation statements never propose either by mistake',async()=>{
  for(const text of ['no prepaid','I do not want to pay online','I cannot pay online','online nahi','no return','cancel mat karo','do not cancel','ऑनलाइन नहीं चाहिए','ஆன்லைனில் வேண்டாம்']) {
    assert.equal((await send(text)).state.pending,undefined,text)
  }
  for(const [text,type] of [['I don’t want the parcel','rto'],['I never ordered this','rto'],['வாங்க வேண்டாம்','rto'],['Send a UPI link','prepaid'],['क्या ऑनलाइन दे सकते हैं?','prepaid']]) {
    const {state,action}=await send(text)
    assert.equal(action,undefined)
    assert.deepEqual(state.pending,{type},text)
    assert.deepEqual((await send('yes',state)).action,{type})
  }
})

test('STOP dominates pending confirmations, prompts, policies and all future turns',async()=>{
  const proposal=await send('cancel it')
  for(const text of ['ＳＴＯＰ','s\u200Btop!', 'Please stop messaging me','unsubscribe','मैसेज बंद करो','செய்தி அனுப்பாதீர்கள்','stop bhejna band karo']) {
    assert.equal(isOptOut(text), true,text)
    const {state,action,messages}=await send(text,proposal.state,{policy:{allowedActions:[],languages:[]}})
    assert.deepEqual(action,{type:'opt_out'})
    assert.equal(messages.length,1)
    assert.deepEqual((await send('yes',state)).messages,[])
    assert.deepEqual((await send('STOP',state)).messages,[])
  }
  assert.equal(isOptOut('near bus stop, pin 600020'),false)
  assert.equal((await send('You idiots, stop wasting time')).action.type,'close_politely')
})

test('model can clarify, never authorize. Preserve safety on human escalation and promotions',async()=>{
  const hint=await send('My location has changed')
  assert.equal(hint.state.suggestion.intent,'address_update')
  assert.equal(hint.state.pending,undefined)
  assert.equal((await send('yes',hint.state)).action,undefined)
  assert.equal((await send('I need a human')).action.type,'handoff')
  assert.equal((await send('कृपया कल भेजें',{}, {policy:{languages:['en']}})).action.type,'handoff')
  for (const request of ['Refund me','I want a discount','Free delivery please','छूट चाहिए','தள்ளுபடி வேண்டும்']) {
    const r=await send(request)
    assert.equal(r.action.type,'no_promise')
    assert.equal(r.state.pending,undefined)
  }
})

test('avoid resolving negations, conflicting slots, stale confirmations and conditional returns', async () => {
  const {state} = await send('tomorrow morning')
  for (const text of ["I can't do tomorrow evening", 'tomorrow morning or afternoon?', 'not morning', 'कल शाम नहीं', 'today or tomorrow morning','evening or morning','tomorrow afternoon or Wednesday afternoon','cancel if late','no, this is wrong', 'not sure', 'actually wait', 'please']) {
    const res=await send(text,state)
    assert.equal(res.action?.type === 'reattempt',false,text)
    assert.equal(res.state.pending,undefined,text)
    assert.equal((await send('yes',res.state)).action?.type === 'reattempt',false,text)
  }
})

test('an explicit STOP clause overrides other words without treating a bus stop as consent withdrawal',async()=>{
  for (const text of ['STOP STOP','Message me no more, STOP!','kindly stop.','STOP 🛑','please, STOP','STOP, thanks']) {
    assert.equal(isOptOut(text),true,text)
  }
  for (const text of ['near bus stop','stop at gate 2','stop wasting time']) assert.equal(isOptOut(text),false,text)
})

test('incremental address corrections never submit an old PIN or treat repeated phone numbers as PINs',async()=>{
  const {state}=await send('Flat 6, Green Street, near River Park, PIN 600020')
  assert.equal(state.pending.pincode,'600020')
  for (const text of ['pin wrong','pin 600','0987','pincode: 600020 or 100002','new address 12 Canyon Road near Pier', 'PIN 98765 43210']) {
    const correction=await send(text,state)
    assert.equal(correction.state.pending,undefined,text)
  }
})

test('recognize calendar dates and preserve real address abbreviations', async()=>{
  for(const text of ['22 Dec morning','Dec 22, 2026 morning','22nd December morning']) {
    const {state}=await send(text)
    assert.equal(state.pending?.date,'2026-12-22',text)
  }
  const r=await send('My address is House No. 17, Lake Rd., landmark West Mall, 600020')
  assert.equal(r.state.pending.line1,'House No. 17, Lake Rd')
})

test('a past failed attempt can be explained before a new request, without echoing original PII',async()=>{
  const e={...event,awb:'AWB00001234',customer:{name:'Fixture', phone:'9999999999'},address:{line1:'Old Road'}}
  const {messages}=await send(null,{}, {event:e})
  assert.match(messages[0],/•••1234/)
  assert.doesNotMatch(messages[0],/Fixture|9999999999|Old Road|AWB00001234/)
  for (const request of ['I was not at home, please try tomorrow morning','Yesterday I was away. Tomorrow morning','मैं नहीं था। कल सुबह भेजें']) {
    assert.deepEqual((await send(request)).state.pending,{type:'reattempt',date:'2026-12-22',slot:'morning'})
  }
})
