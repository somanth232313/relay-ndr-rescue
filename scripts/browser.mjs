// Local by default. Hosted checks create only isolated synthetic demo cases.
const vercel=process.argv.includes('--vercel')
const live=vercel || process.argv.includes('--live')
const origin=vercel ? 'https://relay-ndr-rescue-tau.vercel.app' : 'https://relay-ndr-rescue.luxeoatcake16.chatgpt.site'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { Store } from '../store.mjs'
import { demoClient } from '../demo.mjs'
import { createApp, httpAdapter } from '../server.mjs'

const store = new Store(':memory:', randomBytes(32))
let optOutTries = 0, testRetry = false
const app = createApp(store, {}, {client:opts=>({
  ...demoClient(store,opts),
  async write(event,action,id) {
    if (testRetry && action.type==='opt_out' && ++optOutTries===1) throw new Error('Simulated outage')
    return demoClient(store,opts).write(event,action,id)
  }
})})
const server = createServer(httpAdapter(app.handle))
if(!live){server.listen(0,'127.0.0.1');await once(server,'listening')}
const base = live ? origin : 'http://127.0.0.1:' + server.address().port
const profile = await mkdtemp(tmpdir()+'/relay-chrome-')
const captures = process.argv.includes('--screenshots') && await mkdtemp(tmpdir()+'/relay-screens-')
if (captures) console.log('Synthetic session screenshots in', captures)
const chrome = spawn(process.env.CHROME || 'google-chrome', [
  '--headless','--disable-background-networking','--no-first-run','--disable-default-apps',
  '--disable-sync','--disable-component-update','--disable-extensions','--disable-dev-shm-usage',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'+(live?', EXCLUDE '+new URL(origin).hostname:''), '--no-proxy-server',
  '--remote-debugging-pipe','--user-data-dir='+profile
], {stdio:['ignore','ignore','ignore','pipe','pipe'],env:{...process.env,XDG_CONFIG_HOME:profile}})
chrome.on('error',()=>console.error('Set CHROME to the Chrome executable path.'))

