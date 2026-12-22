# Functional Requirements

> Phase 3 · Back to [PRD](courier-prd.md). Each requirement has acceptance criteria (AC). "SF" = Steadfast.
> Updated 2026-12-22 after the merchant-portal API guide was read (source S4, [report](../04-api-guide/sources/courier-api-report-2026-12-22.md)).

## Courier management (FR-CM)

| ID | Requirement | Acceptance criteria |
|---|---|---|
| FR-CM-1 | A user with `courier-merchant:edit` can open **Courier Settings → Steadfast** in the seller dashboard | Page loads for owner; 403 page for users without the grant; sidebar entry hidden for them |
| FR-CM-2 | Enter/replace API key, secret key, webhook token; values are write-only | After save, UI shows `•••• last4` only; GET APIs never return the value; secrets absent from logs and audit `before/after` |
| FR-CM-3 | "Test connection" calls SF `get_balance` | Success shows balance; failure shows a mapped message (auth / restricted / unreachable); max 5 tests per 10 min per tenant (429 after) |
| FR-CM-4 | Enable / disable the integration | Cannot enable with missing keys (existing settings rule); disabling stops new bookings and polling but keeps history visible |
| FR-CM-5 | Show the webhook URL and setup steps | URL = `getWebhookUrls(tenant).steadfast`; copy button; status "last webhook received at …" or "none yet". Steps say that SF keeps **one callback URL per account** (no event picker), so saving ours replaces any URL already there (R19) |
| FR-CM-6 | Booking defaults: default note, delivery type (home/hub), auto-update order status (on/off), statuses eligible for booking | Saved per tenant; used by FR-SH-2 |
| FR-CM-7 | Connection health indicator: Connected / Auth failed / Locked out / Restricted / Not configured / Disabled | Auth failed set automatically on any SF 401; Restricted on 403 (inactive account or KYC to resubmit); Locked out on 429 after failures (SF blocks the key for 60 min, even with correct keys) with the time it ends; cleared on successful test or key change |

## Shipment creation (FR-SH)

