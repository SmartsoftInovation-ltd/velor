# Coding Guidelines (CarryBee)

> All [Steadfast coding guidelines](../../steadfast/07-implementation-plan/coding-guidelines.md) apply. CarryBee additions:

## Must

1. Send the three CarryBee headers only from `carrybeeClient.js`.
2. Pick the base URL from `ctx.environment`; never accept a base URL from the request.
3. Always send `merchant_order_id`; look up with E10 before any write retry.
4. Refuse values outside CarryBee limits (weight > 25,000 g, COD > 100,000, name/address lengths); never clamp or cut, except the generated product description.
5. Send integers where CarryBee says integer (`item_weight`, `item_quantity`, `collectable_amount`, ids) — `Number.isInteger` checked in the mapper.
6. Treat every webhook as unverified unless the tenant's mode is set and the check passed.
7. Map statuses only through `carrybeeStatus.mapStatus`; unknown values never throw.
8. Use the shared `SHIPMENT_STATUSES` / `SHIPMENT_BUCKETS`; no CarryBee-only status.

## Must not

1. Branch on `provider === "carrybee"` outside the provider folder and label helpers.
2. Re-send a bulk chunk.
3. Mark a shipment `cancelled` from the 202 of E11.
4. Store or log the integration header or webhook secret outside the settings secret fields.
5. Use the secondary phone field until CU8 is settled.

## Naming

Provider key `carrybee` (lowercase, one word) in code, settings, routes, Redis keys and logs; display name "CarryBee".
