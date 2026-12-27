import {normalize} from './contact.mjs'
import {affirmative} from './consent.mjs'

const clean = value => value.replace(/^[,;:\s.।-]+|[,;:\s.।-]+$/gu, '')
const label = /(?:\bpin(?:\s*code)?\b|\bpostal code\b|\bzip(?: code)?\b|पिन(?:\s*कोड)?|பின்(?:\s*கோடு)?|அஞ்சல் குறியீடு)\s*[:=-]?\s*(?:is\s+)?(\d{3}\s?\d{3}|\d+)(?!\d)/iu
const plainPin = /(?<!\d)(\d{3}\s?\d{3}|\d{5,})(?!\d)/u
const landmarkStart = /(?:\b(?:near(?:by)?|opposite|opp|next to|beside|in front of|behind|(?:the )?landmark)\b|लैंडमार्क|पास में|पहचान(?: के लिए)?|पास की पहचान|அடையாளம்|லேண்ட்மார்க்|பக்கத்துல|அருகே)\s*[:.=-]?\s*(?:(?:is|to|hai|है)\s+)?(.+)$/iu
const landmarkEnd = /(?:^|[,;])\s*([^,;]+?)\s+(?:ke paa?ss?|ke saa?mne|ke bagal (?:me|mein)|के पास|के नज़दीक|के सामने|के बगल में|அருகில்|எதிரில்|பக்கத்தில்|பக்கத்துல)$/iu
export const hasNumber = value => /\d/.test(value)
const isAddress = value => /\b(?:address|landmark|pin|pincode|flat|plot|house|apartment|pin code)\b|पता|पिनकोड|मकान|முகவரி|அட்ரஸ்|பின்கோடு/i.test(value)

export function hasAddressData(text) {
  return isAddress(text) || label.test(text) || plainPin.test(text) ||
    landmarkStart.test(text) || landmarkEnd.test(text)
}

// Only a complete correction of the missing postal field may preserve the
// other fields after a dispute. The replacement still needs a fresh probe.
export function correctsMissingPin(words) {
  return /^(?:oops |sorry )?(?:wrong pin|pin (?:was |is )?wrong) (?:correct (?:pin )?(?:is )?|use )\d{6}$/.test(words) ||
    /^(?:oops |sorry )?pin galat (?:tha |daal diya |dala )?(?:sahi (?:pin )?)?\d{6} hai$/.test(words) ||
    /^पिन गलत (?:था |है )?सही पिन \d{6}(?: है)?$/u.test(words)
}

// The TMS has a separate city field. Recognize the pilot cities only as
// trailing components, so a name such as "Delhi Road" is preserved.
const cities=[
  'bengaluru bangalore बेंगलुरु बंगलौर பெங்களூரு', 'chennai चेन्नई சென்னை',
  'coimbatore कोयंबटूर கோயம்புத்தூர்', 'delhi दिल्ली டெல்லி', 'hyderabad हैदराबाद ஹைதராபாத்',
  'jaipur जयपुर ஜெய்ப்பூர்', 'lucknow लखनऊ லக்னோ', 'mumbai मुंबई மुम्बई மும்பை',
  'patna पटना பாட்னா', 'pune पुणे புனே'
].map(s=>s.split(' '))
function streetOnly(text,city) {
  const parts=clean(text).split(/\s*,\s*/)
  if(parts.length<2 || !city) return text
  const aliases=cities.find(row=>row.includes(city.toLowerCase())) ?? [city.toLowerCase()]
  const value=clean(parts.at(-1)).toLowerCase()
  const named=value.replace(/^(?:city|शहर|நகரம்)\s*[:=-]\s*/u,'')
  if (aliases.includes(named)) return parts.slice(0,-1).join(', ')
  // A new city is outside the pilot. Only match a whole trailing field,
  // never a road name, landmark or arbitrary word inside the address.
  if (value!==named || cities.some(row=>row.includes(named))) return null
  return text
}

