# Decision record · pilot v1.1

[Shiprocket's desk flow](https://support.shiprocket.in/support/solutions/articles/43000664210-how-to-process-an-ndr-)
includes evidence of buyer requests. [Delhivery SmartNDR](https://help.delhivery.com/docs/smartndr)
already combines WhatsApp, voice and operational signals. These are market
comparisons only. The assigned **Dellivery** sandbox defines our contract.
The strongest demonstration here is evidence for a disputed booking. Show
the customer's correction, exact final proposal, confirmation, lost transport
response and the single resulting business action.

| Approach | Correctness and trust | Effort, performance and cost | Demo and rubric fit |
| --- | --- | --- | --- |
| Operator desk with saved replies | Human review, inconsistent slots and reach | Cheap to build, scales with staff | Good takeover, weak automation |
| Fixed branching chat menu | Precise choices and tiny attack surface, misses free text | Fastest, cheap, maintain translations | Poor hidden multilingual turns |
| Hosted generative agent with tools | Broad language, high verification burden and PII risk | Provider latency, quotas, variable cost | Convincing conversation, dangerous write authority |
| Fine-tuned multilingual slot tagger | Needs labeled spans and independent examples | 300 repetitive dialogues insufficient to justify training, hosting overhead | Interesting model, weak evidence for generalization |
| Local statistical intent retrieval + explicit dialogue state + durable commands | Uncertain phrasing can prompt clarification, confirmation gates writes | CPU only, simple release, limited by SQLite writer and per-key TMS quota | Reproducible multilingual replay and inspectable failure handling |

Choose the last option. One Node process owns the token budget and serializes
each case. SQLite records encrypted state and a pending write before network
I/O. Poll for open events, use the same engine for browser and evaluator, and
serve customer chat separately from ops. Data model and boundaries are in
[the architecture](../ARCHITECTURE.md). For larger deployments partition by
tenant and move quota reservations and job claims to a shared store first.

## Delivery sequence

1. Discovery (10) and safety (10) — pin definitions, privacy and STOP across sessions.
2. Transport (15) and write-back (15) — paged reads, lost responses, duplicate
   confirmation, replay after restart and quota contention.
3. Dialogue (20) — replay all 300, separately test novel utterances, dates and
   corrections. Bonus targets are live PIN validation and native-script replies.
4. Console (15) — filter, inspect, take over, send, resume and verify metrics.
5. Engineering (15) — run from a clean checkout, benchmark ingestion, verify
   contract and browser flow, document known gaps before publication.
