# POST /parcel — Create a parcel

> [API matrix](../api-matrix.md) X1 · Source: [S4 §4.2](../sources/courier-api-report-2026-12-22-redx.md). Header: `API-ACCESS-TOKEN: Bearer <token>`, `Content-Type: application/json`.

## Request fields (S4)

| Field | S4 type | Required (S4) | Velor source | Velor rule |
|---|---|---|---|---|
| `customer_name` | string | yes | `recipient.name` | Trimmed, 1–100 code points (our limit; RedX limit unknown, RU14) |
| `customer_phone` | string | yes | `recipient.phone` | Normalised to `01[3-9]XXXXXXXX` (same rule as Steadfast); RedX format unknown |
| `delivery_area` | string | no | `destination.areaName` | Sent with the id, as RedX returns it from `/areas` |
| `delivery_area_id` | integer | no | `destination.areaId` | **Required by Velor** ([RDX-010](../../11-risk-and-decisions/architecture-decisions.md)); needed by the charge quote anyway |
| `customer_address` | string | yes | `recipient.address` | Trimmed, 1–500 code points (our limit) |
| `cash_collection_amount` | string | yes | `codAmount` | 0–1,000,000, 2 decimals; sent as a string per the field table (SBX: number accepted too?) |
| `paid_return_charge` | number | no | settings | Left out by default (RQ5) |
| `parcel_weight` | string | yes | `weightGrams` | Integer grams as a string by default; see Weight below |
| `merchant_invoice_id` | string | no | `invoice` | Always sent: Velor invoice, `-R<n>` on rebook. Uniqueness unknown (RU3) |
| `instruction` | string | no | `note` | ≤ 500 code points (our limit) |
| `type` | string | no | — | **Not sent in v1.** "Mainly for reverse shipments"; values unknown (RU7) |
| `value` | string | yes | `declaredValue` | Product subtotal by default (RQ3); integer string |
| `is_closed_box` | boolean | no | settings / per booking | Default from settings (RQ4) |
| `parcel_details_json` | array of `{name, category, value:int}` | no | order lines | Sent when every line has a name; `category` = product category name or "General"; `value` = rounded line total. Max 50 items (our limit) |
| `pickup_store_id` | string | no | `pickupStoreId` | Settings default or per booking. Sent as a string per S4 even though `/pickup/stores` returns a number id |

S4: "The sample request sends some of these types differently (for example `value` and `parcel_weight` as numbers). Confirm in the sandbox." (RU2)

## Weight

S4: "Unit is unclear on create; parcel details and the charge call use grams." `GET /parcel/info` shows `"parcel_weight": 500` and the charge calculator takes `weight` in grams.

**Velor default ([RDX-005](../../11-risk-and-decisions/architecture-decisions.md)):** send whole grams, `Math.max(1, Math.round(weightGrams))`, as a string. A platform env `COURIER_REDX_WEIGHT_UNIT` (`g` default, or `kg`) switches the mapper to kilograms with up to 3 decimals if the sandbox shows RedX reads kg. Weight 0 or missing → the seller's `defaultWeightGrams` (500 unless changed, RQ6).

Sandbox gate (before any live booking): create a parcel with `parcel_weight: "500"`, read it back with `GET /parcel/info`; expect `parcel_weight: 500` and `charge` equal to the charge calculator for `weight=500`. Repeat with `"1500"`. If the read-back is `500000` or the charge matches 500 kg, switch to `kg`. Record the answer in [unverified-information](../unverified-information.md) RU1.

## Example (fictional values; shape from S4)

```json
{
  "customer_name": "Rahim Uddin",
  "customer_phone": "01712345678",
  "delivery_area": "Mohammadpur(Dhaka)",
  "delivery_area_id": 1,
  "customer_address": "House 12, Road 5, Mohammadpur, Dhaka",
  "cash_collection_amount": "1250",
  "parcel_weight": "500",
  "merchant_invoice_id": "SL-1A2B3C4D",
  "instruction": "Call before delivery",
  "value": "1200",
  "is_closed_box": false,
  "parcel_details_json": [{ "name": "Cotton Panjabi", "category": "Clothing", "value": 1200 }],
  "pickup_store_id": "1"
}
```

## Response (S4)

```json
{"tracking_id":"20A312THJDJ8"}
```

Only the tracking id. No status, charge or tracking link is returned.

| Outcome | Rule |
|---|---|
| 2xx with a non-empty string `tracking_id` | `booked`; `trackingCode = consignmentId = tracking_id`; status starts `booked` (provider status assumed `pickup-pending`, confirmed by an immediate info poll) |
| 2xx without `tracking_id` | `unknown` (parcel may exist) |
| 401 | `COURIER_AUTH_FAILED`, no retry, pause token |
| 403 | `COURIER_ACCOUNT_RESTRICTED`, no retry |
| 429 | `rejected` with `COURIER_RATE_LIMITED`, `retryable: true`; pause the token for `Retry-After` or 5 min. Assumes a 429 means nothing was created (assumption RA6; rate limits are undocumented, RU9) |
| other 4xx | `rejected` with RedX's message (format unknown, [errors](../request-response/errors.md)) |
| 5xx, timeout, network error after send, non-JSON | `unknown` → `unknown_booking`; **never resent automatically** ([RDX-006](../../11-risk-and-decisions/architecture-decisions.md)) |

No tracking URL is documented; the dashboard shows the tracking id and the RedX timeline from X3. A public tracking page URL is unverified and not built.
