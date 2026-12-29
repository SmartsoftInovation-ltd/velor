# Data Flow

> Phase 3 · Sequence diagrams for the main flows. Component names from [backend-design.md](backend-design.md).

## 1. Single booking

```mermaid
sequenceDiagram
  autonumber
  actor U as Order manager
  participant UI as BookOrderModal
  participant R as POST /shipments
  participant S as ShipmentService
  participant DB as MongoDB
  participant P as SteadfastProvider/Client
  participant SF as Steadfast
  participant Q as courier queue
  U->>UI: Book order
  UI->>R: {orderId, overrides}
  R->>S: bookOne (authGuard, courier-delivery:add, Joi)
  S->>DB: load Order + settings; eligibility; map + validate
  alt invalid
    S-->>UI: 422 SHIPMENT_NOT_ELIGIBLE / COURIER_VALIDATION_FAILED
  end
  S->>DB: insert Shipment{status:booking, active:true}
  alt E11000 (already active)
    S-->>UI: 409 SHIPMENT_EXISTS
  end
  S->>P: book(ctx, input)
  P->>SF: POST /create_order
  alt 200 + consignment
    SF-->>P: consignment_id, tracking_code, tracking_link, in_review (+ service_alert?)
    P-->>S: outcome booked
    S->>DB: TX: Shipment booked + ShipmentEvent + Order.courier (+orderStatus Courier)
    S->>Q: publish courier:shipment-updated; audit
    S-->>UI: 201 shipment (+ serviceAlert banner)
  else 400 errors{} / 422 validation
    P-->>S: rejected (nothing booked at SF)
    S->>DB: Shipment failed (active:false), error
    S-->>UI: 422 with fields
  else 401 / 403 / 429 / SERVICE_TEMPORARILY_SUSPENDED
    P-->>S: rejected + integration paused (see §5)
    S->>DB: Shipment failed (active:false), error
    S-->>UI: 502/503 with code
  else timeout / 5xx / duplicate invoice / SERVICE_AVAILABILITY_UNAVAILABLE
    P-->>S: unknown
    S->>DB: Shipment unknown_booking
    S->>Q: reconcile job (delay 1 min)
    S-->>UI: 202 {status:"unknown_booking"}
  end
```

## 2. Bulk booking

```mermaid
sequenceDiagram
  autonumber
  participant UI as Ready to Ship (selection)
  participant R as POST /shipments/bulk
  participant S as ShipmentService
  participant DB as MongoDB
  participant Q as courier queue
  participant W as courier.worker
  participant SF as Steadfast
  UI->>R: {orderIds[≤500]}
  R->>S: startBulk
  S->>DB: CourierBatch(queued); per order: eligibility → Shipment(booking) or skipped
  S->>Q: bulk-chunk × ceil(n/100)
  S-->>UI: 202 {batchId}
  loop each chunk
    Q->>W: bulk-chunk (tenantJob)
    W->>SF: POST /create_order/bulk-order/extended {"data":[≤100]}
    SF-->>W: 200 + per-item {invoice, status success|error, error[], consignment_id, tracking_code}
    W->>DB: finalize each by invoice (booked / failed / unknown→reconcile)
    W->>DB: batch counts $inc
    W-->>UI: courier:batch-progress (via Redis pub/sub → socket)
  end
  W->>DB: batch completed / completed_with_errors
```

SF answers 200 even when items fail, so every item is read and matched by `invoice` (order is preserved, but matching never relies on position). `THIS_INVOICE_ALREADY_EXISTS` → reconcile; any other item error → `failed` with SF's sentences. Whole-chunk failure (timeout/5xx) → every shipment in the chunk goes `unknown_booking` → individual reconcile jobs. Never resend the chunk blindly. Chunks of 100 keep each call well inside the 60 s bulk timeout; SF allows 500 (ADR-014).

## 3. Webhook

