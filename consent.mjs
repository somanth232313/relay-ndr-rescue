import {slotEcho} from './schedule.mjs'

// Whole phrases only. The statistical model has no role in approving a write.
const confirmation = [
  /^(?:y(?:es+|ep|up|eah)?|sure|ok(?:ay)?|correct|i (?:agree|confirm)|confirm(?:ed)?|go ahead(?: with (?:that|it))?|do it|(?:that|it)(?:'?s| is) (?:right|correct|fine)|right|sounds good|(?:this|that|it) works(?: for me)?|proceed|👍)$/,
  /^(?:ha+n?(?:ji)?|ji|bilkul|pakka|confirm hai|(?:bilkul )?sahi(?: hai)?|th(?:ee|i)k(?: hai)?|(?:confirm |pakka )?ka?r ?do|karo|kar (?:dijiye|dena)|kijiye)$/,
  /^(?:हाँ|हां|जी|बिल्कुल|बिलकुल|(?:अब )?(?:बिल्कुल )?सही(?: है)?|(?:यही |वही )?ठीक(?: है)?|(?:(?:कन्फर्म|पक्का) )?कर (?:दो|दीजिए|दें)|कीजिए|पक्का|पुष्टि करत[ाी] हूँ)$/u,
  /^(?:ஆம்|ஆமா(?:ம்|ங்க)?|சரி(?:ங்க| தான்)?|சரிதான்|இதுதான்|சரியாக (?:இருக்கு|உள்ளது)|ஓகே|(?:அதையே )?உறுதி(?: செய்கிறேன்| செய்யுங்கள்)?|(?:உறுதி )?(?:செய்யுங்க(?:ள்)?|பண்ணுங்க(?:ள்)?)|செய்யவும்|உறுதிப்படுத்துகிறேன்)$/u
]
export const affirmative = text => confirmation.some(pattern=>pattern.test(text))

// Each action has a small grammar of things a customer may repeat after
// saying yes. Neither a command on its own nor another action qualifies.
const restatement = {
  reattempt:[
    /^(?:book (?:it|(?:this|that|the) slot)|do|(?:send|deliver) (?:it|then)|(?:this|that|the) (?:delivery )?(?:time|slot) (?:works|is (?:fine|good|correct)))$/,
    /^(?:(?:usi|isi) (?:din|time)(?: pe| par)? bhej(?:o|na| do| dena)|(?:(?:ye |y[ae]hi )?slot )?book kar(?:o| do| dena))$/,
    /^(?:(?:(?:उसी|इसी) (?:दिन|समय) )?भेज(?:ें|िए|ना| दें| देना| दीजिए)|(?:तय|पक्की|पक्का) कर (?:दें|दीजिए))$/u,
    /^(?:(?:அப்படியே|பதிவு) (?:பண்ணுங்க(?:ள்)?|செய்யுங்கள்)|வர(?:ச்)? சொல்லுங்க(?:ள்)?|(?:கொண்டு|கண்டிப்பா) (?:வாங்க|வாருங்கள்)|(?:அதே நேரத்தில் )?அனுப்ப(?:ுங்க(?:ள்)?|வும்)|(?:அந்த|இந்த) நேரம் சரி(?:தான்)?)$/u
  ],
  address_update:[
    /^(?:save|use|update|change) (?:it|(?:this|that) one|(?:this|that|the|my) (?:new |corrected )?address)$/,
    /^(?:(?:this|that|the (?:address|second one)) is correct|(?:this is|that(?:'s| is)) (?:the |my )?(?:correct|right) address)$/,
    /^(?:(?:yehi|yahi|address|pata) sahi hai|(?:yehi|yahi) hai|(?:isi|yahi) address (?:pe|par) bhej(?:o|iye|na| do| dena))$/,
    /^(?:(?:yehi |yahi |naya )?(?:address|pata) )?(?:(?:update|save|change) kar(?: do|o| dijiye| dena)|daal (?:do|dena))$/,
    /^(?:(?:यही |अब )?पता सही है|(?:यही |यह )(?:सही )?पता है|सही पता है|बदल (?:दो|दें|दीजिए)|इसी (?:पते )?पर भेज(?:ें|िए| दें| दीजिए))$/u,
    /^(?:(?:इसे |(?:नया |यही )?पता )?(?:सेव|अपडेट) कर|(?:यही )?पता (?:दर्ज कर|बदल)) (?:दो|दें|लें|लीजिए|दीजिए)$/u,
    /^(?:(?:இதுதான் )?சரியான (?:முகவரி|அட்ரஸ்)|(?:இந்த|இதே) (?:முகவரி|அட்ரஸ்)தான்|(?:முகவரி|அட்ரஸ்|விவரங்கள்) சரி(?:தான்)?|இந்த முகவரிக்(?:கு|கே) (?:அனுப்புங்க(?:ள்)?|மாற்றுங்க(?:ள்)?))$/u,
    /^(?:(?:இந்த |புதிய )?முகவரியை )?(?:மாற்றுங்க(?:ள்)?|மாத்தி?டுங்க(?:ள்)?|மாற்றிவிடுங்கள்|சேமிங்க|சேமிச்சிடுங்க|சேமிக்கவும்)$/u
  ],
  prepaid:[
    /^(?:send|share|request)(?: me)? (?:it|(?:a |the )?(?:payment |upi )?link)$/,
    /^(?:(?:payment |upi )?link )?(?:bhej(?:o| do| dena| dijiye)|send kar(?:o| do| dena))$/,
    /^(?:(?:पेमेंट |भुगतान का |यूपीआई )?लिंक )?भेज(?:ो|िए| दो| दीजिए| दें)$/u,
    /^(?:(?:பணம் (?:செலுத்த|கட்ட) )?(?:லிங்க்|லிங்கை|இணைப்பு|இணைப்பை) )?அனுப்ப(?:ி?டுங்க(?:ள்)?|ுங்க(?:ள்)?|வும்)$/u
  ],
  rto:[
    /^(?:return|cancel) (?:it|(?:my|this|the) (?:parcel|package|order))(?: to (?:the )?(?:sender|seller))?$/,
    /^(?:send it back(?: to (?:the )?(?:sender|seller))?|(?:i )?confirm (?:the )?(?:return|cancellation))$/,
    /^(?:(?:order |parcel )?(?:return|cancel)(?:(?: confirm)? kar(?: do|o| dena|na hai)| confirm hai)|wapas (?:bhej(?:o|iye)|(?:bhej|kar) (?:do|dena|dijiye)))$/,
    /^(?:(?:इसे |सामान |पार्सल |ऑर्डर )?(?:लौटा|वापस (?:भेज|कर)|रद्द कर) (?:दो|दीजिए|दें)|वापस भेजो|वापसी (?:पक्की )?कर (?:दें|दीजिए)|वापस भेजने की पुष्टि करत[ाी] हूँ)$/u,
    /^(?:பார்சலை |ஆர்டரை )?(?:திருப்பி அனுப்ப(?:ுங்க(?:ள்)?|வும்|ுவதை உறுதி செய்கிறேன்)?|(?:ரிட்டர்ன்|ரத்து) (?:பண்ண(?:ிடு|ு)ங்க(?:ள்)?|செய்யுங்க(?:ள்)?))$/u
  ]
}

// These predicates require the matching slot and, when repeated, the same date.
const afterSlot=/^(?:fine|good|perfect|works(?: for me)?|final(?: hai)?|bhej(?:na| do|o| dena)|की पुष्टि करत[ाी] हूँ|पहुँचा (?:देना|दीजिए)|கொண்டு (?:வாங்க|வாருங்கள்))$/u
const politeLead=/^(?:please|pls|plz|kindly|कृपया|தயவு செய்து) /u
const politeEnd=/ (?:please|pls|plz|thanks|thank you|shukriya|dhanyavad|धन्यवाद|शुक्रिया|நன்றி)$/u

export function agrees(words,pending,base) {
  if (!words || words.length>100 || /[?❓❔]/u.test(words)) return false
  const reply=words.replace(politeLead,'').replace(politeEnd,'')
    .replace(/\bgo ahead and (?=return|cancel|send|update|save|book|schedule|use)/g,'go ahead ')
    .replace(/^(?:जी (?:हाँ|हां|बिल्कुल|बिलकुल)|(?:हाँ|हां) जी)(?= |$)/u,'हाँ')
    .replace(/^(?:ha+n ji|ji ha+n)(?= |$)/,'haan')
    .replace(/\bkardo\b/g,'kar do').replace(/दीजिये/gu,'दीजिए')
    .replace(/👍[\u{1F3FB}-\u{1F3FF}\uFE0F]/gu,'👍')
  const type=pending?.type
  if(affirmative(reply) || (type==='reattempt' && reply==='book it')) return true
  const parts=reply.split(' ')
  const clause=s=>affirmative(s)||restatement[type]?.some(pattern=>pattern.test(s))
  // Consume the whole answer. An unmatched word, new number, condition or
  // disputed detail returns control to the ordinary correction path.
  for (let i=1;i<parts.length;i++) {
    if(!affirmative(parts.slice(0,i).join(' '))) continue
    const tail=parts.slice(i).join(' ').replace(politeLead,'')
    const echo=type==='reattempt' ? slotEcho(tail,pending,base) : undefined
    if(echo==='' || (echo && afterSlot.test(echo))) return true
    const rest=echo??tail
    if(clause(rest)) return true
    const more=rest.split(' ')
    for(let j=1;j<more.length;j++) {
      if(clause(more.slice(0,j).join(' ')) && clause(more.slice(j).join(' ').replace(politeLead,''))) return true
    }
  }
  return false
}
