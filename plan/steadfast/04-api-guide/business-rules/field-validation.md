# Field Validation and Mapping

> [API guide](../README.md) · Three kinds of rule, kept apart on purpose:
> **[SF]** official Steadfast rule (S1/S2/S4) · **[SF?]** secondary-source rule (S3) · **[APP]** our proposed application-side rule
>
> Steadfast **truncates** over-long values and turns `{ } ; < > $` into spaces instead of refusing (S4). Every [APP] check below exists so that what we store equals what Steadfast stores, and so an address is never silently cut.

## Recipient

| Field | Rules | Our pre-check |
|---|---|---|
| `recipient_name` | [SF] required, ≤100 chars, `{ } ; < > $` → space | [APP] trim; strip those six characters ourselves so what we store equals what Steadfast stores; reject empty |
| `recipient_phone` | [SF] required, 11 digits starting `01` (S4) | [APP] normalise: remove spaces/dashes, `+880`/`880` prefix → `0`; must match `^01[3-9]\d{8}$` (same BD regex as `customer.model.js`) |
| `alternative_phone` | [SF] optional, 11 digits starting `01` | [APP] same normalisation; omit if equal to primary |
| `recipient_email` | [SF] optional; domain is checked | [APP] send only if valid email; drop it rather than fail the booking |
| `recipient_address` | [SF] required, ≤490 chars (S4; the old S1 250 is superseded), `{ } ; < > $` → space | [APP] build from `shippingInfo.address` + `city` + `postalCode` when not already contained; strip those characters; **refuse** over 490 (never let Steadfast truncate); warn if < 10 chars |
| `note` | [SF] optional, ≤480, `{ } ; < > $` → space | [APP] `shippingInfo.note` + seller default note; cut **our** default note first so the customer's note survives, ≤ 480 |

## Parcel and money

| Field | Rules | Our pre-check |
|---|---|---|
| `invoice` | [SF] required, **unique**, `[A-Za-z0-9_-]`, ≤100 (S4) | [APP] use `order.invoiceId` (`<prefix>-<8 hex>`, already matches); assert `^[A-Za-z0-9_-]{1,100}$` before sending and refuse otherwise (a tenant prefix with another character would be rejected). On a deliberate re-book after a Steadfast-side cancel, append `-R1`, `-R2` ([operational-rules.md](operational-rules.md#rebooking)) |
| `cod_amount` | [SF] required, numeric, 0 – 1,000,000 BDT, "including all charges" | [APP] `paymentMethod=cod` → `finalAmount` (already includes delivery charge); `sslcommerz` + `paymentStatus=success` → **0**; partial advance → `finalAmount − paid`. Round to whole taka? → [open-questions.md Q8](../../11-risk-and-decisions/open-questions.md). Staff may override with a reason (audited) |
| `item_description` | [SF] optional, ≤255 | [APP] `"<qty>× <name> (<variant>)"` joined by `, `; cut at 252 + `...` |
| `total_lot` | [SF] optional numeric | [APP] `order.totalQuantity` |
| `delivery_type` | [SF] optional `0` home (default) / `1` point delivery | [APP] default `0`; per-order override |
| `exchange` | [SF] optional boolean, default `false` | [APP] `false`; `true` only for a staff-booked exchange/collection parcel ([return-requests.md](../endpoints/return-requests.md)) |

## Mapping from our Order

```
Order.invoiceId                    → invoice
Order.shippingInfo.fullName        → recipient_name
Order.shippingInfo.phone           → recipient_phone
Order.shippingInfo.email           → recipient_email (optional)
Order.shippingInfo.address(+city,postalCode) → recipient_address
Order.shippingInfo.note            → note (prefixed by tenant default note)
computed COD (rule above)          → cod_amount
Order.items[]                      → item_description
Order.totalQuantity                → total_lot
settings.steadfast.defaultDeliveryType or per-order → delivery_type
```

Not sent (no API field): `productWeight`, `deliveryZone`, `deliveryCharge` ref.

## Eligibility rules [APP]

An order can be booked only when **all** hold:

1. Tenant `steadfast.enabled` and credentials present (`COURIER_NOT_CONFIGURED` otherwise).
2. `orderStatus ∈ {Confirmed, Packaging, CourierPending}` (configurable; [open-questions.md Q3](../../11-risk-and-decisions/open-questions.md)).
3. No active shipment for the order (any provider) — see [operational-rules.md](operational-rules.md#idempotency).
4. Online-payment orders must be `paymentStatus=success` (never ship an unpaid SSLCommerz order with COD 0).
5. Recipient fields pass the checks above.
6. The tenant's Steadfast account is not restricted (last call did not return 403 / KYC hold).
