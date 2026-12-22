# Backend Design

> Phase 3 · Express + Mongoose + BullMQ. Internal API contracts: [internal-api-contracts.md](../09-dashboard-api-integration/internal-api-contracts.md). Folder layout: [folder-structure-proposal.md](../07-implementation-plan/folder-structure-proposal.md).

## 1. Provider interface

`backend/src/service/couriers/providers/CourierProvider.js` replaces `BaseCourier`'s unused methods with a contract the shipment service actually uses. Pure mapping + HTTP; **no Mongo access**.

```js
/**
 * @typedef {Object} BookingInput  // built by ShipmentService from Order + settings
 * @property {string} invoice
 * @property {{name,phone,altPhone,email,address}} recipient
 * @property {number} codAmount
 * @property {string} [note] @property {string} [itemDescription] @property {number} [totalLot]
 * @property {"home"|"hub"} deliveryType
 *
 * @typedef {Object} BookingResult
 * @property {"booked"|"rejected"|"unknown"} outcome
 * @property {string} [consignmentId] @property {string} [trackingCode] @property {string} [trackingLink]
 * @property {string} [providerStatus]
 * @property {{code,message}} [serviceAlert]       // SF `service_alert`: booked, but show a banner
 * @property {{code,message,fields,httpStatus,retryable}} [error]
 */
class CourierProvider {
  get name() {}                                   // "steadfast"
  validate(input) {}                              // local rules → {ok, fields}
  async book(ctx, input) {}                       // → BookingResult
  async bookMany(ctx, inputs) {}                  // → BookingResult[] keyed by invoice
  async getStatus(ctx, ref) {}                    // ref {consignmentId}|{invoice} → {providerStatus, updatedAt?}
  async getTracking(ctx, ref) {}                  // → [{externalId, text, occurredAt, type}]
  async findByInvoice(ctx, invoice) {}            // reconcile → {found, consignmentId?, providerStatus?}
  async getReturnProgress(ctx, ref) {}           // SF status_with_return_status_by_cid → {providerStatus, returnStatus?}
  async requestReturn(ctx, ref, reason) {}        // SF: recall of an undelivered parcel → {externalId, status}
  async listCancelRequests(ctx, page) {}          // SF /parcel_states/return_requests (hub/recipient cancel requests)
  async listReturns(ctx, page) {}
  async listPayouts(ctx, page) {}                 // → normalised payouts
  async getPayout(ctx, id) {}
  async getBalance(ctx) {}
  verifyWebhook(headers, rawBody, secrets) {}     // → {ok, reason}; Steadfast: Bearer token + HMAC-SHA256 X-Signature
  parseWebhook(headers, body) {}                  // → {notificationType, idempotencyKey, consignmentId, invoice, providerStatus,
                                                  //    codAmount, deliveryCharge, trackingMessage, changed, cancelRequest, returnRequest,
                                                  //    paymentRequestId, updatedAt} | null
  mapStatus(providerStatus) {}                    // → our status + bucket (table in proposed-architecture §4)
  capabilities() {}                               // see proposed-architecture §9
}
```

`ctx` = `{tenantId, credentials, baseUrl, shipmentId?, batchId?}` resolved by `getCourierConfig("steadfast")` (extended to return native field names).

Registry: `providers/index.js` → `getProvider("steadfast")`.

## 2. Steadfast client <a id="steadfast-client"></a>

`providers/steadfast/steadfastClient.js`

