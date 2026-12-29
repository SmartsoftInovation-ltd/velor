# Polling — the source of truth

> [API guide](../README.md) · Shared design: Steadfast [polling-alternative](../../../steadfast/04-api-guide/webhooks/polling-alternative.md) and [data-flow §4](../../../steadfast/05-architecture/data-flow.md#4-polling). RedX differences only.

| Item | RedX value |
|---|---|
| Call | `GET /parcel/info/{tracking_id}` (status + charge in one call) |
| Cadence (no healthy webhook) | `booked`: 30 min · `in_transit`/`on_hold`: 60 min · `returning`: 3 h · final: 12 h for 7 days |
| Cadence (healthy webhook = authenticated delivery in the last 24 h) | each interval × 3, plus an immediate poll per webhook |
| After our cancel request | now, +2 min, +10 min, +60 min, then normal cadence |
| Minimum gap per shipment | 60 s (no cache rule documented; protects the unknown rate limit) |
| Rate | shared courier queue, `COURIER_REDX_RPM_PER_TOKEN` (default 30) |
| On 401 / 403 | pause all RedX jobs for that token, banner in settings; no retry |
| On 404 for a known parcel | attention event, keep the shipment, retry at 12 h |
| Environment | the shipment's own `environment` and token |
| Stop | as in [status-lifecycle](../business-rules/status-lifecycle.md#polling-stop-rule) |

Tracking (`/parcel/track`) is fetched on detail-page view (if older than 5 min) and once after each status change.
