import test from 'node:test'
import assert from 'node:assert/strict'
import {respond} from '../agent.mjs'

const now=new Date('2027-01-04T05:30:00Z') // Monday in India
const event={reason_code:'CUSTOMER_NOT_REACHABLE',payment_mode:'COD'}
const send=(text,state,extra={})=>respond({event,text,state,now,checkPin:async()=>true,...extra})

test('remove instructions before a numbered street address and keep unit details', async()=>{
  for (const [input,line1,landmark] of [
    ['Old street was wrong. Kindly ship my order to Flat 11A, Sun Ct., near Bird Park, PIN 600010','Flat 11A, Sun Ct','Bird Park'],
    ['Please update my address. House No. 8, First St. Landmark: School. PIN 600010','House No. 8, First St','School'],
    ['पता बदलें। मकान ४, छोटी गली, मंदिर के पास, पिन ६०००१०','मकान 4, छोटी गली','मंदिर'],
    ['முகவரி மாறியது. வீட்டு எண் 18, மலர் தெரு, கடை அருகில், பின் கோடு 600010','வீட்டு எண் 18, மலர் தெரு','கடை']
  ]) {
    const proposal=await send(input)
    assert.equal(proposal.action,undefined)
    const expected={type:'address_update',line1,landmark,pincode:'600010'}
    assert.deepEqual(proposal.state.pending,expected)
    assert.deepEqual((await send('Yes, use that address',proposal.state)).action,expected)
  }
})

test('repeat day and slot only approves an exact match, including after an IST date rollover',async()=>{
  const {state}=await send('Wednesday morning')
  for(const [day,date] of [['Tuesday','2027-01-05'],['Wednesday','2027-01-06'],['Thursday','2027-01-07']]){
    for(const slot of ['morning','afternoon','evening']) {
      const result=await send('Yes, '+day+' '+slot+' is correct.',state)
      const same=day==='Wednesday' && slot==='morning'
      assert.deepEqual(result.action,same?state.pending:undefined)
      if(!same) assert.deepEqual(result.state.pending,{type:'reattempt',date,slot})
    }
  }
  const text='yes, tomorrow morning'
  const tuesday=await send('tomorrow morning')
  const next=await send(text,tuesday.state,{now:new Date('2027-01-04T18:30:00Z')})
  assert.equal(next.action,undefined)
  assert.equal(next.state.pending.date,'2027-01-06')
  for(const suffix of ['?', ' unless plans change', ' at 9', ' or Thursday', ' but no']) {
    assert.equal((await send('yes Wednesday morning'+suffix,state)).action,undefined)
  }
})

test('a stated replacement must actually change the rejected day or slot',async()=>{
  const {state}=await send('Wednesday morning')
  for(const input of ['not Wednesday. Wednesday afternoon','not morning, tomorrow morning',
    'Wednesday, not Wednesday','5 जनवरी और 6 जनवरी सुबह','ஜனவரி 5, ஜனவரி 6 காலை']) {
    assert.equal((await send(input,state)).state.pending,undefined,input)
  }
  for(const [input,approval] of [
    ['परसों की जगह कल शाम','हाँ, कल शाम ठीक है'],
    ['Wednesday nahi. Tuesday evening','haan Tuesday evening pakka'],
    ['இன்று காலை வேண்டாம். நாளை மாலை','ஆம் நாளை மாலை சரி']
  ]) {
    const revised=await send(input,state)
    assert.equal(revised.action,undefined)
    const expected={type:'reattempt',date:'2027-01-05',slot:'evening'}
    assert.deepEqual(revised.state.pending,expected,input)
    assert.deepEqual((await send(approval,revised.state)).action,expected)
  }
  assert.equal((await send('தேதியை மாற்ற வேண்டாம்',state)).state.pending,undefined)
})

test('booking, address, return and prepaid instructions cannot authorize each other',async()=>{
  const cases=[
    ['tomorrow evening','yes book it'],
    ['House 8, near City Plaza, PIN 400035','ji haan, isi address par bhej do'],
    ['cancel the parcel','yes send it back'],
    ['I want to pay online','yes share the link']
  ]
  for(const [request,approval] of cases){
    const {state}=await send(request)
    assert.ok(state.pending)
    for(const [,other] of cases){
      const result=await send(other,state)
      assert.deepEqual(result.action,approval===other?state.pending:undefined,other)
      assert.equal((await send(other+' if possible',state)).action,undefined)
    }
  }
})

test('distinguish not yet paid from a payment needing verification',async()=>{
  const result=await send("I haven't paid yet, can I have a payment link?")
  assert.equal(result.action,undefined)
  assert.deepEqual(result.state.pending,{type:'prepaid'})
  for(const report of ['Already paid.', "I haven't paid by card but I paid via UPI."]) {
    assert.equal((await send(report,result.state)).action.type,'handoff')
  }
})

