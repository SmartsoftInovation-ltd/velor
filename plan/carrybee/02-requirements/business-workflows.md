# Business Workflows (CarryBee)

> Shared workflows W1-W8: [Steadfast business workflows](../../steadfast/02-requirements/business-workflows.md). CarryBee versions:

## CW1 — Onboarding (sandbox → live)

1. Owner opens Courier Settings → CarryBee, picks **Sandbox**, pastes the sandbox Client-ID / Secret / Context, saves, tests (E7).
2. Creates a store (or picks an existing one). Sandbox stores may auto-approve [UNVERIFIED].
3. Copies our webhook URL and the generated secret into CarryBee's Add Webhook form (sandbox switch on), pastes CarryBee's integration header value into our settings, then saves the form in CarryBee. CarryBee's check hits us; we answer 202.
4. Books one test order, cancels it, sees both webhook events in the timeline.
5. Switches to **Live**: credentials, store and header are cleared; enters live credentials, creates/picks the live store, waits for approval, adds the live webhook (sandbox switch off).

## CW2 — Order to delivery

Ready to Ship → Book (location + weight resolved, preview) → `booked` with consignment ID and fees → pickup events → `in_transit` → `delivered` (`collectedAmount`) → `order.paid` (invoice id).

## CW3 — Bulk booking

Select ≤ 500 orders → batch created → items validated → chunks of 50 sent one at a time per account → `order.created` / `order.create-failed` complete items → deadline reconcile for the rest → batch summary.

## CW4 — Cancel before pickup

Shipment `booked` → Cancel (reason) → E11 202 → "Cancel requested" → `order.pickup-cancelled` / E10 → `cancelled`; the order can be booked again (new `-R<n>` id).

## CW5 — Undelivered return

`delivery-failed` / `delivery-on-hold` → … → `returned` → `returned-in-transit` → `returned-to-merchant` → "Receive returned items" → staff confirm → `CourierReturn` lines, stock-in.

## CW6 — Return pickup after delivery

Delivered shipment → "Return pickup" → E13 → new reverse shipment → its events → "Returned to you" → receive → stock-in.

## CW7 — Exchange

Delivered shipment → "Exchange" (items, weight, amount to collect) → E14 → new `EX…` shipment → `order.exchange` outcome → receive the old item → stock-in.

## CW8 — Business rules summary

| Rule | Value |
|---|---|
| Weight | grams, integer 1-25,000; refuse above |
| COD | whole taka, 0-100,000 |
| `merchant_order_id` | our invoice, 3-49 chars, unique per tenant |
| Store | approved + active, required |
| Cancel | before pickup only (until CU5 is settled) |
| Exchange | delivered only; reverse pickup delivered or partly delivered |
| Stock | never automatic |
| Order status | automatic mapping off by default |
