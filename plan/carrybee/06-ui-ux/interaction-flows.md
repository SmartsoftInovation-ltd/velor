# Interaction Flows (CarryBee)

> Phase 4 · Shared flows F1-F8: [Steadfast interaction-flows](../../steadfast/06-ui-ux/interaction-flows.md). CarryBee versions below.

## F1 Connect CarryBee

Settings → CarryBee → Sandbox → paste 3 values → Save → Test (E7) → result inline. 401/403: "CarryBee rejected the credentials. Check they are the Sandbox set." No auto-retry.

## F2 Create a store

Create store → pick outlet (prefill) → pick city/zone/area → Create → spinner "Creating and finding your store…" → matched: selected, "Waiting for approval" → approved later (Refresh / nightly).

## F3 Connect the webhook

Generate secret (shown once) → copy URL + secret to CarryBee → paste CarryBee's header value → Save in Velor → Save in CarryBee → status "Check passed" (polls settings every 5 s for 2 min after Save).

## F4 Book one order

Book → modal shows resolved location/weight/COD → optional Change → Book → consignment ID + fees, toast "Booked with CarryBee". Field errors land on the fields.

## F5 Bulk book

Select → Book with CarryBee → progress modal; closing keeps it running; a toast when the batch finishes.

## F6 Cancel a shipment

Detail → Cancel (only before pickup) → reason → "Cancel requested" pill → CarryBee confirms → "Cancelled"; or refused → message + pill removed.

## F7 Return pickup and exchange

Delivered shipment → Return pickup (items, weight, value) → new linked shipment appears in the detail and in Returns. Exchange → replacement, weight, amount → new `EX…` shipment. Both are followed like any shipment; when back, "Receive returned items".

## F8 Integration breaks

401/403 on any call → red banner on courier pages "CarryBee rejected your credentials. Bookings are paused." → link to settings. Store unapproved/inactive → amber banner. Webhook silent > 24 h with active shipments → amber "Updates may be slow".

## F9 Switch to live

Checklist complete → Switch to Live → confirm (lists what will be cleared) → enter live values → create/pick live store → add the live webhook. Sandbox shipments stay visible under the Sandbox toggle.

## Keyboard and accessibility

Same rules as Steadfast. The location picker is a labelled combobox; the secret reveal box is announced and auto-hides after copy.
