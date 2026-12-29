# Wireframes

> Phase 4 · ASCII, desktop (≥ 1024 px) and mobile (< 768 px). Fictional data. Spec per screen: [dashboard-requirements.md](dashboard-requirements.md).

## 1. Courier Settings — Steadfast

Desktop

```
┌ Courier › Settings ─────────────────────────────────────────────────────────────┐
│ Steadfast Courier                                   [● Connected]               │
├──────────────────────────────────────────────┬──────────────────────────────────┤
│ CONNECTION                                   │ HEALTH                           │
│ API key       ••••a9f2   [Replace] [Remove]  │ Status     ● Connected           │
│ Secret key    ••••77c1   [Replace] [Remove]  │ Last call  22 Dec 2026           │
│ Enabled       [■■■■□] On                     │            12:41:05 PM           │
│                                              │ Webhook    ○ Waiting for first   │
│ [ Test connection ]  ✓ Balance ৳4,820        │            signed event          │
│                                              ├──────────────────────────────────┤
│ BOOKING DEFAULTS                             │ WEBHOOK                          │
│ Default note  ┌───────────────────────────┐  │ URL                              │
│               │Handle with care           │  │ https://api…/hooks/steadfast/Zk… │
│               └───────────────── 16/200 ──┘  │                       [Copy]     │
│ Delivery type (●) Home  ( ) Hub pick-up      │ Token  ••••Qx8P  [Generate new]  │
│ Book from     [ Confirmed            ▼]      │ 1. Open Steadfast portal →       │
│ Auto-update order status  [□] Off  (i)       │    Tools › Webhook               │
│                                              │ 2. Paste URL and token (this     │
│                                              │    replaces any URL already      │
│                                              │    saved — one per account)      │
│                                [ Save ]      │ 3. Save — status turns Active    │
├──────────────────────────────────────────────┴──────────────────────────────────┤
│ DANGER ZONE   Disable Steadfast — bookings and syncing stop.   [ Disable ]      │
└─────────────────────────────────────────────────────────────────────────────────┘
```

Mobile

```
┌ Steadfast Courier ───────┐
│ ● Connected              │
│ API key    ••••a9f2  [⋯] │
│ Secret key ••••77c1  [⋯] │
│ Enabled          [On ■]  │
│ [ Test connection ]      │
│ ── Webhook ──            │
│ URL https://api…  [Copy] │
│ Token ••••Qx8P    [New]  │
│ ── Defaults ──           │
│ Note [Handle with care ] │
│ Type [Home | Hub]        │
│ Book from [Confirmed ▼]  │
│ Auto status      [Off □] │
├──────────────────────────┤
│        [  Save  ]        │ ← MobileActionBar
└──────────────────────────┘
```

## 2. Integration banners (all courier pages)

```
┌─────────────────────────────────────────────────────────────────────────────┐
│ ⚠ Steadfast rejected your API keys at 12:41 PM. Bookings and tracking are   │
│   paused.                                       [ Fix in Courier Settings ] │
└─────────────────────────────────────────────────────────────────────────────┘
┌─────────────────────────────────────────────────────────────────────────────┐
│ ⚠ Steadfast blocked these keys after too many failed attempts. Booking      │
│   resumes at 01:41 PM.                                                      │
└─────────────────────────────────────────────────────────────────────────────┘
┌─────────────────────────────────────────────────────────────────────────────┐
│ ⚠ Steadfast has restricted this account. Finish KYC in the Steadfast portal,│
│   then test again.                              [ Fix in Courier Settings ] │
└─────────────────────────────────────────────────────────────────────────────┘
┌─────────────────────────────────────────────────────────────────────────────┐
│ ⓘ Steadfast has paused bookings: "<alert text>". We'll retry automatically. │
└─────────────────────────────────────────────────────────────────────────────┘
```

## 3. Courier Overview

Desktop