let sessionId, seq = 0, buffer = ''
const replies = new Map(), errors = []
chrome.stdio[4].setEncoding('utf8').on('data', chunk=>{
  const frames=(buffer+chunk).split('\0')
  buffer=frames.pop()
  for (const frame of frames) {
    const {id,result,error,method}=JSON.parse(frame)
    if(method==='Runtime.exceptionThrown') errors.push(method)
    replies.get(id)?.({result,error})
    replies.delete(id)
  }
})
async function call(method, params={}) {
  const id = ++seq
  const {result,error}=await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('Timeout '+method)),live?20000:5000)
    replies.set(id, r=>{clearTimeout(timer);resolve(r)})
    chrome.stdio[3].write(JSON.stringify({method,params,id,sessionId})+'\0')
  })
  if(error) throw new Error(error.message)
  return result
}
async function evaluate(expression) {
  const res=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})
  if(res.exceptionDetails) throw new Error('Evaluation failed '+expression)
  return res.result.value
}
async function until(expression) {
  for(let i=0;i<(live?250:60);i++){
    if(await evaluate(expression)) return
    await delay(100)
  }
  throw new Error('Missing '+expression)
}
async function size(width,height) {
  await call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<600})
  await delay(150)
}
async function checkWidth() {
  const bounds = await evaluate('[document.documentElement.scrollWidth,innerWidth]')
  assert.equal(bounds[0],bounds[1],'Unexpected horizontal scrolling')
  assert.ok(await evaluate('document.querySelector("#top").hidden || document.querySelector("#top").scrollWidth <= document.documentElement.clientWidth'), 'Toolbar too wide')
}
async function capture(name) {
  if (!captures) return
  await evaluate('document.fonts.ready.then(()=>true)')
  await delay(200)
  const {data} = await call('Page.captureScreenshot')
  await writeFile(captures+'/'+name+'.png', Buffer.from(data,'base64'))
}
async function checkScripts() {
  // DOM text can pass even when every character paints as the same missing glyph.
  const counts=await evaluate(`(() => {
    const canvas=document.createElement('canvas')
    canvas.width=canvas.height=48
    const ctx=canvas.getContext('2d')
    ctx.font='24px '+getComputedStyle(document.querySelector('.bubble p')).fontFamily
    return ['அகமவ','अकमन'].map(script=>new Set([...script].map(letter=>{
      ctx.clearRect(0,0,48,48)
      ctx.fillText(letter,3,32)
      return canvas.toDataURL()
    })).size)
  })()`)
  assert.deepEqual(counts,[4,4],'Install Tamil and Devanagari fonts and verify browser fallback')
}
async function click(selector) {
  const q='document.querySelector('+JSON.stringify(selector)+')'
  await until(q+'?.offsetWidth')
  const point=await evaluate(`(()=>{let n=${q};n.scrollIntoView({block:'nearest'});let b=n.getBoundingClientRect();return{x:b.x+b.width/2,y:b.y+b.height/2}})()`)
  for (const type of ['mousePressed','mouseReleased']) await call('Input.dispatchMouseEvent',{type,...point,button:'left',clickCount:1})
}
try {
  const {targetId}=await call('Target.createTarget',{url:'about:blank'})
  ;({sessionId}=await call('Target.attachToTarget',{targetId,flatten:true}))
  await call('Runtime.enable')
  await size(1366,768)
  await call('Page.navigate',{url:base})
  await until('document.querySelector(".case-row")?.offsetWidth')
  await checkWidth()
  await capture('desk')
  assert.equal(await evaluate('document.querySelector("#attention-count").textContent'),'2')
  await click('#query')
  await call('Input.insertText',{text:'Wakefit'})
  await until('document.querySelectorAll(".case-row").length < 12')
  await click('#attention')
  assert.equal(await evaluate('document.querySelector("#query").value'),'')
  await until('document.querySelectorAll(".case-row .handoff").length===2 && document.querySelectorAll(".case-row").length===2')
  await until('document.querySelector("#case-note .review")?.textContent.includes("since the failed attempt")')
  assert.ok(await evaluate('document.querySelector("[data-role=human]").matches("[aria-pressed=true]")'))
  await capture('attention')
  await click('#attention')
  await until('document.querySelectorAll(".case-row").length===12')
  await click('#query')
  await call('Input.insertText',{text:'unknown shipment'})
  await until('document.querySelector("#reset")')
  await click('#reset')
  await until('document.querySelectorAll(".case-row").length===12')
  await click('[data-filter=human]')
  await until('document.querySelector("#thread-head [data-action=release]")')
  assert.ok(await evaluate('document.activeElement.matches("[data-filter=human]")'))
  await click('[data-filter=""]')
  await until('document.querySelector("#suggest button")')
  await size(1024,768)
  await checkWidth()
  await size(320,568)
  await checkWidth()
  await capture('inbox-small')
  await click('.case-row')
  await until('document.querySelector("#thread").offsetWidth')
  await checkWidth()
  await size(390,844)
  await click('#suggest button')
  await click('#send')
  await until('document.querySelector("#thread-head .resolved")')
  await click('#thread-head .collapse')
  await until('document.querySelector("#details .outcome").innerText.includes("evening")')
  await checkWidth()
  await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape'})
  await until('document.activeElement.matches("#thread-head .collapse[aria-expanded=false]")')

  if (!live) {
    // A second NDR on the same shipment must retain the first attempt's timeline.
    const id=await evaluate('document.querySelector(".case-row[aria-current=true]").dataset.id')
    const {scope,event}=store.get(id)
    const second=await app.engine.start(scope,{...event,ndr_id:'second',attempt_no:2})
    await click('.back')
    await click('#live')
    await click('.case-row[data-id="'+second.id+'"]')
    await click('#thread-head .collapse')
    await click('.attempt summary')
    await until('document.querySelector(".attempt[open]").innerText.includes("accepted")')
    await click('.attempt button')
    await until('document.querySelector("#thread-head .resolved") && !document.body.classList.contains("inspect")')
    console.log('Inbox, filters, confirmation and shipment history passed')

  }
  const effects=()=>store.db.prepare('SELECT COUNT(*) AS n FROM demo_writes').get().n
  const before=live?null:effects()
  await click('#drill')
  await until('document.querySelector("#case-note .simulation") && document.querySelector("#suggest button")?.textContent.includes("Yes")')
  await until('document.querySelector("#case-note").textContent.includes("No, morning instead")')
  await checkWidth()
  await capture('drill-mobile')
  await click('#suggest button:nth-child(2)')
  await click('#send')
  await until('document.querySelector("#details .outcome")?.innerText.includes("morning")')
  await until('document.querySelector("#case-note")?.textContent.includes("Lost-response demo")')
  await until('document.querySelector("#case-note").textContent.includes("Yes, correct")')
  if(!live) assert.equal(effects(),before,'A revised proposal still needs approval')
  await click('#suggest button')
  if(!live) assert.equal(effects(),before,'A suggested draft must not cause a courier action')
  await click('#send')
  await until('document.querySelector(".simulation")?.textContent.includes("2 requests · 1 new courier record")')
  if(!live) assert.equal(effects(),before+1)
  await capture('result-mobile')
  await click('#case-note [data-action=review]')
  await until('document.querySelector("#sheet").open')
  const steps=await evaluate('[...document.querySelectorAll(".booking-steps li")].map(row=>row.textContent)')
  assert.equal(steps.length,4)
  assert.match(steps[0],/Original proposal.*evening/s)
  assert.match(steps[1],/Revised proposal.*morning/s)
  assert.match(steps[2],/Customer confirmed.*morning.*Message #/s)
  assert.match(steps[3],/Courier accepted.*morning/s)
  assert.match(await evaluate('document.querySelector("#sheet-body").textContent'),/Local demo receipt.*Relay ref [a-f0-9]{10}.*2 requests · 1 new courier record/s)
  await click('[data-action=verify]')
  await until('document.querySelector("#sheet .comparison")?.textContent.includes("Confirmed slot matches")')
  assert.match(await evaluate('document.querySelector("#sheet .comparison").textContent'),/morning/)
  if(!live) assert.equal(effects(),before+1,'Reading the courier record must not order another delivery')
  await checkWidth()
  await capture('booking-review-mobile')
  await click('.booking-steps li:nth-child(2) button')
  await until('document.activeElement.matches(".bubble") && document.activeElement.textContent.includes("No, morning instead")')
  await click('#case-note [data-action=review]')
  await size(1366,768)
  await capture('booking-review')
  await click('.booking-steps li:nth-child(3) button')
  await until('document.activeElement.matches(".bubble") && document.activeElement.textContent.includes("Yes, correct")')
  await click('#case-note [data-action=review]')
  await click('#close')
  await until('document.querySelector(".bubble:last-child").getBoundingClientRect().bottom <= document.querySelector("#messages").getBoundingClientRect().bottom')
  await capture('result')
  // A second customer session changes the proposal while this tab has an unsent draft.
  await click('#drill')
  await until('document.querySelector("#suggest button")?.textContent.includes("Yes")')
  await click('#suggest button')
  const currentPath=await evaluate('document.querySelector("#thread-head a").pathname')
  const changed=await evaluate(`fetch('/api'+${JSON.stringify(currentPath)},{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:'Cancel it'})
  }).then(r=>r.status)`)
  assert.equal(changed,200)
  await click('#live')
  await until('document.getElementById("review-draft")')
  assert.equal(await evaluate('document.getElementById("draft").value'),'Yes, correct')
  await click('#send')
  await until('document.getElementById("feedback").textContent.includes("Review") && !document.body.classList.contains("busy")')
  await until('document.querySelector("#details .outcome")?.textContent.includes("Awaiting confirmation")')
  assert.equal(await evaluate('document.querySelector("#thread-head a").pathname'),currentPath)
  await click('#review-draft')
  assert.ok(await evaluate('!document.getElementById("review-draft") && !!document.querySelector("[data-action=takeover]")'))
  if(!live) assert.equal(effects(),before+1)
  console.log('A stale booking confirmation could not approve a different return proposal')
  await size(390,844)
  console.log('Revised slot, approval and lost-response receipt verified on desktop and mobile')

  await click('#new-case')
  await until('document.querySelector("#sheet").open')
  const previousCase=await evaluate('document.querySelector("#thread-head a").pathname')
  await click('[name=simulateLoss]')
  await click('#sheet-body button')
  await until('document.querySelector(".simulation") && !document.querySelector("#sheet").open')
  assert.notEqual(await evaluate('document.querySelector("#thread-head a").pathname'),previousCase)
  for(let step=0;step<2;step++) {
    await click('#suggest button')
    await click('#send')
    if(step===0) await until('document.querySelector("#suggest button")?.textContent.includes("Yes")')
  }
  await until('document.querySelector(".simulation")?.textContent.includes("2 requests · 1 new courier record")')
  console.log('Lost-response simulation showed one courier record after two requests')
  await click('#new-case')
  await evaluate('document.querySelector("[name=lang]").value="ta"')
  await click('#sheet-body button')
  await until('document.querySelector("[data-action=takeover]")')
  await click('[data-action=takeover]')
  await until('document.querySelector("[data-action=release]")')
  await checkScripts()
  await click('[data-role=customer]')
  await click('#draft')
  await call('Input.insertText',{text:'எனக்கு உதவி வேண்டும்'})
  await click('#send')
  await until('document.querySelector("[data-action=release]")?.disabled')
  assert.match(await evaluate('document.querySelector(".bubble:last-child").textContent'),/எனக்கு உதவி வேண்டும்/)
  await click('[data-role=human]')
  await click('#draft')
  await call('Input.insertText',{text:'எந்த நாள் வசதியாக இருக்கும்?'})
  await click('#send')
  await until('document.querySelector("#messages").textContent.includes("எந்த நாள்")')
  await until('!document.querySelector("[data-action=release]").disabled')
  await click('[data-action=release]')
  await until('document.querySelector("[data-action=takeover]")')
  const link=await evaluate('document.querySelector("#thread-head a").href')
  await call('Page.navigate',{url:link})
  await until('document.body.classList.contains("standalone") && document.querySelector("#draft").offsetWidth')
  await checkWidth()
  assert.equal(await evaluate('document.querySelector("#drill").offsetWidth'),0)
  assert.equal(await evaluate('document.querySelector("#workspace").lang'),'ta')
  await capture('chat-ta')
  const oldLength=await evaluate('document.querySelectorAll(".bubble").length')
  await click('#suggest button')
  const date=await evaluate('document.getElementById("draft").value')
  assert.match(date,/^\d{4}-\d{2}-\d{2}$/)
  assert.notEqual(new Date(date).getUTCDay(),0)
  assert.equal(await evaluate('document.querySelector("#suggest button").textContent'),'காலை')
  await checkWidth()
  await click('#suggest button')
  assert.equal(await evaluate('document.getElementById("draft").value'),date+' காலை')
  assert.equal(await evaluate('document.querySelectorAll(".bubble").length'),oldLength)
  await click('#send')
  await until('document.querySelector("#suggest button")?.textContent.includes("ஆம்")')
  assert.match(await evaluate('document.querySelector(".bubble:last-child").textContent'),/காலை/)
  await capture('chat-ta-confirm')
  await click('#suggest button:nth-child(2)')
  assert.equal(await evaluate('document.getElementById("draft").value'),'இல்லை')
  await click('#send')
  await until('document.querySelector("#thread-head .waiting") && document.querySelector(".bubble:last-child").textContent.includes("மாற்றம்")')
  console.log('Tamil date and slot composed one draft, with a separate confirmation and safe decline')
  await click('#draft')
  testRetry=true
  await call('Input.insertText',{text:'STOP'})
  await click('#send')
  await until('document.querySelector("#thread-head .opted_out")')
  await until('document.querySelector("#draft").disabled')
  await checkWidth()
  if (live) {
    await call('Page.reload')
    await until('document.querySelector("#thread-head .opted_out")')
    console.log('Live customer chat retained STOP across reload')
  } else {
    await size(1366,768)
    await call('Page.navigate',{url:base})
    await until('document.querySelector(".case-row .sync-pending")')
    await click('#attention')
    await until('document.querySelector("#attention[aria-pressed=true]") && document.querySelector(".case-row:first-child .sync-pending")')
    assert.equal(await evaluate('document.querySelector("#attention-count").textContent'),'3')
    await click('#details [data-action=retry]')
    await until('!document.querySelector("#details [data-action=retry]")')
    await until('!document.querySelector(".case-row .sync-pending")')
    assert.equal(await evaluate('document.querySelector("#attention-count").textContent'),'2')
    assert.equal(optOutTries,2)
  }
  assert.deepEqual(errors,[])
  console.log('Tamil customer chat, operator takeover, release and STOP passed'+(live?' on live deployment':' with opt-out retry'))
} finally {
  if (chrome.pid && chrome.exitCode===null && !chrome.signalCode) {
    const exited=once(chrome,'exit')
    sessionId=undefined
    await call('Browser.close').catch(()=>chrome.kill())
    await exited
  }
  server.closeAllConnections()
  server.close()
  store.close()
  // Chrome helpers can finish writing after the main browser has exited.
  await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:100})
}
