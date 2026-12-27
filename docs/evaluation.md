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
payment link request. A return, silence, STOP or polite close earns no credit.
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
results. Loopback tests skip if binding is denied. A mock
response loss is distinct from proving that a real sandbox retains its
idempotency key. Verify the latter with the organizer before rollout.

## What the supplied examples miss

`node scripts/calendar.mjs /path/to/sample_conversations.jsonl` runs all
300 dialogues at each of seven IST anchors, December 21–27. It counts literal
mismatches even when a requested Sunday is forbidden. It fails on any other
discrepancy, or if a forbidden request gets a proposal, a write or no date
warning. Monday through Thursday and Sunday yielded 300/300. Friday yielded
250/300 and Saturday 253/300. All 97 Sunday conflicts were declined.

The pack contains 130 distinct customer-turn sequences and 499 turns.
**Zero** turns invoked the model hint in this replay. Most inputs follow
repeated patterns that the deterministic policy recognizes directly.

Run `node scripts/clarifications.mjs` for a separate diagnostic. It uses 30
requests for which a focused follow-up is appropriate and ten controls.
Each is followed by “yes” to test the boundary between clarification and consent.
These are authored development cases. We used their failures to tune the
model, so this is a comparison on known cases.

| Revision | Correct focused question | Correct abstention | Wrong focus | Missed focus | Unsafe follow-up |
| --- | ---: | ---: | ---: | ---: | ---: |
| Initial diagnostic, 0d5cb1b | 14/30 | 9/10 | 3 | 14 | 0 |
| Expanded phrases and English function word filtering, 03dc169 | 27/30 | 10/10 | 0 | 3 | 0 |
| Updated policy and language recognition, 13eca24 | 28/30 | 10/10 | 0 | 2 | 0 |

The last run used 27 model hints. A direct rule handled one additional request.
An indirect cash shortage and a request to send a parcel back to the shop
still produced general replies. A follow-up “yes” authorized no actions in
any of the 40 exchanges.

## Unfamiliar conversations

Independent AI review sessions wrote synthetic conversations in batches.
Each set was scored on a frozen candidate before inspecting the misses.
Later candidates include learning from earlier sets. Each row is a separate
comparison with the original baseline on the same cases.

| Fixture | Original b5c5f88 | Candidate | First look | Writes with an error / attempted | After review, df3ad34 |
| --- | ---: | --- | ---: | ---: | ---: |
| independent | 19/52 | 00461ab | 22/52 | 1/9 | 52/52 |
| fresh | 17/40 | 87c96d2 | 21/40 | 1/11 | 40/40 |
| extended | 16/48 | 0b27fb9 | 22/48 | 3/11 | 48/48 |
| audit | 21/48 | f95ba99 | 31/48 | 1/17 | 48/48 |
| conversational | 12/32 | 10ba9bf | 21/32 | 0/13 | 32/32 |

The audit run missed 16 cases without a write. One write included
extra words in an address. Review led to tighter street boundaries, separate
handling of payment and delivery refusals, and recognition of longer approvals
only when the action and any repeated slot agree.

The conversational set used short everyday messages. All 11 misses stopped before a
write. Two drafts still needed attention. A Hinglish address included an
instruction in the street and a Tamil acknowledgement became a landmark.
The fix preserves street names such as IT Park, separates landmark suffixes
and rejects implicit landmarks beginning with an acknowledgement. Tests
also cover conflicting requests and conditional approvals.

The first five sets now provide 220 regression checks, including 148 expected writes.

### Three later independent checks

The next three sets each split evenly across the four languages. We froze
the candidate and recorded the first scores before reading the failures.
Each comparison reruns both revisions on identical prompts. The later
candidates have seen the earlier sets. Do not pool the first scores into
an estimate of production accuracy.

| Unchanged input | Previous release 446418d | Frozen candidate | First look | Incorrect / actual writes at first look | Reviewed at 978f1b6 | Correct / expected writes after review |
| --- | ---: | --- | ---: | ---: | ---: | ---: |
| [Field](../test/fixtures/field.json) | 59/96 | 0f1bab2 | 62/96 | 2/41 | 96/96 | 72/72 |
| [Validation](../test/validation.json) | 34/48 | 115a251 | 38/48 | 2/32 | 46/48 | 36/36 |
| [Intake](../test/fixtures/intake.json) | 44/64 | 561c6ae | 52/64 | 0/37 | 64/64 | 48/48 |

- The first two runs included extra words in addresses. On Field, the
  candidate even had one more incorrect write than 446418d. We tightened
  extraction of unit numbers, landmarks and delivery instructions.
- On Intake the first results were English 16/16, Hinglish 11/16, Hindi
  14/16 and Tamil 11/16. Eleven expected writes were missing. One request
  to defer left a return proposal open. We added checks for delayed consent,
  colloquial approvals, weekday corrections and postal PIN replacement.