// Parse the beginning of the street field only. A request or label before a
// numbered unit can be discarded. Keep "Block B", "St. Anne's" and unit names.
function streetValue(body) {
  const prefix=body.match(/^[^\d]{1,160}?(?=(?:(?:flat|house|plot|unit|apartment|मकान|फ्लैट|फ़्लैट|வீட்டு|வீடு|பிளாட்)\s+(?:no\.? )?)?\d)/iu)?.[0]
  if(prefix) {
    const intro=/\b(?:address|pata|delivery)\b|पता|मकान|घर का नंबर|முகவரி|அட்ரஸ்/iu.test(prefix)
    const request=/\b(?:update|change|new|naya|sahi|correct|wrong|fix|old|modify|please|pls)\b|पता|लिख|बदल|सही|மாத்த|மாற்ற|திருத்த|புதிய|புது|சரி|தவறு/iu.test(prefix)
    const boundary=/[.,।?:]\s*$|(?:^|[.।?]\s*)(?:it'?s|it is|(?:new |correct |delivery )?address|(?:सही |नया )?पता(?: है)?|(?:புதிய |புது |சரியான )?முகவரி|அட்ரஸ்)\s+$/iu.test(prefix)
    const unit=/\b(?:no|st|flat|apt|house|plot|nr|dr|blk|unit|block)\.?\s*$/iu.test(prefix)
    if (intro && !unit && ((boundary && request) || /[.।?]\s*(?:address|it'?s|it is)\s+$/iu.test(prefix))) {
      body=body.slice(prefix.length)
    }
  }
  return clean(body
    .replace(/^(?:(?:pls|plz|please|kindly) )?(?:use|save) (?:(?:this|the|my) )?(?:new |correct )?address[ ,:-]+/iu,'')
    .replace(/^(?:कृपया )?(?:मेरा |मेरे घर का |डिलीवरी का )?(?:नया |सही )?पता(?: (?:लिख लें|लिखिए|नोट करें|है|बदलकर))?[ ,:।-]+/u,'')
    .replace(/\s+कर (?:दें|दीजिए|दो)$/u,'')
    .replace(/^[^\d]+[.।]\s+(?=(?:please |kindly )?(?:change|update|correct|deliver|ship|send)\b)/iu, '')
    .replace(/^.*[.।?]\s*(?:it['’]s|it is|actually|use|the correct address is)\s+(?=.*\d)/iu, '')
    .replace(/^(?:(?:please|kindly)\s+)?(?:correct|change|update)\s+(?:it|(?:the |my )?(?:delivery )?address)\s+to\s+/iu,'')
    .replace(/^(?:please )?(?:address|pata) (?:update|change|correct) kar(?:o| do| dijiye)[,.: -]+(?=\d|flat |house |plot )/iu,'')
    .replace(/^(?:புது|புதிய|சரியான) (?:முகவரி|அட்ரஸ்)[ ,:-]+/u,'')
    .replace(/^[^\d]*(?:naya|sahi|correct) (?:pata|address|wala)(?: hai)?[ ,:-]+(?=\d)/iu,'')
    .replace(/^[^\d]*?(?:wrong|missing|missing tha|galat hai|गलत है|தவறு)[।.]\s*/iu, '')
    .replace(/^(?:(?:please|kindly) )?(?:deliver|ship|send)(?: it| (?:the|my) (?:parcel|order))? to /iu,'')
    .replace(/^(?:sorry[, ]+|no[, ]+)?(?:(?:the |my |full |new |correct |delivery |sahi |naya )*(?:address|pata)\b|it(?=\s+(?:is|hai)\b|\s*[:=-])|पता|முகவரி|அட்ரஸ்)\s*(?:(?:should|would|will) be\b|is\b|hai\b|है)?\s*[:=-]?\s*/iu, ''))
}

// Address fields may arrive out of order. Never reuse a previously validated PIN
// when the customer supplies a malformed replacement.
export function addressFields(raw, last = {}, city) {
  const text=normalize(raw.replace(/(?:\r?\n|\|)+/g,', ')).replace(/,(?:\s*,)+/g,',')
  const fields = /\b(?:new|different|wrong|change)\s+address|पता गलत|முகவரி தவறு/i.test(text) ? {} : { ...last }
  if (/\bpin(?:\s*code)?\b|पिन(?:\s*कोड)?|பின்\s*கோடு|^\d{4,}$/i.test(text)) delete fields.pincode
  const pin = text.match(label) ?? text.match(plainPin)
  let body = text
  if (pin) {
    fields.pincode = pin[1].replace(/\s/g, '')
    body = clean(text.replace(pin[0], ' ')).replace(/\s+(?:hai|है)$/iu,'')
  }
  // A separate, complete save command after the final field is not
  // part of a street or landmark. Never drop a second number or a city.
  body=clean(body.replace(/[.।,;]\s*(?:(?:please |kindly )?(?:save|update|change)(?: (?:it|this|this address|the address|kar(?:o| do| dena| dijiye)))?|(?:इसे )?(?:बदल|सेव कर|दर्ज कर) (?:दो|दें|दीजिए)|(?:இதுக்கு |இதை )?மா(?:ற்ற|த்த)(?:ிடு|ு)ங்க(?:ள்)?|மாற்றவும்)$/iu,''))
  body=streetOnly(body.replace(/,(?:\s*,)+/g,','),city)
  if (body===null) return {cityConflict:true}
  // Accept a landmark first only at an explicit boundary before a numbered address.
  const first=body.match(landmarkStart)
  if(first?.index===0) {
    const parts=body.split(/[.,;।]\s+(?=(?:(?:flat|house|unit|plot|apartment|मकान|फ्लैट|வீடு)\s+(?:no\.? )?)?\d)/iu)
    if(parts.length===2) body=parts[1]+', '+parts[0]
  }
  const mark = body.match(landmarkStart) ?? body.match(landmarkEnd)
  if (mark) {
    const landmark=mark[1].split(/[.।]\s+(?=please |can you |(?:that|this)(?:'s| is) |कृपया |यह |இதுக்கு |இதை|இங்க)/iu)[0]
      .replace(/^இருக்கிற\s+/u,'').replace(/(?:தான்)?\s+அடையாளம்$/u,'')
    fields.landmark = clean(landmark)
      .replace(/^(?:near|opposite|next to|beside|behind|in front of)\s+/i,'')
      .replace(/^the\s+/i,'').replace(/\s+(?:है|हैं|இருக்கு(?:ம்)?|உள்ளது|hai)$/iu,'')
    body = streetOnly(clean(body.slice(0, mark.index)),city)
    if (body===null) return {cityConflict:true}
  }
  // A colon following an address label separates the instruction from its
  // value in all four languages. Preserve the label on unit and plot numbers.
  const colon=body.indexOf(':')
  if(colon>0 && !hasNumber(body.slice(0,colon)) &&
     /address|pata|पता|முகவரி/iu.test(body.slice(0,colon)) &&
     !/(?:flat|unit|house|plot|number|no\.?)\s*$/iu.test(body.slice(0,colon))) {
    body=clean(body.slice(colon+1))
  }
  // Cut conversational preambles at a sentence boundary before a numbered
  // unit. Keep street prefixes and abbreviations within the address itself.
  const unit = /(?:^|[.।:]\s*)(?=(?:flat|house|plot|unit|apartment|मकान|फ्लैट|फ़्लैट|வீட்டு|வீடு|பிளாட்)\s+[^,।]{0,18}\d)/iu
  const start=body.match(unit)
  if (start) body=body.slice(start.index+start[0].length)
  body=streetValue(body)
  // A short unit correction cannot replace a complete street. Only splice
  // a single matching leading unit. Ask again if the old unit is unclear.
  const unitOnly=body.match(/^(?:actually |sorry,? )?(?:(flat|unit|house|plot|apartment) (?:no\.? )?)?([a-z]?\d{1,4}[a-z]?)(?: instead)?$/i)
  if (unitOnly && fields.line1 && !pin && !mark) {
    const original=fields.line1.match(/^((flat|unit|house|plot|apartment) (?:no\.? )?)[a-z]?\d{1,4}[a-z]?(?=,| |$)/i)
    if (!original || original[2].toLowerCase()!==unitOnly[1]?.toLowerCase()) return {}
    body=original[1]+unitOnly[2]+fields.line1.slice(original[0].length)
  }
  if (hasNumber(body) && !/^\d{4,}$/.test(body)) fields.line1 = body
  else if (last.line1 && !last.landmark && !pin && !mark && body.length >= 2 &&
    !isAddress(body) && !affirmative(body.toLowerCase().split(/[\s,.!।?:]/u,1)[0])) fields.landmark = body
  return fields
}
