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
