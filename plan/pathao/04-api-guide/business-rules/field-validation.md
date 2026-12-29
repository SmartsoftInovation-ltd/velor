# Field Validation

> [API guide](../README.md) · Limits from S4 §2.2. **Local checks refuse a value instead of letting Pathao reject or truncate it** (same rule as Steadfast, Sprint 1 Global Constraints).

## Order fields

| Field | Rule (S4) | Our local rule |
|---|---|---|
| `store_id` | integer, required | positive integer; must be an active store from `GET /stores` (cached) |
| `merchant_order_id` | string, optional | always sent; `^[A-Za-z0-9_-]{1,100}$` (our own limit; Pathao's is unknown) |
| `recipient_name` | 3–100 chars | trim; 3–100 Unicode characters |
| `recipient_phone` | 11 chars | strip spaces, `-`, `(`, `)`, `.`; `+880`/`880` → `0`; must match `^01[3-9]\d{8}$` (same as Steadfast) |
| `recipient_secondary_phone` | 11 chars, optional | same rule; omitted when empty |
| `recipient_address` | 10–220 chars | trim, collapse whitespace; if < 10, append `, <district>`; > 220 → refuse with "Shorten the address to 220 characters" |
| `recipient_city`, `recipient_zone` | integer, optional, **never null** | send only when a positive integer is known; otherwise the key is absent |
| `recipient_area` | integer, optional | same |
| `delivery_type` | 48 or 12 | enum `{48, 12}`; UI labels "Normal" / "On demand" |
| `item_type` | 1 or 2 | enum `{1, 2}`; UI labels "Document" / "Parcel" |
| `item_quantity` | integer, required | integer ≥ 1 |
| `item_weight` | float, **0.5–10 kg** | number with ≤ 2 decimals; < 0.5 → raised to 0.5 with a note; > 10 → **refuse** ("Pathao takes up to 10 kg per parcel") |
| `item_description` | string, optional | ≤ 255 chars (our assumption) |
| `special_instruction` | string, optional | ≤ 255 chars (our assumption) |
| `amount_to_collect` | integer, required, 0 if not COD | `0` for prepaid; else `Math.round(finalAmount)` (PQ3 default); 0 – `PATHAO_MAX_COD` (100,000 default, U13); a rounding change is recorded as `codOverride{original, reason:"rounded to integer"}` |

## Address ids

Order of resolution for `destination{cityId, zoneId, areaId}` ([PTH-008](../../11-risk-and-decisions/architecture-decisions.md)):

1. Staff choice in the Book modal (`source: "staff"`).
2. The same customer's last successful Pathao shipment to the same normalised address (`source: "history"`).
3. Auto-match of `shippingInfo.city` against the city list: case-folded, trimmed, with an alias table (`Chattogram ↔ Chittagong`, `Cumilla ↔ Comilla`, `Barishal ↔ Barisal`, `Jashore ↔ Jessore`, `Bogura ↔ Bogra`) (`source: "auto"`; city only).
4. Nothing → keys omitted; Pathao fills from the address text (`source: "pathao"`).

Price quote needs city **and** zone, so with (3) or (4) the quote is hidden until staff pick a zone.

## Store fields (create store, v1.1)

`name` 3–50, `contact_name` 3–50, `contact_number` 11 (phone rule above), `secondary_contact` 11 optional, `otp_number` optional (phone rule), `address` 15–120, `city_id`/`zone_id`/`area_id` required integers.
