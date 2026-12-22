# Payments (payouts to the merchant)

> [API matrix](../api-matrix.md) · Verification: **VERIFIED** (S1, S2 examples, S4) — field meanings still not explained · Researched 2026-12-22

## 1. List — `GET /payments?sort=asc|desc&page=N`

URL: `https://portal.packzy.com/api/v1/payments` · 10 per page (S4); `sort` defaults to `asc`, any other value gives 422; past the end returns an empty list.

```json
{
  "status": 1,
  "alertClass": "success",
  "message": "Fetched successfully!",
  "payments": [
    { "payment_id": "SFC-23618228", "amount": 1, "method": "Cash", "due_bills": 0, "paid_bills": 0, "charges": 0, "total": 1, "status_label": "ready", "created_at": "2026-02-27 16:08:24", "ready_at": "2026-02-27 16:27:20", "paid_at": null }
  ]
}
```

Note the different envelope: `status: 1` (not 200, S4 confirms), and timestamps are **local `Y-m-d H:i:s` strings without timezone** (S4 states no zone; assume Asia/Dhaka).

| Field | Meaning (inferred from names; S4 shows them but does not explain them) |
|---|---|
| `payment_id` | Payout batch id |
| `amount` | Gross amount |
| `charges` | Steadfast charges deducted |
| `due_bills`, `paid_bills` | Bill counters |
| `total` | Net? (example shows `amount 11, due_bills 10, total 1` → total = amount − due_bills?) |
| `method` | Payout method: bank, `bKash`, `Rocket`, `Nagad`, `Cash` (from a hub) |
| `status_label` | `ready`, `paid` |
| `ready_at`, `paid_at` | Lifecycle times |

## 2. One payment with its consignments — `GET /payments/{payment_id}`

```json
{
  "status": 1, "alertClass": "success", "message": "Fetched successfully!",
  "payment": {
    "payment_id": "SFC-23618228", "amount": 1, "method": "Cash", "total": 1, "status_label": "ready", "paid_at": null,
    "consignments": [
      { "consignment_id": 88677860, "invoice": "SL-0001", "tracking_code": "5491DE4A4", "cod_amount": 100, "status": "cancelled", "total_lot": 1, "created_at": "...", "updated_at": "..." }
    ]
  }
}
```

S4: non-digits in `payment_id` are ignored (`SFC-88213` = `88213`). Each settled parcel carries its `invoice`, so **per-shipment COD reconciliation is possible**.

The per-consignment **delivery charge is not in this response**; it arrives only in the `delivery_status` webhook ([unverified-information.md](../unverified-information.md#charges)). Payout schedule: not published.

## Our use

- Nightly job: fetch new payments, link each consignment to our shipment (`paymentId`, `paidAt`), mark COD as "settled by courier".
- COD reconciliation report: booked COD vs collected vs paid out.
- Never post accounting entries automatically in v1 (proposal) — show it, let accounts confirm ([open-questions.md Q6](../../11-risk-and-decisions/open-questions.md)).
