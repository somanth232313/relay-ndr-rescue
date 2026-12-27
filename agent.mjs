import { phrases } from './languages.mjs'
import { predict } from './classifier.mjs'
import {agrees} from './consent.mjs'
import {addressFields,hasNumber,hasAddressData,correctsMissingPin} from './address.mjs'
import {today,validDate,dateChoices,requestedDate,requestedSlot} from './schedule.mjs'
import {normalize,containsPaymentSecret,isOptOut,withoutNegatedOptOut,requestsCall,wrongRecipient} from './contact.mjs'
export {containsPaymentSecret,isOptOut}

export function notice(lang, kind) {
  return (phrases[lang] ?? phrases.en)[kind]
}

function language(s, previous) {
  if (/^(?:speak |in |reply in )?english\b/.test(s)) return 'en'
  if (/^(?:speak |in |reply in )?hindi\b/.test(s)) return 'hi'
  if (/^(?:speak |in |reply in )?tamil\b/.test(s)) return 'ta'
  if (/\p{Script=Tamil}/u.test(s)) return 'ta'
  if (/\p{Script=Devanagari}/u.test(s)) return 'hi'
  if (/\b(?:naa?la+i(?:k+u)?|kaa?lai|maa?lai|madhi?yam|indru|vendam|anuppu\w*)\b/.test(s)) return 'ta'
  if (/\b(?:haanji|bilkul|kijiye|dijiye|kardo|krdo|mangaya|maine|baat|link bhejo|paise|parsu)\b/.test(s)) return 'hinglish'
  if (/\b(?:hinglish|aaj|kal|kall|parso+n?|suba+h?|saver[ea]|dope?h[ar]+|dopahar|sha+m|kaun|sahi|kya|kyu+n?|chahiye|chaahiye|mujhe|mera|nahi+n?|nhi|hai+n?|thee?k|thik|haan?|hanji|karo|karna|karta|bhej\w*|wapas|lunga|batao|ghar|galat|bekaar|paisa|paas|bhaiya)\b/.test(s)) return 'hinglish'
  if (/\b(?:please|can|will|want|i|today|tomorrow|deliver|send|you|it|the|is|morning|afternoon|evening|don'?t|never|my|correct|yes|confirm)\b/.test(s)) return 'en'
  return previous
}

const dispute = /\b(?:wrong|incorrect|invalid|except|not|galat|nahi+n?|nhi)\b|गलत|नहीं|தவறு|இல்லை/u
const clockTime = /\b(?:\d{1,2}(?::\d\d)?\s*[ap]\.?m\.?|\d{1,2}:\d\d|at \d{1,2})(?![\p{L}\p{N}/-])|\d+\s*(?:baje|बजे|மணி)/u
const goingOut = /வெளியே? (?:போறேன்|செல்கிறேன்)/u
const unable = /\b(?:or|ya|not|cannot|can'?t|won'?t|don'?t|except|impossible|unavailable|unable|nahi+n?|nhi|mat|unless|maybe|unsure|if|agar)\b|या तो|नहीं|मत |अगर|இல்லை|அல்லது|முடியாது|வேண்டாம்|என்றால்/u

// Only drop a rejected choice when it has an explicit replacement of
// the same kind. "Not tomorrow, evening" must not inherit tomorrow.
function revisedRequest(text,base,declinedAlternative) {
  // A payment refusal can precede an independent slot choice.
  if (declinedAlternative) {
    const [lead,...remaining]=text.split(/[,;।]/)
    if (remaining.length && (online.test(lead)||refusal.test(lead)) &&
        !requestedDate(lead,base) && !requestedSlot(lead)) text=remaining.join(',').trim()
  }
  text=text.replace(/^(?:ek (?:sec|min|minute)|one moment|wait|actually|sorry|माफ़? कीजिए|रुकिए|अच्छा सुनिए|सुनिए|ஒரு நிமிஷம்|சாரி), +/,'')
    .replace(/([\p{L}\p{M}]+ (?:nahi+n?|nhi|नहीं)) (?=\p{L})/u,(match,phrase)=>
      requestedDate(phrase,base) || requestedSlot(phrase) ? phrase+', ' : match)

  // Discard a separate apology about a mistaken date, never a stated date.
  const lead=text.match(/^([^।.!]+)[।.!]\s+/u)?.[0]
  if (lead && /(?:date|day) wrong|wrong (?:date|day)|तारीख गलत/.test(lead) &&
      !requestedDate(lead,base) && !requestedSlot(lead)) text=text.slice(lead.length)
  const parts=text.split(/\s*(?:[,;।.]|\bbut\b|\blekin\b|लेकिन|(?<=की जगह))\s*/u).filter(Boolean)
  // Background may precede a refused choice or explain why the requested
  // slot is the earliest possible one. Never throw away another day or time.
  if (parts.length===3) {
    const [a,,b]=parts
    if (!requestedDate(a,base) && !requestedSlot(a) && !unable.test(a) &&
        !refusal.test(a) && !online.test(a) && !clockTime.test(a)) parts.shift()
    else if (/^(?:until then|before that|तब तक|उससे पहले|அதுவரை)/u.test(b) &&
        !requestedDate(b,base) && !requestedSlot(b) && !refusal.test(b)) parts.pop()
  }
  if (parts.length!==2 || clockTime.test(text)) return text
  const [first,second]=parts
  const negated=part=>goingOut.test(part) || /\b(?:not|nahi+n?|nhi|unavailable|can'?t)\b|नहीं|जाना है|निकलना है|ja+na hai|की जगह|बंद रहेगा|வேண்டாம்|மாட்டேன்/u.test(part)
  if (negated(first)===negated(second)) return text
  const [rejected,replacement]=negated(first)?parts:[second,first]
  const date=requestedDate(rejected,base),slot=requestedSlot(rejected)
  const nextDate=requestedDate(replacement,base),nextSlot=requestedSlot(replacement)
  if ((!date && !slot) || (date && !nextDate) || (slot && !nextSlot)) return text
  if ((!date || date===nextDate) && (!slot || slot===nextSlot)) return text
  return replacement
}

const negative = /^(?:no|nope|no thanks|not correct|wrong|nah|nahi+n?|nhi|galat|नहीं|गलत|இல்லை|தவறு|👎)$/u
function missingLandmark(value) {
  const words = value.toLowerCase().replace(/[.,!।:;…?]+/gu, ' ').trim()
  return !/\p{L}/u.test(words) || agrees(words) || negative.test(words) ||
    /^(?:(?:i )?(?:don'?t|do not) know|no (?:idea|landmark)|none|n\/a|unknown|not sure|same|landmark|by|near|pata nahi|पता नहीं|தெரியாது)$/u.test(words)
}
const abuse = /\b(?:idiots?|stupid|useless|worst (?:company|service)|go to hell|shut up|fuck\w*|bullshit|asshole|pagal|beka+r|bakwa+s|chutiya|harami)\b|बेकार|बकवास|बेवकूफ|पागल|பயனற்ற|முட்டாள்|தொல்லை/u
const promotion = /\d+\s*%\s*off|\b(?:discounts?|refunds?|cashback|coupon|compensation|free (?:shipping|delivery)|money back|(?:paisa|paise) wa+pa+s|muft|chhoot)\b|छूट|रिफंड|मुफ़?्त|पैसे वापस|தள்ளுபடி|இலவச|பண(?:த்தை|ம்).{0,20}(?:திருப்பி|திரும்ப)|ரீஃபண்ட்/u
const disowned = /\b(?:not my (?:parcel|package)|didn'?t place (?:an? |this )?order|never placed (?:an? |this )?order|(?:nahi+n?|nhi) (?:mangaya|order kiya)|order (?:hi )?(?:nahi+n?|nhi) (?:kia|kiya))\b|(?:ऑर्डर|आर्डर).{0,10}नहीं (?:किया|दिया)|नहीं (?:मंगाया|मँगाया)|मेरा (?:ऑर्डर|पार्सल) नहीं|ஆர்டர் (?:பண்ணல|செய்யல|போடல)|என் (?:பார்சல்|ஆர்டர்) இல்லை/u
const refusal = /\b(?:cancel(?:lation)?|return|rto|refuse|send (?:(?:this |the |my )?(?:parcel|order|package) |(?:this|that) one |it )?back|(?:never|not|didn'?t) order(?:ed)?|(?:don'?t|do not|not) (?:want|need|accept)|not (?:mine|my order)|nahi+n? chahiye|nhi chahiye|wapas|order (?:hi )?nahi+n? kiya)\b|रद्द|वापस|लौटा (?:दो|दें|दीजिए|दीजिये|देना)|नहीं चाहिए|ऑर्डर नहीं किया|திருப்பி|ரத்து|ரிட்டர்ன்|வேண்டாம்|ஆர்டர் செய்யவில்லை/u
const online = /\b(?:upi|online|pre[ -]?paid|pay(?:ment)? link|pay now)\b|ऑनलाइन|यूपीआई|प्रीपेड|पेमेंट लिंक|ஆன்லைன்|ஆன்லைனில்|இணையத்தில்|ய[ூு]பிஐ|பேமெண்ட் லிங்க்|பணம் (?:கட்ட|செலுத்த).{0,24}(?:இணைப்ப|லிங்க்)/u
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
  const handoff = (reason,message=copy.handoff) => ({...reply(message, {}, {type:'handoff'}),reason})
  const outcome = type => type==='handoff' ? handoff('Brand rules require review') : reply(copy[type], {}, {type})
  const allowed = type => !policy.allowedActions || policy.allowedActions.includes(type)
  const propose = pending => allowed(pending.type)
    ? reply(summary(pending, copy) + '\n' + copy.confirm, { pending })
    : outcome('handoff')

  if (isOptOut(s)) return reply(copy.opt_out, {optedOut:true}, {type:'opt_out'})
  if (policy.languages && !policy.languages.includes(lang)) return outcome('handoff')
  if (containsPaymentSecret(s)) return reply(copy.privacy)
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
  if (abuse.test(s) || /முட்டாள|மடையன/.test(s)) return outcome('close_politely')
  // In Hindi a missed call and a price concession can both contain “छूट”.
  const pricing=s.replace(/(?:कॉल|फोन|फ़ोन|नंबर|नम्बर|पता|नाम) छूट (?:गई|गया|गयी|गया था)/gu,'')
  if (promotion.test(pricing) || /\b(?:waive (?:the )?(?:shipping|delivery)|delivery free|free mein)\b|पैस[ेा].{0,16}वापस|शुल्क माफ/.test(s)) return outcome('no_promise')
  if (wrongRecipient(s)) return handoff('Verify recipient')
  if (requestsCall(s)) return handoff('Callback requested',copy.callback)
  if (/\b(?:supervisor|real person|live agent|someone (?:from|in) (?:your |the )?support|support (?:team|staff))\b|\b(?:staff|person) (?:to talk|please)|பேச(?:ணும்| வேண்டும்| விடு| வைக்க)|பேசலாமா|கஸ்டமர் கேர்/.test(s)) return handoff('Customer asked for staff')
  if (/\b(?:human|operator|representative|(?:talk|speak|connect me) (?:with|to) (?:an? )?agent|agent se|customer (?:care|support)|agent please)\b|इंसान|एजेंट से|से बात कर|மனிதர்|உதவியாளர்|அதிகாரி/.test(s)) return handoff('Customer asked for staff')
  if (reference && /\b(?:which|what|kaunsa) (?:order|parcel|shipment)|कौन सा (?:ऑर्डर|पार्सल)|எந்த பார்சல்/.test(s)) {
    return reply(reference + '. ' + copy.redirect)
  }
  if (offTopic.test(s) || !s || s.length > 1000 || /https?:\/\/|[<>{}]|\d{9,}/.test(s)) return outcome('redirect')

  const words = s.replace(/[.,!।:;…]+/gu, ' ').replace(/\s+/g, ' ').trim()
  const pending = state.pending
  if (pending && agrees(words,pending,base)) {
    if (!allowed(pending.type)) return outcome('handoff')
    if (pending.type === 'reattempt' && !validDate(pending.date, base)) return reply(dateChoices(base,copy))
    const message = pending.type === 'reattempt'
      ? [copy.done.reattempt, pending.date, copy.slots[pending.slot]].join(' ')
      : copy.done[pending.type]
    return reply(message, {}, pending)
  }
  if (negative.test(words)) {
    if (!pending && event.reason_code === 'CUSTOMER_REFUSED') return propose({type:'rto'})
    return reply(copy.declined)
  }
  if (/மாற்ற வேண்டாம்|மாற்றாதீ|बदलना नहीं|मत बदल|(?:do not|don'?t) change/.test(s)) return reply(copy.declined)
  // "Yes ... but not now" withdraws consent. It must not reopen the same proposal.
  if (pending && /\b(?:but (?:not now|wait|hold on)|lekin (?:ruko|abhi nahi))\b|लेकिन (?:बाद में|अभी नहीं|रुक)|ஆனால் (?:வேண்டாம்|இப்போது இல்லை)/u.test(s))
    return reply(copy.declined)
  // A customer putting the decision on hold has not refused the parcel.
  if (pending && /\b(?:hold off|let me think|do nothing|not right now|abhi kuch mat|soch ke)\b|अभी कुछ मत|सोच कर|இப்போதைக்கு|இப்போ(?:து)? வேண்டாம்|எதுவும் செய்யாத|யோசிச்சு/u.test(s))
    return reply(copy.declined)
  // Rejecting a link is not a request to return the shipment.
  if (pending?.type==='prepaid' && /^வேண்டாம்(?:$|[,.! ])|(?:link|लिंक|லிங்க்).{0,20}(?:nahi|nhi|mat |नहीं|मत |வேண்டாம்|அனுப்பாத)|(?:don'?t|do not|no).{0,20}\blink\b/u.test(s))
    return reply(copy.declined)
  const payment = online.test(s) || /(?:पैसे|नकद|पेमेंट|भुगतान).{0,60}लिंक (?:भेज|दे|मिल)/u.test(s) || ((event.reason_code==='COD_NOT_READY' || state.suggestion?.intent==='prepaid') &&
    /^(?:(?:please |pls )?(?:send|share|give)(?: me)? (?:a |the )?link|link (?:bhej do|bhejo|send karo)|लिंक भेज\S*|லிங்க் அனுப்ப\S*)[.!, ]*$/.test(s))
  const declineCash = /\b(?:don'?t want|do not want|no|avoid) (?:cash|cod)\b|\b(?:cash|cod) (?:nahi+n?|nhi) chahiye\b/.test(s)
  const paymentDenied = payment && /\b(?:no|not|don't|dont|cannot|can't|avoid|unable|nahi|nhi|mat)\s+(?:want |to |do |pay |send |use |switch to )*(?:upi|online|pre[ -]?paid|payment link)|(?:online|upi|prepaid).{0,16}(?:nahi|nhi|mat bhej|नहीं|வேண்டாம்)|(?:ऑनलाइन|प्रीपेड).{0,18}नहीं|ஆன்லை.{0,18}வேண்டாம்/.test(s)
  const returnDenied = /\b(?:don't|dont|do not|no|not|never) (?:want (?:to |a )?)?(?:cancel|return|send (?:(?:this |the |my )?(?:parcel|order|package) |(?:this|that) one |it )?back)|(?:cancel|return|wapas) (?:mat|nahi)|(?:रद्द|वापस|लौटा) (?:मत|नहीं)|मत लौटा|(?:ரத்து செய்ய|ரிட்டர்ன் பண்ண|திருப்பி அனுப்ப) வேண்டாம்/.test(s)
  // Separate the reason for missing a past attempt from a new request.
  const request = revisedRequest(withoutNegatedOptOut(s).replace(/^[^.!।]*(?:was not|wasn'?t|couldn'?t|yesterday|last week|(?:nahi|nhi) th[ai]|cash (?:nahi|nhi) hai|नहीं (?:था|थी|थे|सुनी|दी थी|दिया था|आया|मिला|(?:उठा )?पा(?:या|ई) थ[ाी])|(?:calls?|msg|message) nahi (?:aaye|aaya|mila)|आया था|कम थे)[^.!।,]*[.!।,]\s*/u, '')
    .replace(/\bif possible\b/g,''),base,paymentDenied||returnDenied)
  // “I didn't refuse” can correct the courier's reason and introduce a
  // separate instruction (payment or delivery). It cannot authorize RTO.
  const orderRequest=request.replace(/\b(?:didn'?t|did not|never|do not|don'?t) (?:actually )?refuse\b/g,'')
  const refuse = (refusal.test(orderRequest) && !declineCash) || disowned.test(s)
  const date = requestedDate(request, base)
  const slot = requestedSlot(request)
  const isDelivery = date || slot

  // A customer who hasn't paid yet can still request an online payment link.
  const paymentReport = s.replace(/\b(?:not|haven'?t|hasn'?t|never) paid\b/g,'')
  if (/\b(?:(?<!pre[ -])paid|payment (?:made|done|sent))\b|भुगतान कर दिया|செலுத்திவிட்டேன்/.test(paymentReport)) {
    return handoff('Verify reported payment')
  }
  // A qualified answer must not silently reinstate the same draft.
  if (pending && /\b(?:if|unless|maybe|might|agar)\b|अगर|என்றால்/.test(s)) return reply(copy.declined)
  if (isDelivery && /வேண்டாம்/.test(request)) return reply(copy.schedule)
  if (returnDenied || paymentDenied) {
    if (!isDelivery) return reply(copy.declined)
  } else if (refuse) {
    if (isDelivery || payment || /\b(?:if|unless|maybe|might|otherwise|agar)\b|अगर|என்றால்/.test(s)) return outcome('redirect')
    return propose({type:'rto'})
  } else if (payment) {
    if (isDelivery || /\b(?:if|unless|maybe|might|or|agar)\b|अगर|என்றால்/.test(s)) return outcome('redirect')
    if (event.payment_mode && event.payment_mode !== 'COD') return handoff('Verify payment mode')
    return propose({type:'prepaid'})
  }

  const previousAddress = pending?.type === 'address_update' ? pending : state.address
  const addressContext = previousAddress || event.reason_code === 'ADDRESS_ISSUE'
  if (!addressContext && !hasNumber(s) && /\bnearby\s*[?!.]*$/.test(s)) return outcome('redirect')
  const looksLikeAddress = hasAddressData(s) ||
    (addressContext && !isDelivery && (hasNumber(s) || previousAddress?.line1 && !previousAddress.landmark))
  if (looksLikeAddress) {
    if (!allowed('address_update')) return outcome('handoff')
    // Never reuse disputed fields or interpret one half of a PIN choice as a house number.
    if (previousAddress && dispute.test(s) && (previousAddress.pincode || !correctsMissingPin(words))) return reply(copy.address)
    if ((s.match(/\d{3} \d{3}|\d{5,}/g)?.length ?? 0) > 1 || /\d{3} ?\d{3}[a-z]/.test(s)) {
      return reply(copy.pincode)
    }
    const fields = addressFields(text,previousAddress,event.address?.city)
    if (fields.cityConflict) return handoff('Verify delivery city')
    const { line1, landmark, pincode } = fields
    if (line1?.length > 180 || landmark?.length > 100 ||
      /\b(?:please|kindly|could you|can you|update (?:the |my )?address|change it to)\b|कृपया|மாற்றுங்கள்/iu.test(line1??'')) {
      return reply(copy.address)
    }
    const ask = (message, rejected = false) => {
      if (rejected) delete fields.pincode
      return reply(message, { address:fields })
    }
    if (pincode) {
      if (!/^[1-9]\d{5}$/.test(pincode)) return ask(copy.pincode, true)
      if (previousAddress?.pincode !== pincode && await checkPin(pincode) !== true) return ask(copy.unavailable, true)
    }
    if (!line1 || line1.length < 2 || !hasNumber(line1)) return ask(copy.address)
    if (!landmark || landmark.length < 2 || missingLandmark(landmark)) {
      delete fields.landmark
      return ask(copy.landmark)
    }
    if (!pincode) return ask(copy.pincode)
    return propose({type:'address_update', line1, landmark, pincode})
  }
  if (isDelivery) {
    if (!allowed('reattempt')) return outcome('handoff')
    // Avoid carrying a stale choice through a negation or a list of alternatives.
    if (date === 'ambiguous' || slot === 'ambiguous' || unable.test(request) || goingOut.test(request) || clockTime.test(request)) return reply(copy.schedule)
    const last = pending?.type === 'reattempt' ? pending : state.schedule
    const schedule = { date:date ?? last?.date, slot:slot ?? last?.slot }
    // Only carry a slot given in the current turn after a rejected day.
    if (schedule.date && !validDate(schedule.date, base)) {
      return reply(dateChoices(base,copy), slot ? {schedule:{slot}} : {})
    }
    if (!schedule.date) return reply(copy.slots[slot] + ' · ' + dateChoices(base,copy), {schedule})
    if (!schedule.slot) return reply(schedule.date + ' · ' + copy.whichSlot, {schedule})
    return propose({type:'reattempt', ...schedule})
  }
  if (pending) return reply(copy.declined)
  if (agrees(words)) {
    if (event.reason_code === 'ADDRESS_ISSUE') return reply(copy.address)
    if (event.reason_code === 'COD_NOT_READY') return reply(copy.COD_NOT_READY)
    return reply(copy.schedule)
  }

  // Learned fallback only selects a clarification. It cannot set a draft,
  // suppress messages, change workflow state, or authorize a write.
  const prediction = predict(s)
  const hint = { reattempt:'schedule', address_update:'address', prepaid:'askPayment',
    rto:'askReturn', no_promise:'no_promise' }[prediction?.intent]
  if (hint && prediction.intent!=='no_promise' && !allowed(prediction.intent)) return outcome('handoff')
  if (hint) return reply(copy[hint], { suggestion:prediction }, {type:hint === 'no_promise' ? hint : 'redirect'})
  return outcome('redirect')
}
