# Dellivery sandbox integration

The provided pilot pack and API reference define the host, request paths,
request bodies and retry contract. They do not include response examples.
The [hosted verification](live.md) checked the actual response shapes
and all five write paths on a disposable tenant. The live list used a
`data` array with top-level `next_page`. The PIN response included
`pincode`, `valid` and `serviceable`. Other accepted envelopes are
defensive compatibility choices covered locally.

## Contract assumptions

- Bearer keys are server-side only. Each tenant has distinct AWBs and NDR IDs.
  The evaluation hook uses the submitted key, independently of desk polling.
  Use a separate key for each. The client sends requests directly to
  `https://d2fx6o52qv8n2b.cloudfront.net` and refuses redirects.
- `GET /v1/ndr?status=open&page=1&per_page=50` returns an event array or
  an envelope such as `{"events":[...],"next_page":2}`. The adapter also
  accepts `items`, `ndrs`, `results`, `records` and a `data` wrapper.
  A null or missing next page ends iteration. Individual malformed records are counted and skipped during polling.
  Non-increasing and malformed
  cursors fail the sync. Poll again to catch records missed when other
  clients close entries and shift page boundaries.
- `find(awb)` adds the exact AWB query and follows forward cursors to check the returned AWB. Single
  events with pilot fields may also be returned directly or under `ndr`.
  A mismatched or explicitly closed record never starts a conversation.
- `GET /v1/pincodes/{pincode}` should return a boolean `serviceable`,
  `is_serviceable` or `served` flag. A 404 indicates unavailable coverage.
  A malformed reply, conflicting coverage flags, a different echoed PIN or
  an expired key calls for human review. Format alone cannot establish coverage.
- The write adapter sends only the fields below, built from the confirmed
  proposal and the shipment. A successful response can have an empty body.
  HTTP 202, explicit negative or pending results, a conflicting AWB or a
  different re-attempt slot leave the case unconfirmed for dispatch review.
  These checks also apply to the fields inside `data` and `shipment`.
  The receipt omits raw response bodies. `PREPAID_PENDING` means only
  that the payment link was requested.

| Action | POST under `/v1/shipments/{awb}/` | Body |
| --- | --- | --- |
| Re-attempt | `reattempt` | date, slot, fixed note |
| Correction | `address` | line1, landmark, original city, pincode |
| Pay online | `payment-mode` | mode set to prepaid |
| Return | `rto` | fixed reason for confirmed refusal |
| STOP | `opt-out` | empty object |

## A committed write can lose its response

The engine saves the action and its idempotency key before sending. The
transport reuses the same key and serialized body on every attempt. After
a restart the saved job supplies the same key. Do not generate a fresh key
to resolve an ambiguous outcome. Reconcile against
`GET /v1/shipments/{awb}` and its timeline before a manual correction. A
new day can invalidate an old slot. The transport checks the date again after quota waits and rejects out-of-window
dates instead of silently moving them forward. Deduplication across process
failures depends on the sandbox retaining its idempotency records.

- The client gives each attempt 8 seconds. Up to 5 attempts cover network
  failures, truncated JSON, 408, 429 and 5xx. Backoff starts at 200 ms,
  doubles, and adds up to 149 ms jitter. It honors Retry-After in seconds
  or as an HTTP date. Cooldowns longer than 65 seconds defer the work to
  the caller. Other 4xx errors require review.
- A rolling 60-second window counts all requests, including retries. List
  calls pause after 25 slots so interactive work can use the last five of
  30. Backlogs beyond roughly two windows fail with a retryable 429.
  One Node process shares quota by key. Restarts clear Node's local quota.
  The Worker persists the tenant budget and cooldown in D1.
  Before scaling out, move reservations to a shared durable store.
- Telemetry records operation, attempt and status only. Network failures
  surface as 503 and invalid responses as 502. Raw upstream exceptions,
  headers, chat text, address fields and response bodies stay out of logs.

## Checking a disputed booking

On the authenticated Node desk select **Review booking → Check TMS record**.
`POST /api/ops/{id}/verify` records the observation in Relay and performs
only `GET /v1/shipments/{awb}` upstream. This action is available on the
latest accepted re-attempt. It compares the exact AWB, date and named slot
with the last accepted booking. A different slot requires dispatch review
and removes the rescue credit. Missing, inconsistent or unreadable data
leaves the prior decision intact. Recheck after dispatch confirms the booking.
The public demo reads the date and slot its simulated courier stored on the
first request. A check never retries a booking or messages the customer.

## Verification

Run the local transport tests with Node 24 or later.

```sh
node --test --test-isolation=none test/tms.test.mjs
```

These use synthetic data, a controlled clock and a local HTTP listener.
Only the socket test skips on systems that deny loopback listening.
The fault test simulates an accepted booking, lost response, server error,
truncated response and replay from a new client. It asserts one booking.

### Optional authorized live smoke test

This creates a synthetic NDR and requests a real sandbox re-attempt.
Use a disposable sandbox key issued by the organizer for your own test.
Obtain one through the organizer's documented `POST /v1/sandbox/tenants`
with a JSON name if authorized. Keep the key out of source control, chat,
terminal history and screenshots.

Start the local app with `EVAL_ENABLED=true` and no desk polling key. Confirm
the local app origin before sending a key. In a second Bash terminal,
adjust the port below to match your app.

```bash
read -rs -p 'Disposable sandbox key: ' SMOKE_TMS_KEY
export SMOKE_TMS_KEY
SMOKE_URL=http://127.0.0.1:3000 node scripts/smoke.mjs --write-sandbox
unset SMOKE_TMS_KEY
```

The script requires a local HTTP origin and never prints the key, chat text
or shipment. It creates a synthetic English NDR, calls both evaluation hooks,
checks that the slot proposal names the requested date, verifies the NDR is
still open, then confirms and checks the shipment for the new date and slot.
If the hosted schema omits the slot or the read model lags, inspect the
sandbox timeline privately. Preserve the failing shape as a redacted fixture
before updating the parser. Do not retry an ambiguous write under a new key.
