# Database Design (CarryBee delta)

> Phase 3 · Base design: [Steadfast database-design](../../steadfast/05-architecture/database-design.md). None of these models exists yet (Steadfast Sprint 2). **Add the fields below before the first Shipment migration**, so CarryBee needs no second index migration ([CRB-011](../11-risk-and-decisions/architecture-decisions.md), gap G11).
> Legend: 🟡 change to a planned shared entity · 🔵 new

## 1. TenantSettings `carrybee` section 🔵 (`backend/src/settings/definitions.js`)

| Field | Type | Default | Owner-editable | Notes |
|---|---|---|---|---|
| `enabled` | boolean | `false` | yes | |
| `environment` | enum `sandbox\|live` | `sandbox` | yes | switching clears credentials, `defaultStoreId`, `webhookIntegrationHeader` (controller rule) |
| `liveBaseUrl` | uri, readOnly | `https://developers.carrybee.com` | no | platform |
| `sandboxBaseUrl` | uri, readOnly | `https://sandbox.carrybee.com` | no | platform |
| `clientId` | secret, required | | yes | 36 chars |
| `clientSecret` | secret, required | | yes | 36 chars |
| `clientContext` | secret, required | | yes | 30 chars |
| `defaultStoreId` | string `^[A-Za-z0-9_-]{1,64}$` | `""` | via store picker only | |
| `defaultDeliveryType` | enum `normal\|express` | `normal` | yes | |
| `defaultProductType` | enum `parcel\|book\|document` | `parcel` | yes | |
| `defaultWeightGrams` | integer 1-25,000 | `500` | yes | |
| `defaultClosedBox` | boolean | `false` | yes | |
| `defaultNote` | string ≤ 200 | `""` | yes | |
| `webhookSecret` | secret | | via "Generate" only | |
| `webhookSecretPrevious` | secret | | no | 48 h overlap |
| `webhookSecretRotatedAt` | string (ISO) | `""` | no | |
| `webhookIntegrationHeader` | secret | | yes | value from CarryBee's page |
| `webhookSignatureMode` | enum `unknown\|equals_secret\|hmac_sha256_hex\|hmac_sha256_base64` | `unknown` | no (platform console) | |
| `autoUpdateOrderStatus` | boolean | `false` | yes | shared rule |

`isActive: (s) => s.enabled`; `getFeatures().couriers.carrybee` added (`settings.service.js:182`).

## 2. Shipment 🟡 (planned in Steadfast §4.1)

| Field | Change | Type | Notes |
|---|---|---|---|
| `provider` | enum extended | `["steadfast","carrybee"]` | |
| `environment` | new | enum `live\|sandbox`, default `live` | Steadfast always `live` |
| `kind` | new | enum `forward\|reverse_pickup\|exchange`, default `forward` | |
| `parentShipment` | new | ObjectId → Shipment | for reverse pickup / exchange |
| `invoice` | rule | String ≤ 100 (SF) / 3-49 (CB, mapper-checked) | CarryBee `merchant_order_id` |
| `storeId` | new | String | CarryBee store at booking time |
| `location` | new | `{cityId: Number, zoneId: Number, areaId: Number, source: enum}` | as sent |
| `weightGrams` | new | Number (int) | as sent; null for Steadfast |
| `itemQuantity` | new | Number | |
| `options` | new | `{deliverySpeed, productType, closedBox}` | provider-specific, explicit schema (no `Mixed`) |
| `codFee` | new | Number\|null | CarryBee `cod_fee` |
| `deliveryCharge` | existing | | CarryBee `delivery_fee` |
| `codCollected` | existing | | CarryBee `collected_amount` |
| `payout` | existing, extended | `+ invoiceId: String, settledAt: Date` | from `order.paid` |
| `attempts` | new | Number | from events / E10 |
| `lastReason` | new | `{reason, remarks, at}` | delivery failure / hold |
| `rider` | new | `{name, phoneMasked}` | from `assigned-for-delivery` |
| `cancelRequest` | existing, extended | `+ state: enum accepted\|refused\|unknown, providerMessage` | |
| `returnProgress` | existing, reused | `{stage: started\|at_sorting\|in_transit\|received_by_merchant, at}` | |
| `exchangeCompleted` | new | Boolean | |
| `locationConfirmed` | new | Boolean | false when sent without ids |

