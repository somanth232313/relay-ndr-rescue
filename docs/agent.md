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
| Abuse, price negotiation, unrelated requests | Close politely, decline concessions or return to delivery help, respectively. None authorizes a shipment write. |
| Clear delivery request | Collect day and slot in either order. Today through three days ahead in IST, excluding Sundays. Confirm an absolute date and one named slot. Revalidate the day at confirmation. |
| New address | Collect a numbered address, landmark and six-digit PIN. A failed format check never calls the TMS. A well-formed PIN must pass serviceability before a proposal. Preserve partial fields during corrections. |
| Cash unavailable or refusal | Offer online payment through the TMS or a return when requested. Require explicit confirmation before either change. Never collect payment credentials. |
| Ambiguous language | A local text model can narrow the next question. It cannot create a proposal or action. A customer can request a human. |
| Unsupported language under brand policy, disallowed action or failed serviceability lookup | Hand over to staff. No shipment change. |

## Why use a local model?

`classifier.mjs` builds a nearest-neighbor index from short, hand-authored
phrases at startup. It splits words into three-character sequences and weights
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

## Limits and checks

- Unknown initial language defaults to English. The agent recognizes Hindi
  and Tamil script and common Hinglish phrases. Mixed-language input,
  dialects and spelling variation can produce a clarification or a wrong
  language. Review translations with native speakers before rollout.
- A numbered address and a serviceable PIN do not verify a household.
  The customer must check the full proposed update. The shipment city stays
  fixed. Route city moves and unclear landmarks to an operator.
- The calendar follows pilot rules. It has no courier capacity, live route
  cutoffs or public holiday feed. Avoid offering a precise arrival time.
- A reminder, takeover, write retries and final suppression are controlled by
  `engine.mjs`. Test this together with the pure dialogue logic using
  `npm test`. For an isolated run use `node test/agent.test.mjs`.
- The supplied conversations informed the rules. Treat their replay as
  regression coverage. Evaluate live deployment on new wording separately
  before inferring production accuracy.
