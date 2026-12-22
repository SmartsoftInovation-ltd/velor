# Migration and Rollback Strategy

> Phase 5 · Replaces the legacy courier implementation without breaking dependants ([dependency-analysis.md](../01-project-discovery/dependency-analysis.md)). Data migrations detailed in [database-design.md §7](../05-architecture/database-design.md#7-migration-strategy-data).

## 1. Stages

| Stage | What changes | Legacy state | Exit criteria |
|---|---|---|---|
| S0 Hotfix | Remove response logging (D2) | Running | Deployed |
| S1 Foundation | Models, indexes (021), client, settings fields | Running, untouched | Registry + isolation tests green |
| S2 Parallel run | New routes + worker live, `courierV2` off; migration 022 backfills shipments; polling runs for backfilled shipments (read-only to SF) | Running; legacy booking still writes `order.courier` | Backfill counts match `order.courier.name=steadfast` counts per tenant |
| S3 Pilot | `courierV2` on for pilot tenants: new menu, legacy menu hidden; legacy routes proxy to new service | Proxied | 2 weeks, zero duplicate parcels, no P1 bugs |
| S4 General availability | `courierV2` on for all; 023 permission grants; legacy dashboard routes redirect | Proxied, `Deprecation` header | 2 weeks stable |
| S5 Retirement | Delete legacy Steadfast class, Merchant CRUD, old tables, CourierReturn broken controller; run 024 | Removed | Tests green, 410 window passed |

## 2. Who is affected and how

| Dependant | Handling |
|---|---|
| Pathao booking/webhook | Untouched; shares `order.courier` subdoc — new fields are additive |
| Storefront `/shop/track` | `courier.name`, `courier.trackingId` still written (tracking code) |
| `getAllPendingOrders`, `getCourierInfo`, `couriersendedorders` | Keep working; replaced in UI by Ready/Shipments, removed later if unused |
| Courier send report (`/invoice/courier-sendinfo`) | Unchanged; reads `courier.name` |
| Stock ledger (`CourierReturn`) | Starts receiving real records from FR-RT-5 |
| Seller dashboards with bookmarks to old URLs | Redirects for one release |
| Roles missing `courier-delivery:add` | Migration 023 |

## 3. Rollback

| Stage | Rollback action | Data impact |
|---|---|---|
| S1 | Redeploy previous build; indexes harmless (drop optional) | none |
| S2 | Disable worker + cron (`COURIER_POLL_CRON=off`, stop `worker:courier`); delete `source:"legacy"` shipments if needed | Order data untouched (022 only sets `courier.shipmentId`) |
| S3/S4 | Flip `courierV2` off per tenant → legacy UI returns; legacy routes stop proxying (env `COURIER_LEGACY_PROXY=false`) | Shipments booked via new path keep `order.courier` filled, so legacy screens still show them |
| S5 | Revert code deploy (git); Merchant secrets are gone by design — legacy booking already reads settings, so nothing depends on them | Irreversible part limited to 024 |
| Emergency (Steadfast-related incident) | `COURIER_STEADFAST_ENABLED=false` → all calls stop, booking returns 503 `COURIER_DISABLED`, UI banner | No data change |

Rule: every migration has `down` notes recorded in its result, and is rehearsed on a copy of UAT data before production.

## 4. Production release procedure

1. Freeze: confirm open questions Q1–Q3, Q13 and Q14 answered; release notes drafted. Each pilot tenant's Steadfast account has KYC approved and its portal callback URL set to our hook URL (one URL per account — this replaces whatever was there).
2. Backup: Mongo snapshot of affected collections (`orders`, `tenantsettings`, `merchants`, `courierreturns`).
3. Deploy API (flag off) → `/healthz` green.
4. Deploy `worker:courier` service in Dokploy (new service, same image, command `npm run worker:courier`).
5. Run migrations per tenant: `npm run migrate -- --tenant <slug>` for 021, 022, 023; check `migrations` collection results.
6. Smoke: Courier Settings loads for one tenant; Test connection; no booking.
7. Enable pilot tenants (`courierV2`).
8. Watch for 48 h: API error rate, unknown_booking count, webhook auth and signature failures, hours since last signed webhook per tenant, 429 lock-outs, queue depth.
9. Proceed to GA per stage table.

## 5. Data reconciliation checks (scripts, read-only)

- Orders with `courier.name="steadfast"` and `trackingId` vs shipments `source:"legacy"` per tenant.
- Shipments `booked`+ without `consignmentId` (should be 0 except legacy with missing raw).
- Orders with two active shipments (must be 0 — index guarantees).