| Concern | Design |
|---|---|
| HTTP | `axios.create({baseURL, timeout})` per call context; headers `Api-Key`, `Secret-Key`, `Content-Type` |
| Timeouts | from env (`COURIER_HTTP_*`) — reads 15 s, writes 30 s, bulk 60 s |
| Rate limit | Redis token bucket `courier:rl:<sha256(apiKey).slice(0,16)>` (≤ `COURIER_STEADFAST_RPM_PER_KEY`); wait up to 2 s, else throw `RATE_LIMITED_LOCAL` |
| Read retries | network error, 5xx → up to 3 attempts, exponential 500 ms × 2ⁿ + jitter, honour `Retry-After` |
| Write retries | **none in the client** — returns `outcome:"unknown"`; the service reconciles |
| 401 | never retried; `authStatus=failed`; throws `COURIER_AUTH_FAILED`. Stopping at the first 401 keeps us far from SF's lock-out (10 failures in 5 min from one address + key) |
| 403 | never retried; `authStatus=restricted` (inactive account / KYC to resubmit); throws `COURIER_ACCOUNT_RESTRICTED` |
| 429 | **not retried**; `pausedUntil = now + 60 min` (SF lock-out lasts 60 min even with correct keys); throws `COURIER_RATE_LIMITED` |
| Service errors | `SERVICE_TEMPORARILY_SUSPENDED` → provider-wide pause flag in Redis until a `/ping` + `get_balance` probe succeeds (checked every 10 min); `SERVICE_AVAILABILITY_UNAVAILABLE` with `retryable:true` → `outcome:"unknown"` with `retryable` so the service retries the same invoice; `service_alert` on success → returned as `serviceAlert` |
| Paused tenant | if `pausedUntil > now`, `authStatus ∈ {failed, restricted}` or provider suspended → fail fast without calling SF |
| Status reads | SF caches status for 60 s; the client never re-reads the same consignment within 60 s |
| Normalisation | Every response → `{ok, httpStatus, data, error:{code,message,fields}}` per [response-shapes.md](../04-api-guide/request-response/response-shapes.md) |
| Logging | `CourierApiLog` write (fire-and-forget, never throws); **never** log `config`, `headers`, or the axios error object; redact keys by allow-listing fields |
| Errors | Non-JSON body → treated as 5xx |

`providers/steadfast/steadfastProvider.js` — implements the interface on top of the client; `steadfastMapper.js` (BookingInput → payload, phone normalisation, **limit checks instead of truncation** — SF silently truncates and turns `{ } ; < > $` into spaces, so the mapper rejects over-long values and strips those characters itself so what we store equals what SF stores; invoice built to match `[A-Za-z0-9_-]{1,100}`); `steadfastStatus.js` (status table from [status-lifecycle.md](../04-api-guide/business-rules/status-lifecycle.md)); `steadfastWebhook.js` (verify + parse all 9 `notification_type`s).

### Field limits enforced by `validate()` (S4)

| Field | Rule |
|---|---|
| `invoice` | `[A-Za-z0-9_-]`, 1–100, unique per SF account. Built as `<tenant short code>-<invoiceId>[-R<n>]` with any other character replaced by `-` |
| `recipient_name` | 1–100 |
| `recipient_phone`, `alternative_phone` | 11 digits starting `01` after stripping `+88`/`88` |
| `recipient_address` | 1–490 |
| `note` | ≤ 480 (default note + order note) |
| `item_description` | ≤ 255 |
| `recipient_email` | valid email, optional |
| `cod_amount` | 0–1,000,000 BDT |
| `delivery_type` | `home` → 0, `hub` → 1 |
| `total_lot` | integer ≥ 1 |

## 3. Services

### ShipmentService (`service/couriers/shipment.service.js`)

| Method | Does |
|---|---|
| `previewBooking(orderId, overrides)` | Eligibility + mapped payload + validation result (no SF call) |
| `bookOne(orderId, {overrides, actor})` | Acquire lock (insert Shipment `booking`) → provider.book → finalize / fail / mark unknown + enqueue reconcile |
| `startBulk(orderIds, actor)` | Create CourierBatch; pre-validate; enqueue chunks of 100; return batch |
| `processBulkChunk(batchId, shipmentIds)` | provider.bookMany (`/create_order/bulk-order/extended`, ADR-014) → read **every** item (SF answers 200 even when items fail) → finalize each by invoice; `THIS_INVOICE_ALREADY_EXISTS` → reconcile |
| `reconcile(shipmentId)` | provider.findByInvoice (`status_by_invoice`) → adopt / retry same invoice / fail after N |
| `retry(shipmentId, actor)` | Only `failed` → `booking` (same invoice if SF never accepted it; `-R<n>` if it was cancelled at SF) |
| `requestCancel(shipmentId, actor, reason)` | Only `booked` → flag + event + instruction payload (SF has no cancel API) |
| `requestRecall(shipmentId, actor, reason)` | Active, undelivered (`booked`, `in_transit`, `on_hold`), no open request, no return under way → provider.requestReturn; SF 422 → `RECALL_NOT_ALLOWED` with SF's reason (ADR-015) |
| `finalizeBooked(shipment, result)` | Transaction: shipment `booked`, event, `Order.courier` summary, optional order status → `Courier`; audit; publish event |

