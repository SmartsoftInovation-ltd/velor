# User Stories

> Phase 3 · Back to [PRD](courier-prd.md). Format: As a … I want … so that … · AC = acceptance criteria · links to FR ids.

## Store owner

**US-1 Connect Steadfast** (FR-CM-1..5)
As a store owner I want to paste my Steadfast API key and secret and test them, so that my store can book parcels without asking the platform team.
AC: test shows my balance; keys never shown again in full; webhook URL is shown with copy button.

**US-2 Configure defaults** (FR-CM-6)
As a store owner I want a default delivery note and to choose whether order status changes automatically, so that staff don't type the same note and orders move on their own.

**US-3 See if the integration is healthy** (FR-CM-7, FR-OP-5)
As a store owner I want a clear warning when Steadfast rejects our keys, locks them out for an hour, or restricts the account (KYC), so that I fix it before orders pile up.

## Order manager

**US-4 Book one order** (FR-SH-2..4)
As an order manager I want to book a confirmed order with one click after checking the COD and address, so that the parcel is registered with Steadfast and I get a tracking code.
AC: clicking twice books once; if Steadfast is slow I see "booking…" and it completes or fails clearly later.

**US-5 Bulk book the day's orders** (FR-SH-5..6)
As an order manager I want to select all packed orders and book them together, so that I don't book 200 orders one by one.
AC: progress bar; failures listed with reasons; retry only failures.

**US-6 Fix a failed booking** (FR-SH-7, FR-TR-8)
As an order manager I want to see why a booking failed (e.g. bad phone), edit the shipping info and retry, so that the order still goes out today.

**US-7 Print the sticker** (FR-SH-9)
As a packer I want the tracking code and barcode on the sticker, so that the rider can scan it.

**US-8 Cancel before pickup** (FR-RT-1..2)
As an order manager I want to cancel a parcel the customer cancelled before pickup, so that it is not delivered; the app tells me to finish it in the Steadfast portal because the API cannot.

**US-9 Recall an undelivered parcel** (FR-RT-3..4)
As an order manager I want to ask Steadfast to bring back a parcel that is not yet delivered (the customer changed their mind), with a reason, so that it is not delivered.
AC: offered only before delivery; Steadfast's refusal reason is shown; one open request per parcel. A customer return after delivery is handled outside the Steadfast API (FR-RT-8).

**US-9b Answer a Steadfast cancel request** (FR-RT-7)
As an order manager I want to see parcels whose recipient or hub asked to cancel, so that I confirm or ask for a re-attempt in the Steadfast portal before the parcel sits idle.

**US-10 Receive returned goods** (FR-RT-5)
As a store keeper I want to see a parcel coming back (return progress from Steadfast), confirm it arrived and put items back in stock, so that stock is correct.

## Viewer / support staff

**US-11 Answer "where is my parcel?"** (FR-TR-3..4)
As support staff I want to open an order and see the courier timeline, so that I can answer the customer without logging in to Steadfast.

**US-12 Live list** (FR-TR-6)
As an order manager I want the shipment list to update by itself, so that I see deliveries as they happen.

## Accounts

**US-13 COD reconciliation** (FR-MN-1..3)
As an accountant I want booked vs delivered vs paid-out COD per period, with the delivery charge per parcel where Steadfast reports it, so that I know how much Steadfast owes us.
AC: parcels still awaiting Steadfast's approval are not counted as delivered.

## Customer

**US-14 Track my order** (FR-TR-7)
As a customer I want the tracking page to show the courier and tracking number, so that I can follow my parcel on Steadfast's site.

## Platform operator

**US-15 Support a seller** (FR-OP-4)
As a platform operator I want to see a seller's integration status and logs, so that I can help when booking fails.
