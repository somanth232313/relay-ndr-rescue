// Convert to IST civil dates once. Slot dates carry no time zone or server-local DST.
const day = 86_400_000
export const today = now => new Date(+new Date(now) + 330 * 60_000).toISOString().slice(0, 10)
const addDays = (date, n) => new Date(Date.parse(date) + n * day).toISOString().slice(0, 10)
const weekday = date => new Date(date).getUTCDay()
export const validDate = (date, base) => date >= base && date <= addDays(base, 3) &&
  Number.isFinite(Date.parse(date)) && addDays(date, 0) === date && weekday(date) !== 0
export const eligibleDates = base => [0,1,2,3].map(n=>addDays(base,n)).filter(d=>validDate(d,base))
export const dateChoices = (base, copy) => copy.invalidDate + '\n' + eligibleDates(base).join(' · ')
const pad = n => String(n).padStart(2, '0')
const weekdayNames = [
  /\b(?:sun(?:day)?|ravivar)\b|रविवार|इतवार|ஞாயிறு|ஞாயிற்று/,
  /\b(?:mon(?:day)?|somvar)\b|सोमवार|திங்கள்/,
  /\b(?:tue(?:sday)?|mangalvar)\b|मंगलवार|செவ்வாய்/,
  /\b(?:wed(?:nesday)?|budhvar)\b|बुधवार|புதன்/,
  /\b(?:thu(?:rsday)?|guruvar)\b|गुरुवार|बृहस्पतिवार|வியாழ/,
  /\b(?:fri(?:day)?|shukravar)\b|शुक्रवार|வெள்ளி/,
  /\b(?:sat(?:urday)?|shanivar)\b|शनिवार|சனி/
]

const monthNames = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ')
const regionalMonths = [
  /जनवरी|ஜனவரி/,/फरवरी|फ़रवरी|பிப்ரவரி/,/मार्च|மார்ச்/,/अप्रैल|ஏப்ரல்/,
  /मई|மே/,/जून|ஜூன்/,/जुलाई|ஜூலை/,/अगस्त|ஆகஸ்ட்/,
  /सितंबर|सितम्बर|செப்டம்பர்/,/अक्टूबर|அக்டूबर|அக்டோபர்/,/नवंबर|नवम्बर|நவம்பர்/,/दिसंबर|दिसम्बर|டிசம்பர்/
].map(pattern => new RegExp(String.raw`(?:^|\s)(?:(\d\d?)\s+)?(?:${pattern.source})(?:\s+(\d\d?)(?!\d))?(?:\s+(\d{4}))?(?![\p{L}\p{M}\d])`,'gu'))