test('a repeated city is separate from the street even when it precedes the landmark',async()=>{
  for(const [city,line,alias] of [
    ['Pune','17 Main Street','पुणे'],['Chennai','Flat 2, Delhi Road','சென்னை'],
    ['Bengaluru','House No. 8, New Cross','Bangalore'],['Delhi','Flat 5, Pune Lane','Delhi']
  ]) {
    const extra={event:{...event,reason_code:'ADDRESS_ISSUE',address:{city}}}
    const r=await send('My address was wrong. Change it to '+line+', '+alias+', PIN 560010. Near Hill School',{},extra)
    assert.deepEqual(r.state.pending,{type:'address_update',line1:line,landmark:'Hill School',pincode:'560010'})
    assert.equal((await send('yes, except the house number',r.state,extra)).action,undefined)
  }
})

test('polite confirmations, corrections and conditions are distinct across language changes',async()=>{
  const {state}=await send('this afternoon')
  assert.equal(state.pending.date,'2027-01-04')
  for(const text of ['ஆம், இன்று மதியம் உறுதி செய்யுங்க', 'हाँ जी आज दोपहर भेजिए', 'yes go ahead with today afternoon']) {
    assert.deepEqual((await send(text,state)).action,state.pending,text)
  }
  for(const text of ['हाँ जी कल दोपहर भेजिए','yes go ahead with today evening',
    'yes that works for me unless I call','ஆம் இன்று மதியம் வேண்டாம்','ஆம் இன்று மதியம் சரி?']) {
    assert.equal((await send(text,state)).action,undefined,text)
  }
  assert.equal((await send('என் பணத்தை இன்றே திருப்பி கொடுங்கள்')).action.type,'no_promise')
})

test('a labeled address never writes the command prefix into the numbered street',async()=>{
  for(const prefix of ['Correct delivery address:', 'पता ठीक करें:', 'புதிய முகவரி:', 'Address change karo:']) {
    const result=await send(prefix+' 9, Second Lane, next to City Farm, PIN 400002')
    const expected={type:'address_update',line1:'9, Second Lane',landmark:'City Farm',pincode:'400002'}
    assert.deepEqual(result.state.pending,expected)
    assert.deepEqual((await send('yes',result.state)).action,expected)
  }
})

test('declining a payment link never creates a return, and a missed call is distinct from a concession',async()=>{
  const {state}=await send('Please send a UPI link')
  assert.equal(state.pending.type,'prepaid')
  for(const text of ['லிங்க் வேண்டாம்', 'லிங்க் அனுப்ப வேண்டாம்', 'लिंक मत भेजना', 'Please do not send the link']) {
    const next=await send(text,state)
    assert.equal(next.state.pending,undefined)
    assert.equal((await send('yes',next.state)).action,undefined)
  }
  const missed='फोन छूट गया। कल शाम भेजना'
  assert.equal((await send(missed)).state.pending?.slot,'evening')
  assert.equal((await send(missed+' और कुछ छूट दो')).action.type,'no_promise')
})

test('address save verbs only approve an address and reject conditions or new details',async()=>{
  const address=(await send('House 8, Fourth Lane, near Park, 600045')).state
  const others=await Promise.all(['return it','tomorrow morning','send me a payment link'].map(text=>send(text)))
  for(const text of ['ji pata save kar dijiye','ஆம் புதிய முகவரியை சேமிக்கவும்','हाँ पता सेव कर दें','yes please save the corrected address']) {
    assert.deepEqual((await send(text,address)).action,address.pending,text)
    for (const {state} of others) assert.notEqual((await send(text,state)).action?.type,state.pending.type,text)
    for (const suffix of ['?',' except PIN',' 600033',' नहीं',' வேண்டாம்',' mat karo']) {
      assert.notEqual((await send(text+suffix,address)).action?.type,'address_update',text+suffix)
    }
  }
})

test('separate local address instructions from street names and landmark suffixes',async()=>{
  for (const [input,line1,landmark] of [
    ['Pata change kar do, 6 City Lane, Park ke paas, 560080','6 City Lane','Park'],
    ['Address update karo, 7 Rose Lane, near Yes Bank, 560080','7 Rose Lane','Yes Bank'],
    ['அட்ரஸ் மாற்றவும். 19 மலர் சாலை, பள்ளி பக்கத்துல, 560080','19 மலர் சாலை','பள்ளி'],
    ['IT Park, Block 6, near Clock Tower, 560080','IT Park, Block 6','Clock Tower'],
    ['Italian Road 5, near Clock Tower, 560080','Italian Road 5','Clock Tower']
  ]) {
    const result=await send(input)
    assert.deepEqual(result.state.pending,{type:'address_update',line1,landmark,pincode:'560080'},input)
  }
})

