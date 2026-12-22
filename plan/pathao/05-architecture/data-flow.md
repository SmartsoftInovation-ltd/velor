# Data Flow (Pathao)

> Phase 3 · Back to [README](../README.md). Shared flows (frontend ↔ backend, recall, stock-in): [../../steadfast/05-architecture/data-flow.md](../../steadfast/05-architecture/data-flow.md).

## 1. Single booking

```mermaid
sequenceDiagram
  participant UI as Book modal
  participant API as POST /shipments
  participant S as ShipmentService
  participant P as pathaoProvider
  participant T as tokenManager
  participant PA as Pathao
  participant DB as Mongo
  UI->>API: {orderId, provider:"pathao", storeId, weightKg, destination, itemType, deliverySpeed}
  API->>S: book
  S->>DB: insert Shipment{status:booking, invoice, active:true} (unique per order)
  S->>P: book(ctx, input)
  P->>P: pathaoMapper.validate → refuse locally if a limit is broken
  P->>T: getAccessToken (cache / refresh / password grant)
  P->>PA: POST /aladdin/api/v1/orders
  alt 200 with consignment_id
    PA-->>P: {consignment_id, order_status, delivery_fee}
    P-->>S: booked
    S->>DB: txn: Shipment booked + ShipmentEvent + Order.courier summary
  else 4xx
    P-->>S: rejected (fields)
    S->>DB: Shipment failed (active:false)
  else timeout / 5xx / no consignment_id
    P-->>S: unknown
    S->>DB: Shipment unknown_booking, awaitingWebhookUntil = now+30m
  end
  S-->>UI: shipment DTO (201 / 422 / 202)
```

## 2. Resolving an uncertain booking (PTH-004)

```mermaid
flowchart TD
  U[unknown_booking] -->|order.created with same merchant_order_id + store_id| B[booked]
  U -->|30 min, no webhook| N[Needs attention: check Pathao portal for merchant order id]
  N -->|staff: Found it + consignment id| V{GET order info: merchant_order_id matches?}
  V -->|yes| B
  V -->|no| N
  N -->|staff: Not in Pathao| R[booking, attempt+1, same invoice] --> B2[normal booking]
```

## 3. Bulk

`bulkMode: "single"` (default): `POST /shipments/bulk` creates a `CourierBatch` and one `booking` shipment per eligible order → job `bulk:<batchId>` → worker books each with §1 (concurrency 2, 60 req/min) → socket `courier:batch:progress` after each item.

`bulkMode: "endpoint"` (flag): worker sends chunks of 50 to `/orders/bulk` → 202 → every item `booking` with `awaitingWebhookUntil = now+30m` → `order.created` events finish items → deadline job moves leftovers to `unknown_booking` (never re-sent).

## 4. Webhook

```mermaid
sequenceDiagram
  participant PA as Pathao
  participant H as /hooks/pathao/:webhookKey
  participant DB as Mongo
  participant Q as courier queue
  participant W as worker
  PA->>H: POST event (X-PATHAO-Signature)
  H->>H: tenant from key; secretEquals(signature, webhookSecret)
  alt bad secret
    H-->>PA: 401 (no integration header)
  else ok
    H->>DB: insert CourierWebhookEvent (dedupeKey = content hash)
    H->>Q: job webhook:<eventId>
    H-->>PA: 200 + X-Pathao-Merchant-Webhook-Integration-Secret
    Q->>W: process
    W->>DB: find Shipment by consignment_id (or merchant_order_id+store_id for order.created)
    W->>DB: apply status table (rank guard), money fields, ShipmentEvent
    W->>W: socket courier:shipment:updated; order status if auto is on
  end
```

## 5. Safety-net polling

Cron (shared) → due Pathao shipments (`sync.nextPollAt <= now`, stale webhook) → `GET /orders/{cid}/info` → recognised slug with higher rank applies; unknown slug recorded only ([polling-alternative](../04-api-guide/webhooks/polling-alternative.md)).

## 6. Token refresh

```mermaid
flowchart LR
  C[call needs token] --> K{cached and > 24 h left?}
  K -->|yes| USE[use it]
  K -->|no| L{lock acquired?}
  L -->|no| WAIT[wait ≤ 5 s, re-read cache] --> USE
  L -->|yes| RF[refresh grant]
  RF -->|ok| SAVE[save, unlock] --> USE
  RF -->|400/401| PG[password grant once]
  PG -->|ok| SAVE
  PG -->|400/401| PAUSE[pause credential hash, auth_failed banner]
```

## 7. Retry and error handling

| Failure | Booking | Reads (info, lists, quote) | Webhook processing |
|---|---|---|---|
| Timeout / 5xx | `unknown_booking`, no retry | 3 attempts, backoff | Job retried 5× with backoff (our worker) |
| 401 | refresh once (A-P4) | refresh once | — |
| 429 | `failed`, retry later | wait for pause | job delayed |
| 4xx | `failed` | error shown | event `error`, kept for replay |
