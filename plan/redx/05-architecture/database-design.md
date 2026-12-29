# Database Design (RedX delta)

> Phase 3 · Shared entities: Steadfast [database-design](../../steadfast/05-architecture/database-design.md) (Shipment, ShipmentEvent, CourierBatch, CourierApiLog, CourierWebhookEvent, CourierIntegrationState). **No new collection for RedX.** The changes below are additive and must be agreed with the owner of the Steadfast Sprint 2 models (if they are built first, a migration adds them; if not, they go into the first version).

## 1. TenantSettings `redx` section 🟡

Defined in [backend-design §3](backend-design.md#3-settings). Path `couriers/redx`. Secrets: `sandboxToken`, `liveToken`, `webhookToken`, `webhookTokenPrevious`.

## 2. Shipment — new optional fields 🟡

| Field | Type | Notes |
|---|---|---|
| `provider` | enum gains `"redx"` | |
| `environment` | enum `sandbox|live`, default `live` | RDX-004. Every list and report filters `environment: "live"` unless the "Show test shipments" toggle is on |
| `destination` | `{areaId: String, areaName: String, postCode: String|null}` | RedX area chosen at booking; updated after `agent-area-change` with an event |
| `pickupStore` | `{id: String, name, areaId: String, areaName}` | Snapshot at booking |
| `weightGrams` | Number | As sent (in grams, before unit conversion) |
| `declaredValue` | Number | As sent |
| `closedBox` | Boolean | As sent |
| `chargeQuote` | `{deliveryCharge, codCharge, at}` | Estimate shown when booked |
| `deliveryCharge` | Number|null (exists) | From `/parcel/info` `charge` |
| `cancelRequest` (exists) | gains `providerAccepted: Boolean`, `providerMessage: String` | RDX-008 |
| `settlement` | `{status: "paid", at}` | RDX-013 |
| `attention` | `[{code, at}]` (e.g. `area_change`, `cod_changed`, `paid_unexpected`) | Feeds Needs attention |
| `manualResolution` | `{action: "attached"|"not_booked", trackingId, by, at, note}` | RDX-006 |

`consignmentId` and `trackingCode` both hold the RedX `tracking_id`. `trackingLink` stays null (no URL documented).

New index: none needed beyond the shared ones; `{provider:1, consignmentId:1}` already serves webhook lookups. Add `environment` as the second key of the list index if list queries become slow (`{status:1, environment:1, createdAt:-1}`), decided in Sprint 02 with real query plans.

## 3. ShipmentEvent

`text` (≤ 500) holds `message_en`; new optional `textBn` (≤ 500) for `message_bn`. New event types: `cancel_accepted`, `manual_resolution`, `area_changed`, `settlement`.

## 4. CourierWebhookEvent

Shared shape. RedX `dedupeKey` = sha256 of `tracking_number|status|timestamp`. Unauthenticated calls store only `{receivedAt, authOk: false, ip}`. `headers` allow-list: `content-type`, `user-agent`. The URL query is **never** stored.

## 5. CourierIntegrationState

One per `(tenantId, "redx")` (shared). RedX uses `authStatus`, `pausedUntil`/`pauseReason`, `lastWebhookAt`, plus new optional `tokenExpiresAt: {sandbox, live}` and `defaultStore {id, name, areaId, checkedAt, missing}`.

## 6. Tenant isolation

Shared rules apply (tenantPlugin on every model; webhook tenant from `webhookKey` before any lookup; worker via `tenantJob`). RedX specifics: area cache is platform data (`p:`), charge quotes and stores are tenant data (`t:<tenantId>:`); the token pause key uses a hash of the token, never the token.

## 7. Capacity

RedX adds no new collection; per shipment ~ +300 bytes for the new fields. Webhook events TTL 30 days as shared.
