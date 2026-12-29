# Migration and Rollback (Pathao)

> Back to [README](../README.md). Shared stages and release procedure: [../../steadfast/07-implementation-plan/migration-strategy.md](../../steadfast/07-implementation-plan/migration-strategy.md).

## 1. Stages

| Stage | What | Rollback |
|---|---|---|
| M0 | Hotfix logs (Sprint 00) | Revert the PR (no data) |
| M1 | Settings migration `0NN-pathao-settings-v2` (environment, new fields, drop old token key) | Down: copy `environment` back to `baseUrl`; old code reads `baseUrl` again (the field is kept, read-only, for one release) |
| M2 | New provider live for flagged tenants; legacy routes proxy to new handlers | Flag off → legacy class path again (still present) |
| M3 | Webhook handler switched to the new body (same URL) | Feature flag `pathaoWebhookV2` per tenant; off → legacy handler (which is a no-op today, so nothing is lost by rolling back except updates) |
| M4 | Backfill: for orders with `courier.name = "pathao"` and a `trackingId`, create `Shipment{source:"legacy", status from one order-info read}` | Delete `source:"legacy"` shipments |
| M5 | Remove legacy Pathao code, routes, tests; delete `baseUrl` from the section | Git revert |

## 2. Who is affected

| Who | Effect | Action |
|---|---|---|
| Sellers with Pathao configured by the platform | Settings now visible to them | Notice in the dashboard |
| Sellers whose `baseUrl` is not one of the two Pathao URLs | Pathao disabled by M1 | Platform fixes, re-enables |
| Orders booked by the legacy code that lost their consignment id (D3) | Cannot be backfilled (no lookup by our id) | One-off report: orders in `CourierPending` with `courier.name = "pathao"` and no `trackingId` → staff check the portal |

## 3. Data checks (read-only scripts)

1. Count tenants per `baseUrl` value before M1.
2. After M4: every `Order.courier.trackingId` for Pathao has exactly one Shipment.
3. Daily during pilot: `unknown_booking` older than 24 h = 0.
