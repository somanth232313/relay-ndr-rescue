# How the delivery agent makes a decision

## Follow a correction

On Monday, December 21, 2026 in India, a customer says “Kal shaam”. The agent
switches to Hinglish and proposes December 22 in the evening. “No, morning
instead” changes only the slot and asks again. No booking exists yet.
“Haan sahi hai” returns a structured re-attempt command. The engine persists
that command and calls the TMS. Only a successful acknowledgement releases
the booking message. A later attempt to book the same NDR does not follow
this path from a resolved conversation.

## Decision boundaries

| Signal | Behavior |
| --- | --- |
| STOP or equivalent | Suppress the contact, issue the opt-out even during takeover, acknowledge once. This takes precedence over every brand rule. |
| Callback or wrong recipient | Send to staff. A time attached to a call is not a delivery slot. A missed call can explain an earlier failure. |
| Abuse, price negotiation, unrelated requests | Close politely, decline concessions or return to delivery help, respectively. None authorizes a shipment write. |
| Clear delivery request | Collect day and slot in either order. Today through three days ahead in IST, excluding Sundays. A correction can replace an explicitly rejected option. Otherwise multiple day references must agree. Ask again on conflicts, unresolved negation or exact times. Confirm an absolute date and one named slot. Revalidate the day at confirmation. |
| New address | Collect a numbered address, landmark and six-digit PIN. Reject malformed or competing PINs before serviceability. An acknowledgement cannot fill a missing landmark. Clear a disputed draft and ask for details again. |
| Payment safety | Ask customers to keep labeled OTPs, passwords, CVVs and payment PINs private. These bypass postal PIN lookup. Refer reports of completed payment to the desk. |
| Cash unavailable or refusal | Offer online payment through the TMS or a return when requested. Require explicit confirmation before either change. Never collect payment credentials. |
| Ambiguous language | A local text model can narrow the next question. It cannot create a proposal or action. A customer can request a human. |
| Unsupported language under brand policy, disallowed action or failed serviceability lookup | Hand over to staff. No shipment change. |

## Confirmation boundary

A positive lead can be followed by a short acknowledgement or an instruction
for the proposed action. Repeating a delivery day and slot must agree with
the draft when interpreted at the time of confirmation. A changed day or slot
requires a new proposal. An address may end with a separately supplied pilot
city. The parser removes a matching city and common conversational prefixes
before showing the recap. A wrongly parsed field can still survive if the
customer approves the recap. A conflicting city recognized in a separate
field requires staff review. A clear correction to a rejected postal PIN can
keep the other fields. Check serviceability again before presenting the recap.

The customer chat offers dates and slot labels in the conversation language.
Tapping a suggestion edits a draft. The customer still sends it and checks
the recap. A change in another tab invalidates an unsent approval. The
customer can read the new messages first. STOP works even from an old tab.

## Why use a local model?

`classifier.mjs` builds a nearest-neighbor index from short, hand-authored
phrases at startup. It skips common English function words, splits the remaining words into
three-character sequences and weights
each by rarity across the index. A proposed intent must have cosine similarity
of at least 0.54 and exceed the runner-up by 0.14. These are heuristic
thresholds, not calibrated probabilities. Try “my location has changed”. A
clarifying address question should appear, and replying “yes” alone must
leave the shipment untouched.

`agent.mjs` handles immediate safety rules, language changes, field extraction
and confirmation. The statistical fallback runs only when these paths cannot
classify a request. The service uses local processing and fixed translations
in `languages.mjs`. There is no hosted model, external prompt, chat training
pipeline or generated payment link. Address confirmation occurs in the
customer's own conversation. Authorized staff can read the transcript.

## Reproduce a calendar conflict

Set the clock to Friday, December 25, 2026 in India. “परसों शाम” requests
Sunday evening. The reply lists December 25, 26 and 28 as valid choices.
“हाँ” cannot authorize an alternative. From the rejected turn, “सोमवार”
proposes Monday, December 28 in the evening. The customer must still confirm
the new date. Run this scenario and the other targeted corrections with
`node --test --test-isolation=none test/dialogue-regressions.test.mjs`.

## Limits and checks

- Unknown initial language defaults to English. The agent recognizes Hindi
  and Tamil script and common Hinglish phrases. Mixed-language input,
  dialects and spelling variation can produce a clarification or a wrong
  language. Review translations with native speakers before rollout.
- A numbered address and a serviceable PIN do not verify a household.
  The customer must check the full proposed update. The shipment city stays
  fixed. Route city moves and unclear landmarks to an operator.
- The payment guard depends on recognizable labels. A bare six-digit number
  may be a postal PIN or a secret. Never enter payment credentials in chat.
- The calendar follows pilot rules. It has no courier capacity, live route
  cutoffs or public holiday feed. Avoid offering a precise arrival time.
- A reminder, takeover, write retries and final suppression are controlled by
  `engine.mjs`. Test this together with the pure dialogue logic using
  `npm test`. For an isolated run use `node test/agent.test.mjs`.
- The supplied conversations informed the rules. Treat their replay as
  regression coverage. Evaluate live deployment on new wording separately
  before inferring production accuracy.
