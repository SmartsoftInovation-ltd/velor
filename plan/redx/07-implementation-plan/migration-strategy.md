# Migration Strategy (RedX)

> Phase 5 · Shared migrations 021–024: Steadfast [migration-strategy](../../steadfast/07-implementation-plan/migration-strategy.md).

| Step | What | Reversible |
|---|---|---|
| M-RX-1 | No data migration for settings: the `redx` section starts empty (definitions defaults) | n/a |
| M-RX-2 | If the shared Shipment model ships before RedX Sprint 02: migration `0NN-shipment-redx-fields` only widens the `provider` enum validator and adds no index (fields are optional). If RedX fields go into the first version, no migration | yes |
| M-RX-3 | Legacy `Merchant` docs with `serviceProvider` "RedX": **not migrated** (wrong shape; see [audit](../01-project-discovery/existing-courier-analysis.md#existing-redx-merchant-records)). A read-only platform script counts them per tenant for support | n/a |
| M-RX-4 | Legacy dashboard RedX options removed (no data) | revert commit |

Rollback: disable `redx.enabled` per tenant or the shared kill switch; RedX shipments stay readable; polling stops for disabled tenants.
