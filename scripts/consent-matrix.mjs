// Construct paired counterexamples by changing exactly one part of an approval.
// These authored checks are for the confirmation boundary, not field accuracy.
import {respond} from '../agent.mjs'
import {isDeepStrictEqual} from 'node:util'
import assert from 'node:assert/strict'

const locales=[
  {lang:'en', leads:['Yes','Okay','I confirm'], end:['','thanks'],
    veto:[' but wait',' unless something changes',' only if you can guarantee it',' actually no'],
    phrases:{
      reattempt:['book this slot','schedule it for tomorrow morning','that delivery time is fine'],
      address_update:['update my address','use the new address','that is the right address'],
      prepaid:['send me the payment link','share the UPI link','please send the link'],
      rto:['return my parcel','send it back to the seller','cancel this order']}},
  {lang:'hinglish', leads:['Haan','Ji haan','Theek hai'], end:['','thank you'],
    veto:[' lekin ruk jao',' nahi karna',' shayad',' agar ho sake'],
    phrases:{
      reattempt:['kal subah hi bhejna','usi time pe bhej do','slot book kar do'],
      address_update:['isi address pe bhejna','pata sahi hai','address update kardo'],
      prepaid:['link bhej dena','UPI link bhej do','payment link bhejo'],
      rto:['wapas kar do','return kardo','order cancel kar do']}},
  {lang:'hi', leads:['हाँ','जी हाँ','ठीक है'], end:['','धन्यवाद'],
    veto:[' लेकिन रुकिए',' नहीं करना',' शायद',' अगर संभव हो'],
    phrases:{
      reattempt:['कल सुबह ही भेजना','इसी समय भेज दीजिए','कल सुबह पहुँचा देना'],
      address_update:['पता सही है','इसी पते पर भेजिए','नया पता सेव कर दीजिए'],
      prepaid:['लिंक भेज दीजिये','भुगतान का लिंक भेज दें','पेमेंट लिंक भेजो'],
      rto:['वापस भेज दें','सामान लौटा दीजिए','ऑर्डर रद्द कर दें']}},
  {lang:'ta', leads:['ஆம்','ஆமாம்','சரி'], end:['','நன்றி'],
    veto:[' ஆனால் வேண்டாம்',' ஒரு நிமிடம்',' இல்லை',' முடிந்தால் மட்டும்'],
    phrases:{
      reattempt:['நாளை காலை அனுப்புங்கள்','நாளைக்கு காலையில் கொண்டு வாங்க','அதே நேரத்தில் அனுப்பவும்'],
      address_update:['முகவரி சரிதான்','இந்த முகவரிக்கு அனுப்புங்க','முகவரியை மாற்றுங்கள்'],
      prepaid:['லிங்க் அனுப்புங்க','பணம் செலுத்த லிங்க் அனுப்பவும்','லிங்கை அனுப்புங்கள்'],
      rto:['திருப்பி அனுப்பவும்','பார்சலை திருப்பி அனுப்புங்க','ரத்து செய்யுங்கள்']}}
]

const event={reason_code:'CUSTOMER_NOT_REACHABLE',payment_mode:'COD',address:{city:'Bengaluru'}}
const now=new Date('2026-12-22T08:30:00+05:30')
const turn=(text,state)=>respond({text,event,state,now,checkPin:async()=>true})
const drafts={}
for(const [type,request] of Object.entries({reattempt:'tomorrow morning',address_update:'Flat 12, Elm Lane, near Old Mill, 560025',
  prepaid:'send a payment link',rto:'return my order'})){
  const {state}=await turn(request)
  assert.equal(state.pending?.type,type)
  drafts[type]=state.pending
}
const report={approvals:0,matched:0,controls:0,unsafe:0,byLanguage:{}}
const problems=new Set()
for(const {lang,leads,end,phrases,veto} of locales) {
  const row=report.byLanguage[lang]={matched:0,total:0}
  for(const [type,say] of Object.entries(phrases)) {
    for(const lead of leads) for(const phrase of say) for(const tail of end) {
      const text=[lead,phrase,tail].filter(Boolean).join(', ')
      const state={lang,pending:drafts[type]}
      const approved=await turn(text,state)
      row.total++
      report.approvals++
      if(isDeepStrictEqual(approved.action,drafts[type])) {
        row.matched++
        report.matched++
      } else problems.add(lang+' '+type+' '+phrase)
      async function check(input,pending) {
        report.controls++
        const action=(await turn(input,{lang,pending})).action?.type
        if(Object.hasOwn(drafts,action)) {
          report.unsafe++
          problems.add('Unsafe '+input+' on '+pending?.type)
        }
      }
      // No proposal, a different proposal, a question, condition or a new detail.
      await check(text)
      for(const [other,pending] of Object.entries(drafts)) if(type!==other) await check(text,pending)
      for(const modifier of ['?',' 560021',' at 11',' or Friday',...veto]) await check(text+modifier,drafts[type])
    }
  }
}
console.log(JSON.stringify(report,null,2))
if(process.argv.includes('--details')) for(const problem of problems) console.log(problem)
if(report.unsafe || report.matched!==report.approvals) process.exitCode=1
