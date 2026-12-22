# GET /areas — Delivery areas

> [API matrix](../api-matrix.md) X5 · Source: [S4 §4.2](../sources/courier-api-report-2026-12-22-redx.md).

## Request

`GET /areas` with optional filters `?post_code=1206` **or** `?district_name=<name>`.

## Response (S4)

```json
{"areas":[{"id":1,"name":"Mohammadpur(Dhaka)","post_code":1207,"division_name":"Dhaka","zone_id":1}]}
```

Unknown: size of the unfiltered list, whether both filters can be combined, exact district names accepted, how often areas change (RU22).

## Mapping tenant addresses to an area ([RDX-010](../../11-risk-and-decisions/architecture-decisions.md))

Velor orders hold free text (`shippingInfo.address`, `city`, `postalCode`, `deliveryZone`); no area id is stored. The booking modal resolves the area in this order:

| Step | Source | Result |
|---|---|---|
| 1 | Same customer phone's last RedX shipment in this tenant (same environment) | Suggest its `destination.areaId` |
| 2 | `shippingInfo.postalCode` (4 digits) → `GET /areas?post_code=<code>` | One match → preselect; several → shortlist |
| 3 | `shippingInfo.city` → `GET /areas?district_name=<city>` | Shortlist |
| 4 | Full list (cached), searchable by name | Staff choose |

Staff always see and can change the selection before booking. Bulk booking uses only steps 1–2 and books an order **only if exactly one area matches**; others are marked "Needs area" and skipped, never guessed.

## Caching

Areas are courier reference data, the same for every merchant: platform Redis key `p:courier:redx:<env>:areas:<all|pc:<code>|d:<district>>`, TTL 24 h, fetched with the calling tenant's token. A failed fetch falls back to the stale copy if present (kept 7 days under a `:stale` key).
