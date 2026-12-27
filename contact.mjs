export const normalize = text => String(text ?? '').normalize('NFKC')
  .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/gu, '')
  .replace(/[०-९௦-௯]/gu, digit => String(digit.charCodeAt(0) - (digit >= '௦' ? 0xBE6 : 0x966)))
  .replace(/\s+/gu, ' ').trim().replace(/’/g, "'")

// A one-time password may have the same shape as a postal PIN.
export function containsPaymentSecret(text) {
  return /\b(?:o[ .-]?t[ .-]?p|one[ -]?time (?:password|passcode|code)|cvv|cvc|password|passcode|card (?:no|number)|(?:upi|atm|card|bank|payment|debit|credit)[ -]?pin)\b|ओटीपी|पासवर्ड|यूपीआई पिन|கடவுச்சொல்|ஓடிபி|யுபிஐ பின்/iu.test(normalize(text))
}

// Remove only an explicitly negated contact command. A later independent
// STOP on the same turn must still work. Never use this to infer approval.
export function withoutNegatedOptOut(text) {
  return text.replace(/\b(?:do not|don'?t|never) (?:want to )?(?:unsubscribe(?: me)?|opt[ -]?out|stop (?:messaging|calling|texting|contacting|sending (?:me )?(?:messages|updates|texts)))\b/g,' ')
}

export function isOptOut(text) {
  const s = withoutNegatedOptOut(normalize(text).toLowerCase())
  // Keep requests to end contact separate from a refusal of the shipment.
  if (/(?:\b(?:don'?t want|do not want)(?: (?:any|more|further|such)){0,2}|(?:^|[,.!]\s*|\bplease )no(?: more| further)?) (?:phone )?(?:calls|messages|notifications|texts|updates)\b(?! (?:came|received|arrived))/.test(s) ||
      /\bcalls (?:band kar\w*|mat kar\w*|nahi chahiye)\b|(?:फ़?ोन|कॉल) (?:बंद(?: कर|$|[.!।])|मत|न कर|नहीं कर)|(?:கால்|போன்) (?:வேண்டாம்|பண்ணாத|செய்யாத)|அழைக்காத/u.test(s)) return true
  // An explicit command or contact refusal. A bus stop can be a landmark.
  if (/(?:^|[,!?.;।]\s*|\b(?:hey|please|kindly|pls|stop|and) )stop(?:$|[,.!?;।]|\s*(?:🛑|stop\b)| (?:and|pls|please|now|it|bhejna|all)\b| sending$)/.test(s)) return true
  return /\b(?:unsubscribe|opt[ -]?out|stopall|stop (?:messaging|texting|contacting|calling))\b/.test(s) ||
    /\b(?:do not|don't|dont|never) (?:text|contact|message|msg|call)\b/.test(s) ||
    /\b(?:no more|stop(?: sending)?|do not send|don'?t send|never send|(?:do not|don'?t) want) (?:(?:me|any|more|further|these|your|whatsapp|delivery) ){0,5}(?:texts?|messages?|sms|msgs?|notifications?|updates?)\b(?! (?:came|received|arrived))/.test(s) ||
    /\b(?:bas karo|band karo|mat bhej\w*) (?:messages?|msgs?|sms|sandesh)\b/.test(s) ||
    /\b(?:msg|message|call|contact|text|phone)\s+(?:me\s+)?(?:mat kar\w*|band kar\w*|panna(?:theenga|dheenga))\b|संपर्क (?:न करें|मत)|कॉल (?:मत|न करें)|தொடர்பு கொள்ள வேண்டாம்/.test(s) ||
    /\b(?:messages?|msgs?|sms|sandesh).{0,20}(?:band|mat (?:bhej|kar)|nahi bhej)|(?:संदेश|मैसेज|मेसेज).{0,20}(?:बंद(?: कर|$|[.!।])|मत|नहीं (?:चाहिए|भेजना)|रोक)|^(?:कृपया )?बंद करो/.test(s) ||
    /(?:செய்தி|மெசேஜ்|தகவல்).{0,25}(?:வேண்டாம்|நிறுத்த|அனுப்பாத)|^(?:தயவு செய்து )?நிறுத்து/.test(s)
}

// A time attached to a call is not an instruction to the courier. A past
// missed call alone is background and should not block a delivery request.
export function requestsCall(s) {
  return /\b(?:call ?back|return (?:my|our|the) call|give (?:me|us) a call|(?:call|phone|ring) (?:me|us|again|tomorrow|later|today|before|after))\b/.test(s) ||
    /\b(?:call|phone) (?:kar(?:na|na hai|o|do| dena| do| dijiye| lena|iye)|kijiye)\b/.test(s) ||
    /(?:कॉल|फ़?ोन) (?:कर|कीजि|लगाइ)|(?:கால்|போன்) (?:பண்ண|செய்ய)|அழை(?:க்கவும்|யுங்கள்|க்க முடியுமா)/u.test(s)
}

export function wrongRecipient(s) {
  return /\b(?:wrong (?:person|number|recipient)|galat (?:phone )?number)\b|गलत (?:फ़?ोन )?नंबर|தவறான எண்/u.test(s)
}
