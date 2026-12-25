# Relay architecture

```mermaid
flowchart LR
  Feed[TMS open NDR pages] -->|poll every 5 min| Desk[Authenticated desk]
  Test[Evaluation hooks] -->|AWB and bearer key| Lookup[Exact open event]
  Lookup --> E
  Desk --> E[Case engine]
  Chat[Customer web chat] <--> E
  E <--> DB[(SQLite WAL)]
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
```

## Boundaries and data

One Node 24 process serves the UI, API and scheduler. Local scripts need no hosted
model, package registry or message broker. All routes go through the same
`createApp` handler. The desk trusts a configured TMS key. A grader supplies
its own key on each new conversation. The customer receives a link with a
per-case bearer in the fragment. Demo sessions have separate cookie-scoped
queues, local receipts and illustrative PIN coverage. No demo result can satisfy
the evaluation hooks.

| State | Purpose |
| --- | --- |
| cases | Unique tenant + NDR ID, opaque conversation ID, AWB, brand, reason, status, operational timestamps, next due time and outcome |
| encrypted case payload | Minimal event, credential, dialogue fields, customer and operator messages, audit timeline, immutable pending write and delivery receipt history |
| blocked | Tenant + keyed contact fingerprint, checked on intake, messaging and reminders |
| policies | Per-tenant brand tone, permitted languages and shipment actions |
| demo_writes | Local idempotency receipt for isolated simulations only |

The service encrypts payloads with AES-256-GCM using a new random IV per save
and case ID as associated data. A data key change fails closed. Operational
indexes including AWB and city remain readable on disk. Restrict the database
volume and backups. Drop input phone numbers, names and original street lines
after deriving the contact fingerprint. When the phone is missing the fallback
can suppress only that AWB. Transcripts can contain customer-entered PII.
They belong to authorized participants and never enter server logs or external
AI prompts. No payment credentials are requested.

## One shipment decision

1. The reason code selects a language-aware opener. A local statistical
   suggestion can select a question. It cannot populate a confirmed command.
2. Collect fields and validate the PIN or civil day. Recap the exact proposal.
   Changes replace the proposal. An explicit affirmation is required for a
   shipment write. STOP bypasses this gate and blocks the contact locally.
3. Serialize actions per case. Save the confirmed payload, retry time and
   stable idempotency key in SQLite before calling the sandbox. A successful
   response records the outcome and final message together. A transport error
   records uncertainty. Never issue a second booking to repair a missing receipt.
4. The scheduler visits due cases every ten seconds. A restart can replay
   the same command. It sends one reminder after 30 minutes of initial silence,
   assigns the case to the desk 60 minutes later, and never chases a reply
   after the first response. Takeover clears the draft. Release requires
   fresh input. The desk can reply while the bot is paused.
5. Every timeline is local to the NDR. Transport summaries are sanitized.
   The TMS shipment read is available for independent reconciliation.
   The console infers no physical delivery from an accepted command.

## Failure model and limits

- A transaction cannot span SQLite and the TMS. Exactly one courier effect
  depends on the provider honoring its idempotency contract. Recovery reuses
  the same payload and token. A previous uncertain action interrupted by
  STOP requires dispatch review. No automatic refund or reversal.
- Keep one process and one persistent volume. In-memory locks and quotas are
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
  flag off outside supervised sandbox testing.
