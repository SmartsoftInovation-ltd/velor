# Bulk Create (E9) — POST /api/v2/orders-bulk

> [API guide](../README.md) · [Matrix](../api-matrix.md) · Source: S4. Design: [CRB-007](../../11-risk-and-decisions/architecture-decisions.md), [data-flow §2](../../05-architecture/data-flow.md#2-bulk-booking-async-results-by-webhook).

## Contract [S4]

- Body is a **bare array**, not an object: `[ {order}, {order} ]`. Each item has the [create-order](create-order.md) fields.
- Validation errors are keyed by position, such as `0.city_id`, in the normal 422 `causes` shape. Whether one bad item rejects the whole array is [UNVERIFIED] (CU31); we assume it does.
- Success is **202** with no IDs:

```json
{"error":false,"message":"Accepted for processing","data":null}
```

- Each result arrives **later by webhook**:
  - `order.created`: common fields (`store_id`, `consignment_id`, `merchant_order_id`, `timestamptz`) + `collectable_amount`, `cod_fee`, `delivery_fee`.
  - `order.create-failed`: `position`, `reason`, `causes`, and **no** `consignment_id`. The event's common fields would include `merchant_order_id`, but whether it is filled for a failed item is not stated (CU16).
- Maximum array size: **not found** (CU6).

## The correlation problem

A `202` gives no batch ID, and `order.create-failed` names an item only by `position`. Two bulk calls in flight for the same CarryBee account would make `position: 3` ambiguous.

## Our design [APP]

| Rule | Detail |
|---|---|
| Correlation key for success | `merchant_order_id` = the shipment's `invoice`, unique per tenant (DB index). `order.created` is matched by `(provider, invoice)` and must carry the expected `store_id` |
| Correlation key for failure | `merchant_order_id` if the event carries it; otherwise `position` within the **one** chunk in flight for that account |
| One chunk in flight per account | Redis lock `p:courier:carrybee:bulk:<credHash>` held from send until every item of the chunk is resolved or the chunk deadline passes. Other chunks wait in BullMQ |
| Chunk size | 50 items (env `COURIER_CARRYBEE_BULK_CHUNK_SIZE`), until CarryBee states a maximum |
| Position map | `CourierBatch.chunks[]` stores `{chunkNo, sentAt, deadlineAt, items: [{position, shipmentId, invoice}]}`. Position is 0-based, as in `0.city_id` [S4]; a 1-based `position` would be detected in the sandbox (CU16) |
| Pre-validation | Every item passes the local validator first; invalid items never go into the array, so positions refer only to sent items |
| Chunk deadline | 10 minutes (env `COURIER_CARRYBEE_BULK_RESULT_TIMEOUT_MIN`). At the deadline, each unresolved item is reconciled with E10 by `merchant_order_id`: found → `booked`; 404 → `failed` (retryable by staff, same invoice); error → `unknown_booking` and normal reconcile |
| Lock release | When all items are resolved or reconciled, or at deadline + reconcile. The lock has a TTL of deadline + 5 min so a crashed worker cannot block the account forever |
| Webhook not healthy | If the tenant has no healthy webhook (no `webhook.integration` handshake passed and no event seen in 24 h), `bookMany` **does not use E9**: the worker books items one by one with E8, which returns IDs at once. Capability `bulk` is reported as `"async"` only when the webhook is healthy |
| Retry | A whole chunk is never re-sent. Single items are retried with E8 using the same `merchant_order_id`, only after E10 says "not found" |
| Duplicate safety | CarryBee's `merchant_order_id` uniqueness is unknown (CU7). The look-up-before-retry rule is what prevents double parcels |

## Outcomes per item

| Event or check | Item result |
|---|---|
| `order.created` for the invoice | `booked` with `consignmentId`, fees |
| `order.create-failed` (by invoice, or by position in the in-flight chunk) | `failed` with `reason` and `causes` mapped to fields |
| Deadline, E10 finds it | `booked` (late webhook later is a no-op) |
| Deadline, E10 404 | `failed` (`CARRYBEE_BULK_NO_RESULT`), staff can retry |
| Deadline, E10 error | `unknown_booking` |
| 422 on the whole array | every item in the chunk `failed`; `causes` keys `N.field` mapped back to the item at position N |
| 401/403 on the call | every item `failed`, integration paused |
| Timeout / 5xx on the call | every item `unknown_booking`; reconcile each by E10 after 2 minutes (the array may or may not have been accepted) |
