# GET /charge/charge_calculator — Charge quote

> [API matrix](../api-matrix.md) X9 · Source: [S4 §4.2](../sources/courier-api-report-2026-12-22-redx.md), finding row 11.

## Request

Query, all required: `delivery_area_id`, `pickup_area_id`, `cash_collection_amount`, `weight` (grams).

```
GET /charge/charge_calculator?delivery_area_id=12&pickup_area_id=1&cash_collection_amount=1250&weight=500
```

## Response (S4)

```json
{"deliveryCharge":60,"codCharge":0}
```

Note the camelCase keys, unlike the rest of the API.

## Unknown (RU16)

Whether the quote uses the merchant's own rates (token-specific) or a public table; VAT; whether `charge` in parcel info equals `deliveryCharge + codCharge` or only `deliveryCharge`; behaviour for unknown areas.

## Velor use ([RDX-012](../../11-risk-and-decisions/architecture-decisions.md))

- Booking modal: "Estimated RedX charge: ৳60 delivery + ৳0 COD" once area, pickup store, COD and weight are known; debounced 500 ms.
- **Never blocks booking.** A failed quote shows "Estimate unavailable".
- Cached as tenant data (rates may be merchant-specific): `t:<tenantId>:courier:redx:<env>:charge:<pickupAreaId>:<deliveryAreaId>:<weightG>:<codRounded>`, TTL 1 h.
- Stored on the shipment at booking as `chargeQuote {deliveryCharge, codCharge, at}`; the actual `charge` from parcel info goes to `deliveryCharge`. A difference > ৳10 shows in the shipment detail (helps spot the weight-unit problem early).
