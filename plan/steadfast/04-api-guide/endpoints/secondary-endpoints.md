# Secondary Endpoints

> [API matrix](../api-matrix.md) · Researched 2026-12-22. All of these are now in the portal's own API guide (S4); earlier they were known only from S3.

| Endpoint | Method | Status | What it does | v1 decision |
|---|---|---|---|---|
| `/ping` | GET | **VERIFIED** (S4, live S8) | No credentials; `{"status":200,"message":"pong","service":"steadfast-api","version":"v1","time":"…+06:00"}` | **Use** for health check. Does not count toward lock-out |
| `/status_with_return_status_by_cid/{id}` | GET | **VERIFIED** (S4) | Status plus return progress values; see [delivery-status.md](delivery-status.md) | **Use** for `cancelled` / `partial_delivered` shipments until `*_return_received` |
| `/parcel_states` | GET | **VERIFIED** (S4) | Count and COD per dashboard state | **Use** for the overview widget and as a reconciliation sweep |
| `/parcel_states/{state}` | GET | **VERIFIED** (S4) | Parcels in one state, paginated | **Use** with `state=return_requests` to list hub cancellation requests awaiting the merchant |
| `/stats?from&to` | GET | **VERIFIED** (S4) | Success/cancel rates, counts and COD per outcome | Out of scope; analytics uses our own data |
| `/fraud_check/score/{phone}` | GET | **VERIFIED** (S4) | Delivery/cancel ratios and volume band | Out of scope; candidate for `FraudCheckModal.tsx` later |
| `/fraud_check/{phone}` | GET | Retired | Stopped returning counts on 2026-09-27 | **Do not use** |

## `GET /parcel_states`

```json
{"status":200,"states":{"in_review":{"count":12,"cod_amount":18450},"delivery_processing":{"count":87,"cod_amount":142300},"cod_processing":{"count":9,"cod_amount":11200},"return_requests":{"count":2}}}
```

`return_requests` here means **a hub is asking the merchant to agree to a cancellation**. It is not the merchant's own return requests ([return-requests.md](return-requests.md)).

## `GET /parcel_states/{state}`

| Param | In | Rule |
|---|---|---|
| `state` | path, required | `in_review`, `delivery_processing`, `cod_processing`, `return_requests`; anything else → 404 |
| `sort` | query | `desc` (default) or `asc` |
| `per_page` | query | 1–100, default 20 |
| `page` | query | default 1 |

Returns `status`, `state`, `data[]` (same parcel fields as `create_order`) and `meta: {total, per_page, current_page, last_page, sort}`. For `return_requests`, items are `request_id`, `reason_id`, `reason`, `note`, `requested_at`, `consignment`.

The merchant answers these requests (confirm, or ask for another attempt) **in the portal only**; there is no API to answer them. See [unverified-information.md](../unverified-information.md#cancellation).

## `GET /stats?from=YYYY-MM-DD&to=YYYY-MM-DD`

Defaults: last 30 days. Returns totals, `success_rate`, `cancel_rate`, and count/COD/share for `delivered`, `partial`, `cancelled`, `pending`, `approval`. Counted by booking day; parcels in review or on hold are left out.

## `GET /fraud_check/score/{phone}`

```json
{"status":200,"phone":"<redacted>","delivery_ratio":92,"cancellation_ratio":7,"volume_band":"high","volume_range":"50+","delivered_count":58,"cancelled_count":5,"total_reports":0,"fraud_categories":[],"score":null,"level":null,"reasons":[],"scoring_disabled":true,"doubtful_reports":false}
```

- `score` and `level` are always null now; use the ratios and band.
- Null ratios mean "unknown", not a clean record.
- `volume_band`: none, low (1–5), medium (6–20), high (21–200), very_high (200+).
- Exact counts show only while the merchant books regularly.
- Quota: about 4 checks per parcel booked on the busiest day of the last week, plus 10; then 429. A 429 here must **not** pause the tenant's booking (separate quota).

Rule: endpoints marked out of scope may only be called behind a feature flag.
