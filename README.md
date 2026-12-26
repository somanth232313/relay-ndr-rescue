# Relay · NDR recovery desk

A failed COD delivery becomes a short, multilingual conversation. Relay
checks the requested slot or address, confirms the change, and records the
courier instruction. An operator can see what happened and take over.
An accepted slot, address or payment update counts as **a rescue opportunity**.
A delivery scan is needed to prove the parcel arrived.

![Relay demo showing a proposed evening re-attempt, conversation and shipment timeline](docs/desk.png)

**Try the lost-response demo.** Select **Try lost-response demo**.
Review the proposed slot, choose **Yes, correct** and send it. The banner
shows the result. Expand shipment details to inspect the timeline. Two requests should create
one local courier record. The first response is discarded **after** the
database insert. The retry uses the same key. This exercises the same transport
code as the grader hooks with a simulated courier.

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
   changes, then human conversations. The oldest update leads each group.
   Clear the filter and select another **Waiting** case. Open the customer chat from the thread
   header. Take over from the desk.
   Send a message in the customer tab, then answer from the desk. Send
   **STOP** in the customer tab and check for a single acknowledgement followed by silence.
4. Try **कल सुबह** or **நாளை மாலை**. On Saturday choose the day after
   tomorrow to avoid Sunday. Brand rules apply to the selected brand.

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

## Deployment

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
  secrets, working database or development snapshots. No external deployment
  is implied by these instructions.

## Status and AI usage

| Area | Implementation and boundary |
| --- | --- |
| M1 | [Discovery and four-week targets](docs/discovery.md) |
| M2, M4 | Polling, serviceability, bounded retries, durable commands and timeline. Hosted responses need live validation. |
| M3 | [Local intent model and dialogue policy](docs/agent.md). English, Hinglish, Hindi and Tamil with native scripts. |
| M5 | Live polling inbox, filters, customer chat, operator takeover and metrics. |
| M6 | No external inference, encrypted transcripts, opt-out gate, fixed agent copy and operator guardrails. |
| G1, G2 | Offline replay, modeled rupees per rescue opportunity and editable per-brand rules. |
| Bonus | PIN lookup and native-script replies. No outbound voice or physical WhatsApp dispatch. |

Codex assisted with requirements analysis, comparative research, architecture,
implementation, translations, tests, fault injection and documentation. AI
review passes examined the TMS, language engine and UI separately. They found
a replay hazard across NDR IDs and a case where an OTP looked like a postal
PIN. Regression tests cover both. Chrome checks exercise the visible demo. The local
model uses hand-authored training phrases. Its sole authority is to narrow a
clarifying question. The developer must review the implementation and explain
the decisions personally. Native-speaker review and a live sandbox run are
still necessary before operational use.

[Architecture](ARCHITECTURE.md) · [Trade-offs](docs/strategy.md) ·
[Walkthrough and three-line summary](docs/demo.md)
