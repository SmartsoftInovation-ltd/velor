# Field Validation

> [API guide](../README.md) · RedX documents **only required/optional flags** (S4 §4.1 row 12, RU14). Velor applies its own limits so that we refuse a bad value with a clear message instead of getting an unexplained RedX error or a silent truncation. Limits marked **ours** can be relaxed when the sandbox shows RedX accepts more.

| Input | Rule | Source |
|---|---|---|
| `invoice` → `merchant_invoice_id` | `^[A-Za-z0-9_-]{1,100}$`; same value on every retry of one attempt; `-R<n>` on a rebook | ours (as Steadfast) |
| recipient name | trimmed, collapse whitespace, 1–100 code points | ours |
| recipient phone | strip spaces `-` `(` `)` `.`; `+880`/`880` → `0`; must match `^01[3-9]\d{8}$` | ours (as Steadfast) |
| address | trimmed, 1–500 code points | ours |
| `delivery_area_id` | positive integer, present | ours (RedX: optional) |
| COD | finite, 0–1,000,000, rounded to 2 decimals | ours |
| weight | integer grams ≥ 1 and ≤ 30,000 (ours); 0 → `defaultWeightGrams` | ours; RedX range unknown |
| declared `value` | integer ≥ 0 | ours |
| instruction | ≤ 500 code points | ours |
| `parcel_details_json` | ≤ 50 items; `name` 1–100; `category` 1–50; `value` integer ≥ 0 | ours |
| `pickup_store_id` | non-empty digits string | ours |
| cancel `reason` | 1–250 code points | ours |
| pickup store create | `name` 1–100, `phone` as above, `address` 1–500, `area_id` integer | ours |

`validate(input)` returns `{ok, fields}` with a message per field, exactly like `steadfastMapper.validate`. No silent truncation, no character replacement (RedX has not documented any stripped characters, unlike Steadfast).
