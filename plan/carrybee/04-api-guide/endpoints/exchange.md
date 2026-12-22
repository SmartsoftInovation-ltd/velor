# Exchange (E14) — POST /api/v2/orders/{consignment_id}/exchange

> [API guide](../README.md) · [Matrix](../api-matrix.md) · Source: S4. Design: [CRB-011](../../11-risk-and-decisions/architecture-decisions.md).

## Contract [S4]

- From a **delivered** order.
- Optional body: `merchant_order_id` (< 50), `collectable_amount` (0-100,000), `item_quantity` (default 1), `item_weight` (1-25,000 g), `product_description` and `special_instruction` (< 255).
- The new consignment ID **starts with `EX`**.
- Answers **201** with `data.order`, the same fields as [order create](create-order.md#response-s4).

Related [S4]: order create has `is_exchange` (boolean, default false), and the webhook has an `order.exchange` event (`collected_amount`, `reason`, `remarks`). How these three relate is [UNVERIFIED] (CU21). Our working assumption: E14 creates a delivery of the replacement item that also collects the old item, and `order.exchange` reports its outcome.

## Our handling [APP]

| Rule | Detail |
|---|---|
| When offered | Shipment `kind: "forward"`, status `delivered` (not `partially_delivered`: S4 says delivered only), no open exchange or reverse pickup |
| New shipment | `kind: "exchange"`, `parentShipment` = forward shipment, `invoice` = `<invoiceId>-EX<n>` (sent as `merchant_order_id`), `consignmentId` starting `EX` (a different prefix is logged, not refused) |
| Money | `collectable_amount` = the price difference the customer pays (whole taka, ≥ 0). A refund to the customer is outside CarryBee; staff record it in the order as today |
| Weight | Weight of the replacement items ([weight rule](../business-rules/field-validation.md#weight-app)) |
| Stock | Replacement items leave stock through the normal order edit by staff (no automatic change). The returned item is received with "Receive returned items" when the exchange completes |
| `is_exchange` on E8 | Not used in v1. E14 is the documented way to exchange from a delivered parcel |
| Permission | `courier-delivery:add` |
| Idempotency | As for reverse pickup |