```
┌ Courier › Overview ─────────────────────────────── [ 01 Dec – 22 Dec 2026 ▼ ] ┐
│ ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌───────────┐ │
│ │Booked    │ │In transit│ │Delivered │ │Cancelled │ │Attention │ │Balance    │ │
│ │  412     │ │   58     │ │  331     │ │   19     │ │    4  →  │ │ ৳4,820    │ │
│ └──────────┘ └──────────┘ └──────────┘ └──────────┘ └──────────┘ └───────────┘ │
│ Success rate 94.6%   Avg. time to deliver 31 h   COD outstanding ৳1,24,300     │
│ ┌ Daily shipments ─────────────────────────────────────────────────────────┐  │
│ │ ▇ booked  ▇ delivered  ▇ cancelled                                        │  │
│ │ ▇▇ ▇▇▇ ▇▇ ▇▇▇▇ ▇▇▇ ▇▇ ▇▇▇▇ …                                             │  │
│ └───────────────────────────────────────────────────────────────────────────┘  │
│ ┌ Needs attention ──────────────┐ ┌ Recently delivered ─────────────────────┐ │
│ │ SL-9F1A  Booking failed  ›    │ │ SL-1A2B  Rahim Uddin   ৳1,060   2h ago  │ │
│ │ SL-77C0  Checking…       ›    │ │ SL-3C4D  Karim Ali     ৳ 850    3h ago  │ │
│ └───────────────────────────────┘ └─────────────────────────────────────────┘ │
└───────────────────────────────────────────────────────────────────────────────┘
```

Mobile: cards two per row (Booked | In transit, Delivered | Cancelled, Attention | Balance), chart full width with horizontal scroll, lists stacked.

## 4. Ready to Ship

Desktop

```
┌ Courier › Ready to Ship ──────────────────────────────────────────────────────────┐
│ [🔍 Invoice, name or phone      ] [Date ▼] [Status: Confirmed,Packaging ▼] [COD|Paid] [⟳] │
├──┬────────────┬──────────────────┬──────────────┬──────────────────────┬────────┬──────┤
│☐ │ Invoice    │ Customer         │ Phone        │ Address              │ COD    │      │
├──┼────────────┼──────────────────┼──────────────┼──────────────────────┼────────┼──────┤
│☑ │ SL-1A2B3C4D│ Rahim Uddin      │ 01712345678  │ House 12, Rd 5, Dhan…│ ৳1,060 │[Book]│
│☑ │ SL-5E6F7A8B│ Karim Ali        │ 01812345678  │ Mirpur 10, Dhaka     │ ৳  850 │[Book]│
│☐ │ SL-9C0D1E2F│ Nasima Akter     │ 0171234      │ Sylhet               │ ৳2,300 │ ⚠    │
│  │            │                  │ ⚠ Phone must be 11 digits                   │      │
├──┴────────────┴──────────────────┴──────────────┴──────────────────────┴────────┴──────┤
│                              [ Load more ]                                         │
├────────────────────────────────────────────────────────────────────────────────────┤
│ 2 selected (max 500)                       [ Clear ]  [ Book 2 with Steadfast → ]  │ ← sticky
└────────────────────────────────────────────────────────────────────────────────────┘
```

Mobile

```
┌ Ready to Ship ───────────┐
│ [🔍 Search            ]  │
│ [Filters ▾]         [⟳] │
│ ┌──────────────────────┐ │
│ │☑ SL-1A2B3C4D  ৳1,060 │ │
│ │ Rahim Uddin          │ │
│ │ 01712345678          │ │
│ │ House 12, Rd 5, Dha… │ │
│ │              [Book]  │ │
│ └──────────────────────┘ │
│ ┌──────────────────────┐ │
│ │☐ SL-9C0D1E2F  ৳2,300 │ │
│ │ ⚠ Phone must be 11 … │ │
│ │       [Fix address]  │ │
│ └──────────────────────┘ │
├──────────────────────────┤
│ 1 selected  [Book 1 →]   │
└──────────────────────────┘
```

## 5. Book one order (modal)

```
┌ Book with Steadfast ─────────────────────────────── ✕ ┐
│ Order SL-1A2B3C4D · 2 items                           │
│ Recipient   Rahim Uddin · 01712345678                 │
│ Address     House 12, Road 5, Dhanmondi, Dhaka-1209   │
│             (sent as typed, 43/250)                   │
│ Items       2× T-Shirt (L)                            │
│ Cash to collect (COD)  [ 1060 ]  computed ৳1,060      │
│   Reason (required if changed) [                    ] │
│ Note        [ Handle with care. Call before delivery ]│
│ Delivery    (●) Home  ( ) Hub pick-up                 │
├───────────────────────────────────────────────────────┤
│                         [ Cancel ] [ Book shipment ]  │
└───────────────────────────────────────────────────────┘
After success:  ✓ Booked · Tracking 15BAEB8A [Copy] · [Print sticker]
```

## 6. Bulk progress (modal)

