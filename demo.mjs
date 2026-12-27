// Isolated, interactive training environment. The same Engine drives the sandbox.
import {randomInt, randomUUID} from 'node:crypto'
import {Engine, requireThat} from './engine.mjs'
import {TMS} from './tms.mjs'

const brands=['Wakefit','Plum','boAt','Bewakoof','Mamaearth','Snitch','Sugar Cosmetics','The Souled Store']
const reasons=['CUSTOMER_NOT_REACHABLE','ADDRESS_ISSUE','COD_NOT_READY','CUSTOMER_REFUSED','FUTURE_DELIVERY_REQUESTED']
const cities=['Bengaluru','Mumbai','Chennai','Pune','Delhi','Lucknow','Hyderabad','Patna']

export function demoClient(store,{scope,onAttempt,canWrite,simulateLoss,now=Date.now}={}) {
  // Keep just the courier's accepted slot. Never put address text in a demo receipt.
  const courierRecord=(type,payload)=>type==='reattempt' ? JSON.stringify({date:payload.date,slot:payload.slot}) : type
  return {
    async shipment(awb,id) {
      const saved=store.demoReceipt(id)
      return {awb,next_attempt:saved?.startsWith('{') ? JSON.parse(saved) : null}
    },
    async checkPin(pin) {
      // Demonstration coverage only. Never used in the remote sandbox.
      return /^(?:11|22|40|41|50|56|60|64|80)\d{4}$/.test(pin)
    },
    async write(event,action,id) {
      if(!simulateLoss || action.type==='opt_out') {
        store.demoWrite(id,courierRecord(action.type,action))
        return {status:200}
      }
      // Keep the actual transport and retry loop. Only the courier is local.
      let effects=0
      const transport=new TMS({key:scope,onAttempt,canWrite,
        clock:{now,sleep:ms=>new Promise(resolve=>setTimeout(resolve,ms))},
        fetchImpl:async (_url,request)=>{
          const changes=store.demoWrite(request.headers['Idempotency-Key'],courierRecord(action.type,JSON.parse(request.body)))
          effects+=changes
          if(changes) throw Error('Simulated loss after commit')
          return Response.json({ok:true})
        }})
      const receipt=await transport.write(event,action,id)
      return {...receipt,effects}
    }
  }
}

export async function newDemo(engine,scope,{reason,lang,brand,simulateLoss},index=0) {
  requireThat(scope.startsWith('demo:') && brands.includes(brand) && reasons.includes(reason) &&
    ['hi','en','ta','hinglish'].includes(lang))
  const awb='DLY'+randomInt(100000000,999999999)
  const event={awb, ndr_id:randomUUID(),brand,reason_code:reason,attempt_no:index%2+1,
    attempted_at:new Date(engine.now()-240000).toISOString(),cod_amount:[849,1299,499,749,899,1549][index%6],
    payment_mode:'COD',address:{city:cities[index%cities.length]},customer:{preferred_language:lang}}
  return engine.start(scope,event,'',simulateLoss==='on')
}

function slotExample(time) {
  const sunday=new Date(time+86400000+19800000).getUTCDay()===0
  return sunday?'Day after tomorrow evening please':'Tomorrow evening please'
}

export async function drill(engine,scope) {
  const brand=brands.find(brand=>{
    const policy=engine.store.policy({scope,event:{brand}})
    return policy.languages.includes('en') && policy.allowedActions.includes('reattempt')
  })
  requireThat(brand,409,'Enable English and rescheduling for a demo brand first.')
  const c=await newDemo(engine,scope,{brand,reason:'CUSTOMER_NOT_REACHABLE',lang:'en',simulateLoss:'on'})
  await engine.message(c.id,slotExample(engine.now()))
  return engine.store.get(c.id)
}

export async function seed(engine,scope) {
  return engine.serial(scope,async()=>{
    if (engine.store.count(scope)) return
    let time=engine.now()
    const runner=new Engine(engine.store,{client:engine.client, now:()=>time})
    // Customer inputs only. Outcomes, timings, actions and KPIs come from the engine.
    const scenarios=[
      [0,'en',null], [1,'hi'], [2,'ta','ஆன்லைனில் பணம் செலுத்தலாமா?'],
      [4,'hinglish','Operator se baat karna hai'], [1,'en','Flat 7, Park Road, near SBI ATM, PIN 560038','Yes'],
      [2,'en','Can I pay online?','Yes'], [3,'en','I never ordered this','Yes'],
      [0,'hi','एजेंट से बात करनी है'], [1,'en','House 8, Lake Road'], [3,'en','STOP'],
      [4,'ta'], [2,'hinglish','Online karna hai','Haan sahi hai']
    ]
    for(let i=scenarios.length-1;i>=0;i--) {
      const [code,lang,...turns]=scenarios[i]
      // Leave every unanswered opening inside the reminder window at first paint.
      time=engine.now()-(i*2+1)*60000
      const target=time
      if (turns.length>1) time-=(i+4)*60000
      const c=await newDemo(runner,scope,{reason:reasons[code],lang,brand:brands[i%brands.length]},i)
      for(const input of turns) {
        time+=Math.max(10000,(target-time)/2)
        await runner.message(c.id,input ?? slotExample(time))
      }
    }
  })
}
