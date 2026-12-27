# Relay architecture

```mermaid
flowchart LR
  Feed[TMS open NDR pages] -->|poll every 5 min| Desk[Authenticated desk]
  Test[Evaluation hooks] -->|AWB and bearer key| Lookup[Exact open event]
  Lookup --> E
  Desk --> E[Case engine]
  Chat[Customer web chat] <--> E
  E <--> DB[(SQLite on Node or D1 on Workers)]
  E --> Dialog[Local dialogue and language rules]
  Dialog -->|ambiguous input| Hint[Character trigram model]
  Hint -->|question only| Dialog
  Dialog -->|read only| PIN[TMS serviceability]
  Dialog -->|confirmed command| E
  E -->|persist before network| Job[Durable command]
  Job -->|same key across retries| TMS[Shipment writes]
  TMS -->|receipt or unresolved error| E
  DB --> Console[Inbox, timeline and metrics]
  Console -->|takeover or release| E
  Console -->|manual booking check| Read[GET shipment]
  Read -->|compare AWB, date and slot| E
```

## Boundaries and data

In the full desk deployment, one Node 24 process serves the UI, API and scheduler. Local scripts need no hosted
model, package registry or message broker. All routes go through the same
`createApp` handler. The desk trusts a configured TMS key. A grader supplies
its own key on each new conversation. The customer receives a link with a
per-case bearer in the fragment. Demo sessions have separate cookie-scoped
queues, local receipts and illustrative PIN coverage. No demo result can satisfy
the evaluation hooks.

| State | Purpose |
| --- | --- |
| cases | Unique tenant + NDR ID, conversation ID, AWB, brand, reason, status, opening flag, ingest delay, timestamps, next due time and outcome |
| encrypted case payload | Minimal event, credential, dialogue fields, customer and operator messages, audit timeline, immutable pending write and delivery receipt history |
| blocked | Tenant + keyed contact fingerprint, checked on intake, messaging and reminders |
| policies | Per-tenant brand tone, permitted languages and shipment actions |
| demo_writes | Unique transport key and the initial booked date and slot for isolated simulations |

The service encrypts payloads with AES-256-GCM using a new random IV per save
and case ID as associated data. A data key change fails closed. Operational
indexes including AWB and city remain readable on disk. Restrict the database
volume and backups. Drop input phone numbers, names and original street lines
after deriving the contact fingerprint. When the phone is missing the fallback
can suppress only that AWB. Transcripts can contain customer-entered PII.
They belong to authorized participants and never enter server logs or external
AI prompts. No payment credentials are requested.

## Public Worker

The Vercel production URL hosts the same web client. Requests to
`/api/*` and `/healthz` pass through Vercel to this Worker. Chat tokens
stay in the URL fragment until the client sends an Authorization header.
The two public URLs share a single D1 backend and depend on its availability.
No SQLite file, TMS key or encryption key is shipped with the static client.

The hosted demo and grading hooks use the same `app.mjs`, `engine.mjs`,
`agent.mjs` and `tms.mjs` as Node. The Worker bundles the four UI assets.
It enables evaluation and has no permanent tenant credential. Each grader
request to start a conversation fetches the exact open AWB from the tenant.
For authenticated background intake, use the Node service with a desk key.

- D1 stores one encrypted snapshot per demo workspace or evaluation tenant.
  `route` maps conversation UUIDs to keyed workspace identifiers. `workspace`
  holds the encrypted payload, next due time and write lease. The workspace
  ID binds the ciphertext. The snapshot includes suppression, receipt keys,
  brand rules and the tenant's rolling request budget. A failed event lookup
  still saves consumed quota and any cooldown. Never rotate the
  encryption key in place.
- An atomic conditional claim serializes changes across Worker instances.
  A four-minute lease recovers after a crash. A writer must still own the
  lease when publishing the snapshot and new routes in a single D1 batch.
  Concurrent requests wait briefly or receive 503. Confirmed TMS work is
  checkpointed before network I/O. A failure after the courier commits
  can replay the same key. Training receipts share the final snapshot.
- A browser refresh reads the queue and selected conversation together.
  Reads run due work first. A POST gets the chance to stop a conversation
  or take over before its overdue work runs. The public repository's
  [readiness job](.github/workflows/pilot.yml) requests a `/healthz` check
  every 15 minutes through January 31, 2027 UTC. Each check starts a bounded sweep
  of four due workspaces. A successful health response confirms database
  access. The sweep runs asynchronously. Scheduling delays and idle
  periods can delay reminders. The Node scheduler runs every ten seconds.
- The adapter limits a snapshot to 1.9 MB and reserves space for receipts
  before external writes. It reads a whole workspace per request. Use the
  native row-based store for the 2,000-event pilot. The public deployment
  is sized for isolated judging sessions. Neither mode sends real WhatsApp
  messages, issues payments or observes final delivery scans.

