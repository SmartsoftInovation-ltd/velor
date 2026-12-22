# GET /aladdin/api/v1/orders/{consignment_id}/info

> [API guide](../README.md) · [Matrix](../api-matrix.md) row 7 · Source S4 §2.1 #8, §2.2

The only read call for a parcel. There is no tracking history and no lookup by `merchant_order_id`.

```json
{"message":"Order info","type":"success","code":200,"data":{"consignment_id":"<consignment_id>","merchant_order_id":"<merchant_order_id>","order_status":"Pending","order_status_slug":"Pending","updated_at":"2024-11-20 15:11:40","invoice_id":null}}
```

| Field | Use |
|---|---|
| `order_status_slug` | Mapped by `pathaoStatus.mapSlug()`; only `Pending` is documented (U1). Unknown slug → no status change, event `unrecognised` |
| `order_status` | Display text in the timeline |
| `updated_at` | Dhaka local time without zone (inferred, U17) → parsed as Asia/Dhaka |
| `invoice_id` | Non-null → shipment `payment.invoiceId` (same as `order.paid` webhook) |

## Our use

| Use | Rule |
|---|---|
| Refresh button | At most once per 60 s per shipment |
| Safety-net polling | Only for active shipments whose last webhook is older than `PATHAO_POLL_STALE_HOURS` (default 12 h); every 6 h; stop rules in [polling-alternative](../webhooks/polling-alternative.md) |
| After `order.updated` webhook | One immediate info read |

`consignment_id` is URL-encoded. A 404 means the id is unknown to this account → shipment flagged `exception` ("Pathao does not know this consignment").
