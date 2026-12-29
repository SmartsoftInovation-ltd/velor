# Business Workflows

> Phase 3 · Back to [PRD](courier-prd.md). Technical sequences: [data-flow.md](../05-architecture/data-flow.md).

## W1 — Onboarding

```mermaid
flowchart LR
  A[Owner opens Courier Settings] --> B[Paste API key + secret from SF portal]
  B --> C[Test connection → get_balance]
  C -->|ok| D[Enable]
  C -->|401| E[Show 'keys rejected' — no retry]
  C -->|403| K[Show 'account restricted — finish KYC in SF portal']
  D --> F[Copy webhook URL + generate token]
  F --> G[Owner pastes both into SF portal → Tools → Webhook
replaces any URL already there]
  G --> H[First signed webhook received → status 'webhook active']
```

Before W1 on a real account: Steadfast KYC must be approved (booking is on hold until then, R18), and the owner must confirm whether the callback URL already saved in the portal belongs to them (Q13). Steadfast keeps one callback URL per account.

## W2 — Order to delivery (happy path)

```mermaid
flowchart TD
  O[Order placed] --> C[Confirmed / Packaging]
  C --> R[Appears in 'Ready to ship']
  R --> B{Book single or bulk}
  B --> S[Shipment booked\nconsignment + tracking code]
  S --> P[Sticker printed, parcel handed to SF rider]
  P --> T[SF: in_review → pending → delivered_approval_pending → delivered]
  T --> D[Shipment delivered only on confirmed 'delivered'\nOrder → Delivered if auto-status on]
  D --> M[SF payout includes this COD]
  M --> X[Reconciliation shows 'paid out']
```

## W3 — Booking failure and recovery

| Situation | System action | Staff action |
|---|---|---|
| Local validation fails (phone, address) | Shipment `failed`, SF not called | Edit shipping info, retry |
| SF 400 `errors{}` / 422 | Shipment `failed` with SF messages; nothing was booked | Fix and retry |
| SF 401 | Shipment `failed`, integration `auth_failed`, polling paused | Owner fixes keys |
| SF 403 | Shipment `failed`, integration `restricted` (inactive account / KYC) | Owner finishes KYC in the SF portal |
| SF 429 | Integration `locked_out` for 60 min (SF blocks the key after 10 failures in 5 min); no calls until then | Wait; check keys |
| `SERVICE_TEMPORARILY_SUSPENDED` | Booking paused for the provider until a probe succeeds | None; banner shown |
| `SERVICE_AVAILABILITY_UNAVAILABLE` (`retryable:true`) | Same invoice retried with backoff | None |
| Booked with `service_alert` | Shipment `booked`; alert shown | Read the alert |
| Timeout / 5xx | Shipment `unknown_booking`, reconcile job (`status_by_invoice`) | None unless it ends in Needs attention |
| Duplicate invoice (`THIS_INVOICE_ALREADY_EXISTS`) | Reconcile → adopt existing consignment | None |

## W4 — Customer cancels

```mermaid
flowchart TD
  X[Customer cancels] --> Q{Shipment status}
  Q -->|none| A[Cancel order as today → stock restored]
  Q -->|booked / in_review| B[Cancel shipment → instruction: cancel in SF portal]
  B --> C[Sync sees 'cancelled' → shipment cancelled]
  C --> A
  Q -->|in transit / on hold| D[Recall parcel → SF return request]
  D --> E[SF 'cancelled' → cancelled_return_* until received]
  E --> F[Staff 'Mark returned parcel received' → stock in]
  F --> G[Order Cancelled]
```

## W5 — Recall and returns

- **Recall before delivery (SF "return request", ADR-015):** active, undelivered parcel → staff "Recall parcel" (reason) → SF return request `pending → approved → processing → completed` (webhook `return_request` + daily sync) → return statuses `cancelled_return_proccessing → …_rider_assigned → …_received` → staff confirm receipt → stock in. SF refuses (422) once delivered, already coming back, or with an open request.
- **Recipient or hub asks to cancel:** SF raises a cancel request (webhook `cancel_request`, `/parcel_states/return_requests`) → shown in Needs attention → owner confirms or asks for a re-attempt **in the SF portal**.
- **Customer return after delivery:** not a SF API flow. Handled as today (exchange or new booking); stock-in recorded with FR-RT-5. Order note/refund handled by existing processes (no refund automation in v1).

## W6 — Partial delivery

SF `partial_delivered` (confirmed, not `partial_delivered_approval_pending`) → shipment `partially_delivered`, order flagged; the remainder is tracked through `partial_delivered_return_*` until received; staff open the order, record which items came back (FR-RT-5), stock in those only. COD received is whatever SF reports (webhook `cod_amount`; otherwise the payout detail).

## W7 — Daily money check

Nightly payouts sync (and on the `payment_request` webhook) → payout detail matched to shipments by `invoice` → Accounts opens COD reconciliation → compares with bank/mobile wallet → marks period checked (v1: view + CSV only).

## W8 — Business rules summary

| Rule | Kind |
|---|---|
| One active shipment per order | App |
| Unique `invoice` per SF account | Steadfast |
| COD = amount still to collect; prepaid = 0 | App (Steadfast requires ≥ 0) |
| No cancel after pickup; cancel before pickup via portal | Steadfast (no API) + App |
| Stock only moves on staff confirmation of physical return | App |
| Order status never moves backwards automatically | App |
| Bulk ≤ 500 per action | Steadfast limit |
| Invoice `[A-Za-z0-9_-]{1,100}`; field length limits enforced by us (SF truncates silently) | Steadfast + App |
| Recall (return request) only before delivery | Steadfast |
| No settlement or order-status change on `_approval_pending` | App (ADR-016) |
| Webhook must answer 2xx within 5 s | Steadfast |