Lock = the unique partial index on `{tenantId, order}` where `active:true`. E11000 → 409 `SHIPMENT_EXISTS`.

### ShipmentSyncService (`service/couriers/shipmentSync.service.js`)

`applyProviderStatus(shipment, {providerStatus, updatedAt, codAmount, source, raw})`:
1. Ignore if `updatedAt` ≤ `sync.providerUpdatedAt` (stale) or if current bucket is final and new one is not (no regression) — record `stale`. Return statuses (`*_return_*`) are not regressions: they update `returnProgress`, not `status`.
2. Map → our status; if unchanged, only bump `sync` timestamps.
3. Conditional update `{_id, providerStatus: previous}`; insert ShipmentEvent (unique dedupe).
4. If tenant `autoUpdateOrderStatus` and the new status is a confirmed one (never `awaiting_approval`, ADR-016) → `orderStatus.service.changeOrderStatus(...)` with guard (no backwards, no override of newer manual change).
5. Compute `nextPollAt` ([polling-alternative.md](../04-api-guide/webhooks/polling-alternative.md)): never < 60 s ahead (SF status cache); interval doubled when the tenant's webhooks are healthy (signed webhook in the last 24 h); `cancelled` / `partially_delivered` keep polling `status_with_return_status_by_cid` until `*_return_received`.
6. Publish `courier:shipment-updated`.

`refreshTracking(shipment)` → provider.getTracking → upsert events by `externalId`.

### Others

- `courierReturn.service.js` — recall (SF return request), sync return list and return progress, list SF cancel requests, `confirmReceived(shipmentId, lines, actor)` → CourierReturn docs + stock increments (reusing the stock helpers used by sales returns / order cancel) — idempotent via unique index.
- `courierPayout.service.js` — page `/payments` until known `paymentId` (note `status: 1` means success here); fetch `/payments/{id}`; match its parcels → shipments by `invoice`. Triggered nightly and by the `payment_request` webhook.
- `courierIntegrationState.js` — read/write health, pause logic.
- `orderStatus.service.js` — **extracted** from `order.controller.updateOrder` so both paths share the stock rules (ADR-007).
- `courierEvents.js` — `publish(tenantId, event, payload)` to Redis channel `courier-events`; subscriber in API process calls `emitToTenant` (bridges the missing socket Redis adapter).

## 4. Controllers and routes

| Route file | Mount | Controller |
|---|---|---|
| `routes/api/shipment.api.js` | `/shipments` | `controller/shipment.controller.js` |
| `routes/api/courierSettings.api.js` | `/courier-settings` | `controller/courierSettings.controller.js` |
| `routes/api/hooks.api.js` (existing) | `/hooks/steadfast/:webhookKey` | `controller/courierHook.controller.js` (new body) |
| `routes/api/courier.api.js` (existing) | `/courier/steadfast-*` | thin proxies to ShipmentService during transition, then removed |

Every tenant route: `authGuard, authorize(slug, action), validate(schema[, "query"])`. Full list: [internal-api-contracts.md](../09-dashboard-api-integration/internal-api-contracts.md).

## 5. Validation (Joi, `validation/shipment.validation.js`)