test('an acknowledgement cannot fill in a missing landmark',async()=>{
  const {state}=await send('House 8, Maple Lane, 600020')
  assert.ok(state.address && !state.address.landmark)
  for (const text of ['Yeah I agree','Haanji, bilkul','जी हाँ सब सही है','ஆமாங்க சரிதான்']) {
    const r=await send(text,state)
    assert.equal(r.state.pending,undefined,text)
    assert.equal(r.state.address?.landmark,undefined)
    assert.equal((await send('yes',r.state)).action,undefined)
  }
  assert.equal((await send('near Yes Bank',state)).state.pending.landmark,'Yes Bank')
})

test('approval phrases after a recap are conditional on the requested action',async()=>{
  const requests=[
    ['tomorrow evening',['சரிங்க, வரச் சொல்லுங்க']],
    ['House 8, near Town Hall, 600020',["yes that's the right address",'haan yahi hai','हाँ यही सही पता है','ஆமாங்க சரியான அட்ரஸ்']],
    ['please send a payment link',['yes share it please','haan bhejo']],
    ['send this one back to the sender',['हाँ वापस कर दीजिए','ஆமாங்க ரிட்டர்ன் பண்ணுங்க']]
  ]
  for(const [request,valid] of requests){
    const {state}=await send(request)
    assert.ok(state.pending,request)
    for (const text of requests.flatMap(([,forms])=>forms)) {
      const result=await send(text,state)
      assert.deepEqual(result.action,valid.includes(text)?state.pending:undefined,[request,text].join(' / '))
      for(const suffix of ['?',' except today',' अगर संभव हो',' வேண்டாம்',' 600091']){
        assert.notEqual((await send(text+suffix,state)).action?.type,state.pending.type,text+suffix)
      }
    }
  }
})

test('absence explains a failed attempt, only the requested replacement is eligible',async()=>{
  for (const reason of ['காலை வெளியே போறேன்','காலையில் வெளியே செல்கிறேன்']) {
    assert.equal((await send('நாளை '+reason)).state.pending,undefined)
    const revised=await send(reason+', நாளை மாலை அனுப்பவும்')
    assert.deepEqual(revised.state.pending,{type:'reattempt',date:'2027-01-05',slot:'evening'})
    assert.equal(revised.action,undefined)
  }
})

test('declining a return clears the proposal even with a pronoun or parcel name',async()=>{
  const {state}=await send('please return')
  for (const s of ["Don't send this one back","Do not send my parcel back",'ரிட்டர்ன் பண்ண வேண்டாம்','திருப்பி அனுப்ப வேண்டாம்']) {
    const reply=await send(s,state)
    assert.equal(reply.state.pending,undefined)
    assert.equal((await send('yes',reply.state)).action,undefined)
    assert.equal((await send(s)).state.pending,undefined)
  }
})

test('restated absolute and regional date references must still agree at confirmation',async()=>{
  const {state}=await send('Wednesday morning')
  for(const confirm of ['Yes, book it for 2027-01-06 morning','Sure, day after tomorrow morning works',
    'ஆமாம், நாளை மறுநாள் காலையில் கொண்டு வாங்க','हाँ, परसों सुबह भेज दीजिये','👍🏾']) {
    assert.deepEqual((await send(confirm,state)).action,state.pending,confirm)
  }
  for(const different of ['Yes, schedule it for 2027-01-07 morning','I confirm Friday afternoon',
    'ஆம், நாளை மறுநாள் மாலை அனுப்பவும்','Okay, day after tomorrow morning?','👍🏾 but wait']) {
    assert.equal((await send(different,state)).action,undefined,different)
  }
})

test('a replay of a request without an affirmative lead is not consent',async()=>{
  for (const text of ['return my parcel','send the payment link','kal subah bhej do',
    'कल सुबह पहुँचाना','தமிழ், நாளை காலை அனுப்புங்கள்','House 8, near Park, 560091']) {
    const first=await send(text)
    assert.ok(first.state.pending,text)
    assert.equal((await send(text,first.state)).action,undefined,text)
  }
})

