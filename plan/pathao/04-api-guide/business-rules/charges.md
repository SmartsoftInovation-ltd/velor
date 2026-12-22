# Charges

> [API guide](../README.md) · Source S4 §2.1 #11, §2.4 (`/courier/plan`, standard delivery, BDT). These are the **portal's published standard rates on 2026-12-22**, shown for information; the real charge for a parcel is `delivery_fee` from Pathao.

## Standard delivery

| From | To | 0–0.5 kg | 0.5–1 kg | 1–2 kg |
|---|---|---|---|---|
| Inside Dhaka | Inside Dhaka | 60 | 70 | 90 |
| Inside Dhaka | Suburbs | 80 | 100 | 130 |
| Inside Dhaka | Outside Dhaka | 110 | 130 | 170 |
| Suburbs | Suburbs, same city | 60 | 70 | 90 |
| Suburbs | Inside Dhaka | 80 | 100 | 130 |
| Suburbs | Suburbs, different city | 80 | 100 | 130 |
| Suburbs | Outside Dhaka | 110 | 130 | 170 |
| Outside Dhaka | Same city | 60 | 70 | 90 |
| Outside Dhaka | Inside Dhaka | 110 | 130 | 170 |
| Outside Dhaka | Suburbs | 110 | 130 | 170 |
| Outside Dhaka | Outside Dhaka, different city | 120 | 145 | 180 |

- Same day, Dhaka metro only: 120 up to 0.5 kg, 150 for 0.5–2 kg.
- Above 2 kg, per extra kg: 15 inside Dhaka, 25 outside Dhaka, 15 same day.
- **COD fee 1% may apply** (`cod_percentage: 0.01` in the price-plan example).
- **Return fee: 50% of the delivery fee may apply.**
- Suburbs: Gazipur, Keraniganj, Narayanganj, Savar.

## Where the numbers come from in Velor

| Moment | Source | Stored on Shipment |
|---|---|---|
| Before booking | [price-plan](../endpoints/price-plan.md) `final_price`, `cod_percentage` | `quote{finalPrice, codPercentage, at}` |
| At booking | create response `delivery_fee` | `deliveryCharge` |
| Later | `delivery_fee` in `order.created`, `order.updated`, `order.pickup-requested`, `order.at-the-sorting-hub` | `deliveryCharge` (latest wins, change logged in timeline) |
| On delivery | `collected_amount` in `order.delivered`, `order.partial-delivery`, `order.exchanged`, `order.paid-return` and the return events | `codCollected` |
| Payout | `order.paid` → `invoice_id` | `payment{invoiceId, paidAt}` |

We do **not** compute COD fee or return fee into accounts (no payment API, U19). The COD report shows `codAmount`, `codCollected`, `deliveryCharge` and `payment.invoiceId` per shipment.

We do **not** hard-code this rate table in code; it changes without notice. The Book modal uses the live quote.

Profit rules: courier charges are not part of the Invoice Profit formula (`.claude/rules/profit-calculation.md`: delivery cost is "not in profit"). Nothing in this plan changes profit.