- `bookOneSchema`: `{orderId: objectId, overrides: {codAmount: number ≥0 ≤ 1e6, codReason: string required with codAmount, note ≤480, deliveryType: home|hub, address ≤490, phone 11 digits 01…}}`
- `bulkSchema`: `{orderIds: array(objectId).min(1).max(500).unique()}`
- `listQuerySchema`: `status`, `q` (≤ 100), `from`, `to` (ISO), `cursor`, `limit` 1–100, `batch`
- `returnSchema`: `{reason: string ≤ 500}` (SF limit)
- `receiveSchema`: `{lines: [{product, variant?, quantity ≥1}]}`
- `settingsPatchSchema`: generated by settings framework (existing).

## 6. Queue and worker

`queues/courier.queue.js`

```js
const courierQueue = tenantAwareQueue(new Queue("courier", { prefix: queuePrefix(), connection,
  defaultJobOptions: { attempts: 3, backoff: { type: "exponential", delay: 30000 }, removeOnComplete: 1000, removeOnFail: 5000 } }));
```

| Job name | jobId | Attempts | Triggered by |
|---|---|---|---|
| `bulk-chunk` | `bulk:<batchId>:<n>` | 1 (items reconciled individually) | `startBulk` |
| `reconcile` | `reconcile:<shipmentId>:<try>` | 1 (re-enqueued with delay 1,2,5,10 min) | booking unknown |
| `sync` | `sync:<shipmentId>:<slot>` | 3 | poll scheduler, webhook |
| `tracking` | `tracking:<shipmentId>:<hour>` | 2 | detail refresh, nightly |
| `webhook` | `webhook:<webhookEventId>` | 3 | hook controller |
| `provider-probe` | `probe:steadfast:<10-min slot>` | 1 | while provider suspended |
| `returns-sync` | `returns:<tenant>:<date>` | 3 | nightly |
| `payouts-sync` | `payouts:<tenant>:<date>` | 3 | nightly |

`workers/courier.worker.js` follows `sms.worker.js` (dbConnect, settings listener, `tenantJob(processJob)`, concurrency `COURIER_WORKER_CONCURRENCY`, exported processor, graceful shutdown). `package.json`: `worker:courier`, added to `worker:all`.

## 7. Cron

| Job | Schedule | Action |
|---|---|---|
| `courierPollScheduler.job.js` | `COURIER_POLL_CRON` (*/5) | `runAsPlatform` list tenants with steadfast enabled & not paused → `runForTenant` find shipments `active, sync.nextPollAt ≤ now` limit 200 → enqueue `sync` |
| `courierNightly.job.js` | `30 2 * * *` | per tenant: `returns-sync` (return requests + `/parcel_states/return_requests` cancel requests), `payouts-sync`, `tracking` for in-transit shipments, mark stale (> 45 days) |
| `courierHealth.job.js` | `*/15` | tenants with active shipments and no success for 2 h → notification |
| `courierProviderProbe.job.js` | `*/10` | only while `p:courier:steadfast:suspended` exists: `/ping` + one tenant's `get_balance`; success clears the pause |

Started from `index.js` like `schedulePaymentReconcile` (API process). Guard against multiple API replicas: Redis lock `courier:cron:<job>` with TTL (setnx) — needed because cron runs in every API replica.

## 8. Webhook handler

```
POST /hooks/steadfast/:webhookKey   (express.raw on this route; resolveWebhookTenant → tenant context)
1. settings = getSettings(tenantId); if !enabled → 401
2. provider.verifyWebhook(headers, rawBody, {token, previousToken}) (ADR-017):
   a. Authorization: Bearer equals webhookToken OR (webhookTokenPrevious AND within 48 h) — secretEquals
   b. X-Signature = hex HMAC-SHA256(rawBody, key = the token that matched) — timingSafeEqual.
      Missing signature → reject (SF always sends it when a token is set)
   fail → store minimal CourierWebhookEvent{authOk:false} (rate-limited) → 401 (SF never retries 4xx)
3. body = JSON.parse(rawBody); parsed = provider.parseWebhook(headers, body) (never throws)
4. dedupeKey = Idempotency-Key header (same on SF retries) || sha256(rawBody)
   insert CourierWebhookEvent; E11000 → 200 {status:"success"} (duplicate)
5. enqueue job "webhook" with event id → 200 {status:"success"}
   Steps 1–5 must finish well inside SF's 5 s timeout (target < 1 s); 5xx/timeouts are retried by SF at +30 s and +2 min.
Worker: dispatch on notificationType (below).
```

