# Five-minute demonstration

**If you have one minute**, open the [live desk](https://relay-ndr-rescue.luxeoatcake16.chatgpt.site/)
in a fresh window. Say “A wrong slot can cost us the second attempt. Watch
what happens when a customer changes their mind.” Correct the first proposal,
show the new date and slot, then confirm. Point to the timeline. Explain
that the desk simulates the courier and show the [five sandbox checks](live.md)
for independent evidence of what the TMS recorded.

1. **Problem, 30 seconds.** The desk reaches about 35% of customers.
   A late call can lose the order. The pilot's target is a first chat within
   30 minutes, with less than 24% RTO in the agreed cohort after four weeks.
2. **Correction, 90 seconds.** Start with the pending evening delivery.
   Type “No, morning instead”. Read back the exact date. Show that no write
   happened before “Yes, correct”. Then show the receipt and updated metrics.
3. **A real constraint, 60 seconds.** Start an address case with an invalid
   five-digit PIN. Fix the PIN, check the serviceability event and approve.
   Name the environment. Public training cases use local simulated receipts.
   For real integration use an authorized sandbox tenant and its shipment
   timeline. Never paste keys into a screen share.
4. **Desk control, 60 seconds.** Show **Needs attention**, then take over a waiting case. Send a customer
   message and demonstrate bot silence. Reply as ops. Send STOP from the
   customer window, show the blocked controls and explain suppression.
5. **Proof, 60 seconds.** Choose **Try lost-response demo**.
   Check the date and send **Yes, correct**. Point to the two transport
   attempts and one new local courier record in shipment details. Show the
   replay report, including Sunday's conflicting labels. Explain why the
   UI counts rescue opportunities and how delivery scans will measure lift.

If connectivity drops, run the local demo and offline tests. The
[desk](desk.png), [Tamil customer chat](chat-ta.png) and [mobile retry result](result-mobile.png)
captures are from synthetic sessions on the live site. Explain which
requests are simulated. Keep the required live link available.

## Walkthrough questions

**The ops head says a customer was booked for the wrong day. What now?**

“I’ll ask dispatch to hold this shipment and have the desk verify the slot
with the customer if contact is permitted. I’ll compare their last message,
the proposed date in IST, confirmation, command reference and courier
timeline. If the TMS accepted an earlier request, replaying under a fresh key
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
300/300 at the Monday anchor. On the two most recent unfamiliar sets the
first scores were 31/48 and 21/32. One address in the former contained
extra words. All five reviewed sets now pass. I would sample new
conversations with native speakers and check wrong
writes separately from extra clarifications before expanding automation.

**What did the sandbox prove?** We read the courier timeline independently
and saw one new event on each of five shipments. A payment link left the
shipment awaiting payment. I would join courier scans to measure actual
delivery lift and run a privacy review before real customer rollout.

## Submission text · three lines

```text
Relay helps recover failed COD deliveries in English, Hinglish, Hindi and Tamil, with confirmed changes and human takeover.
A local model clarifies requests. Node and Cloudflare Workers share one agent that saves each confirmed TMS action and retries with the same key.
Next I would join courier scans to a randomized pilot to measure extra deliveries and cost per extra delivery.
```