| ID | Requirement | Acceptance criteria |
|---|---|---|
| FR-SH-1 | "Ready to ship" list: orders eligible for booking ([field-validation.md](../04-api-guide/business-rules/field-validation.md#eligibility-rules-app)) with search, date filter, status filter | Paginated; shows recipient, phone, address, COD, items count; ineligible rows show the reason |
| FR-SH-2 | Book one order: preview payload (recipient, address, COD, note, delivery type) with editable COD/note/delivery type, then confirm | On success shipment = `booked`, consignment id + tracking code shown, order `courier` summary updated; COD override requires a reason and is audited |
| FR-SH-3 | Prevent double booking | A second click/tab/user gets 409 "already being booked/booked"; no second SF call is made |
| FR-SH-4 | Recover from timeouts / 5xx / duplicate-invoice | Shipment goes `unknown_booking`; reconcile job resolves to `booked` or retries with the same invoice; never a new invoice |
| FR-SH-5 | Bulk book: select up to 500 orders → background job | Returns a batch id immediately; progress (done/failed/total) updates live; each order gets its own shipment result. Uses `/create_order/bulk-order/extended` and reads every item, because SF answers 200 even when items fail (ADR-014) |
| FR-SH-6 | Bulk result screen | Lists failures with reason; "Retry failed" re-queues only failed items |
| FR-SH-7 | Validation before calling SF | Phone (and alternative phone) normalised to 11 digits starting `01`; invoice matches `[A-Za-z0-9_-]{1,100}`; name ≤ 100; address ≤ 490; note ≤ 480; item description ≤ 255; COD 0–1,000,000. SF silently **truncates** over-long values and turns `{ } ; < > $` into spaces, so we refuse instead: invalid orders fail locally with field messages, SF not called |
| FR-SH-8 | Prepaid orders ship with COD 0 | SSLCommerz `success` order → `cod_amount = 0`; unpaid SSLCommerz order not eligible |
| FR-SH-9 | Print sticker with tracking code + barcode | Existing sticker shows SF tracking code and consignment id |
| FR-SH-10 | Re-book after a SF-side cancel | Allowed only when the previous shipment is `cancelled`; new invoice `<invoiceId>-R<n>`; history keeps both |
| FR-SH-11 | Steadfast service alerts | `SERVICE_TEMPORARILY_SUSPENDED` pauses booking for the provider until a probe succeeds (no retries meanwhile); `SERVICE_AVAILABILITY_UNAVAILABLE` with `retryable:true` retries the **same invoice** with backoff; a `service_alert` object on a successful booking is shown as a banner (the parcel is booked) |

## Tracking & sync (FR-TR)

| ID | Requirement | Acceptance criteria |
|---|---|---|
| FR-TR-1 | Accept SF webhooks per tenant, verified | `Authorization: Bearer <token>` **and** `X-Signature` (hex HMAC-SHA256 of the raw body, keyed with the token) checked in constant time; 401 on failure (4xx is never retried by SF); raw payload stored; 2xx within 1 s (SF times out at 5 s and retries 5xx at +30 s and +2 min); duplicates deduped by `Idempotency-Key`, producing one event; all 9 `notification_type`s stored, unknown ones stored and ignored (ADR-017) |
| FR-TR-2 | Poll SF status on the schedule in [polling-alternative.md](../04-api-guide/webhooks/polling-alternative.md) | A shipment with no webhook still reaches `delivered` within 2 h of SF changing it |
| FR-TR-3 | Status timeline per shipment (our events + SF tracking history) | Chronological; source label (booking / webhook / poll / tracking / staff) |
| FR-TR-4 | "Refresh now" on a shipment | Calls `status_by_cid` + `trackings_by_invoice`; limited to 1 per 60 s per shipment |
| FR-TR-5 | Optional automatic order status | When tenant setting on: mapping in [status-lifecycle.md](../04-api-guide/business-rules/status-lifecycle.md#mapping-to-our-orderorderstatus-app--needs-business-sign-off-q3); never backwards; never overrides a later manual change; never on an `_approval_pending` status, only on the confirmed final status (ADR-016) |
| FR-TR-6 | Live updates on dashboard | Shipment list/detail update without reload when status changes (socket `courier:shipment-updated`) |
| FR-TR-7 | Storefront tracking keeps working | `/shop/track` still returns `courier` name and `trackingNumber` = SF tracking code; stage mapping unchanged |
| FR-TR-8 | Needs-attention queue | Shipments in `exception`, `unknown_booking` > 30 min, `failed`, or stale (> 45 days), and shipments with an open SF cancel request, appear in one list with actions |
| FR-TR-9 | Track the parcel coming back | `cancelled` and `partially_delivered` shipments are polled with `status_with_return_status_by_cid` until `*_return_received`; the return progress shows on the shipment |
| FR-TR-10 | Use every webhook event | `delivery_status` → status (+ `delivery_charge`); `tracking_update` → timeline; `consignment_update` → refresh the shipment (address/COD changed at SF); `cancel_request` → cancel-request flag + notification; `return_request` → return status; `payment_request` → payouts sync; `pickup_request`, `return_list_accepted`, `user_update` → stored only in v1. A webhook status is a hint: it triggers an immediate poll for the exact status |

## Cancellation & returns (FR-RT)

| ID | Requirement | Acceptance criteria |
|---|---|---|
| FR-RT-1 | "Cancel shipment" on `booked` (`in_review`) shipments | SF has **no cancel API** (confirmed, S4). Records `cancel_requested`, shows SF portal link + phone; sync to `cancelled` closes it |
| FR-RT-2 | Cancel not offered after pickup | Button hidden for `in_transit` and later; staff use "Recall parcel" (FR-RT-3) instead |
| FR-RT-3 | **Recall** an undelivered parcel (SF "return request") | Offered on active, undelivered shipments (`booked`, `in_transit`, `on_hold`) with no open request and no return already under way. Calls `create_return_request` with consignment id + reason. SF refuses (422) once the parcel is delivered, already coming back, or has an open request; we show that reason. Not offered on `delivered` (ADR-015) |
| FR-RT-4 | Return requests list + sync | Status pending/approved/processing/completed/cancelled kept in sync daily and on the `return_request` webhook |
| FR-RT-5 | Mark returned parcel received (cancelled parcel or completed return) | Staff confirms item quantities → stock restored through existing order-cancel logic or a return stock-in record; audited; cannot run twice |
| FR-RT-6 | Retire broken legacy courier return | Old `/courier-return` endpoints read-only then removed; stock ledger reads the new records |
| FR-RT-7 | SF cancel requests awaiting the merchant | A recipient or hub can ask to cancel; SF waits for the merchant to confirm or ask for a re-attempt **in the portal**. We list them (from `GET /parcel_states/return_requests` and the `cancel_request` webhook) with reason and note, and link to the portal page; no action by API |
| FR-RT-8 | Customer return after delivery | Not a SF API flow. Staff handle it as today (exchange parcel or new booking) and record stock-in with FR-RT-5 |

## Money (FR-MN)

| ID | Requirement | Acceptance criteria |
|---|---|---|
| FR-MN-1 | Balance card | Shows SF `current_balance` (cached 5 min), negative values in red |
| FR-MN-2 | Payouts list | Synced nightly and on the `payment_request` webhook from `/payments`; detail from `/payments/{id}`, whose parcels carry `invoice`, matched to our shipments by invoice |
| FR-MN-3 | COD reconciliation report | Per period: booked COD, delivered COD, paid-out COD, outstanding; export CSV. Delivered COD counts only confirmed `delivered`/`partial_delivered`, never `_approval_pending` (ADR-016) |
| FR-MN-4 | Delivery charge per parcel when available | Stored from the webhook `delivery_status.delivery_charge` (the only source; no charge API); otherwise "—" |

## Monitoring & audit (FR-OP)

| ID | Requirement | Acceptance criteria |
|---|---|---|
| FR-OP-1 | Every SF API call logged | Method, path, status, duration, shipment id, redacted request/response; 30-day retention |
| FR-OP-2 | Every inbound webhook logged | Raw body (personal data masked in UI), auth result, processing result; 30-day retention |
| FR-OP-3 | Audit entries | Book, bulk book, cancel request, return request, COD override, stock-in, settings change → `AuditLog` |
| FR-OP-4 | Integration logs screen | Filter by type/status/date; owner and platform operator only |
| FR-OP-5 | Alerts | Auth failure, 2 h without a successful call while shipments are active, bulk job failure rate > 20 % → dashboard notification (and email to owner, proposal) |
| FR-OP-6 | Courier analytics | Counts by status, delivery success rate, average time to deliver, COD totals — from our data |

## Migration (FR-MG)

| ID | Requirement | Acceptance criteria |
|---|---|---|
| FR-MG-1 | Backfill shipments from existing `order.courier` (name = steadfast, trackingId set) | One shipment per such order; flagged `source: legacy`; polling picks them up |
| FR-MG-2 | Legacy routes keep working during transition | `/courier/steadfast-*` proxy to the new service until removal sprint |
| FR-MG-3 | Remove Merchant CRUD (backend + UI) | Routes return 410 for one release, then removed; secrets purged from the collection |
| FR-MG-4 | Pathao untouched | All existing Pathao tests pass unchanged |
