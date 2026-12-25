// Optional, local-only Chrome regression. Run with Node 24.4+ and Chrome on PATH.
import { mkdtemp, rm } from 'node:fs/promises'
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
const server = createServer(httpAdapter(app.handle)).listen(0,'127.0.0.1')
await once(server,'listening')
const base = 'http://127.0.0.1:' + server.address().port
const profile = await mkdtemp(tmpdir()+'/relay-chrome-')
const chrome = spawn(process.env.CHROME || 'google-chrome', [
  '--headless','--disable-background-networking','--no-first-run','--disable-default-apps',
  '--disable-sync','--disable-component-update','--disable-extensions','--disable-dev-shm-usage',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--no-proxy-server',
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
    const timer=setTimeout(()=>reject(new Error('Timeout '+method)),5000)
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
  for(let i=0;i<60;i++){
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
  await click('#query')
  await call('Input.insertText',{text:'unknown shipment'})
  await until('document.querySelector("#reset")')
  await click('#reset')
  await until('document.querySelectorAll(".case-row").length===12')
  await click('[data-filter=human]')
  await until('document.querySelector("#thread-head [data-action=release]")')
  await click('[data-filter=""]')
  await until('document.querySelector("#suggest button")')
  await size(1024,768)
  await checkWidth()
  await size(320,568)
  await checkWidth()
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

  await click('#new-case')
  await click('[name=simulateLoss]')
  await click('#sheet-body button')
  await until('document.querySelector(".simulation")')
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
  await click('#draft')
  await call('Input.insertText',{text:'எந்த நாள் வசதியாக இருக்கும்?'})
  await click('#send')
  await until('document.querySelector("#messages").textContent.includes("எந்த நாள்")')
  await click('[data-action=release]')
  await until('document.querySelector("[data-action=takeover]")')
  const link=await evaluate('document.querySelector("#thread-head a").href')
  await call('Page.navigate',{url:link})
  await until('document.body.classList.contains("standalone") && document.querySelector("#draft").offsetWidth')
  await checkWidth()
  assert.equal(await evaluate('document.querySelector("#workspace").lang'),'ta')
  await click('#draft')
  testRetry=true
  await call('Input.insertText',{text:'STOP'})
  await click('#send')
  await until('document.querySelector("#thread-head .opted_out")')
  await until('document.querySelector("#draft").disabled')
  await checkWidth()
  await size(1366,768)
  await call('Page.navigate',{url:base})
  await until('document.querySelector(".case-row .sync-pending")')
  await click('#details [data-action=retry]')
  await until('!document.querySelector("#details [data-action=retry]")')
  await until('!document.querySelector(".case-row .sync-pending")')
  assert.equal(optOutTries,2)
  assert.deepEqual(errors,[])
  console.log('Tamil customer chat, operator takeover, release, STOP and opt-out retry passed')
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
