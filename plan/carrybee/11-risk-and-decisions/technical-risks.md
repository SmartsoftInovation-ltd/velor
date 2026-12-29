# Technical Risks (CarryBee)

> Phase 6 · Likelihood (L) / Impact (I): H, M, L. Steadfast risks R1-R20 that are shared (R5 realtime, R6 auto status, R8 transactions, R9 secrets at rest, R11 order-status extraction, R13 cron duplicates, R16 orphan shipments) apply unchanged: [Steadfast technical-risks](../../steadfast/11-risk-and-decisions/technical-risks.md).

| ID | Risk | L | I | Mitigation | Owner |
|---|---|---|---|---|---|
| CR-01 | Webhook signature method unknown → forged events could change shipments or COD | M | H | Trigger-only mode (CRB-008); tenant + `store_id` scoping; rate limit | BE2 |
| CR-02 | Bulk failure reported by position only → wrong item marked failed | M | H | One chunk in flight per account; positions stored first; E10 check before failing in unverified mode | BE2 |
| CR-03 | `merchant_order_id` not unique at CarryBee **and** E10 cannot look it up → a retry creates a duplicate parcel | M | H | Never auto-retry a write without a lookup; Needs Attention fallback; CU7/CU13 tested in CB-1 | BE1 |
| CR-04 | `transfer_status` values unknown → statuses missing or wrong | H | M | Normaliser + table from event names; unknown → `exception`, logged, collected in `unknownStatuses` | BE1 |
| CR-05 | Poor address → location matching → wrong area, delays, wrong fee | M | M | Manual override; "Location not confirmed" flag and metric; cache manual choices | FE1, BE1 |
| CR-06 | Missing or wrong weights → refused bookings or wrong fees | H | M | Weight source shown; tenant default; refuse > 25 kg; CQ4 | BE1 |
| CR-07 | Store approval takes long → go-live delayed | M | M | Owner creates the live store in the portal early (CO5) | Owner |
| CR-08 | Credential leak through logs: today's redaction does not know CarryBee header names (G1) | H if unfixed | H | Redaction change is the first CB-1 task, with tests | BE1 |
| CR-09 | Sandbox and live mixed (real parcels during tests, or sandbox keys in live) | M | H | One environment at a time; host guard in the client; `environment` on each shipment | BE1 |
| CR-10 | Unknown rate limits / lock-out → account blocked by retries | L | M | 120 req/min per key; never retry 401/403; pause on 429 | BE1 |
| CR-11 | Steadfast Sprints 2-4 slip → CarryBee booking blocked | M | M | CB-2/3/4 build the missing shared pieces from the shared design | Lead |
| CR-12 | Webhook retry policy unknown → missed events | M | M | Polling by health (6 h healthy, 30-60 min unhealthy) | BE2 |
| CR-13 | Cancel semantics unknown → staff believe a parcel is cancelled when it is not | M | M | "Cancel requested" until confirmed; refusal shown | BE2, FE1 |
| CR-14 | Reverse pickup / exchange events unknown → mislabelled states | M | L | Same table; UI labels per `kind`; sandbox/live test parcel in CB-4 | QA |
| CR-15 | Raw-body route change in `app.js` affects other routes | L | M | Route-scoped `express.raw`; app boot and hooks tests | BE2 |
| CR-16 | COD rounding disputes with customers | L | M | Preview note; `codOverride` stored; CQ3 | PO |
| CR-17 | Seller fails the webhook handshake (header pasted after saving in CarryBee) | M | L | Guide + UI hint; handshake can be re-run by saving again in CarryBee [UNVERIFIED] | FE1 |
| CR-18 | Shipment index already migrated by Steadfast without `kind` | L | M | Follow-up migration drops/recreates the partial index (safe while only `forward` exists) | BE1 |
| CR-19 | Callback for the CarryBee webhook set to a non-Velor host by someone (as seen for Steadfast and Pathao) | M | H | Owner saves the live webhook only with Velor's URL (CO5); settings shows "last event" so silence is visible | Owner |
