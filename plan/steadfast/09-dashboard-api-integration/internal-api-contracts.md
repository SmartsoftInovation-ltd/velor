# Internal API Contracts

> Phase 4 · Our own REST endpoints (dashboard ↔ backend). External Steadfast calls are only referenced, never exposed. Base: `/api/v1`. All tenant routes require `Authorization: Bearer <staff token>` + `x-tenant: <slug>` (added by `axiosSecure`). Envelope: `{status:"OK", statusCode, message, data}`; errors `{statusCode, message, code?}`.

## 1. Endpoint list

### Courier settings — mount `/courier-settings`

| # | Method | Path | Permission | Purpose | SF call |
|---|---|---|---|---|---|
| S1 | GET | `/courier-settings/steadfast` | `courier-merchant:view` | Masked settings, webhook URL, health | — |
| S2 | PATCH | `/courier-settings/steadfast` | `courier-merchant:edit` | Update fields (owner-editable subset) | — |
| S3 | POST | `/courier-settings/steadfast/test` | `courier-merchant:edit` | Test credentials (5/10 min) | `GET /get_balance` |
| S4 | POST | `/courier-settings/steadfast/webhook-token` | `courier-merchant:edit` | Generate/rotate webhook token; returns it **once** | — |
| S5 | GET | `/courier-settings/logs` | `courier-merchant:view` | API + webhook logs | — |

### Shipments — mount `/shipments`

| # | Method | Path | Permission | Purpose | SF call |
|---|---|---|---|---|---|
| H1 | GET | `/shipments/ready` | `courier-delivery:view` | Orders eligible to book (cursor) | — |
| H2 | POST | `/shipments/preview` | `courier-delivery:add` | Payload preview + validation | — |
| H3 | POST | `/shipments` | `courier-delivery:add` | Book one order | `POST /create_order` |
| H4 | POST | `/shipments/bulk` | `courier-delivery:add` | Start bulk batch (≤500) | `POST /create_order/bulk-order/extended` (worker, ADR-014) |
| H5 | GET | `/shipments/batches/:batchId` | `courier-delivery:view` | Batch progress + items | — |
| H6 | POST | `/shipments/batches/:batchId/retry-failed` | `courier-delivery:add` | Re-queue failed items | as H4 |
| H7 | GET | `/shipments` | `courier-delivery:view` | List (status, q, from, to, batch, cursor, limit) | — |
| H8 | GET | `/shipments/counts` | `courier-delivery:view` | Tab counts | — |
| H9 | GET | `/shipments/:id` | `courier-delivery:view` | Detail | — |
| H10 | GET | `/shipments/:id/events` | `courier-delivery:view` | Timeline | (cached) `GET /trackings_by_invoice/{invoice}` if stale > 5 min |
| H11 | GET | `/shipments/by-order/:orderId` | `order:view` | Shipments of one order (OrderView) | — |
| H12 | POST | `/shipments/:id/refresh` | `courier-delivery:edit` | Pull status + tracking now (1/60 s — SF caches status 60 s) | `GET /status_by_cid/{id}` (or `/status_with_return_status_by_cid/{id}` when cancelled / partly delivered), `GET /trackings_by_invoice/{invoice}` |
| H13 | POST | `/shipments/:id/retry` | `courier-delivery:add` | Retry a failed booking | `POST /create_order` |
| H14 | POST | `/shipments/:id/cancel-request` | `courier-delivery:edit` | Record cancel request + instructions | — (no API) |
| H15 | POST | `/shipments/:id/return-request` | `courier-return:add` | **Recall** an undelivered parcel (ADR-015); 422 `RECALL_NOT_ALLOWED` when delivered, already coming back or a request is open | `POST /create_return_request` |
| H16 | POST | `/shipments/:id/receive` | `courier-return:edit` | Confirm returned items → stock-in | — |
| H17 | GET | `/shipments/returns` | `courier-return:view` | Returns list; `tab=recalls\|coming-back\|to-receive\|received` | — (nightly `GET /get_return_requests`; polling `status_with_return_status_by_cid`) |
| H18 | GET | `/shipments/attention` | `courier-delivery:edit` | Needs-attention list, incl. SF cancel requests (`reason=provider-cancel-request`) | — (nightly `GET /parcel_states/return_requests`, `cancel_request` webhook) |
| H19 | GET | `/shipments/overview` | `courier-delivery:view` | Analytics for a date range | — |

### Courier finance — mount `/courier-finance`

| # | Method | Path | Permission | Purpose | SF call |
|---|---|---|---|---|---|
| F1 | GET | `/courier-finance/steadfast/balance` | `courier-delivery:view` | Balance (cached 5 min) | `GET /get_balance` |
| F2 | GET | `/courier-finance/steadfast/payouts` | `courier-delivery:view` | Synced payouts (cursor) | — (nightly `GET /payments`) |
| F3 | GET | `/courier-finance/steadfast/payouts/:paymentId` | `courier-delivery:view` | Payout + shipments matched by `invoice` | — (`GET /payments/{id}` at sync) |
| F4 | GET | `/courier-finance/cod-report` | `courier-delivery:view` | COD reconciliation; `format=csv` | — |

