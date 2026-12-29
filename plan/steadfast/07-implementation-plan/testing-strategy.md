# Testing Strategy

> Phase 5 · Uses the existing harness: Jest + supertest + in-memory replica-set Mongo + private Redis + nock (backend), vitest + Testing Library (dashboard). Never hits real Steadfast in automated tests.

## 1. Test pyramid

| Kind | Where | What | Count (est.) |
|---|---|---|---|
| Unit | `tests/unit/steadfast*.test.js`, `courierRateLimiter.test.js` | Mapper (phone normalisation, field limits from S4 — reject, never truncate — `{ } ; < > $` stripping, invoice charset, COD rules), status mapping (all 12 SF statuses + 6 return statuses + unrecognised), webhook verification (Bearer + HMAC over raw bytes) and parser (all 9 `notification_type`s + unknown), envelope normaliser (incl. `/payments` `status: 1`, bulk `error` as JSON string vs array), redaction, nextPollAt calc (≥ 60 s; relaxed when webhooks healthy) | ~100 |
| Integration | `tests/integration/shipments*.test.js` etc. | Routes end-to-end with nock: booking, conflicts, reconcile, bulk, sync, webhook, returns, finance, settings, logs | ~70 |
| Worker | `tests/worker/courier.worker.test.js` | Each job processor, tenant context, idempotent retries | ~20 |
| Contract | `tests/contract/openapi.test.js`, `routeMatrix.test.js` | All new routes documented, envelopes match | auto |
| Database | inside integration | Unique partial index blocks 2nd active shipment; event dedupe; TTL index exists; tenant prefixing | ~10 |
| Frontend | `*.test.tsx` beside components | States, permissions, bulk limit, COD reason, socket cleanup | ~40 |
| E2E | UAT manual script ([integration-testing.md](../09-dashboard-api-integration/integration-testing.md#uat-manual-script-once-per-release)) | Real booking on test account | 1 per release |

## 2. Required scenarios

| Area | Scenario | Expected |
|---|---|---|
| Idempotency | Two concurrent `POST /shipments` for one order | One SF call (nock `.once()`), one 201, one 409 |
| Idempotency | SF timeout then reconcile finds consignment | Booked, no second `create_order` |
| Idempotency | SF timeout, reconcile not found → retry | Second `create_order` with **same** invoice |
| Idempotency | Worker crashes after SF success, before DB write | Reconcile adopts (simulate by throwing in finalize) |
| Retry | 5xx on reads | 3 attempts then failure counted |
| Retry | 401 | Zero retries; tenant paused; subsequent calls fail fast without HTTP |
| Retry | 403 | Zero retries; `authStatus=restricted`; owner notified |
| Retry | 429 | **No retry**; tenant paused 60 min (`pauseReason=lockout`); calls fail fast until then |
| Retry | Repeated bad keys (e.g. 20 test clicks) | Never more than 5 SF calls in 10 min → SF lock-out threshold (10 in 5 min) never reached |
| Service | `SERVICE_TEMPORARILY_SUSPENDED` | Provider paused for all tenants; probe job clears it; no booking calls meanwhile |
| Service | `SERVICE_AVAILABILITY_UNAVAILABLE` with `retryable:true` | `unknown_booking`, retried with the **same** invoice |
| Service | 200 with `service_alert` | Shipment booked; `serviceAlert` stored and returned |
| Booking | `{"status":400,"errors":{...}}` | `failed` with fields; no reconcile (nothing booked) |
| Booking | Address of 491 chars / invoice with `#` / note with `<` | Rejected or stripped locally; SF not called with a value it would truncate |
| Bulk | Extended endpoint, 200 with mixed `success`/`error` items, items out of order | Each matched by invoice; failures carry SF's sentences |
| Bulk | Item `THIS_INVOICE_ALREADY_EXISTS` | Reconcile via `status_by_invoice`, adopted |
| Webhook | Valid / invalid token / previous token within 48 h / after 48 h | 200 / 401 / 200 / 401 |
| Webhook | Valid token, missing or wrong `X-Signature`; body changed by one byte | 401, nothing stored but `authOk:false` |
| Webhook | Signature computed over re-serialised JSON instead of raw bytes | Test proves we verify raw bytes (whitespace-different body still verifies) |
| Webhook | Duplicate delivery (same `Idempotency-Key`) | One event row |
| Webhook | Response time with a slow Mongo (500 ms) | Still 2xx < 5 s; processing in worker |
| Webhook | `delivery_status` | `deliveryCharge` stored; immediate poll enqueued; order status only after the poll confirms |
| Webhook | `cancel_request` / `consignment_update` / `return_request` / `payment_request` | Flag set / sync enqueued / return status updated / payouts-sync enqueued |
| Webhook | `pickup_request`, `user_update`, unknown type | 200, stored `ignored` / `unrecognised` |
| Webhook | Older `updated_at` after newer | Ignored as stale |
| Webhook | Final → non-final | Ignored (no regression) |
| Webhook | Unknown payload shape | 200, stored `unrecognised` |
| Polling | Scheduler runs twice in same slot | Jobs deduped by jobId |
| Polling | Redis flushed | Next scheduler run rebuilds from `nextPollAt` |
| Tenant isolation | Tenant A token + tenant B shipment id | 404 |
| Tenant isolation | Webhook to A's key with B's consignment id | No change to B |
| Tenant isolation | Worker job stamped A cannot read B | strict-mode error or empty |
| Security | Console capture during booking contains no API key/secret value | Pass |
| Security | Settings GET never includes `value` of secrets | Pass |
| Security | User without `courier-delivery:add` books | 403 |
| Order status | autoUpdate on: `delivered` → Order Delivered; manual change after last sync → no override | Pass |
| Order status | autoUpdate on: `delivered_approval_pending` | Shipment `awaiting_approval`; order unchanged; not counted as delivered COD |
| Returns | Recall on `in_transit` | `create_return_request` called; `returnRequest.status=pending` |
| Returns | Recall on `delivered` | Not offered (`actions`); direct API call → 422 `RECALL_NOT_ALLOWED` without calling SF |
| Returns | SF 422 on recall (already coming back) | 422 `RECALL_NOT_ALLOWED` with SF's reason |
| Returns | `cancelled` shipment polled with return status → `cancelled_return_received` | Appears in "To receive" |
| Stock | Receive return twice | Second 409, stock incremented once |
| Compatibility | Existing Pathao tests | Unchanged and green |
| Compatibility | `/shop/track` response fields | Unchanged |
| BUG-073 | Existing `test.failing` | Converted to a passing test against the new path |

## 3. Mocked courier responses and "sandbox"

Steadfast has no sandbox (U2, confirmed in the portal guide, which warns that its sample calls book a real parcel). Developers use:

1. **nock fixtures** in `backend/tests/fixtures/steadfast/` (list in [integration-testing.md](../09-dashboard-api-integration/integration-testing.md#fixture-set-to-create)).
2. **Local stub server** (proposal, dev only): `backend/scripts/steadfastStub.js` — tiny Express app implementing the v1 routes with in-memory consignments and a `/__advance/:cid/:status` helper to simulate deliveries and fire webhooks at the local API. Point a dev tenant's `baseUrl` at `http://localhost:4010/api/v1`. (The `baseUrl` setting already exists; allow `localhost` only when `NODE_ENV !== production`.)
3. **UAT** with a real test account, booking only with QA approval, every test parcel recalled with a return request before delivery (ADR-015), or cancelled through Steadfast support if already out for delivery. Blocked until the account's KYC is approved (R18).

The stub signs its webhooks exactly as Steadfast does (Bearer token + hex HMAC-SHA256 of the raw body in `X-Signature`, `Idempotency-Key`, `User-Agent: Steadfast-Webhook/1.0`) and can replay the same delivery to test dedupe. Fixture payloads come from the portal guide examples ([report](../04-api-guide/sources/courier-api-report-2026-12-22.md)); events without a published example (`cancel_request`, `return_request`, `payment_request`, …) are built from the field lists and marked `inferred` in the fixture file name.

## 4. Load tests

`backend/perf` tooling + stub server: 30 k active shipments across 200 tenants; scheduler + 4 workers; verify per-key rate ≤ 800/min, poll lag < 10 min, Mongo scheduler query uses `sync.nextPollAt` index (explain). Bulk: 10 concurrent batches × 500.

## 5. Failure-recovery tests

Kill worker mid-bulk → batch completes after restart; Steadfast stub returns HTML 502 for 10 min → no data corruption, alerts fire; Redis restart → queues rebuild.

## 6. Coverage gates

Follow `jest.config.js` thresholds; add per-file thresholds: `steadfastMapper.js`, `steadfastStatus.js`, `shipment.service.js` ≥ 95 % lines (money and idempotency code).
