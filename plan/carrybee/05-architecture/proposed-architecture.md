# Proposed Architecture (CarryBee delta)

> Phase 3 · Shared architecture: [Steadfast proposed architecture](../../steadfast/05-architecture/proposed-architecture.md) (layers, Shipment state machine, idempotency, transactions, order-status integration). This page shows where CarryBee plugs in and what the shared parts must allow.

## 1. Principles (added to Steadfast's)

1. **CarryBee is a provider, not a module.** ShipmentService never branches on `provider === "carrybee"`; it asks `provider.capabilities()`.
2. **Unverified input never changes state.** Webhooks are triggers until their signature is proven.
3. **Location, weight and store are resolved before the provider is called**, by a CarryBee-specific "booking enricher" the ShipmentService calls through the provider (`provider.prepare(ctx, draft)`), so the mapper stays pure.
4. **Environment is part of the context.** Sandbox and live never mix in one call, cache key or shipment.

## 2. High-level view

```mermaid
flowchart TB
  UI[Dashboard: CarryBee settings, book modal, shipments] --> API[/courier/settings/carrybee, /shipments, /courier/carrybee/*/]
  API --> SS[ShipmentService shared]
  SS --> REG[getProvider]
  REG --> CBP[carrybeeProvider]
  CBP --> MAP[carrybeeMapper pure] & STAT[carrybeeStatus pure] & LOC[carrybeeLocation]
  CBP --> CLI[carrybeeClient axios]
  CLI --> CB[(CarryBee API sandbox / live)]
  CB -- webhooks --> HK[/hooks/carrybee/:webhookKey raw body/]
  HK --> WE[(CourierWebhookEvent)]
  HK --> Q[courier queue]
  Q --> W[courier worker: carrybee:bulk-chunk, carrybee:reread, carrybee:bulk-deadline]
  W --> CBP
  W --> SH[(Shipment / ShipmentEvent / CourierBatch)]
  CRON[poll cron + Redis lock] --> Q
```

## 3. Interface extension (shared, additive)

See [backend-design §1](backend-design.md#1-provider-interface-extension) and [CRB-002](../11-risk-and-decisions/architecture-decisions.md). Every new method defaults to `ACTION_NOT_SUPPORTED`, every new capability defaults to `false`, so Steadfast is unchanged.

## 4. Shipment state machine

Unchanged states. CarryBee differences:

- `booking → booked` can happen **later** (bulk): the item stays `booking` with `batchItem.state = "submitted"` until a webhook or the deadline reconcile completes it.
- `booked → cancelled` is now possible from our own action (E11) once CarryBee confirms.
- `awaiting_approval` is not reached by CarryBee.
- Reverse-pickup and exchange shipments run the same machine as separate shipments linked by `parentShipment`.

Mapping: [status-lifecycle](../04-api-guide/business-rules/status-lifecycle.md).

## 5. Idempotency summary (CarryBee)

| Layer | Mechanism |
|---|---|
| DB | unique `(tenantId, provider, invoice)`; unique active **forward** shipment per order |
| CarryBee | `merchant_order_id` always sent; uniqueness not relied on (CU7) |
| Retry | lookup E10 by `merchant_order_id` first |
| Bulk | one chunk in flight per credential set; position map stored before sending |
| Queue | `jobId` `cb:chunk:<batchId>:<n>`, `cb:reread:<shipmentId>:<minute>`, `cb:deadline:<batchId>:<n>` |
| Webhook | `dedupeKey` hash ([operational-rules](../04-api-guide/business-rules/operational-rules.md#idempotency)) |

## 6. Provider capabilities (CarryBee)

| Flag | Value | Effect |
|---|---|---|
| `cancel` | `true` | Cancel button calls E11 |
| `sandbox` | `true` | Environment switch in settings |
| `bulk` | `"async"` when the webhook is healthy, else `"none"` | Worker uses E9 or books one by one |
| `bulkMax` | 50 | chunk size |
| `returnRequest` | `"none"` | no recall concept |
| `reversePickup` | `"after_delivery"` + `standalone: true` | "Return pickup", "Collect from customer" |
| `exchange` | `true` | "Exchange" |
| `stores` | `true` | store panel in settings |
| `locations` | `"ids"` | location picker in the book modal |
| `chargeQuote`, `balance`, `payouts` | `false` | money screens show per-shipment fees only |
| `webhookAuth` | `"signatureUnknown"` until a mode is set, then `"hmac"` or `"sharedSecret"` | trigger-only vs direct apply |
| `webhookHandshake` | `true` | hook answers `webhook.integration` |
| `weightUnit` | `"g"` | weight field in grams |

`capabilities(ctx)` takes the context for CarryBee because `bulk` and `webhookAuth` depend on tenant state; Steadfast ignores the argument.
