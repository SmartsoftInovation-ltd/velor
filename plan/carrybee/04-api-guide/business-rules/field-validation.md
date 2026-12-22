# Field Validation

> [API guide](../README.md) · Limits from S4; normalisation rules are [APP]. The mapper **refuses** a value that breaks a limit; it never cuts a name, phone or address to fit (same rule as the Steadfast mapper). Length means Unicode code points (`[...s].length`).

## Order create / bulk item

| Field | Rule (S4) | Our normalisation and check [APP] |
|---|---|---|
| `store_id` | required string | must equal an approved, active store in `CourierIntegrationState` |
| `merchant_order_id` | < 50 chars | `^[A-Za-z0-9_-]{3,49}$` (3 is E10's minimum lookup length). Built from `Order.invoiceId`; rebook `-R<n>`, reverse pickup `-RP<n>`, exchange `-EX<n>`. Refused if the suffix pushes it past 49 |
| `delivery_type` | 1 or 2 | `normal` → 1, `express` → 2 |
| `product_type` | 1, 2 or 3 | `parcel` → 1, `book` → 2, `document` → 3 |
| `recipient_phone` | "valid phone" (rule not stated, CU11) | strip spaces, `-`, `(`, `)`, `.`; `+880`/`880` → `0`; must match `^01[3-9]\d{8}$` (the Steadfast rule; tightened or relaxed after the sandbox) |
| `recipient_name` | 2-99 chars | trim, collapse whitespace |
| `recipient_address` | 10-200 chars | trim, collapse whitespace; city appended when missing; refused under 10 or over 200 |
| `city_id`, `zone_id`, `area_id` | integers, optional | positive integers or omitted (never `0` or `null` in the body) |
| `special_instruction` | < 255 | ≤ 254; default note + order note joined with ` | `; refused if over |
| `product_description` | < 255 | ≤ 254; generated text is cut at a word boundary with `…` (generated text only) |
| `item_weight` | integer grams, 1-25,000 | see [Weight](#weight-app) |
| `item_quantity` | 1-200 | integer; refused above 200 |
| `collectable_amount` | integer taka, 0-100,000 | see [Money](#money-app) |
| `is_closed_box`, `is_exchange` | boolean | sent as real booleans |

## Store create

`name` 3-30, `contact_person_name` 3-30, `contact_person_number` phone (rule above), `address` 3-100, `city_id`/`zone_id`/`area_id` required integers, `lat`/`lng` optional numbers.

## Reverse pickup and exchange

As above, with `customer_*` in place of `recipient_*`; `product_value` 1-100,000 (whole taka); `cancellation_reason` < 200.

## Weight [APP]

CarryBee requires `item_weight` in **grams**, an integer from 1 to 25,000 [S4]. Velor sources, first usable wins:

1. Staff value in the book modal (grams).
2. `Order.productWeight`, which the schema comments as grams (`backend/src/models/order.model.js:69`), when > 0.
3. Sum of `weight × quantity` over the order lines from `Product.weight` / `Variant.weight` (`product.model.js:105`, `variant.model.js:100`), **only after** the unit of those fields is confirmed (they have no unit in the schema; open question CQ4). Until then this step is skipped.
4. Tenant setting `defaultWeightGrams` (integer 1-25,000, default 500).

Then `Math.ceil` to an integer. A result above 25,000 is **refused** (`weightGrams: "CarryBee accepts at most 25 kg per parcel"`), never clamped, because the fee depends on weight. Below 1 cannot happen after step 4.

## Money [APP]

`collectable_amount` is an integer [S4]; Velor amounts may have paisa.

- Amount = the order's due amount (`payable − paid`), never negative.
- Rounded with `Math.round` to whole taka (CRB-012). When rounding changes the amount, the preview shows "Will collect ৳1,235 (rounded from ৳1,234.50)" and the shipment stores both `codAmount` (sent) and `codOverride.original`.
- Above 100,000 → refused (`codAmount: "CarryBee collects at most ৳100,000"`).
- Prepaid order (due 0) → `collectable_amount: 0`.