test('mixed-language approvals may restate only the action currently under review',async()=>{
  const proposals=await Promise.all(['tomorrow evening','House 11, near Park, 600012','pay online','return the order'].map(s=>send(s)))
  const groups=[
    ['Haan, book kar do','हाँ, पक्की कर दीजिए','ஆமாம், பதிவு பண்ணுங்க'],
    ['Okay, use this one','Haan yahi address change kar do','जी पता दर्ज कर लें','சரி முகவரியை மாற்றுங்கள்'],
    ['Yes, send the payment link','Ji haan link send karo','ஆம் லிங்க் அனுப்பிடுங்க'],
    ["That's right, go ahead and cancel the order",'Haan, return confirm hai','சரி, திருப்பி அனுப்புவதை உறுதி செய்கிறேன்']
  ]
  for(const {state} of proposals) {
    assert.ok(state.pending)
    for(const [i,samples] of groups.entries()) for (const text of samples) {
      const result=await send(text,state)
      assert.deepEqual(result.action,proposals[i].state===state?state.pending:undefined,text)
      for(const veto of ['?',' if possible',' lekin abhi nahi',' लेकिन बाद में',' ஆனால் வேண்டாம்',' 560012']) {
        assert.equal((await send(text+veto,state)).action,undefined,text+veto)
      }
    }
  }
})

test('a denial of refusal, a payment pause and an off-topic question never become returns',async()=>{
  const {state}=await send("I did not refuse it, can I pay online?")
  assert.equal(state.pending?.type,'prepaid')
  for(const s of ['வேண்டாம், பிறகு சொல்கிறேன்','இப்போது எதுவும் செய்யாதீங்க','let me think','अभी कुछ मत करो','abhi kuch mat karna']) {
    const paused=await send(s,state)
    assert.equal(paused.state.pending,undefined,s)
    assert.equal((await send('yes',paused.state)).action,undefined,s)
  }
  for(const s of ["I didn't refuse it",'I did not refuse','I never refused it']) {
    const r=await send(s)
    assert.equal(r.state.pending,undefined)
    assert.equal((await send('yes',r.state)).action,undefined)
  }
  for(const s of ['What is the score?','வானிலை எப்படி இருக்கிறது?','Cricket score batao','मैच कौन जीता?']) {
    const r=await send(s,state)
    assert.equal(r.action?.type,'redirect')
    assert.equal(r.state.pending,undefined)
    assert.equal((await send('yes',r.state)).action,undefined)
  }
})

test('inspect the exact alphanumeric unit and leave a trailing save request out of the courier address',async()=>{
  for(const s of [
    'My address should be D12, Blue Road, opposite Red Hall, PIN 560001. Please save it.',
    'Sahi pata hai D12, Blue Road, opposite Red Hall, 560001. Update kar do',
    'The delivery address would be D12, Blue Road, opposite Red Hall, 560001.'
  ]) {
    const {state}=await send(s)
    assert.deepEqual(state.pending,{type:'address_update',line1:'D12, Blue Road',landmark:'Red Hall',pincode:'560001'},s)
  }
})

test('colloquial confirmations require a matching proposal and a complete answer',async()=>{
  const cases=[
    ['tomorrow afternoon',['Haan, yehi slot book kar do','ஆமாங்க, அந்த நேரம் சரிதான்','ஆமா, கண்டிப்பா வாங்க']],
    ['return to sender',['Ji haan, wapas bhejiye','haan wapas bhej do']],
    ['Flat 12, Hill Lane, near Green Gym, 560022',['Haan, isi address par bhejo','हाँ, यही पता है','ஆமா, மாத்திடுங்க']]
  ]
  const drafts=await Promise.all(cases.map(async ([ask])=>(await send(ask)).state))
  for(const [i,[,approvals]] of cases.entries()) for(const answer of approvals) {
    assert.deepEqual((await send(answer,drafts[i])).action,drafts[i].pending,answer)
    for(const [j,draft] of drafts.entries()) if(i!==j) {
      assert.ok(!['reattempt','address_update','rto','prepaid'].includes((await send(answer,draft)).action?.type),answer)
    }
    for(const extra of ['?', ' अगर हो सके', ' நாளை இல்லை', ' nahi', ' 560022']) {
      assert.ok(!['reattempt','address_update','rto','prepaid'].includes((await send(answer+extra,drafts[i])).action?.type),answer+extra)
    }
  }
})

test('deferring a decision in Tamil never offers a return or retains the old approval',async()=>{
  for(const request of ['tomorrow morning','send a payment link','return the parcel']) {
    const {state}=await send(request)
    for(const text of ['இல்லை, இப்போ வேண்டாம்.', 'இப்போது வேண்டாம். நான் வீட்டில் இருப்பேனா என்று தெரியவில்லை.']) {
      const answer=await send(text,state)
      assert.equal(answer.state.pending,undefined,text)
      assert.equal(answer.action,undefined,text)
      assert.equal((await send('ஆமா',answer.state)).action,undefined)
    }
  }
})