```mermaid
sequenceDiagram
  autonumber
  participant SF as Steadfast
  participant H as POST /hooks/steadfast/:webhookKey
  participant DB as MongoDB
  participant Q as courier queue
  participant W as worker
  participant Y as ShipmentSyncService
  SF->>H: raw body + Authorization: Bearer token + X-Signature + Idempotency-Key
  H->>H: resolveWebhookTenant; settings enabled?; Bearer secretEquals; HMAC-SHA256(raw body) timingSafeEqual
  alt bad token or signature
    H-->>SF: 401 (SF does not retry 4xx)
  end
  H->>DB: insert CourierWebhookEvent(dedupeKey = Idempotency-Key)
  alt duplicate key
    H-->>SF: 200 {status:"success"}
  end
  H->>Q: webhook job
  H-->>SF: 200 {status:"success"} (well within SF's 5 s timeout)
  Q->>W: process
  W->>DB: find Shipment by consignmentId / invoice
  alt delivery_status
    W->>DB: store deliveryCharge, codCollected
    W->>Q: immediate sync job (exact status from status_by_cid)
  else tracking_update / consignment_update / cancel_request / return_request / payment_request
    W->>Y: timeline event / refresh / flag / payouts-sync (table in backend-design §8)
  end
  Y->>DB: conditional update + ShipmentEvent (+ order status only on confirmed statuses)
  Y-->>W: applied / stale / duplicate / ignored
  W->>DB: CourierWebhookEvent.result
```

If our route answers 5xx or times out, SF retries at +30 s and +2 min with the same `Idempotency-Key`; after the third failure the event is lost and polling catches up.

## 4. Polling

```mermaid
sequenceDiagram
  autonumber
  participant C as node-cron (*/5, Redis lock)
  participant DB as MongoDB
  participant Q as courier queue
  participant W as worker
  participant SF as Steadfast
  C->>DB: runAsPlatform: tenants with steadfast enabled, not paused
  loop each tenant (runForTenant)
    C->>DB: Shipment active & sync.nextPollAt ≤ now (limit 200)
    C->>Q: sync jobs (deterministic jobId)
  end
  Q->>W: sync
  W->>SF: GET /status_by_cid/{id} (or /status_with_return_status_by_cid/{id} for cancelled / partially delivered)
  SF-->>W: delivery_status
  W->>DB: applyProviderStatus(source poll) → nextPollAt (≥ 60 s; relaxed when webhooks are healthy)
```

## 5. Retry and error handling

```mermaid
flowchart TD
  A[SF call] --> B{Outcome}
  B -->|2xx ok| OK[Apply]
  B -->|401| AUTH[authStatus failed\npause tenant\nno retry\nnotify owner]
  B -->|403| RES[authStatus restricted\ninactive / KYC\nno retry\nnotify owner]
  B -->|422 / 400 / per-item error| VAL[Fail item with fields\nno retry]
  B -->|429| RL[SF lock-out: pause tenant 60 min\nno retry\nnotify owner]
  B -->|SERVICE_TEMPORARILY_SUSPENDED| SUS[Pause provider\nprobe every 10 min\nbanner]
  B -->|SERVICE_AVAILABILITY_UNAVAILABLE retryable| T
  B -->|5xx / timeout / non-JSON| T{Read or write?}
  T -->|read| RR[Retry ≤3 exponential]
  T -->|write| REC[unknown_booking → reconcile:\nstatus_by_invoice]
  REC -->|found| ADOPT[Adopt consignment\ntrackings_by_invoice for id]
  REC -->|not found| RETRY[Retry same invoice\n1,2,5,10 min]
  RETRY -->|4 tries failed| ATT[failed → Needs Attention]
  RR -->|exhausted| LATER[Keep nextPollAt, count failure\nalert after 2h no success]
```

## 6. Frontend ↔ backend

```mermaid
flowchart LR
  P[Page component] --> H[hook useShipments / useMutation]
  H --> A[api.ts typed functions]
  A --> X[axiosSecure\nBearer + x-tenant + refresh]
  X --> API[/api/v1/shipments.../]
  API --> E[{status,statusCode,message,data}]
  E --> H
  S[socket courier:*] --> H
```

## 7. Recall, return progress and stock-in

- **Recall (ADR-015):** `Recall parcel` on an active, undelivered shipment → `POST /shipments/:id/return-request` → provider.requestReturn (SF `create_return_request`, 201) → `returnRequest{externalId,status:pending}` → `return_request` webhook / nightly `returns-sync` update the status. SF 422 (delivered, already coming back, open request) → `RECALL_NOT_ALLOWED`.
- **Parcel coming back:** `cancelled` / `partially_delivered` shipments are polled with `status_with_return_status_by_cid` → `returnProgress` (`*_return_proccessing → *_rider_assigned → *_received`). On `*_return_received` the shipment appears in Returns "to receive".
- **Stock-in:** staff `POST /shipments/:id/receive` with lines → CourierReturn docs + stock increments (transaction) → event `return_received`.
- **SF cancel requests:** `cancel_request` webhook + nightly `/parcel_states/return_requests` → `shipment.cancelRequest` → Needs attention; the merchant answers in the SF portal.
