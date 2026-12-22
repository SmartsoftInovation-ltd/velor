# Functional Requirements (CarryBee delta)

> Phase 3 · IDs `FR-CB-*`. Shared requirements (lists, timeline, logs, rollout) are in the [Steadfast FRs](../../steadfast/02-requirements/functional-requirements.md) and apply to CarryBee unchanged.

## Connection and settings (FR-CB-CM)

| ID | Requirement | Priority |
|---|---|---|
| FR-CB-CM-1 | Seller enters `Client-ID`, `Client-Secret`, `Client-Context` and picks `sandbox` or `live`. Values are saved masked and never returned | Must |
| FR-CB-CM-2 | Switching environment clears the three credentials, the default store and the integration header, after a confirm dialog | Must |
| FR-CB-CM-3 | "Test connection" calls E7 and reports OK / rejected (401/403 explained) / unreachable, limited to 5 tests per 10 min per store | Must |
| FR-CB-CM-4 | Settings shows the store list (name, address, approved, active, default flags) and lets the seller pick the default store; only approved + active stores are selectable | Must |
| FR-CB-CM-5 | "Create store" form prefilled from an outlet, with cascading city/zone/area pickers; after create, the new store is matched and selected ([stores](../04-api-guide/endpoints/stores.md)) | Must |
| FR-CB-CM-6 | Settings shows our webhook URL (copy), generates and shows once a webhook secret, and accepts the integration header value from CarryBee | Must |
| FR-CB-CM-7 | Settings shows webhook health: handshake passed, last event, signature mode | Should |
| FR-CB-CM-8 | Booking defaults: delivery type (normal/express), product type (parcel/book/document), default weight (1-25,000 g), closed box, default note | Must |
| FR-CB-CM-9 | Go-live checklist with each step's state; "Switch to live" enabled only when all sandbox steps are done (soft gate, owner can override) | Should |

## Booking (FR-CB-SH)

| ID | Requirement | Priority |
|---|---|---|
| FR-CB-SH-1 | Preview shows the exact payload values: weight (with source), location (with source), COD (with rounding note), store, delivery and product type | Must |
| FR-CB-SH-2 | Location auto-resolves; staff can change it with cascading pickers or area search | Must |
| FR-CB-SH-3 | Single booking is synchronous and returns the consignment ID and fees | Must |
| FR-CB-SH-4 | Bulk booking of up to 500 orders runs in the worker; progress shows each item as queued / submitted / booked / failed | Must |
| FR-CB-SH-5 | Bulk uses E9 only when the webhook is healthy; otherwise it books one by one | Must |
| FR-CB-SH-6 | No order gets two active forward CarryBee shipments; a retry never creates a second parcel | Must |
| FR-CB-SH-7 | A failed item shows field-level reasons from `causes` | Must |
| FR-CB-SH-8 | Sandbox shipments are tagged and excluded from analytics and money totals | Must |

## Tracking (FR-CB-TR)

| ID | Requirement | Priority |
|---|---|---|
| FR-CB-TR-1 | Webhook events are stored and deduplicated; the handshake is answered with 202 + header | Must |
| FR-CB-TR-2 | Unverified events only trigger an E10 re-read | Must |
| FR-CB-TR-3 | Status mapping per [status-lifecycle](../04-api-guide/business-rules/status-lifecycle.md); unknown values go to Needs Attention | Must |
| FR-CB-TR-4 | Timeline shows each event with time, attempt, reason, remarks and rider name | Should |
| FR-CB-TR-5 | Scheduled polling per [polling](../04-api-guide/webhooks/polling-alternative.md) | Must |

## Cancel, return pickup, exchange (FR-CB-RT)

| ID | Requirement | Priority |
|---|---|---|
| FR-CB-RT-1 | Cancel with a reason, only before pickup; status changes only when CarryBee confirms | Must |
| FR-CB-RT-2 | "Return pickup" on a delivered / partly delivered shipment creates a linked reverse shipment (E13) | Must |
| FR-CB-RT-3 | "Collect from customer" without a CarryBee forward shipment (E12) requires city and zone | Should |
| FR-CB-RT-4 | "Exchange" on a delivered shipment creates a linked exchange shipment (E14) with the collectable difference | Should |
| FR-CB-RT-5 | Returned parcels (`returned-to-merchant`, completed reverse pickups) create a "Receive returned items" task; stock-in is manual | Must |

## Money (FR-CB-MN)

| ID | Requirement | Priority |
|---|---|---|
| FR-CB-MN-1 | Store `codFee`, `deliveryCharge`, `collectedAmount` per shipment, updated by `order.updated` / E10 | Must |
| FR-CB-MN-2 | `order.paid` stores `invoice_id` and marks COD settled | Must |
| FR-CB-MN-3 | COD report includes CarryBee shipments with these columns | Should |
