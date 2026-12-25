# Dellivery · Five-day NDR pilot

**Decision for Ritu, head of last-mile operations.** Test whether a faster,
confirmed second attempt reduces returns without increasing double bookings
or unwanted contact. A booked slot alone cannot tell us whether a parcel arrived.

## What we heard

Today Fatima's 40 agents call down a spreadsheet. Only about 35% of customers
are reached, sometimes after the courier starts the return. About 18% of COD
first attempts fail. Each return costs the brand ₹150–200. The client separately
reports a 31% RTO baseline. Before launch, reconcile its denominator and time
window with the 18% figure. They describe different stages of the funnel.

The 2,000 supplied COD events contain 757 unreachable customers, 462 address
issues, 270 requests for later delivery, 266 refusals and 245 cash issues.
1,015 are already on attempt two. 613 lack a preferred language. A reason
code guides the opening, but the customer can correct it. A family member may
have placed an unfamiliar order. Confirm a return before sending it to the courier.

## In scope

- **Customer** — Start a short web chat within 30 minutes of a failed attempt.
  Respond in English, Hinglish, Hindi or Tamil. Check the slot against IST,
  today through day three, excluding Sundays. Verify house, landmark and a
  serviceable PIN. The TMS owns online payment. Never barter for acceptance.
- **Desk** — Send one reminder to silent customers, then hand them to a person.
  End abuse politely. Record STOP immediately, suppress further contact and
  propagate the opt-out. Let staff pause automation and inspect the exact
  confirmation, write attempts and result before responding.
- **Courier and TMS team** — Poll all open pages because webhooks drop.
  Stay under 30 requests/minute/key. Replay uncertain writes with the same
  idempotency key. A second courier run for the same confirmation is unacceptable.
- **Outside this pilot** — No real WhatsApp or voice outreach, collection of
  payment credentials, price/refund authority, district changes or autonomous
  reversal of a courier instruction. No external model receives customer data.

## Week one and four-week decision

Randomize eligible customers within brand, city and failure reason to the
desk workflow or Relay, preserving assignment across attempts. Start with
staff review and one brand. Review exceptions daily with Fatima and Karan.
Track unique AWBs through a consistent delivery/return window. Report
in-flight counts separately and compare mature cohorts with confidence intervals.

| Measure | Definition and target |
| --- | --- |
| Reach | First chat posted within 30 minutes / eligible failed attempts, aim 100%. Measure actual replies separately against phone reach. |
| RTO | Final returns / eligible mature pilot shipments, below 24% from 31% after baseline validation |
| Re-attempt success | Delivered on next attempt / completed re-attempts, above 70% |
| Resolution time | Median first failure to acknowledged TMS resolution, under two hours. Also report unresolved share and p95. |
| Economics | All channel, compute and desk costs / incremental delivered shipments versus control. Escalate above ₹10 or if lift is unclear. |

The desk's rescue percentage is an early operational proxy. Join delivery
scans before claiming savings. Pause writes on duplicate dispatch, wrong
confirmed slot, PII exposure or messaging after STOP. Hold affected shipments,
preserve the timeline, reconcile with dispatch and require a regression case
before restarting. Review language-specific error rates, PIN rejection and
queue age before adding a second brand.
