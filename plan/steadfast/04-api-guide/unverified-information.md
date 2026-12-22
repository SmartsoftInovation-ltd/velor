# Unverified and Missing Information

> [API guide](README.md) · Researched 2026-12-22, updated the same day from the merchant portal's API guide (S4, [report](sources/courier-api-report-2026-12-22.md)). Each item has an owner action. Questions for Steadfast go to info@steadfast.com.bd / 09678045045 (from the contact PDF).

## State after S4

| # | Topic | State | Finding | Design |
|---|---|---|---|---|
| U1 | <a id="cancellation"></a>**Cancellation / edit** | **Resolved — no API** | No cancel or edit endpoint. Cancellation is raised by the recipient or hub; the portal lists cancel requests (Pending, Confirmed, Resend requested, Cancelled, Resent) and the merchant confirms or asks for another attempt there. `cancel_request` webhook; `GET /parcel_states/return_requests` lists hub requests awaiting the merchant. COD changes requested by staff/rider need merchant approval in the portal | Local "cancel requested" + portal instruction; **Recall parcel** via return request for undelivered parcels; read-only "Cancel requests awaiting you" list + shipment flag ([operational-rules.md](business-rules/operational-rules.md#cancellation)) |
| U2 | **Sandbox** | **Resolved — none** | The guide warns its own sample calls book a real parcel | nock fixtures; one controlled real parcel per release on an approved (KYC) account |
| U3 | <a id="webhooks"></a>**Webhooks** | **Resolved**, except source IPs | One callback URL + optional token per account; `Authorization: Bearer`, `X-Signature` HMAC-SHA256 (hex, raw body, keyed with token), `Idempotency-Key`; 5 s timeout; retries +30 s, +2 min; 4xx not retried; 9 events; coarse status set | Verify Bearer + HMAC, dedupe by `Idempotency-Key`, ack fast, poll on status events; polling stays the truth ([webhooks/README.md](webhooks/README.md), ADR-017) |
| U4 | <a id="charges"></a>**Delivery charge per parcel** | **Partly resolved** | Only in the `delivery_status` webhook (`delivery_charge`). No charge API. Pricing example (Narayanganj → Dhaka, regular): home ৳85, point ৳70; COD 1%; VAT excluded; full weight slab table not published | Store `Shipment.deliveryCharge` from the webhook; leave empty when no webhook |
| U5 | Bulk request body | **Resolved** | `{"data":[...]}`, ≤ 500; `/extended` recommended | ADR-014 ([bulk-create-order.md](endpoints/bulk-create-order.md)) |
| U6 | Full error code list | **Resolved** | 16 codes + HTTP meanings + service-disruption signals | [errors.md](request-response/errors.md) |
| U7 | Duplicate-invoice response for single create | Partly open | Bulk: `THIS_INVOICE_ALREADY_EXISTS`. Single create: shape not shown (expect `{"status":400,"errors":{...}}`) | Treat a 400 mentioning invoice + exists as duplicate → reconcile with `status_by_invoice` (official) |
| U8 | `tracking_type` codes | Open | Only `1` (created by sender API) and `2` (received at hub) documented | Show `text`; generic icon |
| U9 | Status transition rules | **List resolved**, order inferred | 12 statuses + 6 return statuses; "do not settle on `_approval_pending`" | [status-lifecycle.md](business-rules/status-lifecycle.md), ADR-016 |
| U10 | Return request rules | **Changed** | Refused (422) if delivered, already coming back, or a request is open → a recall of an **undelivered** parcel. Statuses pending/approved/processing/completed/cancelled. Fee not published | ADR-015 ([return-requests.md](endpoints/return-requests.md)) |
| U11 | Payment field semantics | Partly open | `amount`, `total`, `charges`, `due_bills`, `paid_bills` shown but not explained. Balance = delivered COD − delivery charges − 1% COD charge. `payments/{id}` lists settled parcels with `invoice`. Payout methods bank/bKash/Rocket/Nagad/hub cash; schedule not published | Show raw values; reconcile per shipment by invoice; no accounting postings |
| U12 | Timezones | **Resolved** | Parcel dates UTC (`Z`); `/ping` `+06:00`; payment and webhook dates carry no zone | Parse zone-less dates as Asia/Dhaka |
| U13 | Pickup `address_id` source | Open | Only from the portal's Pickup Addresses page; no list API (page not opened) | Pickup out of v1 |
| U14 | Phone format | **Resolved** | 11 digits starting `01` (pickup contact: 013–019) | Normalise `+880`/`880` → `0` |
| U15 | Area/coverage restrictions | Open | No coverage API | Steadfast reviews (`in_review`); show its outcome |
| U16 | KYC / account restrictions | **Resolved** | 403 for inactive account or KYC resubmission. Observed account: KYC not submitted, booking on hold | Clear "complete KYC in the Steadfast portal" message; R18 |

## Still open

U7 (single-create duplicate shape), U8 (tracking types), U11 (payment field meanings, payout schedule), U13 (pickup addresses), U15 (coverage), plus:

- Webhook source IP ranges.
- Full JSON examples for `return_list_accepted`, `payment_request`, `cancel_request`, `return_request`, `pickup_request`, `user_update`.
- `get_return_requests`, `get_return_request/{id}`, `payments/{id}` and `police_stations` response examples (S4 has none; S2/S3 examples used).
- Return request fee; full weight slab table.

## Account state observed in the portal (2026-12-22)

| Item | Seen | Impact |
|---|---|---|
| KYC | Not submitted; "Parcel booking is on hold" | No real booking possible, not even the controlled test parcel (R18) |
| Account | Payment request page: account **Pending** | Payouts may be blocked |
| Password | Expired / reset by an admin | Owner must change it (also R14) |
| API key | 1 of 5, unnamed, created 12 Aug 2025, **"Never used"** | The live system may be using another account's keys (R20, Q14) |
| Webhook | `https://cyclone-mern2403.onrender.com/api/v1/order/webhook`, "No deliveries yet" | Not Velor; possible data leak (R19, Q13) |

## Questions still to send to Steadfast

1. Is there any test merchant account for API integrators (a sandbox is confirmed absent)?
2. Webhook source IP ranges, and full examples for the six events without one.
3. Full `tracking_type` list.
4. Meaning of `amount`, `total`, `charges`, `due_bills`, `paid_bills`; payout schedule; timezone of payment dates.
5. Response shape for a duplicate invoice on single `create_order`.
6. Return request fee; is a list API for pickup addresses planned?
