# Interaction Flows

> Phase 4 · Click-level flows. Business view: [business-workflows.md](../02-requirements/business-workflows.md). Technical view: [data-flow.md](../05-architecture/data-flow.md).

## F1 Connect Steadfast

```mermaid
flowchart TD
  A[Sidebar Courier → Settings] --> B{Configured?}
  B -->|no| C[Empty state: 3 steps + Add keys]
  C --> D[Replace API key / Secret key → Save]
  D --> E[Test connection]
  E -->|ok| F[Toggle Enabled → Save]
  E -->|fail| G[Inline reason; Test disabled 60 s]
  F --> H[Generate webhook token → copy URL + token]
  H --> J[Paste both in SF portal → Tools → Webhook\nreplaces any URL already saved]
  J --> I[Health shows 'Webhook waiting' until the first signed webhook]
```

## F2 Book one order (from Ready to Ship, Order list, or Order detail)

1. Click **Book** → modal opens with preview (H2). Invalid fields → modal shows errors and a "Fix shipping info" button (opens existing `EditShippingInfoModal`).
2. Optional COD change → reason field appears and is required.
3. **Book shipment** → button spinner.
4. 201 → success state in modal (tracking code, Copy, Print sticker; Steadfast service alert shown if one came back); row disappears from Ready list.
5. 202 → "Steadfast is slow — we'll finish this automatically" → modal closes, toast; shipment shows "Checking with Steadfast".
6. 409 → "Already booked" with link to the shipment.
7. 422 → field errors stay in modal.
8. 502/503 (`COURIER_AUTH_FAILED`, `COURIER_ACCOUNT_RESTRICTED`, `COURIER_RATE_LIMITED`, `COURIER_SUSPENDED`) → modal shows the copy from [dashboard-requirements §4](dashboard-requirements.md#4-copy-rules); Book stays disabled until the integration recovers.

## F3 Bulk book

Select rows (max 500; "select all loaded") → **Book N** → confirm modal lists skipped/invalid count → Start → progress modal (socket + 2 s polling) → finish summary with Steadfast's sentence per failed item → Retry failed / Download CSV. Closing the modal shows a persistent toast "Booking 117 orders… View".

## F4 Follow a parcel

Shipments → tab "In transit" → row → detail panel → timeline. **Refresh** → disabled 60 s; new events animate in. Socket updates also patch the open panel.

## F5 Fix a failure

Needs Attention → "Booking failed" group → **Fix** (edit shipping info) → **Retry** → result inline.

## F6 Cancel before pickup

Detail → Actions → Cancel shipment (only `booked`) → instructions modal → confirm → flag "Cancel requested" pill; when sync sees `cancelled`, pill changes and a toast fires. After pickup, Actions shows **Recall parcel** instead (F7).

When the customer or hub asks Steadfast to cancel: `cancel_request` webhook → "Customer/hub asked to cancel" pill + item in Needs attention → **Open Steadfast portal** → owner answers there → sync updates the shipment.

## F7 Recall and receive

Undelivered shipment → **Recall parcel** (reason ≤ 500) → Returns › Recalls shows pending → `return_request` webhook / nightly sync → Steadfast cancels the delivery → Returns › Coming back (return progress) → `*_return_received` → Returns › To receive → **Receive** → quantities → Add to stock → Received tab. Steadfast refusal (422) → inline reason in the modal.

Cancelled and partly delivered parcels follow the same Coming back → To receive path without a recall.

## F8 Integration breaks

Any SF 401 → socket `courier:integration-status` → red banner on all courier pages → owner clicks Fix → replaces keys → Test ok → banner disappears, paused jobs resume.

- 403 → "restricted" banner (KYC); resumes after a successful test.
- 429 → "locked out until hh:mm" banner; Test is disabled until then (testing would extend the lock-out); resumes by itself.
- `SERVICE_TEMPORARILY_SUSPENDED` → amber banner with Steadfast's alert for every tenant; clears when the probe succeeds.

## Keyboard and accessibility

Modals trap focus and close on Escape (existing `Modal`); tables keyboard-navigable rows with Enter to open; status pills include text (not colour only); progress bar has `aria-valuenow`.
