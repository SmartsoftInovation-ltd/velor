# API Matrix

> [API guide](README.md) · All 14 CarryBee endpoints in S4, plus the inbound webhook. "Verified" here means **documented in S4**; nothing has been called yet. Every row moves to "sandbox-confirmed" in [Sprint 1](../08-sprints/sprint-01.md) once a contract test passes against `https://sandbox.carrybee.com`.

| # | Method and path | Purpose | Success | Our use | Our caller | Status | Page |
|---|---|---|---|---|---|---|---|
| E1 | GET `/api/v2/cities` | City list | 200 | Location picker; cache 24 h | `carrybeeLocation` | S4 | [location](endpoints/location.md) |
| E2 | GET `/api/v2/cities/{city_id}/zones` | Zones of a city | 200 | Location picker; cache 24 h | `carrybeeLocation` | S4 | [location](endpoints/location.md) |
| E3 | GET `/api/v2/cities/{city_id}/zones/{zone_id}/areas` | Areas of a zone | 200 | Location picker; cache 24 h | `carrybeeLocation` | S4 | [location](endpoints/location.md) |
| E4 | GET `/api/v2/area-suggestion?search=` | Search areas (≥ 3 chars) | 200 | Type-ahead in book modal and store form | `carrybeeLocation` | S4 | [location](endpoints/location.md) |
| E5 | POST `/api/v2/address-details` | Free-text address → city and zone ids (≥ 10 chars) | 200 | Auto-resolve the order address before booking | `carrybeeLocation` | S4 | [location](endpoints/location.md) |
| E6 | POST `/api/v2/stores` | Create a pickup store | 201, `data: null` | Settings: create store | `carrybeeProvider.createStore` | S4 | [stores](endpoints/stores.md) |
| E7 | GET `/api/v2/stores` | List stores | 200 | Settings: store picker, approval state, connection test | `carrybeeProvider.listStores` | S4 | [stores](endpoints/stores.md) |
| E8 | POST `/api/v2/orders` | Create one order | 201 | Single booking (sync) | `carrybeeProvider.book` | S4 | [create-order](endpoints/create-order.md) |
| E9 | POST `/api/v2/orders-bulk` | Create many orders | 202, `data: null` | Bulk booking (worker), results by webhook | `carrybeeProvider.bookMany` | S4; max size unknown | [bulk-create-order](endpoints/bulk-create-order.md) |
| E10 | GET `/api/v2/orders/{consignment_id}/details` | Order snapshot incl. `transfer_status` | 200 | Status sync, reconcile by `merchant_order_id`, webhook re-read | `getStatus`, `findByInvoice` | S4; status values unknown | [order-details](endpoints/order-details.md) |
| E11 | POST `/api/v2/orders/{consignment_id}/cancel` | Cancel an order | 202 | "Cancel shipment" | `carrybeeProvider.cancel` | S4; allowed statuses unknown | [cancel-order](endpoints/cancel-order.md) |
| E12 | POST `/api/v2/orders/reverse-pickup` | Standalone reverse pickup | 201 | "Collect from customer" without a forward shipment | `carrybeeProvider.createReversePickup` | S4 | [reverse-pickup](endpoints/reverse-pickup.md) |
| E13 | POST `/api/v2/orders/{consignment_id}/reverse-pickup` | Reverse pickup of a delivered order | 201 | "Return pickup" on a delivered shipment | `carrybeeProvider.createReversePickup` | S4 | [reverse-pickup](endpoints/reverse-pickup.md) |
| E14 | POST `/api/v2/orders/{consignment_id}/exchange` | Exchange from a delivered order | 201 | "Exchange" on a delivered shipment | `carrybeeProvider.createExchange` | S4 | [exchange](endpoints/exchange.md) |
| W1 | inbound POST (our URL `/api/v1/hooks/carrybee/:webhookKey`) | 25 events + `webhook.integration` check | we answer 202 on the check | Status trigger, bulk results | `carrybeeWebhook` | S4; signature method unknown; HTTP method assumed POST | [webhooks](webhooks/README.md) |

## Not offered (S4)

Edit order, tracking history, charge quote, balance, payments/payouts, store update/delete. See [01-api-overview.md](01-api-overview.md#what-the-api-does-not-offer-not-found-in-s4).

## Call budget per shipment [APP]

| Moment | Calls |
|---|---|
| Book (single) | 0-1 × E5 (cache hit skips it) + 1 × E8 |
| Book (bulk, per order) | E5 as above + 1/50 × E9 + 0-1 × E10 if no webhook arrives in time |
| Each webhook | 1 × E10 (re-read), debounced to one per consignment per 60 s |
| Polling (no webhook for a while) | 1 × E10 per due shipment ([polling-alternative](webhooks/polling-alternative.md)) |
