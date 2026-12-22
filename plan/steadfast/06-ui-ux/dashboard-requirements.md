# Dashboard Requirements

> Phase 4 · Per-screen spec. Wireframes: [wireframes.md](wireframes.md). Components: [component-design.md](component-design.md). APIs: [frontend-api-mapping.md](../09-dashboard-api-integration/frontend-api-mapping.md).
> Design language: existing dashboard — accent green `#0F9D63`, status pills (`rounded-full ring-1` + dot), row action buttons `size-10 !rounded`, date columns stacked date + time with seconds, `MobileCardList` below 768 px, modals → bottom sheets on mobile (`dashbaord/.claude/rules/ui-redesign.md`).

## 1. Courier navigation

Sidebar group "Courier" (icon `MdOutlineLocalShipping`) under Website Management, entries in [frontend-design.md §1](../05-architecture/frontend-design.md#1-placement-in-the-existing-app). Badge on "Needs Attention" with count (from H8). Header search includes these entries (existing behaviour).

## 2. Per-screen specification

| # | Screen | Layout | Key components | Actions | Search / filters / sort | Pagination | Loading / empty / error | Permission | Mobile |
|---|---|---|---|---|---|---|---|---|---|
| 1 | **Courier Settings** | Breadcrumb + 2-col (form left, health/webhook right; stacks < lg) | IntegrationForm, HealthBadge, WebhookPanel, DefaultsCard | Save, Test, Generate token, Enable/Disable | — | — | Skeleton card · "Not configured" state with steps · inline error. WebhookPanel says SF keeps one callback URL per account, so pasting ours replaces any other; shows "last signed webhook" time | `courier-merchant` view / edit | Single column, MobileActionBar for Save |
| 2 | **Integration status** (inside 1 + header banner) | Badge + banner: auth failed · restricted (KYC) · locked out until hh:mm · Steadfast service suspended (SF alert text) | HealthBadge, AuthBanner | Go to settings | — | — | — | all courier users see banner | Banner wraps |
| 3 | **Courier Overview** | Stat cards row → chart → two mini lists (Needs attention, Recent deliveries) → balance card | StatCard, ApexChart (bar), MiniList, BalanceCard | Date range, quick links | Date range (OrderDateFilter) | — | Card skeletons; zero-state copy "No shipments in this range" | `courier-delivery:view` | Cards 2-per-row, chart scrolls horizontally |
| 4 | **Ready to Ship** | Toolbar → table with checkboxes → sticky bulk bar | ReadyToShipTable, BulkBookBar, BookOrderModal | Book (row), Bulk book, View order | Search (invoice, name, phone), date, order status, payment (COD/Paid) · sort: oldest first (default), COD | Cursor, 50/page, Load more | Skeleton rows · "No orders ready — confirm orders first" · error + retry | view + `add` for actions | Card list with checkbox; bulk bar fixed bottom |
| 5 | **Shipments** | Status tabs (All, Booking, Booked, In transit, Awaiting approval, Delivered, Cancelled, Exception, Failed) → toolbar → table | ShipmentTable, StatusTabs, ShipmentStatusPill | Open detail, Print sticker, Refresh, Copy tracking | Search (invoice, tracking, consignment, phone, name); date (booked at); batch · sort: newest | Cursor 25 | Same pattern | `courier-delivery:view` | Card list: invoice, recipient, status pill, COD, tracking |
| 6 | **Shipment detail** | Drawer-like Modal (lg: right side panel `max-w-2xl`; mobile: full-screen sheet) or route `/courier/shipments/:id` | ShipmentHeader, InfoGrid, TrackingTimeline, ShipmentActions | Refresh, Retry, Cancel request, Recall parcel (undelivered only), Receive return, Print sticker, Open order, Open in Steadfast (`trackingLink`). Shows delivery charge (when reported), return progress, SF cancel request (reason + note + "Answer in Steadfast portal"), service alert from booking | — | Timeline shows 20 then "Show all" | Skeleton; "Shipment not found" | view; actions per `actions` flags | Full-screen sheet |
| 7 | **Tracking timeline** (in 6 and OrderView) | Vertical list, newest top | TrackingTimeline | Refresh | Toggle "Show internal events" | 20 + show all | "No updates from Steadfast yet" | view | Same |
| 8 | **Bulk shipment creation** | Selection in 4 → confirmation modal → progress modal | BulkConfirmModal, BulkProgressModal | Start, Retry failed, Close (job continues), Download failures CSV | — | Failures list scroll | Progress bar; per-item errors | `courier-delivery:add` | Bottom sheets |
| 9 | **Needs Attention** | Grouped list: Failed · Unknown booking · Exception · SF cancel requests · Auth problems · Stale | AttentionTable | Retry, Refresh, Edit shipping info (opens existing EditShippingInfoModal), Open | Filter by reason | Cursor | "All clear" empty state with check icon | `courier-delivery:edit` | Card list with reason chip |
| 10 | **Returns** | Tabs: Recalls (SF return requests) · Coming back (return progress) · To receive · Received | ReturnTable, ReceiveReturnModal | Recall parcel (from detail), Confirm received | Status, date | Cursor | Empty per tab | `courier-return` view/add/edit | Card list |
| 11 | **Payouts & COD** | Balance + COD summary cards → payouts table → COD report section (delivery charge column where reported; awaiting-approval parcels shown apart, not as delivered) | PayoutTable, CodSummary | Open payout (its parcels, matched by invoice), Export CSV | Date range, status (ready/paid) | Cursor | Empty "No payouts synced yet (synced nightly)" | `courier-delivery:view` | Cards |
| 12 | **Courier analytics** (part of 3) | Charts: daily booked/delivered/cancelled; success rate; avg time to deliver | ApexChart | Range | Date range | — | — | view | Stacked |
| 13 | **Integration logs** | Tabs API / Webhooks → table → JSON viewer modal | LogTable, JsonViewer (read-only `<pre>`) | View payload, filter | Type, ok/failed, date, shipment id | Cursor 50 | Empty "No calls yet" | `courier-merchant:view` | Card list, JSON in sheet |
| 14 | **Order detail – shipment panel** | Card inside OrderView "Delivery" section | ShipmentPanel, TrackingTimeline (compact) | Book, Refresh, open shipment | — | — | — | `order:view` + courier perms for actions | Same |

## 3. Status presentation

| Our status | Label | Tone (pill) | Icon |
|---|---|---|---|
| booking | Booking… | gray (spinner dot) | ⟳ |
| unknown_booking | Checking with Steadfast | warning | ? |
| booked | Booked | info (blue) | 📦 → `LuPackage` |
| in_transit | In transit | accent | `LuTruck` |
| on_hold | On hold | warning | `LuPause` |
| awaiting_approval | Awaiting Steadfast confirmation (secondary text says the reported outcome: delivered / partly delivered / cancelled) | accent-light | `LuClock` |
| delivered | Delivered | success | `LuCheck` |
| partially_delivered | Partially delivered | orange | `LuCheckCheck` |
| cancelled | Cancelled by courier | error-light | `LuX` |
| exception | Needs attention | error | `LuAlertTriangle` |
| failed | Booking failed | error | `LuAlertCircle` |

(Icons from react-icons; no emoji in the UI.) The raw Steadfast status is shown as small secondary text, e.g. "In transit · pending".

Flags shown as a second, smaller pill next to the status:

| Flag | Label | Tone |
|---|---|---|
| `cancelRequest` (ours) | Cancel requested | warning |
| `providerCancelRequest` open | Customer/hub asked to cancel | warning |
| `returnRequest` pending/approved/processing | Recall requested | info |
| `returnProgress` `*_return_proccessing` / `*_rider_assigned` | Coming back | orange |
| `returnProgress` `*_return_received` | Back at your store — confirm receipt | accent |

## 4. Copy rules

Plain language, no jargon: "Book with Steadfast", "Tracking code", "Cash to collect (COD)".

| Situation | Copy |
|---|---|
| Cancel | "Steadfast doesn't let apps cancel parcels. Cancel it in your Steadfast portal or call 09678045045. We'll update this shipment automatically." |
| Recall | "Ask Steadfast to bring this parcel back before it's delivered." Refused: "Steadfast can't recall this parcel: <reason>." |
| Recall on a delivered parcel | Not offered. Help text: "Delivered parcels can't be recalled. Handle the customer's return as usual and record the stock here when it arrives." |
| SF cancel request | "The customer or Steadfast hub asked to cancel this parcel. Confirm or ask for another try in your Steadfast portal." |
| Locked out (429) | "Steadfast blocked these keys for an hour after too many failed attempts. Booking resumes at hh:mm." |
| Restricted (403) | "Steadfast has restricted this account. Finish KYC or contact Steadfast, then test again." |
| Service suspended | "Steadfast has paused bookings: <alert>. We'll try again automatically." |
| Service alert on booking | "Booked. Steadfast says: <alert>." |
| Field too long | "Address is too long for Steadfast (max 490 characters)." — never truncate silently |
