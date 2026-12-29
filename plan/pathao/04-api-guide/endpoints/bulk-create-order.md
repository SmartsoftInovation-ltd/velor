# POST /aladdin/api/v1/orders/bulk

> [API guide](../README.md) · [Matrix](../api-matrix.md) row 6 · Source S4 §2.1 #5, §2.2 · Decision: [PTH-005](../../11-risk-and-decisions/architecture-decisions.md)

## Request

```json
{"orders":[ {"store_id":12345,"merchant_order_id":"INV-1001", "...":"same fields as create-order"}, {"...":"..."} ]}
```

Each item has exactly the fields of [create-order](create-order.md). Maximum items per call: **not documented** (U8).

## Response (HTTP 202)

```json
{"message":"Your bulk order creation request is accepted,<br> please wait some time to complete order creation.","type":"success","code":202,"data":true}
```

- No consignment ids, no per-item errors.
- The only way to learn the result is the `order.created` webhook per parcel, matched by `merchant_order_id` (S4: "looks like the way to match them", **inferred**). An item that Pathao rejects produces **no** event at all (assumption A-P5).

## Why v1 does not use it by default

| Problem | Effect |
|---|---|
| No per-item result | A rejected item is indistinguishable from a slow one |
| `merchant_order_id` uniqueness unknown (U7) | Matching by it may hit duplicates |
| Webhook retry policy unknown (U10) | A lost `order.created` leaves a real parcel unknown to us, and there is no lookup by our id (U2) |

## Our handling

| Mode (`settings.pathao.bulkMode`) | Behaviour |
|---|---|
| **`single` (default)** | The `courier` worker books each order with [create-order](create-order.md), concurrency 2 per tenant, 60 req/min per credential set. Every item gets a consignment id or an error at once. Capability `bulk: "queued"` is still reported, because the batch itself is queued in our worker |
| `endpoint` (platform flag, after sandbox proof) | Chunks of 50 to `/orders/bulk`. Each item → shipment `booking` with `awaitingWebhookUntil = now + 30 min`. `order.created` with matching `merchant_order_id` and `store_id` → `booked`. Still unmatched at the deadline → `unknown_booking`, reason "Pathao accepted the batch but never confirmed this parcel; check the portal for merchant order id X". Never re-sent automatically |

Enabling `endpoint` requires: webhook health green (signed `order.*` events in the last 24 h) and the sandbox proof in [testing-strategy](../../07-implementation-plan/testing-strategy.md#3-sandbox-and-stub).
