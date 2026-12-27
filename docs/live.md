# Live verification · December 26–27, 2026 IST

[Open Relay](https://relay-ndr-rescue.luxeoatcake16.chatgpt.site/) in a fresh browser.
No login is needed. The visible desk runs isolated synthetic scenarios. The
two evaluation endpoints call the organizer's sandbox with a supplied key.

## Independent courier read-back

On December 26 a disposable organizer tenant provided 50 open NDRs on the first page.
We chose five different shipments, called the **public** evaluation hooks
and read each shipment directly from the TMS before and after the conversation.
The four proposed changes added zero timeline entries before confirmation.
STOP took effect on receipt. A second read showed one new event per shipment.

| Customer request | Event added by the organizer | Shipment field checked |
| --- | --- | --- |
| Hindi delivery two days later in the evening | REATTEMPT_SCHEDULED | next_attempt included 2026-12-28 and evening |
| English corrected address | ADDRESS_UPDATED | line1, landmark and serviceable PIN matched the proposal |
| Tamil online payment link | PAYMENT_LINK_SENT | payment_mode became PREPAID_PENDING |
| Hinglish refusal | RTO_CONFIRMED | status became RTO_CONFIRMED |
| STOP | CUSTOMER_OPTED_OUT | opted_out became true |

The original payment assertion expected a completed switch. An independent
read showed why it failed. The TMS sends a link and waits for payment.
An address correction and an opt-out also left shipment status at NDR.
Check the changed fields and timeline before drawing conclusions from status.
No customer payments or deliveries were observed. No raw TMS payloads,
shipment identifiers or tokens are published.

These checks cover five synthetic changes on one tenant. They establish
interoperability on those paths. The organizer endpoint had earlier returned
HTTP 500 during tenant creation and one direct verification request needed
a retry. The controlled lost-response test uses a local simulator. We did
not induce response loss on the hosted TMS.

On December 27 we used read-only shipment requests with the stricter
receipt checks at b28e053. All five AWBs and event types matched. Each
timeline still had one additional event. The re-attempt still showed
December 28 evening and the payment link remained pending. The five
external writes came from the December 26 deployment. Later changes to
the write path were tested with local HTTP and Worker simulations.

## Reproduce

Use a disposable, authorized tenant. The [integration notes](tms.md) include
a one-command test against a local instance. For the hosted check, send JSON
to the [documented hooks](../README.md#real-sandbox-and-evaluation-api).
Keep the bearer key server-side. Use only synthetic records.

1. On the organizer host, read `GET /v1/ndr?status=open&page=1&per_page=50`.
   Choose a fresh AWB for each scenario. Record the initial timeline length
   from `GET /v1/shipments/{awb}`. Both reads require the tenant bearer.
2. Start the chat and send one request. Examples include “कल शाम” on a
   non-Saturday, “ஆன்லைனில் பணம் செலுத்தலாமா?” and “Wapas bhejo”.
   For an address use a fictional house, street and landmark and a PIN
   served in the shipment city. Check the recap and read the shipment again.
3. Confirm the exact proposal separately in the same language. For STOP,
   send only the command. Read the shipment again. Look for the event
   and field in the table. If the result is uncertain, reconcile the
   timeline before taking any further action.

## Browser and recovery

The [Vercel deployment](https://relay-ndr-rescue-tau.vercel.app/) was checked separately
on December 27 with `node scripts/browser.mjs --vercel`. A fresh Chrome
profile completed the correction, retry, record comparison, Tamil chat,
takeover and STOP flows. A separate customer session using only its bearer
link updated the original desk. Two anonymous demo sessions remained
isolated. Both evaluator paths returned the expected JSON validation errors.
The Vercel check made no additional organizer writes.

Run `node scripts/browser.mjs --live` for a fresh Chrome profile against
the public demo. It covers filtering, mobile widths, stale confirmations,
corrected slots, a simulated courier check, operator takeover, Tamil date
choices, release, customer navigation and STOP surviving a reload.
It needs network access and local
fonts. It never calls the sandbox or submits the project. Omit `--live`
for the local version with injected opt-out failure and shipment history.

Local Chrome examples on synthetic data — [Desktop](desk.png) · [Retry on mobile](result-mobile.png) · [Booking comparison](booking-review-mobile.png) · [Tamil chat](chat-ta.png)
