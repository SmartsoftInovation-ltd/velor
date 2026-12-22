# Wireframes (Pathao)

> Back to [README](../README.md). All other screens: [../../steadfast/06-ui-ux/wireframes.md](../../steadfast/06-ui-ux/wireframes.md).

## 1. Courier Settings — Pathao card

```
┌ Pathao ─────────────────────────────────────────────── [Connected ●] ┐
│ Environment   (•) Live   ( ) Sandbox                                  │
│ Client ID     [ 12•••••890        ]                                   │
│ Client secret [ •••••••• set 2026-12-20 ] [Change]                    │
│ Login email   [ owner@shop.com    ]                                   │
│ Password      [ •••••••• set 2026-12-20 ] [Change]                    │
│   ⓘ If you change your Pathao password, update it here too.          │
│ Pickup store  [ Main Warehouse — Mirpur 10 (active)        ▾ ]        │
│                                                                       │
│ [Save]  [Test connection]   ✓ Token OK · store active · 3 stores      │
├ Webhook ──────────────────────────────────────────────────────────────┤
│ Callback URL  https://api.example.com/api/v1/hooks/pathao/k_9f…  [Copy]│
│ Secret        [ •••• set ]   Integration secret [ •••• set ]           │
│ Last webhook  2 min ago (order.in-transit)                             │
│ Go-live checklist                                                      │
│  ☑ Callback URL set   ☑ Secret saved   ☐ 3 return events ticked        │
│  ☐ TEST pressed for every event                                        │
└────────────────────────────────────────────────────────────────────────┘
```

Mobile: one column; checklist collapses into "2 of 4 done ›".

## 2. Book modal — Pathao

```
┌ Book with Pathao — INV-1001 ───────────────────────────── [×] ┐
│ Recipient  Rahim Uddin · 017••••••78                          │
│ Address    House 12, Road 3, Mirpur 10 (edit)                 │
│ Store      [ Main Warehouse ▾ ]                               │
│ City       [ Dhaka ▾ ]  (matched from "Dhaka")                │
│ Zone       [ Select zone ▾ ]   Area [ optional ▾ ]            │
│ Weight     [ 0.5 ] kg (0.5–10)   Qty [ 2 ]                    │
│ Type       (•) Parcel ( ) Document  Speed (•) Normal ( ) On demand│
│ COD        ৳1,250  (rounded from ৳1,249.50)                   │
│ Note       [                                   ]              │
│ ───────────────────────────────────────────────────────────── │
│ Delivery charge ৳70 · COD fee ~৳12.50 (1%)    [Cancel] [Book] │
└───────────────────────────────────────────────────────────────┘
```

Without a zone: "Quote shows after you pick a zone. Pathao can also match the zone from the address."

## 3. Unconfirmed booking (Needs attention row → dialog)

```
┌ Pathao did not confirm INV-1001 ──────────────────────────────┐
│ We sent this order to Pathao at 10:42 but got no answer.       │
│ Search the Pathao portal for merchant order id  INV-1001 [Copy]│
│                                                                │
│ ( ) I found it — consignment id [ DL________ ]                 │
│ ( ) It is not in Pathao — book it again                        │
│                                         [Cancel] [Confirm]     │
└────────────────────────────────────────────────────────────────┘
```

## 4. Shipment detail — Pathao timeline

```
DL121224VS8TTJ · Pathao · Delivered ● · Fee ৳70 (quote ৳70) · Collected ৳1,250
 27 Dec 23:53  Delivered — collected ৳1,250
 27 Dec 16:10  Assigned for delivery
 27 Dec 09:02  Received at last mile hub
 26 Dec 20:15  At the sorting hub — fee ৳70
 26 Dec 15:30  Picked up
 26 Dec 10:42  Order created
```