```
┌ Booking 117 orders with Steadfast ─────────────── ✕ ┐
│ ████████████████████░░░░░░░░  83 / 117              │
│ ✓ 80 booked   ✕ 3 failed   … 34 pending             │
│ Failed                                              │
│ SL-9C0D1E2F  recipient_phone must be 11 digits  [Fix]│
│ SL-0A1B2C3D  THIS_INVOICE_ALREADY_EXISTS → checking │
│ SL-4E5F6A7B  Address is empty                  [Fix]│
├─────────────────────────────────────────────────────┤
│ You can close this; booking continues.              │
│        [ Download failures CSV ] [ Retry failed ]   │
└─────────────────────────────────────────────────────┘
```

## 7. Shipments list

Desktop

```
┌ Courier › Shipments ────────────────────────────────────────────────────────────────┐
│ All 412 │ Booked 23 │ In transit 58 │ Awaiting 7 │ Delivered 331 │ Cancelled 19 │ Attention 4 │
│ [🔍 Invoice, tracking, consignment, phone] [Booked: 01–22 Dec ▼] [Batch ▼]     [⟳]  │
├────────────┬──────────────┬────────────────┬────────┬─────────────────────┬──────────┬────┤
│ Invoice    │ Tracking     │ Customer       │ COD    │ Status              │ Updated  │    │
├────────────┼──────────────┼────────────────┼────────┼─────────────────────┼──────────┼────┤
│ SL-1A2B3C4D│ 15BAEB8A ⧉   │ Rahim Uddin    │ ৳1,060 │ (● In transit)      │22 Dec 26 │[👁][⋯]│
│            │ #1424107     │ 01712345678    │        │  pending            │01:05:31PM│    │
│ SL-5E6F7A8B│ B025A038 ⧉   │ Karim Ali      │ ৳  850 │ (● Delivered)       │22 Dec 26 │[👁][⋯]│
└────────────┴──────────────┴────────────────┴────────┴─────────────────────┴──────────┴────┘
                                   [ Load more ]
```

Mobile

```
┌ Shipments ───────────────┐
│ [All▾]  [🔍]        [⟳]  │
│ ┌──────────────────────┐ │
│ │SL-1A2B3C4D (In trans)│ │
│ │Rahim Uddin  ৳1,060   │ │
│ │15BAEB8A ⧉  22 Dec 26 │ │
│ │           01:05:31 PM│ │
│ └──────────────────────┘ │
└──────────────────────────┘
```

## 8. Shipment detail + tracking timeline

Desktop (side panel)

```
┌ Shipment SL-1A2B3C4D ──────────────────────────────────────────── ✕ ┐
│ (● In transit · pending)                    [⟳ Refresh] [⋯ Actions] │
│ Tracking 15BAEB8A ⧉  Consignment 1424107  ↗ Open in Steadfast       │
├──────────────────────────────┬──────────────────────────────────────┤
│ Recipient  Rahim Uddin       │ COD          ৳1,060                  │
│ Phone      01712345678       │ Collected    —                       │
│ Address    House 12, Road 5… │ Charge       — (reported on delivery)│
│ Note       Handle with care  │ Delivery     Home                    │
│ Order      SL-1A2B3C4D  ↗    │ Booked by    Karim · 22 Dec 12:41 PM │
├──────────────────────────────┴──────────────────────────────────────┤
│ TIMELINE                                     [☐ Show internal events]│
│ ● 22 Dec 2026 03:12:09 PM  In transit (pending)        webhook       │
│ │  "Consignment status has been updated as Pending"                  │
│ ● 22 Dec 2026 12:41:05 PM  Booked (in_review)          dashboard     │
│ │  "Consignment created by Sender(API)."                             │
│ ○ 22 Dec 2026 12:41:03 PM  Booking started by Karim    internal      │
├─────────────────────────────────────────────────────────────────────┤
│ Actions: [Print sticker] [Cancel shipment*] [Recall parcel*]        │
│ * shown only when allowed (Cancel: booked · Recall: undelivered)    │
└─────────────────────────────────────────────────────────────────────┘
```

Mobile: full-screen sheet, header sticky with status pill and Refresh; info grid single column; timeline below; actions in a bottom MobileActionBar.

## 9. Cancel shipment (modal)

```
┌ Cancel this shipment? ─────────────────────────── ✕ ┐
│ Steadfast doesn't let apps cancel parcels.          │
│ 1. Cancel SL-1A2B3C4D in your Steadfast portal      │
│    ↗ steadfast.com.bd/dashboard   or call 09678045045│
│ 2. We'll mark it cancelled when Steadfast confirms.  │
│ Reason [ Customer cancelled                       ] │
├─────────────────────────────────────────────────────┤
│           [ Keep shipment ]  [ I've asked to cancel ]│
└─────────────────────────────────────────────────────┘
```

