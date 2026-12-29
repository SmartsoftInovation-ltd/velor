# Non-Functional Requirements (CarryBee delta)

> Shared NFRs: [Steadfast NFRs](../../steadfast/02-requirements/non-functional-requirements.md). Additions:

| ID | Requirement | Target |
|---|---|---|
| NFR-CB-1 | Webhook handler answers | < 1 s p99 (store + enqueue only) |
| NFR-CB-2 | Webhook re-read lag (event received → E10 applied) | < 2 min p95 |
| NFR-CB-3 | Bulk item resolution | every item resolved or reconciled ≤ chunk deadline + 5 min |
| NFR-CB-4 | Outbound rate | ≤ 120 req/min per CarryBee credential set (configurable) |
| NFR-CB-5 | Secrets | 3 credentials + webhook secret + integration header never in logs, responses, audit, fixtures or error messages (unit-tested redaction) |
| NFR-CB-6 | Forged webhook impact | at most one extra E10 read per consignment per 60 s; no state change |
| NFR-CB-7 | Location cache | cities/zones/areas served from cache ≥ 99 % of picker loads |
| NFR-CB-8 | Sandbox/live isolation | no live call while `environment = sandbox`, enforced in the client factory and tested |