## One shipment decision

1. The reason code selects a language-aware opener. A local statistical
   suggestion can select a question. It cannot populate a confirmed command.
2. Collect fields and validate the PIN or civil day. Recap the exact proposal.
   Changes replace the proposal. An explicit affirmation is required for a
   shipment write. A web draft carries the number of messages the sender
   saw. If that number changed, return 409 and let the sender review the
   new thread before reusing the draft. STOP bypasses this gate and blocks
   the contact locally. The evaluator uses its specified text-only contract.
3. Serialize intake and actions by tenant and AWB. A replay carrying another
   event ID reuses the latest case unless its attempt number is higher.
   A newer attempt closes open earlier drafts in the same transaction.
   Missing attempt numbers prevent automatic reopening. Inspect ambiguous
   cases with dispatch. Each new job is scoped to the tenant, event, AWB and
   action. Jobs persisted by older versions retain their original keys.
   Save the confirmed payload, retry time and
   stable idempotency key in the active store before calling the sandbox. A successful
   response records the outcome and final message together. A transport error
   records uncertainty. Never issue a second booking to repair a missing receipt.
4. The Node scheduler visits due cases every ten seconds. A restart can replay
   the same command. It sends one reminder after 30 minutes of initial silence,
   assigns the case to the desk 60 minutes later, and never chases a reply
   after the first response. Takeover clears the draft. A customer waiting
   for a staff reply must be answered before release. Returning control
   to the bot requires a fresh customer turn for a new proposal.
5. The authenticated detail view groups timelines for the same tenant and
   AWB, with a link to each attempt. Transport summaries are sanitized.
   Booking review links each proposal and its approval to a message number.
   Staff can compare the latest accepted booking with the current courier
   record. A confirmed mismatch removes that outcome from resolved and
   rescued counts until a matching read. An unavailable read cannot clear
   a dispute. No check changes the courier booking or contacts the customer.

## What the desk measures

- Contacted counts NDR cases with a posted opening. A later opt-out leaves
  that count intact. The reach caption shows openings within 30 minutes among
  those with a valid, nonfuture attempted_at. This measures posting in web chat.
  Customer reads, channel reach and reply rates are separate questions.
- Resolved includes acknowledged slot, address, prepaid and return commands.
  Rescue rate excludes returns in the numerator and divides by contacted cases.
  Repeated attempts count separately. Validate final business impact on unique
  AWBs joined to physical delivery scans.
- Resolution time runs from the reported failed attempt to acknowledgement,
  falling back to intake time if the timestamp is missing, invalid or future.
  The median excludes unresolved cases. Filters affect the inbox only.
  The single writer invalidates a bounded in-memory summary on every case save.
- In the optional demo fault, a SQLite row on Node or a map entry in
  the Worker snapshot holds the transport key and the slot received on
  the first request. The simulator then drops the response. Replaying
  the same key leaves a single logical record.
  The panel counts the transport attempts and accepted records.

## Failure model and limits

- A transaction cannot span SQLite and the TMS. Exactly one courier effect
  depends on the provider honoring its idempotency contract. Recovery reuses
  the same payload and token. A previous uncertain action interrupted by
  STOP requires dispatch review. The encrypted case retains its exact command
  and reference. One transaction blocks the contact, suppresses active sibling
  cases and saves the opt-out command. Acknowledged effects cannot be undone.
  Node checks suppression again after a quota wait or backoff. If a write
  already in flight succeeds during STOP, dispatch must reconcile the
  receipt. Worker requests serialize under the workspace lease. A failed
  opt-out remains locally blocked and visible for retry or staff review.
- For Node, keep one process and one persistent volume. In-memory locks and quotas are
  not distributed. For more workers, partition by tenant, move job leases,
  per-contact suppression checks and quota reservations into shared transactions,
  and add an append-only shipment ledger with reconciled delivery scans.
- Periodic polling tolerates dropped webhooks. Changing pagination can defer
  an event until the next pass. Tenants that saturate the read/write budget
  need increased quota or a prioritized event stream. No dispatch capacity
  or last-mile delivery outcome feed is assumed.
- The pilot uses one operator login and bearer links. Before using real customer
  data add SSO, per-brand roles, link rotation, retention/deletion controls,
  explicit consent and a production channel provider. Keep the evaluation
  flag off outside supervised sandbox testing. The demo cookie lasts one day.
  The database retains cases beyond that time. Limit access to synthetic data,
  set retention with the host and retire the volume after the evaluation window.
- The operator filter blocks common concessions, links and phone numbers in
  free text. Novel wording may escape detection. Use approved templates and
  human supervision before any real customer contact. Recognizable secret
  labels cause inbound messages to be withheld from the stored transcript.
