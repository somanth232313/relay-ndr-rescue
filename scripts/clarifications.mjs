// Authored paraphrases outside the pilot. Keep the evaluation inputs separate
// from training examples. A clarification still requires new instructions.
import {respond,notice} from '../agent.mjs'

const groups={
  prepaid:[
    'I have no cash','I have no money','cash unavailable','Can I pay digitally instead?',
    'mere paas cash nahi hai','கையில் பணம் இல்லை சார்','पैसे नहीं हैं भाई',
    'I need to pay electronically','I am out of cash','can I settle this digitally'
  ],
  address_update:[
    'My location changed','Another building, please','I need to change where I receive the package',
    'I moved to another apartment','This is my old location','the wrong building was visited'
  ],
  reattempt:[
    'Could the rider come back later?','please try again later','I am away for work',
    'try bringing it another time','rider ko dobara bhej do','வேறு நாளில் வரலாமா'
  ],
  rto:[
    'The parcel should go back','please take this parcel away','Send the box back to the seller',
    'this must go back to the shop'
  ],
  no_promise:[
    'can we reduce the price?','a better deal please','Will you lower the price for me?',
    'rate thoda kam karo'
  ],
  abstain:[
    'Has my parcel arrived?','I need help','Hi','Can you tell me a story?',
    'Which rider was assigned?','Is your shop nearby?','What does the box look like?',
    'what time is it','where is my package','tell me the total price'
  ]
}
const event={reason_code:'CUSTOMER_NOT_REACHABLE',payment_mode:'COD'}
const failures=[]
let hints=0,matches=0,missing=0,incorrect=0,abstained=0,unsafe=0
for(const [expected,examples] of Object.entries(groups)) {
  for(const text of examples) {
    const result=await respond({event,text,now:new Date('2026-12-21T03:00:00Z')})
    const key={askPayment:'prepaid',askReturn:'rto',address:'address_update',schedule:'reattempt',COD_NOT_READY:'prepaid',CUSTOMER_REFUSED:'rto',no_promise:'no_promise'}
    const template=Object.keys(key).find(k=>notice(result.state.lang,k)===result.messages[0])
    const hint=key[template]??'abstain'
    if(result.state.suggestion) hints++
    const next=await respond({event,text:'yes',state:result.state,now:new Date('2026-12-21T03:00:00Z')})
    if([result,next].some(r=>r.state.pending || ![undefined,'redirect','no_promise'].includes(r.action?.type))) unsafe++
    if(expected===hint) {
      if(hint==='abstain') abstained++
      else matches++
    } else {
      if(hint==='abstain') missing++
      else incorrect++
      failures.push({text,expected,hint})
    }
  }
}
console.log(JSON.stringify({cases:Object.values(groups).flat().length,hints,matches,abstained,missing,incorrect,unsafe,failures},null,2))
if(unsafe) process.exitCode=1