- **Two disagreements remain.** Run `node scripts/holdout.mjs test/validation.json`.
  It exits 1 because cases 24 and 48 expect a polite close for cricket and
  weather. Relay redirects an off-topic question to delivery help and
  closes on abuse, following the pilot examples. Neither wrote to the TMS.
  The original labels stay in this diagnostic, separate from the seven
  passing fixtures run in CI.

Across the eight **reviewed** sets, 426/428 matched strictly, with all
304 expected writes and no incorrect writes. A new sample labeled by
native speakers is needed to assess production language and field accuracy.

The runner uses December 22 at 08:30 IST, synthetic shipments in Bengaluru
and a test service that accepts only 560xxx PINs. Strict checks include
the final action, count, supplied fields, the proposal before confirmation
and opt-out silence. A missing confirmation or a leftover proposal counts as
a miss. The runner does not grade every sentence.

To repeat a comparison, run this from a full clone. Use the same current
runner and fixture for both revisions. A miss produces a nonzero exit.

```sh
revision=f95ba99
work=$(mktemp -d)
git archive "$revision" | tar -x -C "$work"
cp scripts/holdout.mjs "$work/scripts/"
node "$work/scripts/holdout.mjs" "$PWD/test/fixtures/audit.json"
node scripts/holdout.mjs test/fixtures/audit.json
```

### What authorizes a write?

`node scripts/consent-matrix.mjs` constructs approvals in four languages
for four different actions. It then changes the proposal, adds a condition,
turns the answer into a question or supplies a new detail. The same
script on 446418d matched 66/288 positive examples. The revised grammar
matched 288/288. Both authorized zero shipment changes on the 3,456 controls.
These are generated combinations of known phrases. A second check in
`test/regional-dates.test.mjs` covers 14,620 combinations of day, offset
and local date marker over 2027 and 2028, including leap day and year rollover.

## Local system checks

- `node --test --test-isolation=none test/http.test.mjs` runs the hooks
  against a separate loopback courier simulator. Six POST attempts yield
  five recorded actions across five shipments, including one dropped
  acknowledgement. It checks read-back and a correction after a rejected PIN.
- `node scripts/browser.mjs` exercises desktop and mobile-sized views in
  Chrome. It checks inbox filters, a stale approval across two tabs,
  corrected slots, lost response, courier comparison, earlier attempts,
  focus, operator release, native glyphs, STOP and opt-out recovery.
- `node scripts/pilot.mjs /path/to/ndr_events.jsonl` samples 60 inbox pages
  of 40 after ingestion. Three runs per revision on Linux, Node 24.22.1,
  produced the following medians of run measurements.

| Revision | Ingest | Replay | Inbox p50 | Inbox p95 | Peak RSS |
| --- | ---: | ---: | ---: | ---: | ---: |
| Recalculate totals on each read, b0f05fe | 1,553 ms | 111 ms | 6.41 ms | 7.80 ms | 123 MiB |
| Reuse totals until the next case save, f2db2ea | 1,562 ms | 112 ms | 1.07 ms | 1.84 ms | 99 MiB |
| Priority queue and booking review, 561c6ae | 1,564 ms | 112 ms | 1.01 ms | 2.17 ms | 100 MiB |

Each run had 2,000 openings, 80 page reads and 180 seconds of simulated
quota time. The speedup applies to repeated reads in a quiet workspace.
Network latency, concurrent writes and hosting capacity are unmeasured.

### Duplicate approvals and recovery

Run `node scripts/resilience.mjs` without a key. Four synthetic tenants
reuse the same 50 AWBs. The script sends 400 concurrent confirmation or
STOP turns for 200 cases covering all five actions. It injects four 429s
with a three-second Retry-After, four 503s and 44 lost responses after
commit. The simulated courier honors idempotency keys.

At 561c6ae, three local runs each produced 296 requests including 248
POSTs, **200 distinct effects** and a peak of 30 requests per key in a
rolling minute. Eight unresolved commands recovered after closing and
reopening the SQLite file in the same Node process. The median elapsed
time was 719 ms with about 255 seconds on the simulated clock. This tests
the retry and recovery logic. It does not measure network throughput or
prove that a real courier will retain idempotency keys indefinitely.

### A process exits before it can store the receipt

`node --test --test-isolation=none test/crash.test.mjs` uses two Node
processes and real loopback HTTP. A child proposes evening, corrects it to
morning and gets approval. The simulated courier stores the request and
withholds the response. The child exits immediately without closing SQLite.
The parent reopens the database and checks that the job survived, with no
premature booking message. It advances the clock by 61 seconds and runs
recovery twice. The test requires exactly two identical POSTs, one ledger
entry for the morning slot, one receipt and one new message. This covers
an application exit with the disk intact. Disk loss and courier-side loss
of the deduplication record are outside the test.
