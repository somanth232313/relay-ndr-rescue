import {slotEcho} from './schedule.mjs'

// Match complete replies. Do not authorize a new instruction that merely starts with "yes".
const confirmation = [
  /^(?:y(?:es+|ep|eah)?|sure|ok(?:ay)?|correct|i confirm|confirm(?:ed)?|go ahead|do it|that'?s (?:right|correct)|right|sounds good|(?:this|that|it) works(?: for me)?|proceed|👍)$/,
  /^(?:ha+n?(?:ji)?|ji|bilkul|pakka|confirm hai|(?:bilkul )?sahi(?: hai)?|th(?:ee|i)k(?: hai)?|(?:confirm |pakka )?ka?r ?do|karo|kar (?:dijiye|dena)|kijiye)$/,
  /^(?:हाँ|हां|जी|बिल्कुल|बिलकुल|सही(?: है)?|ठीक(?: है)?|(?:(?:कन्फर्म|पक्का) )?कर (?:दो|दीजिए|दें)|कीजिए|पक्का)$/,
  /^(?:ஆம்|ஆமா(?:ம்|ங்க)?|சரி(?:ங்க| தான்)?|சரிதான்|சரியாக (?:இருக்கு|உள்ளது)|உறுதி(?: செய்கிறேன்)?|(?:உறுதி )?(?:செய்யுங்க(?:ள்)?|பண்ணுங்க(?:ள்)?)|செய்யவும்|உறுதிப்படுத்துகிறேன்)$/
]
export const affirmative = text => confirmation.some(pattern=>pattern.test(text))
// A repeated instruction can only approve a proposal of the same type.
// Corrections with new numbers, dates or qualifications must be parsed again.
const restatement = {
  reattempt:[
    /^(?:book (?:it|that slot)|do|(?:send|deliver) (?:it|then))$/,
    /^(?:usi (?:din|time) (?:bhejo|bhej do)|उसी (?:दिन|समय) भेज(?:ें| दीजिए)|அப்படியே (?:பண்ணுங்க|செய்யுங்கள்))$/u,
    /^(?:भेजिए|भेज (?:दें|दीजिए)|तय कर (?:दें|दीजिए)|வர(?:ச்)? சொல்லுங்க(?:ள்)?|அனுப்புங்க(?:ள்)?)$/u
  ],
  address_update:[
    /^(?:(?:save|use|update) (?:it|(?:this|that|the) (?:new |corrected )?address)|(?:this|that|the (?:address|second one)) is correct|(?:this is|that(?:'s| is)) (?:the |my )?(?:correct|right) address)$/,
    /^(?:(?:yehi|yahi|address) sahi hai|(?:yehi|yahi) hai|(?:isi|yahi) address (?:pe|par) bhej(?:na| do)|(?:(?:yehi |yahi |naya )?(?:address|pata) )?(?:update|save) kar(?: do|o| dijiye))$/,
    /^(?:(?:यही |अब )?पता सही है|(?:यही |यह )?सही पता है|बदल (?:दो|दें|दीजिए)|इसी पते पर भेज (?:दें|दीजिए)|(?:(?:इसे |पता )?(?:सेव|अपडेट) कर|(?:यही )?पता (?:दर्ज कर|बदल)) (?:दें|लीजिए|दीजिए))$/u,
    /^(?:(?:இதுதான் )?சரியான (?:முகவரி|அட்ரஸ்)|(?:முகவரி|அட்ரஸ்) சரி(?:தான்)?|இந்த முகவரிக்(?:கு|கே) (?:அனுப்புங்கள்|மாற்றுங்க(?:ள்)?)|மாற்றுங்க(?:ள்)?|மாற்றிவிடுங்கள்|(?:(?:இந்த |புதிய )?முகவரியை )?(?:சேமிங்க|சேமிச்சிடுங்க|சேமிக்கவும்))$/u
  ],
  prepaid:[
    /^(?:send|share)(?: me)? (?:it|(?:a |the )?(?:payment |upi )?link)$/,
    /^(?:(?:(?:payment )?link )?bhej(?:o| do)|(?:(?:पेमेंट |भुगतान का )?लिंक )?भेज (?:दो|दीजिए|दें)|(?:(?:பணம் (?:செலுத்த|கட்ட) )?லிங்க் )?அனுப்ப(?:ுங்க(?:ள்)?|வும்))$/u
  ],
  rto:[
    /^(?:(?:return|cancel) (?:it|the (?:parcel|order))(?: to (?:the )?sender)?|send it back|(?:i )?confirm (?:the )?(?:return|cancellation))$/,
    /^(?:(?:return|cancel)(?: confirm)? kar(?: do|o)|wapas bhej do)$/,
    /^(?:(?:इसे )?(?:लौटा|वापस (?:भेज|कर)) (?:दो|दीजिए|दें)|वापस भेजो|वापसी (?:पक्की )?कर (?:दें|दीजिए)|वापस भेजने की पुष्टि करत[ाी] हूँ)$/u,
    /^(?:திருப்பி அனுப்ப(?:ுங்க(?:ள்)?|வும்)?|ரிட்டர்ன் பண்ண(?:ிடு|ு)ங்க(?:ள்)?)$/u
  ]
}

export function agrees(words,pending,base) {
  if(words.length>80) return false
  const reply=words.replace(/^please | please$| thanks$| thank you$/g,'').trim()
    .replace(/^(?:जी (?:हाँ|हां)|(?:हाँ|हां) जी)(?= |$)/u,'हाँ')
    .replace(/^(?:haa?n ji|ji haa?n)(?= |$)/,'haan')
  const type=pending?.type
  if(affirmative(reply) || (type==='reattempt' && reply==='book it')) return true
  const parts=reply.split(' ')
  const clause=s=>affirmative(s)||restatement[type]?.some(pattern=>pattern.test(s))
  // Require an affirmative lead. One or two additional phrases may follow.
  for (let i=1;i<parts.length;i++) {
    if(!affirmative(parts.slice(0,i).join(' '))) continue
    const tail=parts.slice(i).join(' ').replace(/^please /,'')
    const echo=type==='reattempt' ? slotEcho(tail,pending,base) : undefined
    if(echo==='') return true
    const rest=echo??tail
    if(clause(rest) || (echo && /^की पुष्टि करत[ाी] हूँ$/u.test(rest))) return true
    const more=rest.split(' ')
    for(let j=1;j<more.length;j++) {
      if(clause(more.slice(0,j).join(' ')) && clause(more.slice(j).join(' ').replace(/^please /,''))) return true
    }
  }
  return false
}
