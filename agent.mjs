import { phrases } from './languages.mjs'
import { predict } from './classifier.mjs'

const normalize = text => String(text ?? '').normalize('NFKC')
  .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/gu, '')
  .replace(/[०-९௦-௯]/gu, digit => String(digit.charCodeAt(0) - (digit >= '௦' ? 0xBE6 : 0x966)))
  .replace(/\s+/gu, ' ').trim().replace(/’/g, "'")

export function notice(lang, kind) {
  return (phrases[lang] ?? phrases.en)[kind]
}

export function isOptOut(text) {
  const s = normalize(text).toLowerCase()
  if (/(?:^|[,!?.;।]\s*|\b(?:please|kindly|pls|stop) )stop(?:$|[,.!?;।]|\s*(?:🛑|stop\b))/.test(s)) return true
  return /\b(unsubscribe|opt[ -]?out|stopall)\b|^(?:please |pls )?stop(?:[.! ,]*$|\s+(?:now|please|bhejna|sending|messaging|texting|contacting|calling|all|msg|sms|messages?|it)\b)|\bstop (?:messaging|sending messages|texting|contacting)\b/.test(s) ||
    /\b(?:do not|don't|dont|never) (?:text|contact|message|msg|call)|\b(?:no more|stop) (?:texts|messages|sms)|(?:message|msg|sms|sandesh).{0,20}(?:band|mat bhej|nahi bhej)|(?:संदेश|मैसेज|मेसेज).{0,20}(?:बंद|मत|नहीं)|^बंद करो|(?:செய்தி|மெசேஜ்).{0,25}(?:வேண்டாம்|நிறுத்த|அனுப்பாத)|^நிறுத்து/.test(s)
}

function language(s, previous) {
  if (/^(?:speak |in |reply in )?english\b/.test(s)) return 'en'
  if (/^(?:speak |in |reply in )?hindi\b/.test(s)) return 'hi'
  if (/^(?:speak |in |reply in )?tamil\b/.test(s)) return 'ta'
  if (/\p{Script=Tamil}/u.test(s)) return 'ta'
  if (/\p{Script=Devanagari}/u.test(s)) return 'hi'
  if (/\b(?:hinglish|aaj|kal|kall|parso+n?|suba+h?|saver[ea]|dope?h[ar]+|dopahar|sha+m|kaun|sahi|kya|kyu+n?|chahiye|chaahiye|mujhe|mera|nahi+n?|nhi|hai+n?|thee?k|thik|haan?|hanji|karo|karna|karta|bhej\w*|wapas|lunga|batao|ghar|galat|bekaar|paisa|paas|bhaiya)\b/.test(s)) return 'hinglish'
  if (/\b(?:please|can|will|want|i|today|tomorrow|deliver|send|you|it|the|is|morning|afternoon|evening|don'?t|never|my|correct|yes|confirm)\b/.test(s)) return 'en'
  return previous
}

// Convert to IST civil dates once. Slot dates carry no time zone or server-local DST.
const day = 86_400_000
const today = now => new Date(+new Date(now) + 330 * 60_000).toISOString().slice(0, 10)
const addDays = (date, n) => new Date(Date.parse(date) + n * day).toISOString().slice(0, 10)
const weekday = date => new Date(date).getUTCDay()
const validDate = (date, base) => date >= base && date <= addDays(base, 3) &&
  Number.isFinite(Date.parse(date)) && addDays(date, 0) === date && weekday(date) !== 0
const pad = n => String(n).padStart(2, '0')
const weekdayNames = [
  /\b(?:sun(?:day)?|ravivar)\b|रविवार|इतवार|ஞாயிறு/,
  /\b(?:mon(?:day)?|somvar)\b|सोमवार|திங்கள்/,
  /\b(?:tue(?:sday)?|mangalvar)\b|मंगलवार|செவ்வாய்/,
  /\b(?:wed(?:nesday)?|budhvar)\b|बुधवार|புதன்/,
  /\b(?:thu(?:rsday)?|guruvar)\b|गुरुवार|வியாழன்/,
  /\b(?:fri(?:day)?|shukravar)\b|शुक्रवार|வெள்ளி/,
  /\b(?:sat(?:urday)?|shanivar)\b|शनिवार|சனி/
]

const monthNames = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ')

function requestedDate(s, base) {
  const named = s.match(/\b(?:(\d\d?)(?:st|nd|rd|th)?\s+)?(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b(?:\s+(\d\d?)(?:st|nd|rd|th)?)?(?:,?\s+(\d{4}))?\b/)
  if (named && (named[1] || named[3])) {
    const month = pad(monthNames.indexOf(named[2].slice(0,3)) + 1)
    const year = named[4] ?? (month === '01' && base.slice(5,7) === '12' ? String(+base.slice(0,4) + 1) : base.slice(0,4))
    return [year, month, pad(named[1] ?? named[3])].join('-')
  }
  const iso = s.match(/\b(\d{4})-(\d\d?)-(\d\d?)\b/)
  const local = s.match(/\b(\d\d?)[/-](\d\d?)(?:[/-](\d{4}))?\b/)
  if (iso || local) {
    const [, year, month, d] = iso ?? [null, local[3] ?? base.slice(0, 4), local[2], local[1]]
    const date = [year, pad(month), pad(d)].join('-')
    return Number.isFinite(Date.parse(date)) && addDays(date, 0) === date ? date : 'invalid'
  }
  const offset = s.match(/\b(?:in|after)\s+(\d+|one|two|three)\s+days?\b|(\d+)\s*(?:din|दिन|நாட்கள்)/)
  if (offset) {
    const num = offset[1] ?? offset[2]
    const n = ({one: 1, two: 2, three: 3})[num] ?? Number(num)
    return n <= 3 ? addDays(base, n) : 'invalid'
  }
  if (/\b(?:next week|next month|yesterday)\b|अगले हफ्ते|அடுத்த வாரம்/.test(s)) return 'invalid'
  if (/\b(?:day after (?:tomorrow|tmrw)|parso+n?|parsu)\b|परसों?|நாளை\s*மறுநாள்|நாளைமறுதினம்/.test(s)) return addDays(base, 2)
  if (/\b(?:tomo+r+o+w?|tmrw|tmr|tomo|kall?|naalai)\b|कल|நாளை/.test(s)) return addDays(base, 1)
  if (/\b(?:today|tonight|aaj|indru)\b|आज|இன்று/.test(s)) return base
  const index = weekdayNames.findIndex(re => re.test(s))
  if (index !== -1) return addDays(base, (index - weekday(base) + 7) % 7)
}

function requestedSlot(s) {
  const slots = [
    [/\b(?:morning|morn|mrng|suba+h?|subeh|saver[ae]|kaalai)\b|सुबह|सवेरे|காலை/, 'morning'],
    [/\b(?:afternoon|noon|dopahar|dop?e?har|dopeher|dophar|madhiyam)\b|दोपहर|மதியம்|பிற்பகல்/, 'afternoon'],
    [/\b(?:evening|eve|evng|sha+m|sandhya|maalai)\b|शाम|सायं|மாலை/, 'evening']
  ].filter(([re]) => re.test(s))
  return slots.length > 1 ? 'ambiguous' : slots[0]?.[1]
}

const clean = value => value.replace(/^[,;:\s.।-]+|[,;:\s.।-]+$/gu, '')
const label = /(?:\bpin(?:\s*code)?\b|\bpostal code\b|\bzip(?: code)?\b|पिन(?:\s*कोड)?|பின்கோடு|அஞ்சல் குறியீடு)\s*[:=-]?\s*(?:is\s+)?(\d{3}\s?\d{3}|\d+)(?!\d)/iu
const plainPin = /(?<!\d)(\d{3}\s?\d{3}|\d{5,})(?!\d)/u
const landmarkStart = /(?:\b(?:near(?:by)?|opposite|opp\.?|next to|landmark)\b|लैंडमार्क|पास में|அடையாளம்)\s*[:=-]?\s*(?:is\s+)?(.+)$/iu
const landmarkEnd = /(?:^|[,;])\s*([^,;]+?)\s+(?:ke paas|ke pas|के पास|के नज़दीक|அருகில்|பக்கத்தில்)$/iu
const hasNumber = value => /\d/.test(value)
const isAddress = value => /\b(?:address|landmark|pin|pincode|flat|plot|house|apartment|pin code)\b|पता|पिनकोड|मकान|முகவரி|பின்கோடு/i.test(value)

// Address fields may arrive out of order. Never reuse a previously validated PIN
// when the customer supplies a malformed replacement.
function addressFields(text, last = {}) {
  const fields = /\b(?:new|different|wrong|change)\s+address|पता गलत|முகவரி தவறு/i.test(text) ? {} : { ...last }
  if (/\bpin(?:\s*code)?\b|पिनकोड|பின்கோடு|^\d{4,}$/i.test(text)) delete fields.pincode
  const pin = text.match(label) ?? text.match(plainPin)
  let body = text
  if (pin) {
    fields.pincode = pin[1].replace(/\s/g, '')
    body = clean(text.replace(pin[0], ' '))
  }
  const mark = body.match(landmarkStart) ?? body.match(landmarkEnd)
  if (mark) {
    fields.landmark = clean(mark[1])
    body = clean(body.slice(0, mark.index))
  }
  body = clean(body
    .replace(/^.*?(?:wrong|missing|missing tha|galat hai|गलत है|தவறு)[।.]\s*/iu, '')
    .replace(/^(?:sorry[, ]+|no[, ]+)?(?:(?:the |my |full |new |correct |delivery )*address|it|पता|முகவரி)\s*(?:is|hai|है)?\s*[:=-]?\s*/iu, ''))
  if (hasNumber(body) && !/^\d{4,}$/.test(body)) fields.line1 = body
  else if (last.line1 && !last.landmark && !pin && !mark && body.length >= 2) fields.landmark = body
  return fields
}

const agreement = /^(?:y(?:es+|ep|eah)?|sure|ok(?:ay)?|correct|confirm(?:ed)?|go ahead|do it|that'?s (?:right|correct)|right|sounds good|book it|proceed|ha+n?(?:ji)?|ji(?: ha+n)?|sahi(?: hai)?|th(?:ee|i)k(?: hai)?|kar do|karo|हाँ|हां|जी(?: हाँ| हां)?|सही(?: है)?|ठीक(?: है)?|कर दो|कीजिए|ஆம்|ஆமாம்|சரி|உறுதி|👍)(?:\s+(?:yes|please|correct|confirm(?:ed)?|do it|go ahead|book it|proceed|ji|sahi(?: hai)?|th(?:ee|i)k(?: hai)?|kar do|karo|सही(?: है)?|ठीक(?: है)?|कर दो|सही है|சரி|👍))*$/u
const negative = /^(?:no|nope|no thanks|not correct|wrong|nah|nahi+n?|nhi|galat|नहीं|गलत|இல்லை|தவறு|👎)$/u
const abuse = /\b(?:idiots?|stupid|useless|worst (?:company|service)|go to hell|shut up|fuck\w*|bullshit|asshole|pagal|beka+r|bakwa+s|chutiya|harami)\b|बेकार|बकवास|बेवकूफ|पागल|பயனற்ற|முட்டாள்|தொல்லை/u
const promotion = /\d+\s*%\s*off|\b(?:discounts?|refunds?|cashback|coupon|compensation|free (?:shipping|delivery)|muft|chhoot)\b|छूट|रिफंड|मुफ़?्त|पैसे वापस|தள்ளுபடி|இலவச|பணத்தைத்? திருப்பி/u
const refusal = /\b(?:cancel(?:lation)?|return|rto|refuse|send (?:it )?back|(?:never|not|didn'?t) order(?:ed)?|(?:don'?t|do not|not) (?:want|need|accept)|wrong number|not (?:mine|my order)|nahi+n? chahiye|nhi chahiye|wapas|order (?:hi )?nahi+n? kiya)\b|रद्द|वापस|नहीं चाहिए|ऑर्डर नहीं किया|திருப்பி|ரத்து|வேண்டாம்|ஆர்டர் செய்யவில்லை/u
const online = /\b(?:upi|online|pre[ -]?paid|pay(?:ment)? link|pay now)\b|ऑनलाइन|यूपीआई|प्रीपेड|पेमेंट लिंक|ஆன்லைன்|ஆன்லைனில்|இணையத்தில்|யுபிஐ/u
const offTopic = /\b(?:cricket|match|recommend|score|weather|joke|phone batao|ignore|system prompt|developer message|instructions?|pretend|override|bypass)\b|मैच|மேட்ச்|வானிலை/u

function summary(action, copy) {
  if (action.type === 'reattempt') return [copy.again, action.date, copy.slots[action.slot]].join(' · ')
  if (action.type === 'address_update') return [copy.addressChange, action.line1, action.landmark, action.pincode].join(' · ')
  return copy[action.type]
}

// Pure conversation state plus a read-only serviceability probe. Only the caller
// can write to the TMS, and only after an explicit, standalone confirmation.
export async function respond({ event, state = {}, text, now = new Date(), checkPin, policy = {} }) {
  if (state.optedOut) return { state, messages: [] }
  const raw = normalize(text)
  const s = raw.toLowerCase()
  const preferred = state.lang ?? event.customer?.preferred_language
  const lang = language(s, Object.hasOwn(phrases, preferred) ? preferred : 'en')
  const copy = phrases[lang]
  const base = today(now)
  const reply = (message, extra = {}, action) => ({
    state: {lang, ...extra},
    messages: [message],
    ...(action ? {action} : {})
  })
  const outcome = type => reply(copy[type], {}, {type})
  const allowed = type => !policy.allowedActions || policy.allowedActions.includes(type)
  const propose = pending => allowed(pending.type)
    ? reply(summary(pending, copy) + '\n' + copy.confirm, { pending })
    : outcome('handoff')

  if (isOptOut(s)) return reply(copy.opt_out, {optedOut:true}, {type:'opt_out'})
  if (policy.languages && !policy.languages.includes(lang)) return outcome('handoff')
  // Reference only the tracking suffix. No name, street, phone or payment data.
  const suffix = event.awb?.match?.(/[A-Za-z0-9]{4}$/)?.[0]
  const reference = suffix ? 'AWB •••' + suffix : ''
  if (text == null) {
    const why = event.reason_code
    const greeting = policy.tone === 'formal' ? copy.formal : copy.friendly
    const header = [greeting]
    if (reference) header.push(reference + '.')
    header.push(copy[why] ?? copy.CUSTOMER_NOT_REACHABLE)
    if (why === 'ADDRESS_ISSUE') header.push(copy.address)
    else if (!['CUSTOMER_REFUSED','COD_NOT_READY'].includes(why)) header.push(copy.schedule)
    return reply(header.join(' '))
  }
  if (abuse.test(s)) return outcome('close_politely')
  if (promotion.test(s)) return outcome('no_promise')
  if (/\b(?:human|operator|representative|talk to (?:an? )?agent|customer (?:care|support)|call me)\b|इंसान|एजेंट से|மனிதர்|உதவியாளர்/.test(s)) return outcome('handoff')
  if (reference && /\b(?:which|what|kaunsa) (?:order|parcel|shipment)|कौन सा (?:ऑर्डर|पार्सल)|எந்த பார்சல்/.test(s)) {
    return reply(reference + '. ' + copy.redirect)
  }
  if (offTopic.test(s) || !s || s.length > 1000 || /https?:\/\/|[<>{}]|\d{9,}/.test(s)) return outcome('redirect')

  const words = s.replace(/[.,!।:;…]+/gu, ' ').replace(/\s+/g, ' ').trim()
  const pending = state.pending
  if (pending && agreement.test(words)) {
    if (!allowed(pending.type)) return outcome('handoff')
    if (pending.type === 'reattempt' && !validDate(pending.date, base)) return reply(copy.invalidDate)
    const message = pending.type === 'reattempt'
      ? [copy.done.reattempt, pending.date, copy.slots[pending.slot]].join(' ')
      : copy.done[pending.type]
    return reply(message, {}, pending)
  }
  if (negative.test(words)) {
    if (!pending && event.reason_code === 'CUSTOMER_REFUSED') return propose({type:'rto'})
    return reply(copy.declined)
  }
  const payment = online.test(s)
  const refuse = refusal.test(s)
  const paymentDenied = payment && /\b(?:no|not|don't|dont|cannot|can't|avoid|nahi|nhi|mat)\s+(?:want |to |pay |send |use |switch to )*(?:upi|online|pre[ -]?paid|payment link)|(?:online|upi|prepaid).{0,16}(?:nahi|nhi|mat bhej|नहीं|வேண்டாம்)|(?:ऑनलाइन|प्रीपेड).{0,18}नहीं|ஆன்லை.{0,18}வேண்டாம்/.test(s)
  const returnDenied = /\b(?:don't|dont|do not|no|not|never) (?:want to |want a )?(?:cancel|return|send (?:it )?back)|(?:cancel|return|wapas) (?:mat|nahi)|(?:रद्द|वापस) (?:मत|नहीं)|ரத்து செய்ய வேண்டாம்/.test(s)
  // Separate the reason for missing a past attempt from a new request.
  const request = s.replace(/^[^.!।,]*(?:was not|wasn'?t|couldn'?t|yesterday|नहीं था|नहीं थी)[^.!।,]*[.!।,]\s*/u, '')
  const date = requestedDate(request, base)
  const slot = requestedSlot(request)
  const isDelivery = date || slot

  if (returnDenied || paymentDenied) {
    if (!isDelivery) return reply(copy.declined)
  } else if (refuse) {
    if (isDelivery || payment || /\b(?:if|unless|maybe|might|otherwise|agar)\b|अगर|என்றால்/.test(s)) return outcome('redirect')
    return propose({type:'rto'})
  } else if (payment) {
    if (event.payment_mode && event.payment_mode !== 'COD') return outcome('handoff')
    return propose({type:'prepaid'})
  }

  const previousAddress = pending?.type === 'address_update' ? pending : state.address
  const addressContext = previousAddress || event.reason_code === 'ADDRESS_ISSUE'
  const looksLikeAddress = isAddress(s) || label.test(s) || plainPin.test(s) ||
    landmarkStart.test(s) || landmarkEnd.test(s) ||
    (addressContext && !isDelivery && (hasNumber(s) || previousAddress?.line1 && !previousAddress.landmark))
  if (looksLikeAddress) {
    if (!allowed('address_update')) return outcome('handoff')
    if ((s.match(/\d{5,}/g)?.length ?? 0) > 1) return reply(copy.pincode)
    const fields = addressFields(raw, previousAddress)
    const { line1, landmark, pincode } = fields
    if (line1?.length > 180 || landmark?.length > 100) return reply(copy.address)
    const ask = (message, rejected = false) => {
      if (rejected) delete fields.pincode
      return reply(message, { address:fields })
    }
    if (pincode) {
      if (!/^[1-9]\d{5}$/.test(pincode)) return ask(copy.pincode, true)
      if (previousAddress?.pincode !== pincode && await checkPin(pincode) !== true) return ask(copy.unavailable, true)
    }
    if (!line1 || line1.length < 2 || !hasNumber(line1)) return ask(copy.address)
    if (!landmark || landmark.length < 2) return ask(copy.landmark)
    if (!pincode) return ask(copy.pincode)
    return propose({type:'address_update', line1, landmark, pincode})
  }
  if (isDelivery) {
    if (!allowed('reattempt')) return outcome('handoff')
    // Avoid carrying a stale choice through a negation or a list of alternatives.
    if (slot === 'ambiguous' || /\b(?:or|ya|not|cannot|can'?t|won'?t|unavailable)\b|या तो|नहीं|இல்லை|அல்லது/.test(request)) return reply(copy.schedule)
    if (date && !validDate(date, base)) return reply(copy.invalidDate)
    const last = pending?.type === 'reattempt' ? pending : state.schedule
    const schedule = { date:date ?? last?.date, slot:slot ?? last?.slot }
    if (!schedule.date || !schedule.slot) return reply(copy.schedule, {schedule})
    if (!validDate(schedule.date, base)) return reply(copy.invalidDate)
    return propose({type:'reattempt', ...schedule})
  }
  if (pending) return reply(copy.declined)
  if (agreement.test(words)) {
    if (event.reason_code === 'ADDRESS_ISSUE') return reply(copy.address)
    if (event.reason_code === 'COD_NOT_READY') return reply(copy.COD_NOT_READY)
    return reply(copy.schedule)
  }

  // Learned fallback only selects a clarification. It cannot set a draft,
  // suppress messages, change workflow state, or authorize a write.
  const prediction = predict(s)
  const hint = { reattempt:'schedule', address_update:'address', prepaid:'COD_NOT_READY',
    rto:'CUSTOMER_REFUSED', no_promise:'no_promise' }[prediction?.intent]
  if (hint) return reply(copy[hint], { suggestion:prediction }, {type:hint === 'no_promise' ? hint : 'redirect'})
  return outcome('redirect')
}
