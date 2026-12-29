# Development Strategy (RedX)

> Phase 5 · Shared strategy (strangler pattern, per-tenant flag, TDD, small commits): Steadfast [development-strategy](../../steadfast/07-implementation-plan/development-strategy.md).

## Approach

1. **Ship what does not need the shared Shipment stack first.** Sprint 00 (seller connects RedX: settings, tester, card, legacy cleanup) and Sprint 01 (pure provider modules + fixtures + sandbox verification) can start now, in parallel with Steadfast Sprint 2.
2. **Plug into shared pieces as they land.** Sprint 02 (booking backend) follows Steadfast Sprint 2 (models, ShipmentService); Sprint 03 (UI, bulk, cancel) follows Steadfast Sprints 3–4 (worker, screens, bulk); Sprint 04 (webhook, go-live) follows Steadfast Sprint 5 (sync, webhook pipeline).
3. **Interface extensions land with tests that prove Steadfast is unchanged** (all `steadfast*.test.js` green in the same commit).
4. **Sandbox before live.** Every RedX fact we depend on is checked in the sandbox (testing-strategy §4) before the live gate opens.
5. **Rollout:** shared `courierV2` flag + `redx.enabled`; pilot with 1–2 tenants on live after the gates; RedX legacy options removed in Sprint 00 (they never worked).

## Order of risk burn-down

| Risk | Burned down in |
|---|---|
| Weight unit (RR2) | Sprint 01 sandbox gate |
| Error format (RR6), field types (RU2) | Sprint 01 sandbox capture |
| Token in logs (RR3) | Sprint 00 (`courierLog` keys) and Sprint 04 (morgan) — morgan change before any URL is generated |
| Duplicate parcels (RR1) | Sprint 02 (no-resend path + resolver) |
| Live token / profile (RR4) | Owner, from Sprint 00 |
