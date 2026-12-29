# Response Shapes

> [API guide](../README.md) · Steadfast does not use one envelope. The client must normalise per endpoint.

| Endpoint | Success test | Payload location | Timestamp format |
|---|---|---|---|
| `create_order` | `body.status === 200` and `consignment.consignment_id` (a `service_alert` may ride along) | `body.consignment` | ISO-8601 UTC (`2026-12-22T07:05:31.000000Z`) |
| `create_order/bulk-order[/extended]` | HTTP 200; per item `consignment_id != null && status === "success"` | `body.data[]` | — |
| `status_with_return_status_by_cid` | `body.status === 200` | `body.delivery_status` | — |
| `parcel_states[/{state}]` | `body.status === 200` | `body.states` / `body.data[]` + `body.meta` | ISO-8601 UTC |
| `stats` | `body.status === 200` | body itself | dates `YYYY-MM-DD` |
| `status_by_*` | `body.status === 200` | `body.delivery_status` | — |
| `trackings_by_invoice` | `body.status === 200` | `body.tracking[]` | ISO-8601 UTC |
| `get_balance` | `body.status === 200` | `body.current_balance` | — |
| `create_return_request` | HTTP 201 | body itself | ISO-8601 UTC |
| `get_return_request/{id}` | HTTP 200 | `body.data` | ISO-8601 UTC |
| `get_return_requests` | HTTP 200 | `body.data[]`, `body.meta` | ISO-8601 UTC |
| `payments`, `payments/{id}` | `body.status === 1` | `body.payments[]` / `body.payment` | `Y-m-d H:i:s` local, no zone |
| `police_stations` | `body.status === "success"` | `body.data[]` | ISO-8601 UTC |
| `create_pickup_request` | HTTP 201 (409 `PICKUP_REQUEST_EXISTS` = already pending) | `body.data` | ISO-8601 UTC |
| `ping` | `body.status === 200` | `body.message === "pong"` | `+06:00` offset |
| Webhook (inbound) | — | body itself, `notification_type` | `Y-m-d H:i:s`, no zone → Asia/Dhaka |

Numbers: `cod_amount` is a number in single-order responses and a **2-decimal string** in bulk responses — always `Number()` it and round to 2 decimals.

Design rule: the Steadfast client returns a normalised object (`{ok, data, error:{httpStatus, code, message, fields}}`) so services never touch raw envelopes. See [backend-design.md](../../05-architecture/backend-design.md#steadfast-client).