export function requestedDate(s, base) {
  // Each reference must resolve to the same civil day. Never prefer one
  // arbitrary match from a sentence like "Thursday, tomorrow morning".
  if (/\b(?:(?:next|last) (?:week|month)|yesterday)\b|अगले हफ्ते|அடுத்த வாரம்/.test(s)) return 'invalid'
  const dates = new Set()
  function calendar(d, m, year) {
    const month = pad(m)
    const rollover = month === '01' && base.slice(5,7) === '12'
    dates.add([year ?? Number(base.slice(0,4)) + Number(rollover), month, pad(d)].join('-'))
  }
  const named = /\b(?:(\d\d?)(?:st|nd|rd|th)?\s+)?(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b(?:\s+(\d\d?)(?:st|nd|rd|th)?)?(?:,?\s+(\d{4}))?\b/g
  for (const [,before,month,after,year] of s.matchAll(named)) {
    if (before && after) return 'invalid'
    if (before || after) calendar(before ?? after, monthNames.indexOf(month.slice(0,3))+1, year)
  }
  for (const [index,ref] of regionalMonths.entries()) {
    for (const [,before,after,year] of s.matchAll(ref)) {
      if(before && after) return 'invalid'
      if(before||after) calendar(before??after,index+1,year)
    }
  }
  const numeric = /\b(?:(\d{4})-(\d\d?)-(\d\d?)|(\d\d?)[/-](\d\d?)(?:[/-](\d{2,4}))?)\b/g
  for (const [,year,month,d,localDay,localMonth,localYear] of s.matchAll(numeric)) {
    if (localYear && localYear.length !== 4) return 'invalid'
    calendar(d ?? localDay, month ?? localMonth, year ?? localYear)
  }
  // A day of month needs a date marker and exactly one possible date in the
  // four-day window. Bare numbers, order IDs and "2nd Cross" are not dates.
  const dayOnly=/(?<![\p{L}\p{M}\d/-])(\d{1,2})(?:(?:st|nd|rd|th)(?=\s*(?:$|[.,?!]|morning\b|afternoon\b|evening\b|please\b))|\s*(?:तारी[खख़]|तारीख़|तारीक|को|ko|ta+ree?kh?|ta+ri+kh?|(?:ஆம்|ம்)?\s*தேதி)(?![\p{L}\p{M}\d]))/gu
  for (const [,num] of s.replace(named,' ').replace(numeric,' ').matchAll(dayOnly)) {
    const choice=[0,1,2,3].map(n=>addDays(base,n)).find(d=>d.endsWith('-'+pad(num)))
    dates.add(choice ?? 'invalid')
  }
  for (const offset of s.matchAll(/\b(?:in|after)\s+(\d+|one|two|three)\s+days?\b|(\d+)\s*(?:din|दिन|நாட்கள்)/g)) {
    const num = offset[1] ?? offset[2]
    const n = ({one: 1, two: 2, three: 3})[num] ?? Number(num)
    dates.add(n <= 3 ? addDays(base, n) : 'invalid')
  }
  // Consume compound phrases first so their embedded "tomorrow" is not counted twice.
  const compound = /\b(?:day after (?:tomo+r+o+w?|tmr+w?)|parso+n?|parsu|naa?lai maru?naa?l)\b|परसों?|நாளை\s*மறுநாள்|நாளைமறுதினம்/g
  const remaining = s.replace(compound,' ')
  if (remaining !== s) dates.add(addDays(base, 2))
  if (/\b(?:tomo+r+o+w?|tmr+w?|tomrw|tomo|kall?|naa?la+i(?:k+u)?)\b|कल|நாளை|நாளைக்கி/.test(remaining)) dates.add(addDays(base, 1))
  if (/\b(?:today|tonight|this (?:morning|afternoon|evening)|aaj|indru)\b|आज|இன்று|இன்னைக்கு|இன்றைக்கு/.test(s)) dates.add(base)
  for (const [index,re] of weekdayNames.entries()) {
    if (!re.test(s)) continue
    if (/\b(?:next|last)\b/.test(s)) return 'invalid'
    dates.add(addDays(base, (index - weekday(base) + 7) % 7))
  }
  return dates.size > 1 ? 'ambiguous' : dates.values().next().value
}

const slotNames = [
  [/\b(?:morning|morn|mrng|suba+h?|subeh|subh|saver[ae]|kaa?lai)\b|सुबह|सवेरे|காலை/, 'morning'],
  [/\b(?:afternoon|aftrnoon|noon|dopahar|dop?e?har|dopeher|dophar|madhi?yam)\b|दोपहर|दुपहर|மதிய(?:ம்)?|பிற்பகல்/, 'afternoon'],
  [/\b(?:evening|eve|evng|evn?ing|sha+m|sandhya|maa?lai)\b|शाम|सायं|மாலை|சாயங்கால(?:ம்)?/, 'evening']
]
export function requestedSlot(s) {
  const slots = slotNames.filter(([re]) => re.test(s))
  return slots.length > 1 ? 'ambiguous' : slots[0]?.[1]
}

// Only consume a repeated day and slot if both still match in India.
// Leftover words have to form complete approved phrases for the same action.
export function slotEcho(text,pending,base) {
  const reference = text.replace(/^(?:go ahead with|(?:book|schedule)(?: it)?(?: for)?|confirm|for|on) /,'')
  const compound=reference.match(/^(?:day after (?:tomorrow|tmrw)|நாளை மறுநாள்|naalai marunaal) /u)
  const date=compound?.[0].trim()??reference.split(' ',1)[0]
  const exact=re=>date.match(re)?.[0]===date
  const dated=compound || weekdayNames.some(exact) ||
      /^(?:திங்கள்|செவ்வாய்|புதன்|வியாழ|வெள்ளி|சனி)க்கிழமை$/u.test(date) ||
      /^(?:\d{4}-\d\d?-\d\d?|today|tomorrow|tmrw|aaj|kal|parso+n?|आज|कल|परसों|இன்று|இன்னைக்கு|நாளை|நாளைக்கு)$/u.test(date)
  if (dated && requestedDate(date,base)!==pending.date) return
  const rest=(dated?reference.slice(date.length):reference).trim().replace(/^(?:की |को |in the )/u,'').split(' ')
  const slot=rest.shift()?.replace(/(?:யே|யில்|க்கு)$/u,'')
  if (!slotNames.some(([re,k])=>k===pending.slot && slot && slot.match(re)?.[0]===slot)) return
  return rest.join(' ').replace(/^(?:is|ही|hi|के लिए)(?: |$)/,'')
}