## 9b. Recall parcel (modal)

```
┌ Recall this parcel? ───────────────────────────── ✕ ┐
│ Steadfast will stop the delivery and bring          │
│ SL-1A2B3C4D back to you.                            │
│ Reason [ Customer changed their mind              ] │
│                                            31/500   │
│ ⚠ Steadfast can't recall this parcel: it is already │  ← only after a 422
│   coming back.                                      │
├─────────────────────────────────────────────────────┤
│              [ Keep delivering ]  [ Recall parcel ] │
└─────────────────────────────────────────────────────┘
```

## 10. Needs Attention

```
┌ Courier › Needs Attention ─────────────────────── [Reason: All ▼] ┐
│ Booking failed (2)                                                │
│  SL-9C0D1E2F  Nasima Akter  Phone must be 11 digits  [Fix][Retry] │
│ Checking with Steadfast (1)                                       │
│  SL-77C01234  since 12:10 PM (3 tries)            [Refresh][Open] │
│ Exception (1)                                                     │
│  SL-0F0E0D0C  unknown — contact Steadfast         [Refresh][Open] │
│ Customer/hub asked to cancel (1)                                  │
│  SL-5A6B7C8D  "Customer not reachable"   [Open Steadfast portal]  │
│ Not updated for 45+ days (0)                                      │
└───────────────────────────────────────────────────────────────────┘
Empty:   ✓ All clear — nothing needs your attention.
```

## 11. Returns

```
┌ Courier › Returns ── [Recalls │ Coming back 2 │ To receive 3 │ Received] ┐
│ Invoice     Customer      Type                Status          Action    │
│ SL-1A2B3C4D Rahim Uddin   Recall              (approved)      [Open]    │
│ SL-2B3C4D5E Salma Begum   Cancelled parcel    (rider assigned)[Open]    │
│ SL-3C4D5E6F Karim Ali     Cancelled parcel    (received)      [Receive] │
└─────────────────────────────────────────────────────────────────────────┘
Receive modal:
┌ Receive returned items ───────────────────────── ✕ ┐
│ T-Shirt (L)   sent 2   received [ 2 ]             │
│ Cap (Black)   sent 1   received [ 0 ]             │
│ Note [ Box damaged                              ] │
│                    [ Cancel ]  [ Add to stock ]   │
└───────────────────────────────────────────────────┘
```

## 12. Payouts & COD

```
┌ Courier › Payouts & COD ─────────────────────────── [Dec 2026 ▼] [Export CSV] ┐
│ Balance ৳4,820 │ COD booked ৳4,36,900 │ Delivered ৳4,02,100 │ Awaiting confirmation ৳8,200 │ Paid out ৳2,77,800 │ Outstanding ৳1,24,300 │
├──────────────┬────────┬─────────┬────────┬─────────┬──────────────────────────┤
│ Payment      │ Method │ Amount  │Charges │ Status  │ Paid at                  │
│ SFC-23618228 │ Cash   │ ৳52,300 │ ৳3,120 │ (paid)  │ 20 Dec 2026 06:27:54 PM  │
│ SFC-23644645 │ Rocket │ ৳41,000 │ ৳2,450 │ (ready) │ —                        │
└──────────────┴────────┴─────────┴────────┴─────────┴──────────────────────────┘
Synced nightly at 02:30 and when Steadfast sends a payment webhook. Last sync 22 Dec 2026 02:31:10 AM.
```

## 13. Integration Logs

```
┌ Courier › Integration Logs ──── [API calls │ Webhooks] ── [Failed only ☐] [Date ▼] ┐
│ Time                  Operation        Status  ms    Shipment       [ ]            │
│ 22 Dec 26 12:41:05 PM create_order     200     812   SL-1A2B3C4D   [View]          │
│ 22 Dec 26 12:40:11 PM get_balance      401     233   —             [View]          │
└──────────────────────────────────────────────────────────────────────────────────┘
View → modal with redacted request/response JSON (<pre>, copy button).
```

## 14. Order detail — shipment panel

```
┌ Delivery ─────────────────────────────────────────────────────┐
│ Steadfast  (● In transit)   Tracking 15BAEB8A ⧉   [⟳] [Open ›]│
│ ● 03:12 PM In transit · ● 12:41 PM Booked                     │
└───────────────────────────────────────────────────────────────┘
No shipment:  Not shipped yet.   [ Book with Steadfast ]
```
