import test from 'node:test'
import assert from 'node:assert/strict'
import {respond} from '../agent.mjs'

const event={reason_code:'ADDRESS_ISSUE',brand:'Demo',address:{city:'Bengaluru'}}
const send=(text,state,checkPin=async pin=>pin.startsWith('560'))=>respond({event,text,state,checkPin})
const positive=[
  ['Flat 1, Green Street. Landmark: next to Red Park. PIN: 560001','Flat 1, Green Street','Red Park'],
  ['Pls use this address 11/1 Garden Road, beside Mall, PIN 560001','11/1 Garden Road','Mall'],
  ['Landmark - Blue Plaza. House 24, Elm Lane. PIN 560001','House 24, Elm Lane','Blue Plaza'],
  ['Address: 19, Hill Street\nLandmark: Blue Plaza\nPIN: 560 001','19, Hill Street','Blue Plaza'],
  ['Mera naya pata hai 104, Second Road, Garden ke samne, 560001','104, Second Road','Garden'],
  ['मेरा नया पता मकान 5, सरिता मार्ग, शिव मंदिर के सामने, पिनकोड ५६०००१','मकान 5, सरिता मार्ग','शिव मंदिर'],
  ['मेरे घर का पता है 6, फूल मार्केट, पास में बड़ा चौक, 560001','6, फूल मार्केट','बड़ा चौक'],
  ['முகவரி 80, தோட்ட வீதி, அஞ்சலகம் எதிரில், பின்கோடு ௫௬௦௦௦௧','80, தோட்ட வீதி','அஞ்சலகம்'],
  ['Flat 21, Park Lane | near Pond | Bangalore | 560001','Flat 21, Park Lane','Pond'],
  ['PIN 560001, Landmark: Blue Plaza, Flat 27, Elm Road','Flat 27, Elm Road','Blue Plaza']
]

test('address labels, breaks, local suffixes and leading landmarks preserve exact courier fields',async()=>{
  for(const [text,line1,landmark] of positive) {
    const pins=[]
    const proposal=await send(text,{},async pin=>{pins.push(pin);return true})
    assert.equal(proposal.action,undefined,text)
    const expected={type:'address_update',line1,landmark,pincode:'560001'}
    assert.deepEqual(proposal.state.pending,expected,text)
    assert.deepEqual(pins,['560001'])
    assert.deepEqual((await send('yes',proposal.state)).action,expected,text)
  }
})

test('a stated change of city needs staff even when the postal PIN format looks plausible',async()=>{
  for(const text of ['Flat 4, Main Street, near Park, Chennai, PIN 560007','12 Lake Road, near Mill, PIN 560011, Pune',
    'House 3, Pearl St, Mumbai, landmark School, 560001','Flat 7, Central Road, near Bank, City: Jaipur, 560001']) {
    const proposal=await send(text,{},()=>assert.fail('do not validate a mismatched city as a local address'))
    assert.equal(proposal.action?.type,'handoff',text)
    assert.equal(proposal.state.pending,undefined)
    assert.equal((await send('yes',proposal.state)).action,undefined)
  }
  const valid=await send('12 Chennai Road, near Delhi Gate, Bengaluru, 560011')
  assert.equal(valid.state.pending?.line1,'12 Chennai Road')
  assert.equal(valid.state.pending?.landmark,'Delhi Gate')
})

test('a new landmark or postal PIN requires its own recap and explicit approval',async()=>{
  const a=await send('Flat 1, Park View, near School, 560020')
  const b=await send('No, landmark is the Town Hall',a.state)
  assert.equal(b.action,undefined)
  assert.equal(b.state.pending?.landmark,'Town Hall')
  const c=await send('Actually the PIN is 560022',b.state)
  assert.equal(c.action,undefined)
  assert.equal(c.state.pending.pincode,'560022')
  assert.deepEqual((await send('yes',c.state)).action,{type:'address_update',
    line1:'Flat 1, Park View',landmark:'Town Hall',pincode:'560022'})
})

