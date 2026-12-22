# Data Flow (RedX)

> Phase 3 · Shared flows: Steadfast [data-flow](../../steadfast/05-architecture/data-flow.md). Only the RedX differences are drawn here.

## 1. Single booking

```mermaid
sequenceDiagram
  participant UI as Book modal
  participant API as POST /shipments
  participant S as ShipmentService
  participant P as RedxProvider
  participant RX as RedX
  UI->>API: orderId, provider redx, areaId, pickupStoreId, weight, overrides
  API->>S: eligibility, one active shipment, mode, weight gate (live)
  S->>S: Shipment(status booking, environment, invoice) [unique index]
  S->>P: book(ctx(environment), input)
  P->>RX: POST /parcel
  alt 2xx tracking_id
    RX-->>P: {tracking_id}
    P-->>S: booked
    S->>S: status booked, consignmentId = trackingCode = tracking_id, event
    S->>S: enqueue sync:<id> (now) to read status + charge
    API-->>UI: 201 Shipment
  else 4xx
    P-->>S: rejected (fields/message)
    S->>S: status failed, error
    API-->>UI: 422 with RedX message
  else 5xx / timeout / bad body
    P-->>S: unknown
    S->>S: status unknown_booking (no retry, no reconcile)
    API-->>UI: 202 "Check the RedX portal"
  end
```

## 2. Uncertain booking resolution (RDX-006)

1. Shipment shows "Not sure if RedX booked this" with the invoice to search in the RedX portal.
2. Staff choose:
   - **"I found it"** → enter the tracking id → Velor calls `GET /parcel/info/{id}`; if `merchant_invoice_id` equals our invoice (or staff confirm a mismatch), the shipment becomes `booked` with `manualResolution.action = "attached"`.
   - **"Not booked at RedX"** → `failed` with `manualResolution.action = "not_booked"`; a new attempt uses invoice `-R<n>`.
3. Nothing is resent automatically, ever. After 24 h unresolved, the shipment is listed in Needs attention.

## 3. Bulk booking (RDX-009)

`POST /shipments/bulk` (shared) with `provider: "redx"` → CourierBatch → for each order: resolve area (customer history, then single post-code match), skip as "Needs area" if not exactly one; create Shipment (`booking`) → enqueue `book:<shipmentId>` → worker runs one at a time per token at ≤ `COURIER_REDX_RPM_PER_TOKEN`. Each job follows §1; an `unknown` result is never retried. A 401/403 stops the rest of the batch (`paused`); a 429 pauses and resumes after `retryAt`.

## 4. Cancel (RDX-008)

`POST /shipments/:id/cancel-request {reason}` → status must be `booked` → `provider.cancel()` → `PATCH /parcels` → `success: true` → `cancelRequest.providerAccepted = true`, event `cancel_accepted`, polls at +0/+2/+10/+60 min → the poll that shows the cancel status sets `cancelled`. `success: false`/4xx → 422 with RedX's message. 5xx/timeout → 502 "could not confirm", no record.

## 5. Webhook (RDX-007)

```mermaid
sequenceDiagram
  participant RX as RedX
  participant H as POST /hooks/redx/:webhookKey?token=
  participant M as Mongo
  participant Q as Queue
  RX->>H: JSON body
  H->>H: resolveWebhookTenant (key) → token check (current or previous in grace)
  alt bad token
    H-->>RX: 401 (store receivedAt, ip only)
  else ok
    H->>M: CourierWebhookEvent (dedupeKey unique)
    H-->>RX: 200 {"status":"ok"}
    H->>Q: sync:<shipmentId> (deterministic jobId)
    Q->>M: worker polls GET /parcel/info → apply mapped status
  end
```

## 6. Polling

Shared scheduler; RedX cadence in [polling.md](../04-api-guide/webhooks/polling.md). Each poll reads `/parcel/info` with the shipment's environment token, maps `status` + `delivery_type`, applies the shared state rules (never regress, flags for `paid` and `agent-area-change`), stores `charge`.
