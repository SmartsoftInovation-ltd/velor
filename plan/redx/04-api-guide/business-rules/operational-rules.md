# Operational Rules

> [API guide](../README.md) · RedX facts from S4; the rest are Velor rules.

| # | Rule | Source |
|---|---|---|
| O1 | One active shipment per order (shared unique index) | shared ADR-001/003 |
| O2 | A create that ends uncertain is **never resent by the system**. Staff either attach the tracking id they find at RedX or confirm "not booked at RedX", which allows a new attempt with invoice `-R<n>` | [RDX-006](../../11-risk-and-decisions/architecture-decisions.md) |
| O3 | Live bookings need: mode `live`, live token, default or chosen pickup store, area id, weight-unit gate passed (platform flag `COURIER_REDX_WEIGHT_VERIFIED=true`) | RDX-004/005 |
| O4 | Bulk: one job per order in the shared courier queue, concurrency 1 per token, `COURIER_REDX_RPM_PER_TOKEN` (default 30). Orders without a single matching area are skipped as "Needs area" | [RDX-009](../../11-risk-and-decisions/architecture-decisions.md) |
| O5 | Cancel only from `booked` (RQ7); status changes only after a poll confirms | RDX-008 |
| O6 | Webhook = trigger to poll `GET /parcel/info`; body status is stored, never applied alone | [RDX-007](../../11-risk-and-decisions/architecture-decisions.md) |
| O7 | Delivery charge from `parcel.charge` (info); estimate from the calculator is display-only | RDX-012 |
| O8 | Times from RedX are UTC; the dashboard shows Asia/Dhaka | S4 §4.1 row 10 |
| O9 | Sandbox shipments never touch orders, stock, reports or analytics totals | RDX-004 |
| O10 | No payout/COD reconciliation for RedX in v1 (no API); `paid` only flags the shipment | S4 row 10, RDX-013 |
| O11 | Reverse parcels (`type`) are not booked in v1 | RDX-014 |
| O12 | The callback URL is saved in the RedX portal by the seller (or owner) before going live; until then polling alone keeps status current | S4 §5 "Before going live" |
| O13 | API version string `v1.0.0-beta` lives only in the platform base-URL settings | S4 header |
