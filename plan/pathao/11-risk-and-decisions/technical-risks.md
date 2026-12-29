# Technical Risks (Pathao)

> Back to [README](../README.md). Shared risks R1–R20: [../../steadfast/11-risk-and-decisions/technical-risks.md](../../steadfast/11-risk-and-decisions/technical-risks.md). Likelihood / impact: H, M, L.

| # | Risk | L | I | Mitigation | Owner |
|---|---|---|---|---|---|
| R-P01 | **Double booking after an uncertain create**: no lookup by our id, `merchant_order_id` uniqueness unknown | M | H | PTH-004: no auto retry; webhook match; staff "Found it / Not in Pathao"; DB one-active-shipment guard | BE |
| R-P02 | **Bearer token in logs** today (`PathaoCourier.js:177`) | H | H | Hotfix in Sprint 00; log-scan test; rotate by re-issuing (change the Pathao password if logs were shared) | BE |
| R-P03 | **Seller portal password stored** — a leak gives full portal access, not just API | L | H | Secret type, never returned/logged/audited; at-rest encryption task (Steadfast R9); PQ2 | DevOps / PO |
| R-P04 | **Return events unticked** → returns invisible, stock never received | H | M | Owner action PO1; settings checklist; safety-net polling | PO |
| R-P05 | **Callback points to an unknown host** `zcommerce-h4ja.onrender.com` → parcel data leaves Velor | M | H | Owner action PO2; rotate the Secret after changing the URL | PO |
| R-P06 | No status list → unknown slugs from polling | H | L | Unknown never changes status; webhook is the source (PTH-007) | BE |
| R-P07 | **Wrong-account token** after a credential change (legacy D4) | M | H | Credential-hash token key (PTH-003); delete keys on save | BE |
| R-P08 | Unknown rate limits → throttling during bulk | M | M | 60 req/min, concurrency 2, 429 pause; ask Pathao (U5) | BE |
| R-P09 | Location ids change → wrong zone sent | L | M | 7-day cache; refresh on 4xx about location; staff sees names | BE |
| R-P10 | Free-form base URL sends the password to any host (legacy D10) | L | H | Environment enum (PTH-012) | BE |
| R-P11 | Queued bulk loses rejected items silently | M | M | Bulk endpoint off by default (PTH-005) | BE |
| R-P12 | Hard-coded sandbox login in source (`PathaoAuth.js:40-42`) | H | L | Removed with the legacy class; Sprint 00 removes the literals early | BE |
| R-P13 | Wrong integration-secret header → Pathao marks the webhook failing | M | M | Separate field; TEST button check before go-live (U9) | PO / BE |
| R-P14 | Pathao auto-fills city/zone from free text wrongly → misrouted parcel | M | M | Prefer staff-picked ids; show Pathao's chosen hub when the info call reveals it (not documented); PQ6 | FE |
| R-P15 | Shared framework not built yet → Pathao blocked after Sprint 1 | H | M | Pathao Sprint 1 is pure code; the rest follows the Steadfast schedule | Lead |
| R-P16 | Webhook outages: no documented retries (U10) | M | M | Safety-net polling tightens when health is red | BE |
| R-P17 | Password change in Pathao breaks booking days later (refresh hides it) | M | M | Clear message; auth-failed banner; connection test on save | FE |
