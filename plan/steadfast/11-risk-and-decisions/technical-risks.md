# Technical Risks

> Phase 6 · Likelihood/impact: H/M/L. Updated 2026-12-22 after the portal verification (S4): R1–R4 revised, R18–R20 added.

| ID | Risk | L | I | Mitigation | Owner |
|---|---|---|---|---|---|
| R1 | No Steadfast sandbox (**confirmed absent**, S4) → real behaviour verified late | H | M | Stub server + nock built from S4 examples; controlled real parcels on UAT, only after KYC is approved (R18, Q1) | PO / QA |
| R2 | Webhook payloads differ from the S4 examples (only 3 of 9 events have a full JSON example; `user_update` has none) | M | L | Store raw first; parser tolerant; unknown events ignored; polling is truth (ADR-005); capture real payloads in Sprint 5 | BE2 |
| R3 | Bulk request/response differs from S4 (`{"data":[…]}` on `/bulk-order/extended`) | L | M | Resolved by S4 (ADR-014); contract test on first real call; fallback to sequential singles behind flag | BE1 |
| R4 | Rate limit / auth lock-out: **10 failures in 5 min from one address + key → `429` for 60 min, even with correct keys** (official, S4). Limits 1,000/min, 6,000/min booking | M | H | Never retry 401/403; pause the tenant on the first 401; on `429` pause the key for 60 min; per-key token bucket; test button limit. All replicas share one egress address, so one tenant's bad keys can lock only that key, but every replica must honour the pause (Redis) | BE1 |
| R5 | Realtime updates lag or drop (pub/sub bridge) | L | L | UI refetch on focus + polling intervals; events are hints | FE1 |
| R6 | Auto order-status mapping surprises sellers (e.g. `cancelled` vs stock) | M | H | Off by default; never auto-cancel; manual stock-in only | PO |
| R7 | Two tenants share one Steadfast account → invoice collisions / cross-visibility | L | H | Key-hash uniqueness check at save; docs | BE1 |
| R8 | Mongo transaction + tenantPlugin edge cases | L | M | Day-1 spike in Sprint 2; provisioning already uses transactions | BE1 |
| R9 | Secrets plaintext at rest (DB dump leaks all sellers' keys) | M | H | Confirm at-rest + backup encryption; platform task to re-enable field encryption (ADR-006) | DevOps |
| R10 | Backfill (022) maps legacy `courier.status` incorrectly | M | L | Legacy shipments start `booked`, polling corrects within 1 cycle | BE2 |
| R11 | Order-status extraction regresses stock logic | M | H | Extract with zero behaviour change; existing tests + new characterisation tests first | BE1 |
| R12 | Steadfast changes API (doc auto-updates every 5 min) | M | M | Normaliser tolerant; contract tests against fixtures; re-verify sources before each release | Tech lead |
| R13 | Multiple API replicas run cron jobs twice | M | M | Redis locks (ADR-013) + deterministic jobIds | BE2 |
| R14 | Contact PDF with portal passwords circulates | H | H | Move to password manager, rotate passwords (owner action) | Owner |
| R15 | Polling cost grows with stale shipments | L | M | Stop rules (final + 7 d, 45 d cap) | BE2 |
| R16 | Hard-deleted orders leave orphan shipments | L | L | Block delete with active shipment; UI shows "order deleted" | BE1 |
| R17 | Staff confusion during dual UI period | M | L | Per-tenant flag hides legacy menu; redirects | FE1 |
| R18 | Steadfast merchant account **KYC not submitted: "Parcel booking is on hold"**; payment page shows the account as Pending; portal password expired (S4 report §1.1) | H | H | Owner submits NID/KYC and changes the portal password before Sprint 3; no real parcel (UAT or pilot) until the hub approves. API returns `403` for this state — surface it clearly | Owner |
| R19 | Steadfast callback URL points to **`https://cyclone-mern2403.onrender.com/api/v1/order/webhook`**, not Velor (Pathao's to `zcommerce-h4ja.onrender.com`). Parcel status and, via `consignment_update`, customer addresses go to a host Velor does not run | M | H | Owner confirms who runs these hosts (Q13). If unknown, replace with the Velor URL (or clear it) and rotate the webhook token now, before any development | Owner |
| R20 | The portal's only API key is **"Never used"**, yet live tenants book with stored keys → the live system may use keys from another Steadfast account | M | H | Confirm which account the live TenantSettings keys belong to (Q14) before migration 022 backfills shipments and before any real test | Owner / Platform operator |
