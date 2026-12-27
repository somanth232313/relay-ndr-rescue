# Relay · NDR recovery desk

[**Open Relay on Vercel**](https://relay-ndr-rescue-tau.vercel.app/) · [Direct Worker URL](https://relay-ndr-rescue.luxeoatcake16.chatgpt.site/) · [Five sandbox checks](docs/live.md) · [Discovery](docs/discovery.md) · [Architecture](ARCHITECTURE.md) · [Tests](https://github.com/somanth232313/relay-ndr-rescue/actions/workflows/pilot.yml)

**A customer changes “tomorrow evening” to “morning”. The courier saves the
booking but the response gets lost. What should the desk trust?**

Relay asks for approval of the revised slot, retries with the same key and
lets the desk compare the booking with the courier record. The same agent
handles address corrections, payment links, refusals and opt-outs in English,
Hinglish, Hindi and Tamil.

The **public desk** needs no login and uses a simulated courier. The **evaluation
hooks** use the organizer's TMS and wait for its response. An accepted slot,
address or payment update counts as a rescue opportunity. A delivery scan
is needed to prove the parcel arrived.

![Relay demo showing a proposed evening re-attempt, conversation and shipment timeline](docs/desk.png)

## Try it in a minute

1. Select **Try lost-response demo**, then **No, morning instead** and Send.
   Check the new slot. Nothing has gone to the courier.
2. Select **Yes, correct** and Send. Expect **2 requests · 1 new courier record**.
   The local courier drops the first reply after committing the change.
3. Choose **Review booking → Check demo courier record**. Compare the original
   proposal, the correction, the approval and the recorded slot. Select a
   message number to jump to the customer's exact words.

[Five-slide demo (PDF)](docs/relay-demo.pdf) · [Mobile booking review](docs/booking-review-mobile.png) · [Tamil chat](docs/chat-ta.png) · [Five-minute walkthrough](docs/demo.md)

To see what survives a process exit, run the [loopback recovery test](test/crash.test.mjs)
with Node 24. It interrupts the application after the local courier saves the
booking and checks the exact key and body sent by a second process.

## Run locally

Use Node.js 24.22.1 or a compatible Node 24 release. No npm dependencies or registry access required.

```sh
cp -n .env.example .env
npm start
```

Open [the desk](http://127.0.0.1:3000/) in a normal browser. The public demo
needs no login. Each browser gets a separate training workspace. All demo
messages and counters result from synthetic inputs processed by the same
engine as the evaluator. The demo uses local receipts and illustrative
serviceability for PINs starting with 11, 22, 40, 41, 50, 56, 60, 64 or 80.
No demo action contacts a courier.

1. The first demo thread has a proposed delivery. Type **No, morning instead**
   and verify the correction. Type **Yes, correct**. Inspect the timeline.
2. Create an address case. Try **Flat 7, Lake Road, near SBI ATM, PIN 56003**
   then **560038**. Check the address recap before accepting.
3. Select **Needs attention** to see pending opt-outs first, then uncertain
   changes, then customers waiting for staff ahead of answered conversations.
   The oldest update leads each group.
   Clear the filter and select another **Waiting** case. Open the customer chat from the thread
   header. Take over from the desk.
   Send a message in the customer tab, then answer from the desk. Send
   **STOP** in the customer tab and check for a single acknowledgement followed by silence.
4. Try **कल सुबह** or **நாளை மாலை**. On Saturday choose the day after
   tomorrow to avoid Sunday. The customer link offers upcoming dates and
   localized slots. Suggestions only fill the draft. Brand rules apply to
   the selected brand.

## Real sandbox and evaluation API

Enable `EVAL_ENABLED=true` in the environment and restart. A configured desk
key is optional for the evaluator. Both hooks use JSON, return HTTP 200 on
success and use the supplied tenant key directly against the organizer's TMS.
The public demo cannot be accessed through the hooks.

```http
POST /api/eval/conversations
Content-Type: application/json

{"awb":"<sandbox-awb>","tms_api_key":"<tenant-key>"}
```

Response shape is `{"conversation_id":"<id>","messages":[{"text":"…"}]}`.

```http
POST /api/eval/conversations/{id}/messages
Content-Type: application/json

{"text":"Tomorrow evening"}
```

Response shape is `{"messages":[{"text":"…"}]}`. Send a separate confirmation.
The request waits for TMS attempts. On unresolved transport failure the
agent reports uncertainty and saves the same command for recovery. Terminal
or suppressed conversations can return an empty messages array. Errors
use `{"error":"…"}` with a non-2xx status. Invalid credentials, missing open
NDRs and missing conversation IDs do not fall back to sample data.

For an authenticated sandbox desk, configure `TMS_API_KEY` and a strong
`OPS_PASSWORD` of at least 16 characters. Open `/desk` with username
`ops` and that password over HTTPS. This enables polling on startup and
every five minutes. Use a disposable sandbox tenant. The desk and evaluator
share state if given the same tenant key. Use separate keys for independent
testing. [Transport assumptions and opt-in smoke test](docs/tms.md).

## Verification

```sh
npm test
node scripts/clarifications.mjs
node scripts/consent-matrix.mjs
node scripts/resilience.mjs
for file in test/fixtures/*.json; do node scripts/holdout.mjs "$file" || break; done
node scripts/browser.mjs
node scripts/calendar.mjs /path/to/sample_conversations.jsonl
npm run eval -- /path/to/sample_conversations.jsonl
npm run pilot -- /path/to/ndr_events.jsonl
```

The optional browser check needs loopback access, a local Chrome installation
(`google-chrome` on PATH or `CHROME=/path/to/chrome`) and fonts covering Tamil
and Hindi. It uses a fresh temporary profile. [Mobile chat example](docs/chat-ta.png).
The last three commands need the organizer's pack outside the repository.
Omit the paths to use `../pilot/`. The supplied samples informed development.
[Evaluation details](docs/evaluation.md) include conditions and limitations.
The pilot replay matched 300/300 at the Monday anchor. The consent check
matched 288 confirmations and rejected 3,456 controls. In a local fault test
200 shipments produced 200 effects despite 44 dropped responses. The
[evaluation log](docs/evaluation.md#unfamiliar-conversations) includes first
scores of 62/96, 38/48 and 52/64 on independent chats. Across eight
reviewed sets, 426/428 matched. The two remaining off-topic labels differ
from the pilot policy. Run `node scripts/holdout.mjs test/validation.json`
to see both disagreements and the nonzero exit. New phrasing and address
accuracy remain the main uncertainties.

## Deployment

The [Vercel desk](https://relay-ndr-rescue-tau.vercel.app/) serves the browser app.
The [shared API and direct desk](https://relay-ndr-rescue.luxeoatcake16.chatgpt.site/) run on
Cloudflare Workers with D1 through Sites. Both URLs support the full demo, anonymous
customer links and both grading hooks. The public host has no standing TMS
key or shared operator login. Use the **Node** deployment for the authenticated
polling desk and full 2,000-event intake. Both use the same HTTP handlers,
dialogue policy, encrypted records and TMS client. See [runtime differences
and timer limits](ARCHITECTURE.md#public-worker).

### Vercel

Vercel serves the four files under `public/`. [vercel.json](vercel.json)
routes customer links to the chat UI and forwards `/api/*` and `/healthz`
to the same Worker. Keep that origin online. Each hostname gets a separate
demo cookie. Evaluator requests reach the same tenant store, so use the
same host throughout a session. No keys are needed on the static host.

For a separate deployment, point both external destinations at your own
Worker first. Use `vercel link` to select your project. Check
`vercel deploy --dry --json` for just the four assets and `vercel.json`,
then run `vercel deploy --prod`. Deploy API changes to the Worker separately.
Run `node scripts/browser.mjs --vercel` to test this project's public
Vercel URL with synthetic cases. Use `--live` for the direct Worker URL.

### Node service

Use a single always-on Node 24 process with a durable writable disk, TLS
termination and a secret manager. The Dockerfile runs as the unprivileged
node user. Mount a volume writable by UID 1000 at `/srv/data`. For a native
Node service set the same environment variables and run `node server.mjs`.

- Set `HOST=0.0.0.0`, the provider's `PORT`, `NODE_ENV=production`,
  `DATA_DIR=/srv/data` and **`EVAL_ENABLED=true`** for judging.
- Generate a stable, secret 64-hex `DATA_KEY` using
  `node -p "require('node:crypto').randomBytes(32).toString('hex')"`.
  Store it separately from the database. Local development auto-creates
  `data/local.key` when unset. Never commit either file or change the key
  on a populated volume without migrating it.
- Disable request-body and authorization logging at the proxy. Allow long
  requests for quota waits. Redact URL paths containing conversation IDs. Check `GET /healthz`, public demo in an incognito
  window, customer link, authenticated desk if enabled and the real smoke
  test before submitting. Keep the service available through January 31.
- Avoid multi-replica or ephemeral functions. Do not ship the pilot data,
  secrets, working database or development snapshots.

### Worker build

Use Node 24. For a new Sites project, keep its generated project identity in
`.openai/hosting.json` and set `"d1": "DB"`. Use the included migration under
`drizzle/`. Set a private, persistent `DATA_KEY` as above and `EVAL_ENABLED=true`.
`node scripts/build-worker.mjs` bundles the app to `dist/server/index.js` with
esbuild 0.28.2. Sites applies the migration on publication. Use the deployment
process for your own project. Site identity and deployment credentials are
excluded from this repository.

An optional local runtime test exercises Worker-specific crypto, D1,
the embedded UI and a synthetic upstream. It runs without a hosting manifest.
Only these optional build and simulation steps require npm registry packages.

```sh
npm install --no-save --no-package-lock miniflare@4.20260730.0
node scripts/build-worker.mjs
node scripts/worker-smoke.mjs
```

## Status and AI usage

| Area | Implementation and boundary |
| --- | --- |
| M1 | [Discovery and four-week targets](docs/discovery.md) |
| M2, M4 | Polling, serviceability, bounded retries, durable commands, timeline and booking comparison. [All five write paths verified](docs/live.md) on a disposable organizer tenant. |
| M3 | [Local intent model and dialogue policy](docs/agent.md). English, Hinglish, Hindi and Tamil with native scripts. |
| M5 | Live inbox, prioritized review queue, filters, customer chat, operator takeover and metrics. |
| M6 | No external inference, encrypted transcripts, opt-out gate, fixed agent copy and operator guardrails. |
| G1, G2 | Offline replay, modeled rupees per rescue opportunity and editable per-brand rules. |
| Bonus | PIN lookup and native-script replies. No outbound voice or physical WhatsApp dispatch. |

Codex assisted with requirements analysis, comparative research, architecture,
implementation, translations, tests, fault injection and documentation. AI
review passes examined the TMS, language engine and UI separately. They found
a replay hazard across NDR IDs, an OTP that looked like a postal PIN and a
stale draft that could approve a different request from another tab.
Regression tests cover those cases. Independent AI sessions wrote additional
synthetic language checks. The [evaluation log](docs/evaluation.md) separates
their first runs from results after review. The first hosted run exposed
two Worker issues with string encryption and detached fetch calls. A local
Worker test now covers both. Chrome checks exercise the visible demo. The local
model uses hand-authored training phrases. Its sole authority is to narrow a
clarifying question. The developer must review the implementation and explain
the decisions personally. Native-speaker review and a measured field pilot
remain necessary before real customer use.

[Architecture](ARCHITECTURE.md) · [Trade-offs](docs/strategy.md) ·
[Walkthrough and three-line summary](docs/demo.md)
