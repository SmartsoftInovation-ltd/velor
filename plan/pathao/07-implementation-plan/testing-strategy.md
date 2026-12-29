# Testing Strategy (Pathao)

> Back to [README](../README.md). Shared pyramid, scenarios and gates: [../../steadfast/07-implementation-plan/testing-strategy.md](../../steadfast/07-implementation-plan/testing-strategy.md).

## 1. Unit (pure, ≥ 95 % lines)

| Module | Must cover |
|---|---|
| `pathaoMapper` | Each limit at both edges (name 2/3/100/101, address 9/10/220/221, weight 0.49/0.5/10/10.01), phone normalisation, null ids omitted, COD rounding + prepaid 0 |
| `pathaoStatus` | All 24 events; rank guard; unknown event/slug → unchanged; table checked against `SHIPMENT_STATUSES` |
| `pathaoWebhook` | Missing / wrong / right secret (constant-time path); previous secret within 48 h; parse of each fixture; dedupe key stable across key order |
| `pathaoResponse` | Each row of [errors.md](../04-api-guide/request-response/errors.md); `<br>` stripped |
| `pathaoTokenManager` | Fresh, near-expiry refresh, refresh 401 → password grant, both fail → pause, lock contention, Redis down, key includes credential hash |
| `pathaoClient` (nock) | Bearer header, 401 → invalidate + one repeat, 429 → pause, timeout on write → uncertain, no secret in captured logs |

## 2. Integration (Mongo memory server + nock)

Settings save/test/stores; booking booked / rejected / uncertain → webhook resolves; Found it / Not in Pathao; bulk single mode with mixed results; webhook 401 / duplicate / out of order; tenant isolation (tenant B's webhook key cannot touch tenant A's consignment); migration M1 on each `baseUrl` case.

## 3. Sandbox and stub

| Layer | Use |
|---|---|
| Stub server (nock fixtures from S4) | All CI tests |
| **Pathao sandbox** (contract tests, `npm run test:contract:pathao`) | Runs only when `PATHAO_SANDBOX_*` env vars are set; nightly, never on PRs from forks. Checks: token, stores, city/zone/area, price-plan, create order, order info. Records shapes into `tests/fixtures/pathao/recorded/` (secrets stripped) |
| Bulk endpoint proof (before PQ7 = yes) | Sandbox: 3 good + 1 bad item → observe whether `order.created` arrives for each good item with `merchant_order_id` (needs sandbox webhooks, U12) |
| Live TEST buttons | Owner presses each event's TEST in the portal during pilot; Velor log must show 24 verified deliveries |

## 4. Log-scan gate

Every Pathao test file runs with console capture; a shared helper fails the test if any fixture secret, password, token, full phone or the integration secret appears.

## 5. Failure recovery

Kill the worker mid-bulk → restart resumes pending items; Redis flush → tokens re-issued once; webhook storm (1,000 events) → all stored, processed in order of `timestamp`.
