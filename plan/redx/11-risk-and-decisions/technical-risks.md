# Technical Risks (RedX)

> Phase 6 · Likelihood/Impact H/M/L. Shared risks R1–R20 are in the [Steadfast register](../../steadfast/11-risk-and-decisions/technical-risks.md); R4 (retry loops), R9 (plaintext secrets), R11 (order-status extraction) and R13 (double cron) also apply to RedX.

| Id | Risk | L | I | Mitigation | Owner |
|---|---|---|---|---|---|
| RR1 | **Duplicate parcels after an uncertain create**: no lookup by invoice, uniqueness unknown | M | H | RDX-006: never resend automatically; manual resolution; ask RedX (RU3/RU4) | BE |
| RR2 | **Wrong weight unit** mis-prices or rejects every parcel | M | H | RDX-005 gate (`COURIER_REDX_WEIGHT_VERIFIED`), quote-vs-charge difference alert | BE + owner |
| RR3 | **Webhook token leaks** through access logs (`morgan("combined")` logs the query string, `app.js:35`), reverse-proxy logs, browser history or screenshots | H | M | Redacting morgan format before the URL is ever shared; ask DevOps to drop query strings for `/api/v1/hooks/` in proxy logs; URL shown once; rotation; webhook can only trigger polls (RDX-007) | BE + DevOps |
| RR4 | **Go-live blocked**: live token not issued, profile 1/3, Parcels menu greyed out | H | H | Owner actions in Sprint 00 (RQ1); everything else is built and tested on the sandbox | Owner |
| RR5 | **Unknown rate limits** throttle or block bulk | M | M | 30 req/min per token default, concurrency 1, 429 pause, no retry loops | BE |
| RR6 | **Unknown error format** misclassifies a refusal as uncertain (or the reverse) | M | M | Only 5xx/timeout/non-JSON on writes are uncertain; sandbox error capture (RU8) | BE |
| RR7 | **Incomplete status list**: parcels sit in "Needs attention" | M | L | Unknown → `exception`, alert with the raw value; add to the table after review | BE |
| RR8 | **Beta API** (`v1.0.0-beta`) changes shape or path | M | M | Base URL in platform settings; tolerant normaliser; contract tests on fixtures | BE |
| RR9 | **Sandbox/live mix-up**: test parcels change real orders, or a live token is used on sandbox | M | H | RDX-004 `environment` on every shipment; separate token fields; "Test" badge | BE + FE |
| RR10 | **Wrong delivery area** chosen → failed delivery or `agent-area-change` fees | M | M | Staff confirm the area; postcode prefill; bulk books only single matches | FE |
| RR11 | **Token expires** without warning | L | M | Read JWT `exp`; banner 7 days ahead; 401 pause + banner | BE |
| RR12 | **Cancel accepted but never applied** | M | M | Poll schedule after cancel; "Cancel requested" stays visible; attention after 24 h without change | BE |
| RR13 | **Dependency on Steadfast sprints 2–5** (Shipment, worker, sync) slipping | M | M | RedX sprints 00–01 independent; 02–04 scheduled after each shared piece | Lead |
| RR14 | Global IP limiter (`app.js`, 1,000 per 15 min per IP) throttles RedX webhook bursts from one IP | L | L | Webhooks are only accelerators; consider exempting `/hooks/*` in Sprint 04 | BE |
| RR15 | Existing test `courierSettings.test.js:127` expects RedX 404 | H | L | Change it in Sprint 00 task 1 | BE |
| RR16 | Legacy dashboard RedX options mislead sellers (404 on send) | H | L | Remove in Sprint 00 | FE |