| `notification_type` | Worker action |
|---|---|
| `delivery_status` | Find shipment by `consignment_id`, else `invoice`; store `deliveryCharge`, `codCollected`; treat the coarse webhook status (`pending`, `delivered`, `partial_delivered`, `cancelled`, `unknown`) as a hint → enqueue an immediate `sync` (poll) for the exact status; apply directly only if the poll fails |
| `tracking_update` | ShipmentEvent `tracking` with `tracking_message`, `updated_at` |
| `consignment_update` | Address/COD changed at SF (`changed[]`, `values{}`) → enqueue `sync`; event `note` "changed at Steadfast: <fields>"; COD change → alert (COD-change requests are approved in the SF portal) |
| `cancel_request` | Set `shipment.cancelRequest` from SF (`cancel_request_id`, `reason_id`, `note`, `verify_status`); notification; Needs attention |
| `return_request` | Update `shipment.returnRequest` status |
| `payment_request` | Enqueue `payouts-sync` |
| `pickup_request`, `return_list_accepted`, `user_update` | Store only (`result: ignored`) in v1 |
| anything else | Store, `result: unrecognised` |

Webhook `updated_at` carries no zone ("2025-03-02 12:45:30") → parsed as Asia/Dhaka. Body size limit 64 KB on this route; per-key rate limit 120/min.

**One callback URL per Steadfast account.** With per-tenant Steadfast accounts (current design) the `webhookKey` routes the call. If Q2 ends with tenants sharing one platform-owned account, the route must instead find the tenant by consignment lookup across tenants (`runAsPlatform`), and HMAC uses the platform token.

## 9. Error handling

New `code`s: `SHIPMENT_EXISTS` (409), `SHIPMENT_NOT_ELIGIBLE` (422, with `reasons[]`), `COURIER_VALIDATION_FAILED` (422, `fields`), `COURIER_AUTH_FAILED` (502), `COURIER_ACCOUNT_RESTRICTED` (502, SF 403: inactive / KYC), `COURIER_RATE_LIMITED` (503, with `retryAt`), `COURIER_SUSPENDED` (503, SF `SERVICE_TEMPORARILY_SUSPENDED`), `COURIER_UNAVAILABLE` (502), `COURIER_DISABLED` (503), `RECALL_NOT_ALLOWED` (422, SF reason), `ACTION_NOT_SUPPORTED` (422, e.g. cancel via API).

SF error shapes the client normalises: `create_order` rejection `{"status":400,"errors":{field:[...]}}` (nothing booked); bulk item `error` as a JSON-encoded string of codes (legacy endpoint) or an array of sentences (extended); `/payments` success `status: 1`. Full code list: [errors.md](../04-api-guide/request-response/errors.md). Thrown with `customError`; envelopes unchanged.

## 10. Caching

| Key | TTL | Invalidation |
|---|---|---|
| `courier:steadfast:balance` (tenant-prefixed) | 5 min | settings change |
| `courier:steadfast:police-stations` (platform `p:`) | 7 d | manual |
| shipment counts for tabs | 60 s | `bumpNsVersion("courier")` on any shipment write |

Add `"courier"` to `DASHBOARD_SOURCE_NAMESPACES` only if dashboard widgets use courier data (later).

## 11. Logging

- Replace `console.log(response)` patterns entirely; courier code logs `[Courier:steadfast] <operation> <status> <ms> shipment=<id>` only.
- A Jest test greps captured console output for the test API key value → must be absent.