Index changes:

| Index | Change | Why |
|---|---|---|
| `{order:1}` unique, partial `{active: true}` | partial becomes `{active: true, kind: "forward"}` | reverse pickups and exchanges are extra shipments of the same order |
| `{provider:1, invoice:1}` unique | unchanged | `-R<n>`, `-RP<n>`, `-EX<n>` suffixes keep them distinct |
| `{provider:1, consignmentId:1}` unique partial | unchanged | |
| `{parentShipment:1}` partial `{parentShipment: {$type: "objectId"}}` | new | children of a shipment |
| `{provider:1, environment:1, status:1, createdAt:-1}` | new | lists filtered by provider, sandbox excluded from analytics |

## 3. CourierBatch 🟡

Add for async providers:

```js
mode: { type: String, enum: ["sync", "async", "one_by_one"] },
chunks: [{
  chunkNo: Number, state: { type: String, enum: ["queued", "sending", "submitted", "resolved", "failed"] },
  sentAt: Date, deadlineAt: Date, credHash: String,
  items: [{ position: Number, shipment: ObjectId, invoice: String,
            state: { type: String, enum: ["submitted", "booked", "failed", "unknown"] } }],
}],
```

A batch of 500 has 10 chunks of 50 items, well inside the 16 MB document limit. Index `{ "chunks.items.invoice": 1 }` is **not** needed: webhook matching goes through the Shipment (`provider + invoice`) and `Shipment.batch`.

## 4. CourierWebhookEvent 🟡

Add: `verification: enum verified|unverified|failed`, `signatureProbe: {equalsSecret: Boolean, hmacHex: Boolean, hmacB64: Boolean}` (sandbox only), `event: String`, `match: enum matched|orphan|ignored`. `dedupeKey` rule from [operational-rules](../04-api-guide/business-rules/operational-rules.md#idempotency). TTL 30 days (shared).

## 5. CourierIntegrationState 🟡

Per `(tenantId, provider: "carrybee")`:

```js
carrybee: {
  environment: String,
  store: { defaultId: String, approved: Boolean, active: Boolean, pendingCount: Number, checkedAt: Date },
  webhook: { handshakeAt: Date, lastEventAt: Date, lastVerifiedAt: Date, failuresLast24h: Number },
  unknownStatuses: [String],   // first 50 distinct unknown transfer_status / event values
}
```

## 6. ShipmentEvent 🟡

New `type` values: `cancel_accepted`, `cancel_refused`, `reverse_pickup_created`, `exchange_created`, `fees_updated`, `paid`, `rider_assigned`. `dedupeKey` for CarryBee: `cb:<event>:<timestamptz>` or `cb:details:<transfer_status>:<updated_at>`.

## 7. CourierReturn 🟡

`reason` enum gains `reverse_pickup` and `exchange` (base design: `cancelled_return | return_request | partial_delivery`).

## 8. Tenant isolation

All above are tenant-scoped through `tenantPlugin`. The only platform data are the CarryBee location caches and Redis locks (`p:` prefix). Webhook lookups run inside the tenant resolved from `webhookKey` and check `store_id`.

## 9. Example (fictional)

```json
{
  "provider": "carrybee", "environment": "sandbox", "kind": "forward",
  "invoice": "INV-10234", "storeId": "st_demo01", "consignmentId": "FX0000000001",
  "location": {"cityId": 1, "zoneId": 12, "areaId": 340, "source": "address_details"},
  "weightGrams": 750, "itemQuantity": 2, "codAmount": 1235,
  "codOverride": {"original": 1234.5, "reason": "rounded to whole taka"},
  "options": {"deliverySpeed": "normal", "productType": "parcel", "closedBox": false},
  "codFee": 12, "deliveryCharge": 60, "status": "booked"
}
```
