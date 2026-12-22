# Wireframes (CarryBee)

> Phase 4 · Low-fidelity. Shared screens (lists, detail, timeline, banners): [Steadfast wireframes](../../steadfast/06-ui-ux/wireframes.md).

## 1. Courier Settings — CarryBee card

```
┌ CarryBee ─────────────────────────────────────────── [● Connected · Sandbox] ┐
│ Go-live checklist                                                             │
│  ✓ Credentials tested   ✓ Store approved   ✓ Webhook check passed            │
│  ○ Test booking + cancel done             [Switch to Live]                    │
├───────────────────────────────────────────────────────────────────────────────┤
│ Environment   (•) Sandbox  ( ) Live                                           │
│ Client ID      ••••••••••••••••••••••••••••••••ab12   [Replace]               │
│ Client Secret  ••••••••••••••••••••••••••••••••9f3c   [Replace]               │
│ Client Context ••••••••••••••••••••••••••7d1e         [Replace]               │
│                                          [Save]  [Test connection]            │
├ Stores ───────────────────────────────────────────────────── [Create store] ──┤
│ (•) Dhanmondi Outlet  · Road 27, Dhanmondi · Approved · Active  · default      │
│ ( ) Mirpur Warehouse  · Mirpur 10          · Waiting for approval              │
│                                                              [Refresh]        │
├ Webhook ──────────────────────────────────────────────────────────────────────┤
│ URL     https://api.example.com/api/v1/hooks/carrybee/k_…  [Copy]             │
│ Secret  •••••• set 2026-12-22   [Generate new secret]                         │
│ CarryBee integration header  ••••••••   [Replace]                             │
│ Status  ✓ Check passed 10:42 · Last event 11:03 · Signature: not verified ⓘ   │
├ Booking defaults ─────────────────────────────────────────────────────────────┤
│ Delivery [Normal ▾]  Product [Parcel ▾]  Default weight [500] g  [ ] Closed box │
│ Default note [__________________________]                       [Save]        │
└───────────────────────────────────────────────────────────────────────────────┘
```

Mobile: sections stack; the checklist collapses into one line "3 of 4 done ›".

## 2. Create store (modal)

```
Create CarryBee store
 Fill from outlet [Dhanmondi Outlet ▾]
 Store name *        [Dhanmondi Outlet      ]  3-30
 Contact person *    [Rahim                 ]  3-30
 Contact number *    [01XXXXXXXXX           ]
 Second number       [                      ]
 Address *           [Road 27, Dhanmondi    ]  3-100
 City * [Dhaka ▾]  Zone * [Dhanmondi ▾]  Area * [Road 27 ▾]   or search [dhanm…]
                                   [Cancel]  [Create store]
 After create: "Store created. CarryBee must approve it before you can book."
```

## 3. Book one order (CarryBee fields)

```
Book with CarryBee — INV-10234
 Store       Dhanmondi Outlet (approved)          [Change]
 Deliver to  Karim · 01XXXXXXXXX
             House 5, Road 2, Mirpur 10, Dhaka
 Location    Dhaka › Mirpur › Mirpur 10   (from address)   [Change]
 Weight      [750] g   from order
 Items       2   Product [Parcel ▾]  Delivery [Normal ▾]  [ ] Closed box
 Collect     ৳1,235  (rounded from ৳1,234.50)
 Note        [Call before delivery        ]
                                      [Cancel]  [Book with CarryBee]
```

Location not found: the row shows "Not matched — choose city and zone" in warning tone; booking is still allowed (ids optional on create) but the shipment is flagged.

## 4. Shipment detail — CarryBee actions

```
CarryBee · FX0000000001 · Delivered           Sandbox
 Fees: delivery ৳60 · COD fee ৳12 · collected ৳1,235 · paid (INV-CB-889)
 Attempts 1 · Rider Selim (••••5678)
 [Return pickup]  [Exchange]
 Linked: Return pickup INV-10234-RP1 · Booked
```

## 5. Cancel (modal)

```
Cancel this CarryBee parcel?
 Reason * [Customer changed mind            ]  (3-199)
 CarryBee will confirm. Until then the parcel shows "Cancel requested".
                               [Keep parcel]  [Cancel parcel]
```

## 6. Return pickup / Exchange (modal)

```
Return pickup — INV-10234                    Exchange — INV-10234
 Items   [x] Shirt M ×1  [ ] Belt ×1          Replacement  [Shirt L ×1 ▾]
 Weight  [400] g                               Weight       [400] g
 Value   ৳850 (declared)                       Collect      ৳0 (price difference)
 Note    [_____]                               Note         [_____]
          [Cancel] [Request pickup]                     [Cancel] [Create exchange]
```

## 7. Bulk progress (CarryBee)

```
Booking 120 orders with CarryBee
 ███████████░░░░░░░  70 booked · 3 failed · 47 waiting for CarryBee
 Chunk 2 of 3 sent 11:02 · results usually arrive within a few minutes
 [Show failed (3)]                                       [Close — keeps running]
```