### Webhook (no staff auth)

| # | Method | Path | Auth | SF call |
|---|---|---|---|---|
| W1 | POST | `/hooks/steadfast/:webhookKey` | Bearer webhook token **and** `X-Signature` HMAC-SHA256 of the raw body (ADR-017) | inbound; 2xx within 5 s; 401 on failure (SF does not retry 4xx) |

### Platform console (platform auth)

| # | Method | Path | Role | Purpose |
|---|---|---|---|---|
| P1 | GET | `/platform/tenants/:id/courier/health` | any operator | Health card |
| P2 | GET | `/platform/tenants/:id/courier/logs` | any operator | Logs (same shape as S5) |
| — | existing | `/platform/tenants/:id/settings/couriers/steadfast[/test]` | superadmin | unchanged |

### Legacy (transition only)

`POST /courier/steadfast-create-order` and `/courier/steadfast-bulk-create-orders` → proxy to H3/H4 (ignore `merchantId`), add header `Deprecation: true`; removed in Sprint 6.

## 2. Contracts (representative)

### H3 · POST /shipments

Request:

```json
{ "orderId": "6790a0ffe4b0f1a2b3c4d001",
  "overrides": { "codAmount": 1000, "codReason": "Customer paid 60 advance by bKash", "note": "Call before delivery", "deliveryType": "home" } }
```

Validation: `orderId` ObjectId; `codAmount` 0–1 000 000 requires `codReason` (≤ 250) and `courier-delivery:edit`; `note` ≤ 480; `deliveryType` `home|hub`. The mapped payload is then checked against SF's limits (name ≤ 100, address ≤ 490, phone 11 digits `01…`, invoice `[A-Za-z0-9_-]{1,100}`, item description ≤ 255) because SF truncates silently.

Responses:

| HTTP | When | `data` / `code` |
|---|---|---|
| 201 | booked | `Shipment` (below); `serviceAlert` set when SF returned a `service_alert` |
| 202 | Steadfast slow/unclear → reconciling | `Shipment` with `status:"unknown_booking"` |
| 409 | already active shipment | `code: SHIPMENT_EXISTS`, `data: {shipmentId}` |
| 422 | not eligible / validation / SF rejected | `code: SHIPMENT_NOT_ELIGIBLE` (`reasons[]`) or `COURIER_VALIDATION_FAILED` (`fields{}`) |
| 422 | not configured | `COURIER_NOT_CONFIGURED` |
| 502 | SF auth failed (401) / account restricted (403: inactive, KYC) | `COURIER_AUTH_FAILED` / `COURIER_ACCOUNT_RESTRICTED` |
| 503 | SF lock-out (429, 60 min) / SF service suspended / kill switch | `COURIER_RATE_LIMITED` (`data.retryAt`) / `COURIER_SUSPENDED` (`data.alert`) / `COURIER_DISABLED` |

`Shipment` DTO (used by H3, H7, H9…):

```json
{
  "id": "6790a1c2e4b0f1a2b3c4d5e6",
  "orderId": "6790a0ffe4b0f1a2b3c4d001",
  "invoice": "SL-1A2B3C4D",
  "provider": "steadfast",
  "status": "booked",
  "bucket": "booked",
  "providerStatus": "in_review",
  "consignmentId": "1424107",
  "trackingCode": "15BAEB8A",
  "trackingUrl": "https://steadfast.com.bd/tl/a1b2c3d4",
  "recipient": { "name": "Rahim Uddin", "phone": "01712345678", "address": "House 12, Road 5, Dhanmondi, Dhaka-1209" },
  "codAmount": 1000,
  "codCollected": null,
  "deliveryCharge": null,
  "deliveryType": "home",
  "flags": { "cancelRequested": false, "providerCancelRequest": null, "returnStatus": null, "returnProgress": null, "stale": false },
  "serviceAlert": null,
  "error": null,
  "actions": { "canRefresh": true, "canRetry": false, "canCancelRequest": true, "canRecall": true, "canReceive": false },
  "lastSyncedAt": "2026-12-22T07:05:31Z",
  "createdAt": "2026-12-22T07:05:31Z",
  "createdBy": { "id": "6790a0aae4b0f1a2b3c4d777", "name": "Karim" }
}
```

`actions` is computed server-side from status, flags, provider capabilities and caller permissions so the UI never re-implements rules. `canRecall` = active, undelivered (`booked`, `in_transit`, `on_hold`), no open `returnRequest`, no `returnProgress`. `trackingUrl` = SF's `tracking_link` from booking. `providerCancelRequest` = `{reason, note, verifyStatus, requestedAt}` when the recipient or hub asked SF to cancel. A status of `awaiting_approval` carries the reported outcome in `providerStatus`.

