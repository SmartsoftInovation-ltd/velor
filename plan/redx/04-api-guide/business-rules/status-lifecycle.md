# Status Lifecycle — RedX statuses → shared Shipment statuses

> [API guide](../README.md) · RedX values from S4 ([source](../sources/courier-api-report-2026-12-22-redx.md) §4.3 and the `/parcel/info` example). Target statuses and buckets are the shared contract in `backend/src/service/couriers/providers/CourierProvider.js` (`SHIPMENT_STATUSES`, `SHIPMENT_BUCKETS`) and the Steadfast [status lifecycle](../../../steadfast/04-api-guide/business-rules/status-lifecycle.md). Decision: [RDX-015](../../11-risk-and-decisions/architecture-decisions.md).

## RedX values seen in S4

| RedX `status` | S4 meaning | Where seen |
|---|---|---|
| `pickup-pending` | (not explained; parcel created, awaiting pickup) | `/parcel/info` example |
| `ready-for-delivery` | Received from the merchant | webhook table |
| `delivery-in-progress` | With the rider | webhook table |
| `delivered` | Delivered | webhook table |
| `agent-hold` | On hold | webhook table |
| `agent-returning` | Return in progress | webhook table |
| `returned` | Returned | webhook table |
| `agent-area-change` | Area change requested and in progress | webhook table |
| `paid` | Parcel amount paid | webhook table |

| RedX `delivery_type` | Meaning |
|---|---|
| `regular` | Forward delivery |
| `reverse` | Reverse delivery |
| `exchange-delivery` | Forward exchange parcel |
| `exchange-return` | Reverse exchange parcel |
| `partial-delivery` | Partial delivery |
| `partial-return` | Partial return |

Not documented: the status after a cancel (`cancelled` is what we send in `PATCH /parcels`), any pickup-stage values other than `pickup-pending`, any "lost/damaged" value (RU13).

## Mapping table

Implemented by `redxStatus.mapStatus(status, { deliveryType })`.

The status is lower-cased and trimmed. `deliveryType` defaults to `regular`.

| RedX status | delivery_type | Our status | Bucket | final | confirmed | Extra |
|---|---|---|---|---|---|---|
| `pickup-pending` | any | `booked` | `booked` | no | yes | |
| `ready-for-delivery` | any | `in_transit` | `in_transit` | no | yes | |
| `delivery-in-progress` | any | `in_transit` | `in_transit` | no | yes | |
| `agent-hold` | any | `on_hold` | `in_transit` | no | yes | |
| `agent-area-change` | any | `on_hold` | `in_transit` | no | yes | `attention: "area_change"` (RQ12) |
| `delivered` | `regular`, `exchange-delivery`, `reverse` | `delivered` | `final` | yes | yes | |
| `delivered` | `partial-delivery` | `partially_delivered` | `final` | yes | yes | `awaitsReturn: true` |
| `agent-returning` | `partial-return`, `partial-delivery` | `partially_delivered` | `returning` | no | yes | `returnProgress {origin: "partially_delivered", stage: "processing"}` |
| `agent-returning` | other | `cancelled` | `returning` | no | yes | `returnProgress {origin: "cancelled", stage: "processing"}` |
| `returned` | `partial-return`, `partial-delivery` | `partially_delivered` | `returned` | yes | yes | `returnProgress {…, stage: "received"}` |
| `returned` | other | `cancelled` | `returned` | yes | yes | `returnProgress {origin: "cancelled", stage: "received"}` |
| `cancelled` (unverified spelling, RU13) | any | `cancelled` | `final` | yes | yes | `awaitsReturn: true` until RedX shows it was never picked up |
| `paid` | any | **no status change** | — | — | — | `flagOnly: true`, `settlement: "paid"` |
| anything else, `null`, empty | — | `exception` | `exception` | no | no | `recognised: false` |

Notes:

- `agent-returning` is **not final**: whether RedX can move it back to delivery is unknown. The order is not changed until `returned` (same rule as Steadfast's `cancelled` → return received).
- `paid` arrives after `delivered` (assumed). It never moves a shipment; it sets `settlement {status: "paid", at}`. A `paid` on a shipment that is not `delivered`/`partially_delivered` raises an attention event and changes nothing. This needs one shared extension: the sync service must accept a `flagOnly` mapping (no status write). See [backend-design §1](../../05-architecture/backend-design.md#1-interface-extensions-rdx-002).
- Exchange legs: `exchange-return` with `returned` maps to `cancelled`/`returned` on the **exchange** shipment only; v1 never books exchanges, so this only matters if RedX starts one from its side.
- The table fails at require time if a row uses a status or bucket outside the contract (same guard as `steadfastStatus.js`).

## Order status (Q3 of the Steadfast plan applies)

Automatic order status is **off** (owner decision 2026-12-22, Steadfast Q3). When enabled later, RedX uses the same mapping column as Steadfast's [mapping table](../../../steadfast/04-api-guide/business-rules/status-lifecycle.md#mapping-to-our-orderorderstatus-app--needs-business-sign-off-q3), keyed on our status. Sandbox shipments never change orders.

## Polling stop rule

Same as Steadfast: stop when `delivered` or `returned` and 7 days passed, or after 45 days in any state (`stale`). `cancelled` (from our cancel) stops after 7 days with no further change. Details: [webhooks/polling.md](../webhooks/polling.md).
