# Create Order (E8) — POST /api/v2/orders

> [API guide](../README.md) · [Matrix](../api-matrix.md) · Source: S4. Field limits in one place: [field-validation.md](../business-rules/field-validation.md).

## Request [S4]

| Field | Type | Required | Limits | Our source [APP] |
|---|---|---|---|---|
| `store_id` | string | yes | | setting `defaultStoreId` (approved store) or the modal's choice |
| `merchant_order_id` | string | no | < 50 chars | **always sent**: the shipment `invoice` (`Order.invoiceId`, or `<invoiceId>-R<n>` on a rebook) |
| `delivery_type` | integer | yes | 1 normal, 2 express | setting `defaultDeliveryType`, overridable in the modal |
| `product_type` | integer | yes | 1 parcel, 2 book, 3 document | setting `defaultProductType` |
| `recipient_phone` | string | yes | valid phone | `shippingInfo.phone`, normalised to `01XXXXXXXXX` |
| `recipient_secendary_phone` | string | no | spelled this way in the docs | not sent in v1 (see note) |
| `recipient_name` | string | yes | 2-99 chars | `shippingInfo.fullName` |
| `recipient_address` | string | yes | 10-200 chars | `shippingInfo.address` + `, ` + `city` when the city is not already in it |
| `city_id`, `zone_id`, `area_id` | integer | no | | [location resolution](location.md#mapping-to-velor-addresses-app) |
| `special_instruction` | string | no | < 255 chars | setting `defaultNote` + `shippingInfo.note` |
| `product_description` | string | no | < 255 chars | product names × qty, cut at a word boundary with "…" (description only; never cut the address) |
| `item_weight` | integer | yes | grams, 1-25,000 | [weight rule](../business-rules/field-validation.md#weight-app) |
| `item_quantity` | integer | no | 1-200 | sum of line quantities; refused above 200 |
| `collectable_amount` | integer | no | Taka, 0-100,000 | order due amount, whole taka ([CRB-012](../../11-risk-and-decisions/architecture-decisions.md)) |
| `is_closed_box` | boolean | no | default false | setting `defaultClosedBox` |
| `is_exchange` | boolean | no | default false | `false` for normal bookings; see [exchange.md](exchange.md) |

**Secondary phone spelling.** The create docs say `recipient_secendary_phone`; order details and webhooks say `recipient_secondary_phone` [S4]. Sprint 1 sends each spelling once in the sandbox and reads the order back (CU8). Until then v1 omits the secondary phone; Velor orders have only one phone anyway.

## Response [S4]

**201**

```json
{"error":false,"message":"Order created successfully","data":{"order":{"consignment_id":"string","store_id":"string","merchant_order_id":"string","collectable_amount":"string","cod_fee":15,"delivery_fee":"string"}}}
```

Note the mixed types: `collectable_amount` and `delivery_fee` are strings, `cod_fee` is a number in the example (CU20). The normaliser parses all three with `Number()` and stores `null` when not finite.

**422** validation error with `causes` per field ([errors.md](../request-response/errors.md)).

## Our handling [APP]

| Outcome | Shipment | Notes |
|---|---|---|
| 201 with `consignment_id` | `booked`; store `consignmentId`, `codFee`, `deliveryCharge`, `collectableAmount` as CarryBee echoes it | `trackingCode` = `consignmentId` (CarryBee has no separate tracking code) |
| 422 | `failed`, field errors mapped back to our form fields | never retried |
| 401 / 403 | `failed`; integration `authStatus: failed`; booking paused for the tenant | never retried |
| 404 | `failed` with `CARRYBEE_STORE_NOT_FOUND` when the path is right (likely a wrong `store_id`) | [UNVERIFIED] which errors give 404 |
| Timeout, network error, 5xx, non-JSON | `unknown_booking`; reconcile with E10 by `merchant_order_id` before any retry | the parcel may exist |

Reconcile is possible only because we always send `merchant_order_id`, and only if E10 really accepts it (CU13; Sprint 1 contract test). If E10 cannot find orders by `merchant_order_id`, a write that timed out is **not** retried automatically; it goes to Needs Attention for a human to check the portal.

A tracking link is not in the response. We do not build one until CarryBee confirms a public tracking URL (CU30).
