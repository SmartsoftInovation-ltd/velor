# Assumptions (Pathao)

> Back to [README](../README.md). Shared assumptions: [../../steadfast/11-risk-and-decisions/assumptions.md](../../steadfast/11-risk-and-decisions/assumptions.md). Each Pathao assumption has a test or check that would expose it.

| # | Assumption | Basis | How we find out | If wrong |
|---|---|---|---|---|
| A-P1 | The shared Shipment model, courier queue, webhook store and polling cron from Steadfast sprints 2–5 ship as designed | Steadfast plan | Steadfast sprint reviews | Pathao sprints 2–5 slip with them |
| A-P2 | Each tenant has its own Pathao merchant account | Same as Steadfast Q2 decision | Refuse duplicate credential hash at save | Webhook routing by consignment lookup across tenants (as Steadfast ADR-017 notes) |
| A-P3 | Location ids and store ids differ between sandbox and live | Separate systems | Compare one city list in each | Harmless (caches are per environment anyway) |
| A-P4 | A 401 on create means Pathao refused before creating anything | Usual OAuth behaviour | Sandbox: expired token on create | Treat 401 on create as uncertain instead |
| A-P5 | A bulk item Pathao rejects produces no `order.created` | S4 shows no failure event | Sandbox with one bad item | Matching still correct; deadline handles it |
| A-P6 | `GET /stores` pages with `?page=N` | Laravel-style pagination fields | Sandbox account with > 1 page (unlikely) | Only the first 1000 stores shown |
| A-P7 | City/zone/area lists are the same for every merchant in one environment | Reference data | Compare two accounts | Add credential hash to the cache key |
| A-P8 | `merchant_order_id` comes back unchanged in webhooks | S4 sample | Sandbox | Matching falls back to staff |
| A-P9 | The 3 return events, once ticked, fire for every return | S4 event list | Pilot | Safety-net polling + portal check |
