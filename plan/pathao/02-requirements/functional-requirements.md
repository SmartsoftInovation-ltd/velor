# Functional Requirements (Pathao)

> Back to [README](../README.md). Shared FR ids (FR-CM, FR-SH, FR-TR, FR-RT, FR-MN, FR-OP, FR-MG): [../../steadfast/02-requirements/functional-requirements.md](../../steadfast/02-requirements/functional-requirements.md). Pathao ids use the `PFR-` prefix; each states the shared FR it extends.

## Connection (extends FR-CM)

| Id | Requirement |
|---|---|
| PFR-CM1 | Owner with `courier-merchant:edit` enters client id, client secret, login email, password, environment, and saves. Secrets are never returned |
| PFR-CM2 | "Test connection" issues a token and lists stores; shows "Connected — store <name> active" or the exact failure ([errors](../04-api-guide/request-response/errors.md)) |
| PFR-CM3 | Store picker lists active stores from `GET /stores`; the selected id is saved as `storeId` |
| PFR-CM4 | The card shows the webhook URL, fields for Secret and integration secret, the go-live checklist (3 return events ticked, TEST pressed), and "Last webhook" time |
| PFR-CM5 | Changing credentials or environment drops cached tokens; credentials used by another tenant are refused |
| PFR-CM6 | Platform Console keeps editing all Pathao fields (superadmin), incl. `bulkMode` |

## Booking (extends FR-SH)

| Id | Requirement |
|---|---|
| PFR-SH1 | Book modal for Pathao shows: store (default from settings), weight (0.5–10 kg, default from settings), item type, delivery speed, quantity, city/zone/area pickers pre-filled by auto-match/history, COD (integer, 0 when prepaid), note |
| PFR-SH2 | A charge quote appears once city and zone are known; it never blocks booking |
| PFR-SH3 | Local validation refuses values that break Pathao limits, with field messages |
| PFR-SH4 | A 200 stores consignment id, status and delivery fee; Order.courier summary updated |
| PFR-SH5 | An uncertain answer shows "Checking with Pathao"; the booking button stays disabled for that order |
| PFR-SH6 | `unknown_booking` older than 30 min appears in Needs attention with "Found it" (consignment id, verified by order info) and "Not in Pathao — book again" |
| PFR-SH7 | Bulk (≤ 500 orders) runs in the background with progress; each item ends booked, failed (with reason) or unknown |

## Tracking (extends FR-TR)

| Id | Requirement |
|---|---|
| PFR-TR1 | Every verified webhook is stored within 10 s and applied by the worker per the [status table](../04-api-guide/business-rules/status-lifecycle.md) |
| PFR-TR2 | Out-of-order events never move a shipment backwards |
| PFR-TR3 | Refresh button reads order info (max once per 60 s) |
| PFR-TR4 | Safety-net polling for stale shipments every 6 h (2 h when webhooks are unhealthy) |
| PFR-TR5 | The timeline lists every event with Pathao's reason text when present |

## Returns and money (extends FR-RT, FR-MN)

| Id | Requirement |
|---|---|
| PFR-RT1 | Return events move the shipment through Returning → Returned; Returned creates a "Receive returned stock" task (staff confirm, Q4) |
| PFR-RT2 | Cancel and return-request actions show portal instructions only |
| PFR-MN1 | Delivery fee, collected amount and payment invoice id are stored and shown on the shipment and the COD report |
