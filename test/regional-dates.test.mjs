import test from 'node:test'
import assert from 'node:assert/strict'
import {respond} from '../agent.mjs'
import {requestedDate,validDate} from '../schedule.mjs'

const now=new Date('2028-02-28T09:30:00+05:30')
const send=(text,state)=>respond({event:{reason_code:'CUSTOMER_NOT_REACHABLE',payment_mode:'COD'},text,state,now})

test('local day numbers resolve against the four possible civil dates across two full years',()=>{
  const markers=n=>[
    'on the '+n+([11,12,13].includes(n)?'th':({1:'st',2:'nd',3:'rd'}[n%10]||'th')),
    n+' ko', n+' तारीख को', n+'ம் தேதி'
  ]
  const base=new Date('2027-01-01T00:00:00Z')
  for(;base.getUTCFullYear()<=2028;base.setUTCDate(base.getUTCDate()+1)) {
    const civil=base.toISOString().slice(0,10)
    const target=new Date(base)
    for(let n=0;n<=4;n++,target.setUTCDate(target.getUTCDate()+1)) {
      const expected=target.toISOString().slice(0,10)
      for(const marker of markers(target.getUTCDate())) {
        const day=requestedDate(marker,civil)
        assert.equal(day,n===4?'invalid':expected,marker+' from '+civil)
        assert.equal(validDate(day,civil),n<4 && target.getUTCDay()!==0)
      }
    }
  }
})

test('a weekday, date, correction and echoed slot agree before dispatch',async()=>{
  for (const ask of ['Tuesday the 29th morning','29 ko subah','२९ तारीख को सुबह','௨௯ஆம் தேதி காலை']) {
    const {state}=await send(ask)
    assert.deepEqual(state.pending,{type:'reattempt',date:'2028-02-29',slot:'morning'},ask)
    for(const yes of ['Yes, morning works','ji haan subah hi final hai','जी बिल्कुल कल सुबह ही','ஆமா, காலைக்கு பதிவு பண்ணுங்க']) {
      assert.deepEqual((await send(yes,state)).action,state.pending,yes)
    }
    for(const correction of ['yes evening','haan shaam hi final hai','हाँ परसों सुबह','ஆம், மாலைக்கு பதிவு பண்ணுங்க','yes morning if possible']) {
      assert.equal((await send(correction,state)).action,undefined,correction)
    }
  }
  for (const input of ['tomorrow 1st morning','Tuesday the 1st morning','31st afternoon',
    '11 बजे','29 or 30','29th or 1st evening','2nd Cross Road','1st Floor','Room 28']) {
    const {state}=await send(input)
    assert.equal(state.pending,undefined,input)
    assert.equal((await send('yes',state)).action,undefined,input)
  }
})

test('a circumstance can explain a correction but cannot silently replace the requested slot',async()=>{
  for(const s of ['I was not in, tomorrow morning','network nahi tha, kal subah',
    'आवाज़ सुनाई नहीं दी थी। कल सुबह भेजिए','மாலை வெளியே செல்கிறேன். நாளை காலை அனுப்புங்கள்']) {
    const {state}=await send(s)
    assert.deepEqual(state.pending,{type:'reattempt',date:'2028-02-29',slot:'morning'},s)
  }
  for(const s of ['tomorrow morning or afternoon','कल सुबह नहीं, आज नहीं, परसों शाम',
    'call me tomorrow morning','if okay, not today, tomorrow morning']) {
    const result=await send(s)
    assert.equal(result.state.pending,undefined,s)
  }
})

test('a weekday correction can replace a rejected date but not a disputed or undecided one',async()=>{
  const {state}=await send('tomorrow afternoon')
  for(const correction of ['Tuesday nahi Wednesday subah', 'मंगलवार नहीं बुधवार सुबह', 'बुधवार सुबह, मंगलवार नहीं']) {
    const changed=await send(correction,state)
    assert.equal(changed.action,undefined)
    assert.deepEqual(changed.state.pending,{type:'reattempt',date:'2028-03-01',slot:'morning'},correction)
  }
  for(const s of ['Tuesday nahi morning', 'Tuesday nahi Wednesday nahi', 'Tuesday nahi Tuesday subah', 'Tuesday nahi Wednesday ya Thursday']) {
    const change=await send(s,state)
    assert.equal(change.state.pending,undefined,s)
    assert.equal((await send('haan',change.state)).action,undefined,s)
  }
  const next=await send('फ़ोन नहीं उठा पाया था। कल शाम को आइए।')
  assert.deepEqual(next.state.pending,{type:'reattempt',date:'2028-02-29',slot:'evening'})
  assert.equal((await send('नहीं आ पाया था। कल या परसों शाम आना')).state.pending,undefined)
})
