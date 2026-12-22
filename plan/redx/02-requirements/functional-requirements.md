# Functional Requirements (RedX)

> Phase 3 · IDs `FR-RX-nn`. Shared FRs (FR-BK, FR-SY, FR-UI …) are in the Steadfast [functional-requirements](../../steadfast/02-requirements/functional-requirements.md) and apply to RedX shipments.

## Connection (settings)

| Id | Requirement |
|---|---|
| FR-RX-01 | A user with `courier-merchant:edit` can enable RedX, choose mode `sandbox`/`live`, and save a sandbox token and a live token. A leading `Bearer ` is stripped |
| FR-RX-02 | Tokens are never returned; the seller view shows only `isSet` (as `maskSection` does for owners today) and, when readable, the JWT expiry date |
| FR-RX-03 | "Test connection" calls `GET /pickup/stores` with the selected mode's token and shows the store count or a clear 401/403 message; limited to 5 per 10 minutes per store |
| FR-RX-04 | Saving with mode `live` and no live token is refused ("Paste the live token first") |
| FR-RX-05 | The seller sets a default weight in grams (1–30,000, default 500) and a closed-box default |
| FR-RX-06 | A banner shows when the token expires within 7 days, when RedX rejected the token (401), or when the default pickup store no longer exists |
| FR-RX-07 | The seller chooses a default pickup store from `GET /pickup/stores` (per mode) |
| FR-RX-08 | The seller can create a pickup store (name, phone, address, area) via `POST /pickup/store`; audit-logged without personal data |

## Booking

| Id | Requirement |
|---|---|
| FR-RX-10 | Booking an order with RedX requires an area id; the modal prefills it from the customer's last RedX shipment, then post code, then city, and staff can change it |
| FR-RX-11 | Pickup store defaults to the settings default and can be changed per booking |
| FR-RX-12 | Weight defaults to the order's `productWeight` (grams), else the seller default; editable |
| FR-RX-13 | Declared value defaults to the product subtotal (RQ3); COD follows the shared COD rule |
| FR-RX-14 | The modal shows the RedX charge estimate when area, store, weight and COD are known; failure shows "Estimate unavailable" and does not block |
| FR-RX-15 | In live mode, booking is refused with `REDX_WEIGHT_UNVERIFIED` until the platform weight gate is set |
| FR-RX-16 | A successful booking stores the tracking id, environment, destination, pickup store snapshot, weight, value, quote, and immediately queues a status read |
| FR-RX-17 | An uncertain booking (5xx, timeout, bad answer) becomes `unknown_booking`; it is never resent automatically. Staff can attach a tracking id (validated with `GET /parcel/info`) or mark "not booked at RedX", which allows a new attempt with invoice `-R<n>` |
| FR-RX-18 | Sandbox shipments carry a "Test" badge and never change order status, stock, reports or analytics |

## Bulk

| Id | Requirement |
|---|---|
| FR-RX-20 | Bulk booking with RedX creates one job per order, sent one at a time per token at ≤ `COURIER_REDX_RPM_PER_TOKEN` |
| FR-RX-21 | Orders without exactly one matching area are skipped as "Needs area" and listed for manual booking |
| FR-RX-22 | A 401/403 pauses the batch with a message; a 429 pauses and resumes automatically |

## Sync and tracking

| Id | Requirement |
|---|---|
| FR-RX-30 | Status comes from `GET /parcel/info` on the polling schedule in [polling.md](../04-api-guide/webhooks/polling.md) |
| FR-RX-31 | Status mapping follows [status-lifecycle](../04-api-guide/business-rules/status-lifecycle.md); unknown values go to Needs attention with the raw value |
| FR-RX-32 | `paid` sets a settlement flag only |
| FR-RX-33 | `agent-area-change` shows "On hold: RedX is changing the delivery area" and a Needs-attention entry; a changed `delivery_area_id` updates the destination with an event |
| FR-RX-34 | `charge` from parcel info is stored as the delivery charge; a COD differing from what we sent raises an event |
| FR-RX-35 | A webhook with a valid token stores the event and triggers an immediate status read; it never sets a status alone |
| FR-RX-36 | The shipment timeline shows RedX tracking messages (English; Bangla when the dashboard language is Bangla), deduplicated |

## Cancel

| Id | Requirement |
|---|---|
| FR-RX-40 | Staff with `courier-delivery:edit` can cancel a RedX shipment in status `booked`, giving a reason (1–250 characters) |
| FR-RX-41 | On "Request Accepted" the shipment shows "Cancel requested" until a status read shows the cancel; reads at +0, +2, +10, +60 min |
| FR-RX-42 | Other states show "Ask RedX support to cancel" with no API call |

## Webhook URL

| Id | Requirement |
|---|---|
| FR-RX-50 | Generate the RedX callback URL; show it once with a copy button |
| FR-RX-51 | Rotate: new token, previous valid for 7 days or until the first delivery with the new one |
| FR-RX-52 | Show "Last webhook received" and the count of rejected calls in the last 24 h |
| FR-RX-53 | No token appears in access logs, application logs or stored webhook events |

## Legacy

| Id | Requirement |
|---|---|
| FR-RX-60 | Remove "RedX" from the legacy courier form, edit page and order-table courier dropdown |
