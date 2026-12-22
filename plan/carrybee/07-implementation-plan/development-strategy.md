# Development Strategy (CarryBee)

> Phase 5 · Shared approach (strangler, flags, release): [Steadfast development-strategy](../../steadfast/07-implementation-plan/development-strategy.md).

## 1. Approach

1. **Pure code first, now.** The CarryBee client, mapper, normaliser, status table, webhook parser and the shared interface extension can be built today on top of the committed provider framework, independent of the Steadfast Shipment work.
2. **Settings and stores next.** They need only the settings framework (built) plus two small controllers; sellers can onboard in the sandbox before booking exists.
3. **Booking after the shared Shipment core.** CarryBee booking plugs into ShipmentService once Steadfast Sprint 2 lands, with CarryBee's fields added to the Shipment schema **in that same sprint** (G11).
4. **Webhook infrastructure moves earlier.** Steadfast deferred webhooks; CarryBee cannot (bulk results). The shared raw-body route, `CourierWebhookEvent` store and processing job are built in CB Sprint 3 and reused by Steadfast ADR-017 later.
5. **The sandbox is the contract.** Every endpoint gets a contract test against `https://sandbox.carrybee.com` before its feature is enabled.

## 2. Implementation sequence

| Order | Work | Depends on |
|---|---|---|
| 1 | Redaction keys (G1, G2) | - |
| 2 | Interface extension (CRB-002) + registry entry | - |
| 3 | `carrybeeStatus`, `carrybeeMapper`, `carrybeeResponse`, `carrybeeWebhook` (pure) + fixtures | 2 |
| 4 | `carrybeeClient` + provider + sandbox contract tests (reads, store, create, cancel) | 3, sandbox credentials |
| 5 | Settings section, tester, store service/routes, location routes, settings UI | 4 |
| 6 | Shipment schema fields + single booking through ShipmentService | Steadfast Sprint 2, 5 |
| 7 | Webhook route + store + process + reread + polling; bulk async | Steadfast Sprint 3 queue, 6 |
| 8 | Cancel, reverse pickup, exchange, money fields, UI actions | Steadfast Sprint 4 UI shell, 7 |
| 9 | Pilot (sandbox → live) and GA | 8 |

## 3. Parallel work

- Steadfast Sprint 2 (models, booking API) ‖ CB Sprint 1 (pure code) ‖ CB Sprint 2 settings UI.
- In CB Sprint 3: webhook infra (BE1) ‖ bulk async (BE2) ‖ CarryBee book-modal fields (FE).

## 4. Release strategy

Per-tenant flag (Steadfast ADR-009) plus `carrybee.enabled`. Pilot: one internal tenant in sandbox for a full week, then one seller live. Kill switch `COURIER_CARRYBEE_ENABLED`.