test('separate conversational instructions without removing unit designators or street abbreviations',async()=>{
  for(const [input,line1,landmark] of [
    ["Please fix the address. It's Flat No. 8, St. Anne's Road. Landmark is Blue Gym. That's the new location", "Flat No. 8, St. Anne's Road",'Blue Gym'],
    ['naya address hai 👇\n45 Maple Street\nOld Post Office ke paas','45 Maple Street','Old Post Office'],
    ['कृपया पता बदलकर 27 नदी मार्ग कर दें। पास में नीली दुकान है।','27 नदी मार्ग','नीली दुकान'],
    ['घर का नंबर छूट गया था, नया पता\n18 सरिता मार्ग\nपहचान नीलम भवन','18 सरिता मार्ग','नीलम भवन'],
    ['முகவரியை திருத்தவும்\n14 பூ தெரு\nபக்கத்துல நூலகம் இருக்கும். இங்க அனுப்பவும்','14 பூ தெரு','நூலகம்'],
    ['Block C, House No. 11, Delhi Road, near Pine Park','Block C, House No. 11, Delhi Road','Pine Park']
  ]) {
    const first=await send(input+'\n560001')
    const expected={type:'address_update',line1,landmark,pincode:'560001'}
    assert.deepEqual(first.state.pending,expected,input)
    assert.deepEqual((await send('Yes',first.state)).action,expected)
  }
})

test('a clearly corrected rejected PIN can complete an address after another serviceability check',async()=>{
  const {state}=await send('Flat 12, Birch Road, near Elm Club, 400012')
  assert.equal(state.address.pincode,undefined)
  for (const text of ['Sorry, wrong PIN. Correct PIN is 560017', 'Oops PIN galat daal diya, 560017 hai', 'पिन गलत था। सही पिन ५६००१७']) {
    const seen=[]
    const reply=await send(text,state,async pin=>{seen.push(pin);return true})
    assert.deepEqual(seen,['560017'],text)
    assert.deepEqual(reply.state.pending,{type:'address_update',line1:'Flat 12, Birch Road',landmark:'Elm Club',pincode:'560017'})
    assert.equal(reply.action,undefined)
  }
  for(const text of ['PIN galat 560011 or 560012','wrong address, PIN 560011','landmark galat pin 560011','560011 galat','PIN galat, OTP 560011']) {
    const r=await send(text,state,async()=>assert.fail('unsafe probe'))
    assert.equal(r.state.pending,undefined,text)
    assert.equal((await send('yes',r.state)).action,undefined)
  }
})

test('Tamil landmark suffixes, short PIN labels and trailing instructions stay out of the street',async()=>{
  for(const turns of [
    ['புது அட்ரஸ் 14 ரோஜா தெரு, நீல கடை எதிரில், பின்கோடு 400034. இதுக்கு மாத்துங்க.', 'பின் கோடு 560022'],
    ['14 ரோஜா தெரு','நீல கடை பக்கத்தில், பின் 560022.']
  ]) {
    let state
    for(const t of turns) state=(await send(t,state)).state
    assert.deepEqual(state.pending,{type:'address_update',line1:'14 ரோஜா தெரு',landmark:'நீல கடை',pincode:'560022'})
    assert.deepEqual((await send('ஆமாங்க, இந்த முகவரிக்கே அனுப்புங்க',state)).action,state.pending)
  }
})

test('a unit correction retains the confirmed street only with an explicit matching unit type',async()=>{
  const {state}=await send('Flat 7, Garden Lane, near Lake School, 560023')
  for (const text of ['Actually Flat 19B', 'Flat 19B instead', 'Sorry, flat 19B']) {
    const changed=await send(text,state)
    assert.equal(changed.action,undefined)
    assert.deepEqual(changed.state.pending,{...state.pending,line1:'Flat 19B, Garden Lane'},text)
    assert.deepEqual((await send('yes',changed.state)).action,changed.state.pending)
  }
  for (const text of ['Actually House 9', 'Unit 8', 'Actually 29', '29']) {
    const changed=await send(text,state)
    assert.equal(changed.state.pending,undefined,text)
    assert.equal((await send('yes',changed.state)).action,undefined,text)
  }
})