### H4 · POST /shipments/bulk

Request `{ "orderIds": ["…", "…"] }` (1–500, unique). Response **202**:

```json
{ "batchId": "6790b2…", "total": 120, "accepted": 117, "skipped": [ { "orderId": "…", "reason": "ALREADY_SHIPPED" } ] }
```

### H5 · GET /shipments/batches/:batchId

```json
{ "id": "6790b2…", "status": "running", "total": 117, "counts": { "booked": 80, "failed": 3, "pending": 34 },
  "failed": [ { "orderId": "…", "invoice": "SL-…", "code": "COURIER_VALIDATION_FAILED", "message": "The recipient phone format is invalid." } ],
  "startedAt": "…", "finishedAt": null }
```

### H7 · GET /shipments

Query: `status` (comma list of our statuses or buckets), `q` (invoice, tracking code, consignment id, phone, name), `from`, `to` (createdAt, ISO), `batch`, `cursor` (opaque), `limit` (default 25, max 100). Response `{ items: Shipment[], nextCursor: string|null }`.

### H10 · GET /shipments/:id/events

`{ items: [{ id, type, source, status, providerStatus, text, occurredAt, actor }], trackingFetchedAt }`

### H16 · POST /shipments/:id/receive

`{ "lines": [ { "productId": "…", "variantId": "…", "quantity": 1 } ], "note": "Box damaged" }` → 200 shipment. 409 `ALREADY_RECEIVED`. Quantities ≤ shipped quantities.

### S1 · GET /courier-settings/steadfast

```json
{
  "enabled": true,
  "baseUrl": "https://portal.packzy.com/api/v1",
  "apiKey": { "isSet": true, "last4": "a9f2", "updatedAt": "…" },
  "secretKey": { "isSet": true, "last4": "77c1", "updatedAt": "…" },
  "webhookToken": { "isSet": true, "last4": "Qx8P", "updatedAt": "…" },
  "defaultNote": "Handle with care",
  "defaultDeliveryType": "home",
  "autoUpdateOrderStatus": false,
  "bookableFrom": "confirmed",
  "bookingEnabled": true,
  "webhookUrl": "https://api.example.com/api/v1/hooks/steadfast/Zk3…",
  "health": { "authStatus": "ok", "lastSuccessAt": "…", "lastWebhookAt": null, "lastSignedWebhookAt": null, "pausedUntil": null, "pauseReason": null, "providerSuspended": null },
  "capabilities": { "cancel": false, "sandbox": false, "bulk": "sync", "bulkMax": 500, "returnRequest": "recall", "chargeQuote": false, "balance": true, "payouts": true, "webhookAuth": "hmac" },
  "editable": ["apiKey", "secretKey", "webhookToken", "enabled", "defaultNote", "defaultDeliveryType", "autoUpdateOrderStatus", "bookableFrom"]
}
```

### S3 · POST /courier-settings/steadfast/test

200 `{ "ok": true, "balance": 4820 }` · 200 `{ "ok": false, "reason": "AUTH_FAILED" | "RESTRICTED" | "RATE_LIMITED" | "UNREACHABLE", "message": "…", "retryAt"?: "…" }` (test failures are a normal result, not an HTTP error; `RATE_LIMITED` = SF lock-out, `retryAt` = end of the 60 min) · 429 when our test limit is hit. While the tenant is locked out, the test does not call SF.

### S4 · POST /courier-settings/steadfast/webhook-token

200 `{ "token": "<shown once>", "previousValidUntil": "2026-12-24T07:00:00Z" }`.

### S5 · GET /courier-settings/logs

Query `type=api|webhook`, `ok=true|false`, `from`, `to`, `shipmentId`, `cursor`, `limit`. Items: API `{id, operation, method, path, httpStatus, ok, durationMs, errorCode, shipmentId, createdAt, request, response}` (redacted); webhook `{id, receivedAt, authOk, result, parsed, shipmentId, body}` (body only for owner/platform).

### H19 · GET /shipments/overview

Query `from`, `to`. `{ counts: {booked, inTransit, awaitingApproval, delivered, partiallyDelivered, cancelled, exception, failed}, successRate, avgHoursToDeliver, cod: {booked, awaitingApproval, delivered, paidOut, outstanding, deliveryCharges}, daily: [{date, booked, delivered, cancelled}] }`. `delivered` COD counts only confirmed statuses (ADR-016).

## 3. Socket events (server → dashboard, room `tenant:<id>`)

| Event | Payload |
|---|---|
| `courier:shipment-updated` | `{ shipmentId, orderId, status, providerStatus, trackingCode }` |
| `courier:batch-progress` | `{ batchId, status, counts }` |
| `courier:integration-status` | `{ provider, authStatus, pausedUntil, pauseReason, providerSuspended }` |

## 4. OpenAPI

All routes added to `backend/docs/openapi.yaml`; `tests/contract/openapi.test.js` and `routeMatrix.test.js` updated (Sprint tasks).
