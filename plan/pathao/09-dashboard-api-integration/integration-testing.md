# Integration Testing (Pathao)

> Back to [README](../README.md). Shared approach: [../../steadfast/09-dashboard-api-integration/integration-testing.md](../../steadfast/09-dashboard-api-integration/integration-testing.md). Test levels: [testing-strategy](../07-implementation-plan/testing-strategy.md).

| Scenario | Level | Expected |
|---|---|---|
| Save → test → pick store | backend integration + component | `connected: true`, store saved |
| Wrong password | backend (nock 401 on both grants) | `ok:false`, auth message, credential paused |
| Book with zone | backend + MSW component | 201, quote shown before |
| Book without zone | backend | payload has no `recipient_city/zone/area` keys |
| Timeout on book | backend | 202 `unknown_booking`; no second POST recorded by nock |
| `order.created` resolves it | backend | status `booked`, consignment stored |
| Found it with mismatching id | backend | 422 `RESOLVE_MISMATCH` |
| Webhook wrong secret | backend | 401, no integration header |
| Webhook duplicate | backend | 200, one ShipmentEvent |
| Out-of-order events | backend | final status = highest rank |
| Two tenants | backend | tenant B's hook cannot change tenant A's shipment |
| Sandbox contract | nightly, env-gated | shapes equal recorded fixtures |
