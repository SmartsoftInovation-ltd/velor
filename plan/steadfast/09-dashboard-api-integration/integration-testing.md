# Integration Testing (dashboard ↔ API ↔ Steadfast)

> Phase 4 · Full strategy in [testing-strategy.md](../07-implementation-plan/testing-strategy.md). This page lists the end-to-end checks per mapping row.

## Layers

| Layer | Tool | Steadfast |
|---|---|---|
| Backend integration | Jest + supertest + `useIntegrationApp({strict:true})` | nock (`disableNetConnect`) with fixtures in `backend/tests/fixtures/steadfast/` |
| Worker | Jest calling exported `processCourierJob` | nock |
| Contract | `tests/contract/openapi.test.js`, `routeMatrix.test.js` | — |
| Dashboard | vitest + Testing Library, `vi.mock("./api")` | — |
| E2E (UAT) | Manual script below (Playwright later) | Real API on a test account, booking only with QA approval |

## Fixture set (to create)

Shapes come from the merchant-portal API guide ([report](../04-api-guide/sources/courier-api-report-2026-12-22.md)) unless marked *inferred*.

`create_order.success.json`, `create_order.service_alert.json`, `create_order.400_errors.json`, `create_order.401.json`, `create_order.403_kyc.json`, `create_order.422.json`, `create_order.429_lockout.json`, `create_order.suspended.json` (`SERVICE_TEMPORARILY_SUSPENDED`), `create_order.unavailable_retryable.json`, `create_order.duplicate.json` (*inferred* — U7), `bulk_extended.mixed.json` (success + error sentences, out of order), `bulk_legacy.mixed.json` (error as JSON string incl. `THIS_INVOICE_ALREADY_EXISTS`), `status.<each of 12 statuses>.json`, `status_return.<each of 6 return statuses>.json`, `status_by_invoice.json`, `trackings.json`, `parcel_states.return_requests.json`, `balance.json`, `balance.negative.json`, `return.created.json` (201), `return.422.json`, `returns.page1.json` (*inferred*), `payments.list.json` (`status: 1`), `payment.detail.json` (*inferred*), `webhook.delivery_status.json`, `webhook.tracking_update.json`, `webhook.consignment_update.json`, `webhook.cancel_request.json` (*inferred*), `webhook.return_request.json` (*inferred*), `webhook.payment_request.json` (*inferred*), `webhook.unknown_type.json`, `html_gateway_error.html`. Each webhook fixture has a helper that signs it (Bearer + `X-Signature`) with the test token.

## Mapping-row checks (examples)

| Row | Test |
|---|---|
| Test connection | 200 → `{ok:true,balance}`; 401 → `{ok:false,reason:"AUTH_FAILED"}` and `CourierIntegrationState.authStatus=failed`; 403 → `RESTRICTED`; SF 429 → `RATE_LIMITED` with `retryAt` and no further SF call for 60 min; 6th test in 10 min → 429 |
| Book one | nock success → 201, Order.courier.trackingId = tracking_code, ShipmentEvent created, audit queued; double POST concurrently → one 201 + one 409, nock called once |
| Book timeout | nock `.delayConnection(31000)` → 202 unknown_booking; reconcile job with status_by_invoice nock → booked |
| Duplicate invoice | create returns duplicate; reconcile finds it → booked without second create |
| Bulk | 250 orders → 3 chunks to `/bulk-order/extended`; 200 with mixed items → counts correct, matched by invoice; retry-failed only resends failures |
| Webhook | valid token + signature → 200 within 1 s, event stored, worker enqueues a poll and stores `deliveryCharge`; same `Idempotency-Key` twice → one event; bad token or bad signature → 401, no body stored; other tenant's key → its own shipment untouched |
| Webhook events | `cancel_request` → attention item; `consignment_update` → sync; `payment_request` → payouts-sync; `user_update` → ignored |
| Polling | due shipment → sync job → status_by_cid nock → status applied, nextPollAt set per bucket |
| Cancel request | `booked` → 200 flag set; `in_transit` → 422 `ACTION_NOT_SUPPORTED` (UI offers Recall instead) |
| Recall | `in_transit` → create_return_request nock 201 → returnRequest saved; second request → 409; `delivered` → 422 `RECALL_NOT_ALLOWED` without an SF call; SF 422 → `RECALL_NOT_ALLOWED` with SF reason |
| Return progress | `cancelled` shipment → poll `status_with_return_status_by_cid` → `cancelled_return_received` → listed in "To receive" |
| Receive | lines → CourierReturn docs + stock incremented once; repeat → 409 |
| Logs | API log entries contain no `Api-Key`/`Secret-Key` values; phone masked |
| Storefront | `/shop/track` returns `courier:"steadfast"`, `trackingNumber` = tracking_code |

## UAT manual script (once per release)

0. Pre-check: the test account's KYC is approved (otherwise booking is on hold, R18) and nobody else's callback URL is in its webhook settings (Q13).
1. Settings: enter test-account keys → Test → Enable → generate webhook token → configure portal (Callback URL + Auth token).
2. Create a web order for a staff member's own address, confirm it.
3. Ready to Ship → Book → verify consignment in Steadfast portal.
4. Wait for webhook (or Refresh) → status updates; Integration Logs show the webhook with `authOk` and `signatureOk` true.
5. Cancel in the Steadfast portal (no API) → sync shows `cancelled`.
6. Record consignment id in release notes. No other real parcels.
