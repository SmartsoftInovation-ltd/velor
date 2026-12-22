# Data Flow (CarryBee)

> Phase 3 · Shared flows: [Steadfast data-flow](../../steadfast/05-architecture/data-flow.md).

## 1. Single booking

```mermaid
sequenceDiagram
  participant UI
  participant API as ShipmentService
  participant P as carrybeeProvider
  participant CB as CarryBee
  UI->>API: POST /shipments {orderId, provider: carrybee, overrides}
  API->>API: lock order; create Shipment(booking, invoice)
  API->>P: prepare: location (cache / E5 / E4), weight, store check
  API->>P: book(ctx, input)
  P->>CB: POST /api/v2/orders
  alt 201
    CB-->>P: consignment_id, fees
    API->>API: Shipment booked + event + Order.courier (one transaction)
  else 422
    API->>API: Shipment failed, fields
  else timeout / 5xx
    API->>API: Shipment unknown_booking; enqueue reconcile (E10 by merchant_order_id)
  end
  API-->>UI: shipment DTO
```

## 2. Bulk booking (async, results by webhook)

```mermaid
sequenceDiagram
  participant UI
  participant S as BatchService
  participant W as Worker
  participant CB as CarryBee
  participant H as /hooks/carrybee
  UI->>S: POST /shipments/bulk {orderIds, provider: carrybee}
  S->>S: validate each; Shipments(booking); CourierBatch(mode async, chunks of 50)
  S->>W: enqueue carrybee:bulk-chunk #1
  W->>W: acquire account lock; store positions; chunk state sending
  W->>CB: POST /api/v2/orders-bulk [ ... ]
  CB-->>W: 202 Accepted
  W->>W: items submitted; schedule bulk-deadline (+10 min)
  CB-->>H: order.created {merchant_order_id, consignment_id}
  H->>W: (verified) complete item / (unverified) reread E10 by invoice
  CB-->>H: order.create-failed {position, causes}
  H->>W: map position in the in-flight chunk → item failed (after E10 404 if unverified)
  W->>W: all items resolved → release lock → next chunk
  Note over W: deadline: E10 each unresolved item → booked / failed / unknown_booking
```

Fallback (`webhook not healthy`): the batch runs in mode `one_by_one`, enqueuing `carrybee:book-one` per item with concurrency 2 per account.

## 3. Webhook

```mermaid
flowchart LR
  A[POST /hooks/carrybee/:key raw] --> B{tenant key?}
  B -- no --> X404[404]
  B -- yes --> C{webhook.integration?}
  C -- yes --> D[202 + X-CB-Webhook-Integration-Header]
  C -- no --> E{verify}
  E -- failed --> F[401, stored rejected]
  E -- verified / unverified --> G[store event, dedupe] --> H[200] --> I[worker]
  I --> J{verified?}
  J -- yes --> K[apply mapping] --> L[reread E10 debounced]
  J -- no --> L
  L --> M[apply E10 via mapStatus]
```

## 4. Polling

Shared scheduler; CarryBee intervals in [polling-alternative](../04-api-guide/webhooks/polling-alternative.md).

## 5. Retry and error handling

| Failure | Action |
|---|---|
| Read 5xx / timeout | 3 attempts with backoff |
| Write timeout / 5xx | `unknown_booking`; E10 by `merchant_order_id` after 2 min, then every 10 min for 1 h; found → booked, 404 → `booking` again with the same invoice (single) or `failed` (bulk item, staff retry); after 1 h → Needs Attention |
| 401 / 403 | pause tenant's CarryBee integration; banner; no retry |
| 429 | pause key (`Retry-After` or 10 min) |
| Lock held too long | lock TTL expires; deadline job reconciles |
| Worker crash mid-chunk | chunk in `sending` with no `sentAt` → re-check: E10 for its first and last item; found → mark submitted and continue; not found → send again (same invoices) |

## 6. Cancel, reverse pickup, exchange

| Action | Calls | Shipment effect |
|---|---|---|
| Cancel | E11 → 202 | flag `cancelRequest.accepted`; status from E10 / webhook |
| Return pickup | E13 (or E12) → 201 | new `reverse_pickup` shipment, `booked` |
| Exchange | E14 → 201 | new `exchange` shipment (`EX…`), `booked` |
| Returned / reverse delivered | events → E10 | task "Receive returned items" → `CourierReturn` on confirm |
