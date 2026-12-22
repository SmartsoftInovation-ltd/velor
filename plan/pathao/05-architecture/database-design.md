# Database Design (Pathao delta)

> Phase 3 · Back to [README](../README.md). Entities, indexes and tenant isolation are designed in [../../steadfast/05-architecture/database-design.md](../../steadfast/05-architecture/database-design.md). Pathao adds **no new collection**; it extends one settings section and a few Shipment fields.

## 1. Summary of changes

| Entity | Change | Migration |
|---|---|---|
| TenantSettings `pathao` section | New fields, `environment` replaces `baseUrl`, owner-editable flags | `0NN-pathao-settings-v2` (data) |
| `Shipment.provider` enum | `["steadfast"]` → `["steadfast", "pathao"]` | none (schema only) |
| `Shipment` | Pathao fields below (all optional, unused by Steadfast) | none |
| `ShipmentEvent.type` | add `delivery_fee_changed`, `payment`, `store_note` | none |
| `CourierWebhookEvent.parsed` | Pathao keys (`event`, `consignmentId`, `merchantOrderId`, `storeId`, `timestamp`) | none |
| `CourierIntegrationState` | one row per `(tenantId, "pathao")`; `pauseReason` gains `token` | none |
| Redis | token, lock, stores, locations, quote keys (§4) | old `t:<tenantId>:courier:pathao:token` deleted by the migration |

`NN` = next free number when the migration is written (last today: `020-dashboard-sale-profit-option.js`; Steadfast reserves 021–024).

## 2. TenantSettings pathao section

`backend/src/settings/definitions.js:85-97` today: `enabled, baseUrl, clientId, clientSecret*, username, password*, storeId, webhookSecret*`. Proposed:

| Field | Type | Default | Required | ownerEditable | Note |
|---|---|---|---|---|---|
| `enabled` | boolean | false | | ✓ | |
| `environment` | enum `sandbox\|live` | `live` | ✓ | ✓ | Replaces `baseUrl` (PTH-012) |
| `clientId` | string | "" | ✓ | ✓ | |
| `clientSecret` | secret | | ✓ | ✓ | |
| `username` | email | "" | ✓ | ✓ | Pathao login email |
| `password` | secret | | ✓ | ✓ | Portal login (PTH-015) |
| `storeId` | string (digits) | "" | ✓ | ✓ | Chosen from the store picker |
| `webhookSecret` | secret | | | ✓ | Pathao "Secret" → checked against `X-PATHAO-Signature` |
| `webhookIntegrationSecret` | secret | | | ✓ | 36-char value Pathao wants back in the response header (U9) |
| `defaultWeightKg` | number 0.5–10 | 0.5 | | ✓ | PTH-010 |
| `defaultItemType` | enum `parcel\|document` | `parcel` | | ✓ | |
| `defaultDeliverySpeed` | enum `normal\|on_demand` | `normal` | | ✓ | 48 / 12 |
| `bulkMode` | enum `single\|endpoint` | `single` | | ✗ (platform) | PTH-005 |
| `baseUrl` | — | — | — | — | **Removed** after the migration; read-only fallback during one release |

Saving any of `environment`, `clientId`, `clientSecret`, `username`, `password` calls `tokenManager.forget()` for the old credential hash. Saving credentials whose hash is already used by another tenant → 409 `COURIER_ACCOUNT_IN_USE` (A-P2).

Migration `0NN-pathao-settings-v2` (idempotent, per tenant):
- `baseUrl` = `https://api-hermes.pathao.com` → `environment: live`; = `https://courier-api-sandbox.pathao.com` → `sandbox`; empty → `live`; anything else → `live` + `enabled: false` + platform note "Unknown Pathao URL <host>; check and re-enable".
- `webhookIntegrationSecret` left empty (falls back to `webhookSecret`, today's behaviour).
- Delete Redis `t:<tenantId>:courier:pathao:token`.

## 3. Shipment fields used by Pathao

| Field | Type | Note |
|---|---|---|
| `invoice` | String | sent as `merchant_order_id` |
| `storeId` | String | pickup store used |
| `destination` | `{cityId, zoneId, areaId, cityName, zoneName, areaName, source: staff\|history\|auto\|pathao}` | PTH-008 |
| `weightKg` | Number | as sent |
| `itemType`, `deliverySpeed` | String enums | as sent |
| `itemQuantity` | Number | as sent |
| `quote` | `{finalPrice, codPercentage, planId, at}` | from price-plan |
| `deliveryCharge` | Number | create response, then `delivery_fee` webhooks (shared field) |
| `codCollected` | Number | `collected_amount` (shared field) |
| `payment` | `{invoiceId, paidAt}` | `order.paid` / order info `invoice_id` |
| `flags.deliveryFailed`, `flags.exchange`, `flags.awaitsReturn` | Boolean | status table |
| `returnProgress` | `{stage: created\|in_transit\|received\|processing, returnConsignmentId, returnType, reason, at}` | shared field, Pathao values |
| `awaitingWebhookUntil` | Date | uncertain or bulk-endpoint items (PTH-004/005) |
| `sync.lastWebhookAt`, `sync.nextPollAt` | Date | shared |
| `statusRank` | Number | regression guard |

Extra indexes (tenant-prefixed by the plugin, `partialFilterExpression`, never `sparse`):

| Index | Purpose |
|---|---|
| `{provider:1, storeId:1, invoice:1, status:1}` partial `{status:{$in:["booking","unknown_booking"]}}` | Match `order.created` by `merchant_order_id` + `store_id` |
| `{awaitingWebhookUntil:1}` partial `{awaitingWebhookUntil:{$type:"date"}}` | Deadline job |

The shared `{provider, consignmentId}` unique index covers webhook lookups.

## 4. Redis keys

| Key | Scope | TTL |
|---|---|---|
| `t:<tenantId>:courier:pathao:token:<credHash>` | tenant | `expires_in` + 30 d |
| `t:<tenantId>:courier:pathao:token-lock:<credHash>` | tenant | 10 s |
| `t:<tenantId>:courier:pathao:stores:<credHash>` | tenant | 10 min |
| `t:<tenantId>:courier:pathao:quote:<inputHash>` | tenant | 1 h |
| `p:courier:pathao:loc:<env>:cities` / `:zones:<cityId>` / `:areas:<zoneId>` | platform (reference data) | 7 d |
| `p:courier:pathao:pause:<credHash>` | platform (credential, hashed) | per pause |

Tenant keys go through `cache.util` (`t:` prefix); `p:` keys follow `courierPauseStore.js`.

## 5. Tenant isolation

Same rules as Steadfast §5. Pathao specifics: the webhook tenant comes from `:webhookKey` before any lookup; `order.created` matching searches only that tenant's shipments; location caches hold no tenant data; token keys include `tenantId` **and** the credential hash.
