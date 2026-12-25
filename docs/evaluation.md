# Reproducing the evaluation

## Pilot pack v1.1

Run `npm run eval -- /path/to/sample_conversations.jsonl`. The runner passes
the reason, brand, city and language into the engine, plays each customer turn
in order, advances timers for silence, then reads the gold outcome. All 300
rows are included. The mock accepts any correctly formed PIN. Separate
transport tests cover unavailable PINs and broken serviceability responses.

At **2026-12-21 08:30 IST**, a Monday, all 300 actions matched. A baseline
that maps the failure reason to its most direct remedy and detects silence
matched **230/300** actions. The comparison doesn't isolate the contribution
of the statistical fallback. It measures the complete dialogue policy against
a workflow that ignores reply content. The pilot examples informed the
policy and contain repeated patterns. These scores do not estimate hidden
test accuracy, delivery success, or translation fluency.

| Gold category | Strict matches / rows |
| --- | ---: |
| Re-attempt with exact date and slot | 97 / 97 |
| Address with street, landmark, PIN and invalid-PIN checks | 55 / 55 |
| Prepaid | 31 / 31 |
| Return | 26 / 26 |
| No reply, single reminder then desk | 21 / 21 |
| Polite close | 20 / 20 |
| Redirect | 18 / 18 |
| Decline a concession | 17 / 17 |
| STOP with one acknowledgement and further silence | 15 / 15 |

English 94/94, Hinglish 88/88, Hindi 69/69 and Tamil 49/49. The stricter
checks include command count and the pending proposal before each write
other than opt-out. Non-write labels check the engine branch and state, not
a human evaluation of every response. No external model or real TMS was used.

### Deliberate calendar stress

Run `ANCHOR=2026-12-25 npm run eval -- /path/to/sample_conversations.jsonl`.
This exits nonzero and reports **250/300**. Fifty two-day offsets map to
Sunday. The runner keeps those labels in the denominator. The agent asks for
a valid alternative without silently moving a delivery or writing the
ineligible slot. The sample format supplies relative days but no anchor date.

### Modeled cost

A rescue proxy is a correctly recorded re-attempt, address correction or
prepaid conversion. A return, silence, STOP or polite close earns no credit.
Using **illustrative inputs** of ₹100 allocated compute, ₹0.50 per outbound
message and ₹10 per handoff, 820 outbound messages and 21 handoffs cost
₹720 for 183 proxies, **₹3.93 per proxy**. Set `FIXED_INR`, `MESSAGE_INR`
and `REVIEW_INR` to change assumptions. No invoice, avoided RTO or paid
delivery is implied. To meet ₹10 per incremental delivery this scenario
would need at least 72 incremental deliveries, measured with a control group.

## Ingestion and resilience

`npm run pilot -- /path/to/ndr_events.jsonl` runs two passes over the feed
through the TMS pagination and throttling code against a controlled transport.
The disk database lives in a fresh temporary directory. The script verifies
one opening per unique NDR, reports virtual quota time separately from real
CPU and disk elapsed time, and samples 60 inbox reads. No external traffic.

`node --test --test-isolation=none test/*.test.mjs` shows individual test
results. The local listener test skips if loopback binding is denied. A mock
response loss is distinct from proving that a real sandbox retains its
idempotency key. Verify the latter with the organizer before rollout.
