# Development Strategy

> Phase 5 · How to build it. Sprint breakdown: [sprint-overview.md](../08-sprints/sprint-overview.md).

## 1. Approach

- **Strangler pattern**: build the new module beside the old one, switch the UI per tenant with a flag, then retire legacy code. Never edit the old Steadfast class in place except to stop the header leak on day one (hotfix, see §4).
- **Backend first, contract-driven**: OpenAPI entries + Joi schemas + nock fixtures before UI.
- **Vertical slices** after the foundation: settings → single booking → sync → bulk → returns/finance → retirement.
- **Feature flags**: global env `COURIER_STEADFAST_ENABLED`; per tenant `steadfast.enabled`, `bookingEnabled`; per tenant UI switch `courierV2` (feature flag stored in `TenantSettings.general` or a new `features` section — decide in Sprint 1, ADR-009) to show new vs legacy screens during rollout.

## 2. Implementation sequence

### Database (Sprint 2)
1. Models: Shipment, ShipmentEvent, CourierBatch, CourierApiLog, CourierWebhookEvent, CourierPayout, CourierIntegrationState (+ registry test passes).
2. Additive fields: Order.courier, CourierReturn, settings definitions.
3. Migration 021 (indexes) — dry run on perf DB (`backend/perf`), explain plans for list + scheduler queries.

### Backend (Sprints 2–5)
1. `orderStatus.service.js` extraction (no behaviour change; existing order tests must stay green).
2. Steadfast client (timeouts, normalisation, redaction, rate limit, state) + unit tests with nock.
3. Provider + mapper + status table + webhook parser (pure functions, heavily unit-tested).
4. ShipmentService single booking + reconcile + routes H1–H3, H9–H11, H13.
5. Settings routes S1–S4 (+ `ownerEditable` per Q2).
6. Queue, worker, Redis pub/sub bridge → socket.
7. Sync service, webhook handler rewrite, poll scheduler, H12.
8. Bulk H4–H6.
9. Returns H14–H17, finance F1–F4, nightly jobs, attention H18, overview H19, logs S5, platform P1–P2.
10. Legacy route proxies → deprecation → removal.

### Frontend (Sprints 3–5)
1. `api.ts`, `queryKeys.ts`, `types.ts`, `shipmentMeta.ts`, `useCourierSocket`.
2. Settings page.
3. Ready to Ship + Book modal + OrderView panel + sticker update.
4. Shipments list + detail + timeline.
5. Bulk modals.
6. Attention, Returns, Payouts, Overview, Logs.
7. Sidebar/routes switch behind `courierV2`, redirects, legacy deletion.

### External API integration order
`ping` → `get_balance` (test) → `create_order` → `status_by_cid` / `status_by_invoice` / `trackings_by_invoice` → webhook (Bearer + HMAC, all 9 events) → `create_order/bulk-order/extended` (`{"data":[...]}`, ADR-014) → `status_with_return_status_by_cid` → return requests (recall) + `/parcel_states/return_requests` → payments + `/payments/{id}`.

Real calls need a Steadfast account whose KYC is approved (R18) and a callback URL in the portal that points at our hook (Q13).

## 3. Parallel work

| Track A (backend) | Track B (frontend) | Track C (QA/DevOps) |
|---|---|---|
| Models + migrations | Types/api skeleton against OpenAPI mocks | Fixture capture plan, test account request (Q1) |
| Client/provider | Settings page | nock fixture library |
| Booking service | Ready to Ship + modal | Worker deployment (Dokploy service) |
| Sync + webhook | Shipments list/detail | Log scan test, load test harness |
| Bulk | Bulk modals | UAT script |

Frontend can start once `openapi.yaml` entries exist (Sprint 2 end).

## 4. Day-one hotfix (before Sprint 1, separate tiny PR)

Remove `console.log("SteadFast create order response:", response)` at `backend/src/service/couriers/steadFast/SteadFastCourier.js:47` (D2 — leaks API keys to logs). One-line change, no behaviour change. Optional: map status into the enum to stop BUG-073 for current users if the new module is more than 2 weeks away (`orderStatus = "Courier"`).

## 5. Release strategy

1. Deploy backend with `courierV2` off everywhere; run migrations 021–023.
2. Enable for an internal test tenant on UAT → manual script.
3. Enable for 1–3 pilot sellers in production (they keep the legacy menu hidden).
4. Enable for all; legacy screens redirect.
5. After 2 weeks stable: remove legacy code; run 024 (purge Merchant secrets).

Production release procedure: [migration-strategy.md §4](migration-strategy.md#4-production-release-procedure).
