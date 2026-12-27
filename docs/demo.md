# Five-minute demonstration

[Open the five slides](relay-demo.pdf) for the customer flow, the live desk,
the evaluation and the four-week pilot decision. The screenshots show
synthetic cases recorded on the public site.

**If you have one minute**, open the [Vercel desk](https://relay-ndr-rescue-tau.vercel.app/)
in a fresh window. Say “A wrong slot can cost us the second attempt. Watch
what happens when a customer changes their mind.” Select **Try lost-response
demo**. Send **No, morning instead**, read the revised slot and send **Yes,
correct**. Select **Review booking → Check demo courier record**. Compare
both proposals, the customer's approval and the single courier record.
The public desk uses a simulated courier. The [five sandbox checks](live.md)
show what the organizer's TMS recorded separately.

<p>
  <img width="30%" alt="Customer corrects evening to morning and approves the new proposal" src="result-mobile.png">
  <img width="30%" alt="Booking review links each step to its message and checks the courier's slot" src="booking-review-mobile.png">
  <img width="30%" alt="Customer reviews a morning slot in Tamil" src="chat-ta-confirm.png">
</p>

1. **Problem, 30 seconds.** The desk reaches about 35% of customers.
   A late call can lose the order. The pilot's target is a first chat within
   30 minutes, with less than 24% RTO in the agreed cohort after four weeks.
2. **Correction, 90 seconds.** Run the one-minute flow above. Point out
   the missing receipt before confirmation. After the reply is lost,
   show two attempts and one record. In booking review click the revised
   proposal's message number to show the exact customer request.
3. **A real constraint, 60 seconds.** Start an address case with an invalid
   five-digit PIN. Fix the PIN, check the serviceability event and approve.
   Name the environment. Public training cases use local simulated receipts.
   For real integration use an authorized sandbox tenant and its shipment
   timeline. Never paste keys into a screen share.
4. **Desk control, 60 seconds.** Show **Needs attention**, then take over a waiting case. Send a customer
   message and demonstrate bot silence. Reply as ops. Send STOP from the
   customer window, show the blocked controls and explain suppression.
5. **Proof, 60 seconds.** Open a Tamil customer link, choose a date and
   time and read the confirmation before sending. Show the [replay
   report](evaluation.md), including the Sunday conflicts. Explain why
   the UI counts rescue opportunities and how delivery scans will measure lift.

If Vercel is unavailable, the [direct Worker URL](https://relay-ndr-rescue.luxeoatcake16.chatgpt.site/)
opens a separate demo session on the same backend. If connectivity drops,
run the local demo and offline tests. The
[desk](desk.png), [Tamil customer chat](chat-ta.png) and [mobile retry result](result-mobile.png)
captures are from synthetic sessions in local Chrome. Explain which
requests are simulated. Keep the required live link available.

## Walkthrough questions

**The ops head says a customer was booked for the wrong day. What now?**

“I’ll ask dispatch to hold this shipment and have the desk verify the slot
with the customer if contact is permitted. I’ll compare their last message,
the proposed date in IST, confirmation and command reference. I’ll use
**Check TMS record** to read the current slot. A mismatch moves the case
back to dispatch and removes rescue credit. If the TMS accepted an earlier
request, replaying under a fresh key
could double-book the courier. We’ll reconcile before a manual correction.
If this affects other shipments, I’ll pause the affected workflow, identify
other cases with the same pattern, give you an incident update and add the
failing exchange to regression tests before re-enabling it.”

**Why skip voice calls?** The phone number is sensitive, prior consent matters
and the desk specified one reminder. A working web channel, native scripts
and safe PIN validation are the higher-confidence pilot commitments.

**What would you measure in week one?** Time from NDR to first chat, positive
reply rate, unresolved queue age, opt-outs, invalid slots, language-specific
errors, human review burden, duplicate writes and next-attempt delivery scans.
Reconcile RTO denominators with the client and randomize within comparable
cohorts before drawing causal conclusions.

**How good is the agent on new conversations?** The pilot replay matched
300/300 at the Monday anchor. The latest independent set scored 52/64
on first sight. Eleven expected actions were missed. No incorrect writes
occurred on that set. Earlier sets did catch incorrect address fields.
The [first scores and reviewed results](evaluation.md#unfamiliar-conversations)
are separate. I’d have native speakers label fresh conversations and track
wrong writes separately from extra clarifications before expanding automation.

**What did the sandbox prove?** We read the courier timeline independently
and saw one new event on each of five shipments. A payment link left the
shipment awaiting payment. I would join courier scans to measure actual
delivery lift and run a privacy review before real customer rollout.

## Submission text · three lines

```text
Relay helps recover failed COD deliveries in English, Hinglish, Hindi and Tamil. Customers confirm a new slot, address, payment link or return. Staff can take over.
A local model clarifies requests. Node and Workers share one agent that retries with the same key and lets dispatch compare a booking with the courier record.
Next I would join delivery scans to a randomized pilot to measure extra deliveries and cost per extra delivery.
```
