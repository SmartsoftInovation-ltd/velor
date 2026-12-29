# Migration Strategy (CarryBee)

> Shared stages and rollback: [Steadfast migration-strategy](../../steadfast/07-implementation-plan/migration-strategy.md).

## 1. Stages

There is no legacy CarryBee data, so no backfill and no legacy proxy.

| Stage | Change | Rollback |
|---|---|---|
| A | Redaction keys, interface extension, pure modules (no runtime effect) | revert commit |
| B | `carrybee` settings section (defaults, disabled) | section ignored when `enabled: false` |
| C | Shipment / batch / webhook-event / integration-state fields: added **in the same migration** that first creates those collections (Steadfast Sprint 2). If Steadfast's migration has already run, a follow-up migration changes the `{order:1}` partial index to `{active:true, kind:"forward"}` (drop + create, safe because no `kind` other than `forward` exists yet) | drop new fields (unused) |
| D | Hooks route `/hooks/carrybee/:webhookKey` | route returns 404 when disabled |
| E | Per-tenant enable (flag + `carrybee.enabled`) | disable; existing shipments keep syncing read-only |

## 2. Who is affected

Only tenants who enable CarryBee. Steadfast tenants see no change except the "Courier" filter in lists.

## 3. Rollback of a live tenant

Set `carrybee.enabled = false`: booking stops, polling continues for active shipments (read-only), webhooks are still stored. Kill switch `COURIER_CARRYBEE_ENABLED=false` stops all calls; active shipments are then frozen until it is turned back on.

## 4. Production release procedure

1. Deploy stages A-D with CarryBee disabled everywhere.
2. Run contract tests against the sandbox from CI with the sandbox secrets.
3. Enable the internal pilot tenant (sandbox) for 7 days.
4. Enable one seller live; watch [Definition of Done release checks](../10-developer-work-procedure/definition-of-done.md#release-level).
