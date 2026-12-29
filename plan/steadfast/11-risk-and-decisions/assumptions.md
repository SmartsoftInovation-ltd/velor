# Assumptions

> Phase 6 · Each assumption is something the plan relies on without proof. If one proves false, follow the "if false" column.
> Updated 2026-12-22 after the portal verification (S4): A3, A8, A9, A13 confirmed or revised; A15–A16 added.

| ID | Assumption | Basis | If false |
|---|---|---|---|
| A1 | Each tenant uses its own Steadfast merchant account | Settings are per tenant; invoice uniqueness per account | Add tenant-specific invoice suffixes; rethink rate buckets |
| A2 | Only web/POS **Orders** are shipped, not retail/wholesale **Sales** | Only Order has courier fields; legacy UI lists Orders | Add a `sales` source to Shipment (`order` becomes polymorphic) |
| A3 | ~~Steadfast webhooks exist, use Bearer auth and carry `consignment_id`/`invoice`/`status`~~ **Confirmed (S4)**, plus `X-Signature` HMAC-SHA256 and `Idempotency-Key` (ADR-017). Remaining assumption: real payloads of the 6 events without a JSON example match their descriptions | S4 webhook page | Polling still works; webhook route stores raw for analysis |
| A4 | `invoiceId` format `<prefix>-<8 hex>` always matches SF invoice rules (`[A-Za-z0-9_-]`, ≤ 100, S4) | `order.controller.js:232` | Mapper sanitises (`[^A-Za-z0-9_-]` → `-`) and refuses > 100 chars (Steadfast would truncate, breaking idempotency) |
| A5 | `finalAmount` already includes the delivery charge the customer pays | Order totals logic | COD rule adjusts |
| A6 | Steadfast routes deliveries by free-text address (no zone ids) | S1/S2 field list | Add zone mapping like Pathao |
| A7 | Sellers have a standing pickup arrangement | No pickup in booking flow | Add pickup request (needs `address_id` source) |
| A8 | Delivery charge per parcel arrives **only** in the `delivery_status` webhook (`delivery_charge`); no charge API (S4) | S4 webhook example | Derive from `/payments/{id}` per-parcel lines if the webhook misses |
| A9 | Payments **and webhook** timestamps (no offset) are Asia/Dhaka; parcel dates end in `Z` (UTC) | S4: `ping` +06:00, parcel dates `Z`, payment/webhook dates no zone | Adjust parser |
| A10 | Redis and Mongo replica set exist in every environment | Current infra | No change needed |
| A11 | One worker process type can run all courier jobs | Volume estimates | Split queues per job type |
| A12 | Polling volume stays far under 1000 req/min per key | Estimate in polling-alternative.md | Lengthen intervals |
| A13 | ~~`S2` Postman collection and `S1` Google Doc are Steadfast-official~~ Superseded: the portal's own API guide (S4) is now the primary source; S1/S2 are kept for history | S4 | — |
| A14 | Team works in 2-week sprints with ~5 people | Sizing only | Re-plan sprint scope, not order |
| A15 | Steadfast's portal guide (S4) describes the production API accurately; there is no versioned changelog | Portal page read 2026-12-22 | Contract tests against fixtures; re-read the guide before each release (R12) |
| A16 | The owner's Steadfast account can complete KYC before Sprint 3 | R18 | Real-parcel checks slip to Sprint 5; v1 GA waits for one successful real booking |
