# Pathao vs the other couriers (for the shared interface)

> [API guide](README.md) · The full four-courier table is in the Steadfast plan: [../../steadfast/04-api-guide/other-couriers-comparison.md](../../steadfast/04-api-guide/other-couriers-comparison.md). Raw comparison: [sources](sources/courier-api-report-2026-12-22-pathao.md) (section "5. Side by side").

| Topic | Steadfast (built) | Pathao | Interface consequence |
|---|---|---|---|
| Auth | 2 static headers | OAuth password grant, 5-day token, refresh | `CourierContext.credentials` becomes provider-shaped; token manager inside the Pathao provider ([backend-design §1](../05-architecture/backend-design.md#1-interface-extensions)) |
| Sandbox | none | yes | `capabilities().sandbox = true`; settings show an environment switch |
| Weight | not sent | kg, 0.5–10 | `capabilities().weightUnit = "kg"`; `BookingInput.weightKg` |
| Address | free text | ids `city → zone → area` (optional on create, required for quote) | `BookingInput.destination`; `lookupLocations()` |
| Pickup | `address_id` from portal | `store_id`, API to list and create | `listStores()`, `createStore()` |
| Bulk | ≤ 500, per-item results at once (`"sync"`) | queued 202, no results, no max | new value `bulk: "queued"` ([PTH-005](../11-risk-and-decisions/architecture-decisions.md)) |
| Find by our id | `status_by_invoice` | **none** | `findByInvoice` not supported → reconcile by webhook only ([PTH-004](../11-risk-and-decisions/architecture-decisions.md)) |
| Status source | polling (truth) + webhook hint | webhook (truth) + polling safety net | `capabilities().statusSource = "webhook"` |
| Webhook check | Bearer + HMAC | shared secret header + response header | `webhookAuth: "sharedSecret"`; `webhookResponseHeaders()` |
| Charge quote | none | `price-plan` | `chargeQuote: true`, `quoteCharge()` |
| Cancel / return API | none / recall | none / none | `cancel: false`, `returnRequest: "none"` |
| Balance / payouts | yes | none (`order.paid` webhook) | `balance: false`, `payouts: false` |
