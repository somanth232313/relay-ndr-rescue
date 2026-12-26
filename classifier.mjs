// Local nearest-neighbour intent model. Handwritten seed utterances only.
// Fit once at startup. Never add customer messages to this corpus.
const examples = {
  reattempt: [
    'away at work', 'another time please', 'dobara bhej dena', 'வேறு நாளில் வரவும்',
    'bring it another day', 'can the rider come back later', 'please try delivery again',
    'reschedule my package', 'i am out of town', 'deliver next week', 'change delivery time',
    'baad me bhejna', 'phir se bhej do', 'dobara kab aaoge', 'दोबारा भेजना', 'बाद में आना',
    'வேறு நாளில் வாருங்கள்', 'மீண்டும் அனுப்பவும்', 'marubadiyum vaanga'
  ],
  address_update: [
    'wrong building', 'moved to a new location', 'old location shown', 'another building now',
    'change where to deliver', 'where i receive my order has changed', 'receiving location changed',
    'my location has changed', 'wrong apartment number', 'change my shipping address',
    'update the delivery location', 'different building', 'ghar ka pata badalna hai',
    'galat jagah', 'pata galat hai', 'पता बदलना है', 'घर का नंबर गलत है',
    'முகவரி மாற்ற வேண்டும்', 'வீட்டு எண் தவறு'
  ],
  prepaid: [
    'out of cash right now', 'no cash available', 'cash not available', 'no money on hand',
    'short of money', 'pay electronically instead', 'can i pay without cash',
    'can i pay digitally', 'send me a payment link', 'pay using my phone', 'pay by upi',
    'switch to online payment', 'cash nahi hai', 'paisa online bhej du', 'ऑनलाइन पैसे भेजने हैं',
    'पैसे नहीं हैं', 'ஆன்லைனில் பணம் செலுத்த', 'கையில் பணம் இல்லை'
  ],
  rto: [
    'send goods back to your shop', 'box goes back to seller', 'please send parcel back', 'it should go back', 'back to the store',
    'send this back', 'take the parcel away', 'i do not want the package', 'return to seller',
    'i did not buy anything', 'cancel my order', 'wapas le jao', 'maine kuch nahi mangaya',
    'वापस ले जाओ', 'सामान नहीं चाहिए', 'திருப்பி அனுப்புங்கள்', 'எனக்கு வேண்டாம்'
  ],
  no_promise: [
    'lower the price please', 'please cut the charges',
    'reduce the price', 'give me a better deal', 'money back', 'i want a discount',
    'can you waive delivery charges', 'rate kam karo', 'paise wapas karo',
    'छूट चाहिए', 'पैसे वापस', 'சலுகை வேண்டும்', 'பணத்தை திருப்பி கொடு'
  ],
  close_politely: [
    'you are idiots', 'get lost', 'useless people', 'stupid fools', 'bakwas band kar',
    'बेवकूफ हो', 'முட்டாள்'
  ]
}

function counts(text) {
  const features = new Map()
  for (const word of text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}]{2,}/gu) || []) {
    // Drop common English function words while retaining negations.
    if (/^(the|please|have|has|am|of|my|at|this|that|it|me|to|do|is|are|could|can|will)$/.test(word)) continue
    const w = '^' + word + '$'
    for (let i=0; i<=w.length-3; i++) {
      const tri = w.slice(i,i+3)
      features.set(tri, (features.get(tri) || 0) + 1)
    }
  }
  return features
}

const corpus = Object.entries(examples).flatMap(([intent, phrases]) =>
  phrases.map(phrase => ({intent, features:counts(phrase)})))
const df = new Map()
for (const row of corpus) for (const term of row.features.keys()) df.set(term,(df.get(term)||0)+1)

function vector(features) {
  const result = new Map()
  let squared = 0
  for (const [term,freq] of features) {
    const weight = Math.sqrt(freq) * Math.log((corpus.length+1)/(1+(df.get(term)||0)))
    squared += weight**2
    result.set(term,weight)
  }
  for (const [term,w] of result) result.set(term,w/Math.sqrt(squared))
  return result
}
for (const row of corpus) row.vector = vector(row.features)

export function predict(text) {
  const query = vector(counts(text))
  if (query.size < 5) return null
  const scores = new Map()
  for (const row of corpus) {
    let score = 0
    for (const [term, w] of row.vector) score += w * (query.get(term)||0)
    scores.set(row.intent, Math.max(score, scores.get(row.intent)||0))
  }
  const [[intent,score], [,second]] = [...scores].sort((a,b)=>b[1]-a[1])
  return score >= .54 && score-second >= .14 ? {intent, score} : null
}
