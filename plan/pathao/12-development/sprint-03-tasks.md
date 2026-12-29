# Pathao Sprint 03 — Booking and bulk (implementation tasks)

> Spec: [../08-sprints/sprint-03.md](../08-sprints/sprint-03.md) (PFR-SH1–SH7, zero duplicate parcels in the uncertain tests, bulk of 200 with correct counts), [../02-requirements/functional-requirements.md](../02-requirements/functional-requirements.md) (PFR-SH1–SH7), [../05-architecture/backend-design.md](../05-architecture/backend-design.md) §1.2 §1.4 §5 §6, [../05-architecture/data-flow.md](../05-architecture/data-flow.md) §1–§3 §7, [../05-architecture/database-design.md](../05-architecture/database-design.md) §3 §4, [../09-dashboard-api-integration/internal-api-contracts.md](../09-dashboard-api-integration/internal-api-contracts.md) (PH1, H3, H4, PH2), [../06-ui-ux/](../06-ui-ux/wireframes.md) (wireframes §2 §3, component-design, interaction-flows, dashboard-requirements), [../04-api-guide/business-rules/field-validation.md](../04-api-guide/business-rules/field-validation.md), [../04-api-guide/endpoints/price-plan.md](../04-api-guide/endpoints/price-plan.md), [../11-risk-and-decisions/architecture-decisions.md](../11-risk-and-decisions/architecture-decisions.md) (PTH-004, PTH-005, PTH-008, PTH-009, PTH-010, PTH-011), R-P01, R-P08, R-P11. Carry-forwards: [sprint-02-tasks.md](sprint-02-tasks.md) "Carry to later sprints → P3" and `.superpowers/sdd/sprint-02-tasks-12-development/progress.md` ("Carry to P3" lines: `finalizeBooked` hard-codes `courier.name` and "Booked with Steadfast"; `sendAndSettle` / `loadContext` / the booking path use the `PROVIDER` constant). Pattern to copy: the built Steadfast booking path (`shipment.service.js`, `bulkBooking.service.js`, `courier.worker.js`, `BookOrderModal.tsx`, `BulkConfirmModal.tsx`, `NeedsAttentionTable.tsx`) and Sprint 01–02 code under `backend/src/service/couriers/providers/pathao/` and `dashbaord/src/components/courier/pathao/`.

## Global Constraints

- **Branch `developement`.** Never push or touch `main`. Commit only your task's files; never `plan/` or `courier-api-report.md`. Do not depend on anything from the unmerged `sprint-06-legacy-removal` branch, and ignore `COURIER_ENABLED` (it exists only on `main`).
- **Precondition:** Pathao Sprint 02 committed (through `a7ac65e`, net guard `1e70fe1`). Steadfast Sprints 3–5 (worker, Ready to Ship, Book modal, bulk, sync, returns) are already on `developement`.
- **Never call a real Pathao or Steadfast host.** `backend/tests/setup/netGuard.js` blocks the network in every file; mock with `nock` against `PATHAO_BASE_URLS` (`https://api-hermes.pathao.com`, `https://courier-api-sandbox.pathao.com`) or the `PATHAO_LIVE_BASE_URL` / `PATHAO_SANDBOX_BASE_URL` overrides, with the fixtures in `backend/tests/fixtures/pathao` (`create-order.json`, `order-info.json`, `price-plan.json`, `token.json`, `stores.json`, `cities.json`, `zones.json`, `areas.json`).
- **Rate limiter in tests.** The Pathao limiter allows 1 call/second by default. Any test that books more than 5 parcels sets `process.env.COURIER_PATHAO_RPM_PER_KEY = "100000"` in `beforeAll` and deletes it in `afterAll`; limiter behaviour itself is asserted with an injected spy, never by waiting.
- **No new npm dependencies.** No Mongo or models under `providers/**`.
- **No `if (provider === "pathao")` in shared code.** Branch on `capabilities()`, on provider methods (Task 1), or on the shipment's own `provider` field passed to `getProvider()`. Modules that already pin `const PROVIDER = "steadfast"` (`shipmentSync.service.js:16`, `courierPollScheduler.job.js:17`, `courierReturn.service.js:20`) stay pinned this sprint and must ignore other providers' shipments (Task 14).
- **One booking path.** Single booking, retry, resolve and every bulk item go through `lockNew`/`lockRetry` → `sendAndSettle`/`settleResult` in `shipment.service.js`. Nothing else creates a booking Shipment or calls `provider.book`.
- **An uncertain Pathao booking is never re-sent automatically (PTH-004).** No reconcile, sweeper, worker retry or chunk re-run may send `create_order` for a Pathao shipment that is `booking` or `unknown_booking`. Only a staff "Not in Pathao — book again" (Task 11) re-sends, once, with the stored invoice.
- **Secrets.** `clientSecret`, `password`, tokens and webhook secrets never appear in logs, responses, thrown messages, `error.data`, audit rows or fixtures with real values. Every console argument is a string. Use `TEST_CREDS` from `backend/tests/fixtures/pathao` and `useLogScan()` from `backend/tests/helpers/pathaoLogScan.js` in every new Pathao test file. Full phone numbers never reach logs.
- **Route bookkeeping** (not counted in a task's file budget): every new route adds its line to `routeSpecs` in `backend/tests/security/canaries.js` and to `EXPECTED` in `backend/tests/security/courierRbacMatrix.test.js`, and regenerates `backend/docs/openapi.yaml` + `backend/tests/TEST_INVENTORY.md` with `npm run test:inventory` (never hand-edited).
- **Node:** `export PATH=/snap/node/current/bin:$PATH` (`/snap/bin/node` is broken). Backend tests: `cd backend && PATH=/snap/node/current/bin:$PATH npx jest <files> --forceExit`. Dashboard: `cd dashbaord && PATH=/snap/node/current/bin:$PATH npx vitest run <files>` and `npx tsc -b`.
- **UI tasks:** use the unslop skill, keep it accessible (labels bound to inputs, keyboard reachable, visible focus ring, `aria-live` for async results, no colour-only state). Reuse `Modal`, `useFocusTrap`, `useCopyCode`, `StorePicker`, `takaRounded`, `courierErrorText`, `providerName`/`unknownBookingLabel` from `shipmentMeta.ts`, and the button classes already in `BookOrderModal.tsx`.
- **Known pre-existing full-suite failures:** the 14 suites in `.superpowers/sdd/sprint-01-tasks-12-development/task-11-report.md` §5 (or the Sprint 02 gate's list if it is newer). The gate compares against them.

## Decisions this plan takes (owner may overrule, see Open questions in the hand-off)

| # | Decision | Why |
|---|---|---|
| D1 | The request keeps the built envelope `{orderId, provider?, overrides:{…}}`; Pathao fields live in `overrides`, not flat as in contract H3 | `shipment.validation.js:11-22` and the dashboard already use `overrides`; one shape for both couriers |
| D2 | Provider choice: request `provider` if given (must be enabled and configured, else 422 `COURIER_NOT_CONFIGURED`); otherwise `"steadfast"` when enabled, else the only enabled courier; none → 422 `COURIER_NOT_CONFIGURED`. No new setting | No "default courier" setting exists; old clients that send no provider keep booking Steadfast |
| D3 | Store-wide booking options (`bookableFrom`, `defaultNote`, `autoUpdateOrderStatus`, `courierV2`) are read from the `steadfast` section for Pathao too; Pathao's kill switch is env `COURIER_PATHAO_ENABLED=false` | They are store options that live in the steadfast section today (`definitions.js:176-181`); without them the Pathao ctx makes `bookingSwitchedOff` true (`shipment.service.js:446`) |
| D4 | `/shipments` stays behind `steadfast.courierV2` (`courierV2.middleware.js:10-14`) | A Pathao-only pilot store gets the flag from the platform like any v2 store |
| D5 | "Not in Pathao — book again" re-sends synchronously (201/202/422 like H13), same document, same invoice, `attempt` unchanged | Contract PH2 says "attempt + 1, job queued", but `attempt` drives the invoice suffix (`bookingInput.js:18-22`) and data-flow §2 says "same invoice"; a synchronous answer matches retry |
| D6 | "Book again" is refused until `awaitingWebhookUntil` (booking + 30 min) has passed; "Found it" is allowed any time | Gives `order.created` (Sprint 4) its window; PFR-SH6 lists the row only after 30 min |
| D7 | `bulkMode:"endpoint"` is not built; a batch for a `bulk:"queued"` provider always runs one-by-one | PQ7 default off; R-P11 |
| D8 | A failed shipment blocks a new booking only on the same provider; booking the order with the other courier makes a new shipment | `RETRY_EXISTING` would otherwise lock an order to the courier that failed |

## Review Focus

- **A crash between lock and send.** A Pathao shipment left in `booking` with an expired lease must become `unknown_booking` (never re-sent) when the sweeper or "Check again" finds it — Task 10 test `stale booking lease → parked, no create_order`.
- **Double click / two tabs on Book.** Two concurrent `POST /shipments` for one order → one `create_order` request, the other 409 — Task 16 test `concurrent book → one POST`.
- **"Found it" with a consignment another shipment already holds.** → 409 `CONSIGNMENT_TAKEN`, nothing written — Task 11.
- **Settings change mid-bulk (store disabled or credentials refused).** Items not yet sent fail with the account code without HTTP; items already sent keep their result — Task 13 test `auth refused after 3 items`.
- **Quote while the account is paused or Pathao is down.** Quote answers 503/502 with a code, the Book button stays enabled — Task 12 + Task 24.

---

## Task 1: Provider contract for provider-neutral booking

**Files:** `backend/src/service/couriers/providers/CourierProvider.js`, `providers/steadfast/steadfastProvider.js`, `providers/pathao/pathaoProvider.js`, `backend/tests/unit/courierProviderRegistry.test.js`, `backend/tests/unit/pathaoProvider.test.js`, `backend/tests/unit/steadfastProvider.test.js`.

Additions (defaults in `CourierProvider`; shared code calls these instead of importing `steadfastMapper` or naming a provider):

| Member | Default | Steadfast | Pathao |
|---|---|---|---|
| `get label()` → string | `this.name` | `"Steadfast"` | `"Pathao"` |
| `toPayload(input, ctx)` → `{ok, payload?, fields?, warnings, codOverride?}` | throws `ACTION_NOT_SUPPORTED` | `steadfastMapper.toCreateOrderPayload(input)` | `mapper.toCreateOrderPayload(prepare(input, ctx))` |
| `snapshot(payload, input)` → Shipment fields | throws `ACTION_NOT_SUPPORTED` | today's `snapshotFromPayload` (move the body from `bookingInput.js:108-121`, keep the export as a re-export) | `{recipient:{name: recipient_name, phone: recipient_phone, altPhone: recipient_secondary_phone ?? null, email: null, address: recipient_address}, codAmount: amount_to_collect, note: special_instruction ?? null, itemDescription: item_description ?? null, totalLot: null, deliveryType: "home", storeId: String(store_id), destination: {cityId: recipient_city ?? null, zoneId: recipient_zone ?? null, areaId: recipient_area ?? null, cityName/zoneName/areaName/source from input.destination or null/"pathao"}, weightKg: item_weight, itemType, deliverySpeed (enum names back from 1/2, 48/12), itemQuantity: item_quantity}` |
| `accountMessages()` → `{auth_failed, restricted, lockout}` | generic "The courier refused the login. Check Courier Settings." / "The courier account is restricted." / "The courier paused this account after too many requests. Try again later." | the three texts now in `courierIntegrationState.service.js:40,47,54` | "Pathao refused the login. Check the client ID, client secret, login email and password in Courier Settings." / "Pathao has restricted this account." / "Pathao is limiting requests for this account. Try again later." |
| `async suggestCity(ctx, name)` → `{id, name}\|null` | `null` | default | `matchCity(name, await lookupLocations(ctx,"city"))` (export `matchCity` from `pathaoLocations.js`); any error → `null` |
| capability `invoiceLookup: boolean` | `false` in `DEFAULT_CAPABILITIES` | `true` | `false` |

**Tests:** Steadfast `toPayload` equals `steadfastMapper.toCreateOrderPayload` for the Sprint 2 fixture order; Steadfast `snapshot` deep-equals the old `snapshotFromPayload`; Pathao `toPayload` with no `storeId` in the input uses `ctx.storeId:"130820"` → `payload.store_id === 130820`; Pathao `snapshot(createOrder.request, input)` → `itemType:"parcel"`, `deliverySpeed:"normal"`, `storeId:"130820"`, `codAmount:1250`; Pathao payload without destination has no `recipient_city/zone/area` keys; `suggestCity(ctx," Bonolota")` → the aliased city from `cities.json`; city list fetch throws → `null`; `capabilities().invoiceLookup` false/true; a bare subclass inherits the defaults (`label === name`, `suggestCity` null, `toPayload` 422).

**Commit:** `feat(courier): provider contract for payloads, snapshots, labels, account texts and city suggestions`

## Task 2: Pathao provider reports account stops and order identity

**Files:** `providers/pathao/pathaoProvider.js`, `backend/tests/unit/pathaoProvider.test.js`.

- `book`, `getStatus`, `quoteCharge`: a thrown `COURIER_AUTH_FAILED` → `ctx.onAccountEvent?.({type:"auth_failed"})`; `COURIER_ACCOUNT_RESTRICTED` (thrown, or a failed envelope `isRestricted`) → `{type:"restricted"}`; `COURIER_RATE_LIMITED` with `err.data.retryAt` → `{type:"lockout", until: retryAt}`; then rethrow / return as today. A throwing `onAccountEvent` never changes the result. `bookMany` gets it through `book`.
- `getStatus` adds `consignmentId: idText(d.consignment_id)` and `merchantOrderId: textOrNull(d.merchant_order_id)` (needed by Task 11).
- `book` keeps `deliveryFee` (already returned, `pathaoProvider.js:306`); no change, but a test pins it.

**Tests:** both grants 401 on `book` → `onAccountEvent` called once with `{type:"auth_failed"}` and the call rejects `COURIER_AUTH_FAILED`; 403 envelope → `{type:"restricted"}`, outcome `rejected`; 429 → `{type:"lockout", until}` ISO; `onAccountEvent` throwing → same outcome; `getStatus` on `order-info.json` → `merchantOrderId:"ORD-TEST-0001"`, `consignmentId:"DL0000000001"`; `book` on `create-order.json` → `deliveryFee: 80`.

**Commit:** `feat(courier): Pathao provider reports account stops and returns the merchant order id`

## Task 3: Integration state and batches accept Pathao

**Files:** `backend/src/models/courierIntegrationState.model.js:6`, `backend/src/models/courierBatch.model.js:37`, `backend/src/service/couriers/courierIntegrationState.service.js`, `backend/tests/integration/courierIntegrationState.test.js`, `backend/tests/integration/courierBatch.test.js`.

- Both `provider` enums → `["steadfast","pathao"]`. `CourierBatch` gains `options: {storeId: String, weightKg: Number, itemType: enum parcel|document, deliverySpeed: enum normal|on_demand}` (`_id:false`, default `null`) — the bulk defaults of Task 13.
- `assertCanCall(provider)` and `recordAccountEvent` take their texts from `getProvider(provider).accountMessages()` instead of the hard-coded Steadfast strings (`:40,47,54,76-80`). Codes, statuses and `retryAt` unchanged.

**Tests:** `assertCanCall("pathao")` with `authStatus:"failed"` → 502 `COURIER_AUTH_FAILED` whose message starts "Pathao refused the login"; steadfast messages byte-identical to before; `recordAccountEvent("pathao",{type:"lockout",until})` stores `pausedUntil` and publishes `integrationStatusPayload("pathao", …)`; a `CourierBatch` with `provider:"pathao"` and `options` saves; `provider:"dhl"` rejected.

**Commit:** `feat(courier): integration state and batches for Pathao, account texts from the provider`

## Task 4: Pathao context carries the store-wide booking options

**Files:** `backend/src/integrations/config.js:173-186`, `backend/tests/integration/integrationConfig.test.js`.

- `COURIER_CONTEXT_BUILDERS.pathao(tenantId, s, all)` (builders receive the whole `values` as a third argument): `options` gains `bookingEnabled: process.env.COURIER_PATHAO_ENABLED !== "false"`, and from `all.steadfast ?? {}`: `courierV2: === true`, `defaultNote || null`, `bookableFrom || "confirmed"`, `autoUpdateOrderStatus: === true` (D3). Steadfast shape unchanged.
- `shipment.service.js:446` `bookingSwitchedOff(ctx)` becomes `process.env[\`COURIER_${ctx.provider.toUpperCase()}_ENABLED\`] === "false" || ctx.options.bookingEnabled === false` (string template, not a branch).

**Tests:** pathao ctx options for a store with steadfast `bookableFrom:"packaging"`, `defaultNote:"Fragile"` carry both; no steadfast section → `bookableFrom:"confirmed"`, `defaultNote:null`; `COURIER_PATHAO_ENABLED=false` → `bookingEnabled:false`; steadfast ctx deep-equals the previous shape; `COURIER_STEADFAST_ENABLED=false` still switches Steadfast off and not Pathao.

**Commit:** `feat(courier): Pathao context shares the store's booking options`

## Task 5: Booking input builds Pathao fields from capabilities

**Files:** `backend/src/service/couriers/bookingInput.js`, `backend/tests/unit/bookingInput.test.js` (create if absent).

- `buildBookingInput(order, options, overrides, {attempt, capabilities = {}})`: always `prepaid: order.paymentStatus === "success"`, `district: ship.city || null`. When `capabilities.stores` → `storeId: overrides.storeId ?? null` (null lets the provider fall back to `ctx.storeId`). When `capabilities.weightUnit === "kg"` → `weightKg: overrides.weightKg ?? options.defaultWeightKg ?? 0.5`. When `capabilities.locations` → `destination: overrides.destination ?? null`, `itemType: overrides.itemType ?? options.defaultItemType ?? "parcel"`, `deliverySpeed: overrides.deliverySpeed ?? options.defaultDeliverySpeed ?? "normal"`, `itemQuantity: overrides.itemQuantity ?? totalLotOf(order) ?? 1`. Steadfast capabilities produce exactly today's input plus `prepaid`/`district` (ignored by its mapper).
- `inputFromSnapshot(shipment)` also copies `storeId, destination, weightKg, itemType, deliverySpeed, itemQuantity` when present (absent on Steadfast documents).
- `eligibilityReasons(order, {…, failedShipment})`: `RETRY_EXISTING` only when `failedShipment.provider` equals the new `provider` option (D8); callers pass `provider`.

**Tests:** Pathao caps + defaults `{defaultWeightKg:1.5}` → `weightKg:1.5`, `itemType:"parcel"`, `deliverySpeed:"normal"`, `itemQuantity:` the order's total lot, `destination:null`; overrides win; Steadfast caps → no Pathao keys; paid order → `prepaid:true`; `inputFromSnapshot` of a Pathao shipment round-trips the six fields; failed Steadfast shipment + provider pathao → no `RETRY_EXISTING`.

**Commit:** `feat(courier): booking input carries Pathao store, weight, type, speed, quantity and destination`

## Task 6: Courier choice and booking-staff reads

**Files:** `backend/src/service/couriers/courierChoice.js` (new), `backend/src/controller/shipment.controller.js`, `backend/src/routes/api/shipment.api.js`, `backend/src/validation/shipment.validation.js`, `backend/tests/integration/shipmentCouriers.test.js` (new). Plus route bookkeeping.

- `resolveProvider(requested?) → Promise<string>` per D2 (enabled = settings section `enabled` and `requireConfigured` passes). `connectedCouriers() → Promise<[{provider, label, capabilities, environment: string|null, isDefault: boolean, defaults: {storeId: string|null, weightKg, itemType, deliverySpeed} | null}]>` (defaults only for providers with `capabilities().stores`).
- `GET /shipments/couriers` — `authGuard`, `authorize("courier-delivery","view")`, `requireCourierV2` → `{items}`.
- `GET /shipments/couriers/:provider/stores` — `authorize("courier-delivery","add")`, params Joi `provider: /^[a-z]{2,20}$/`; `capabilities().stores` false → 422 `ACTION_NOT_SUPPORTED`; else `courierStores.listStores(provider, await getCourierContext(provider))` (same cache key as PS4). Booking staff lack `courier-merchant:view`, so PS4 cannot serve the Book modal.

**Tests:** Steadfast only → one item, `isDefault:true`; both enabled → Steadfast default, Pathao `defaults.storeId:"130820"`, `environment:"sandbox"`; Pathao only → Pathao default; `resolveProvider("pathao")` with Pathao disabled → 422 `COURIER_NOT_CONFIGURED`; `resolveProvider()` with none → 422; stores route with only `courier-delivery:add` → 200 and one upstream call across two requests; steadfast stores → 422; no secret or token in any body (`useLogScan`).

**Commit:** `feat(courier): pick the courier per booking and let booking staff read couriers and stores`

## Task 7: ShipmentService books with the chosen provider

**Files:** `backend/src/service/couriers/shipment.service.js`, `backend/tests/integration/pathaoBookOne.test.js` (new), `backend/tests/integration/shipmentBooking.test.js` (must stay green unchanged).

Replace every use of `PROVIDER` (`:29`) on the booking path; `PROVIDER` stays only as the default name:

- `loadContext(providerName = "steadfast")` (`:87-90`).
- `prepareBooking(orderId, overrides, {attempt, ignoreFailed, provider: providerName})`: `buildBookingInput(..., {capabilities: provider.capabilities()})`, `mapped = provider.toPayload(input, ctx)` (drops the `steadfastMapper` import at `:25` for mapping; `computeCodAmount` import stays for preview/listReady). Returns `provider` (instance) as today.
- `providerCtx(ctx, …)`: `onAccountEvent: integrationState.accountEventHandler(ctx.provider)` (`:227`).
- `lockNew` (`:482-521`): `provider: p.provider.name`, `...p.provider.snapshot(p.mapped.payload, p.input)`; event text `Booking sent to ${label}`. When there is no staff COD override and `p.mapped.codOverride` exists → `codOverride: {original, reason: "rounded to integer", by: null}` (PTH-011).
- `MARKS.unknown.text` → `(label) => \`${label} did not answer while booking; checking whether the parcel exists\``; `markState` reads the label from `getProvider(shipment.provider)`.
- `finalizeBooked` (`:281-338`): `"courier.name": shipment.provider` (`:323`), text `Booked with ${label}: consignment ${cid}` (`:311`), `deliveryCharge: result.deliveryFee ?? null` when given, `"sync.nextPollAt"` set only when `capabilities().statusSource === "poll"` (else `null`; Pathao polling arrives in Sprint 4).
- `sendAndSettle` (`:393-422`): `getProvider(shipment.provider)`, ctx from `loadContext(shipment.provider)` when the caller passes none for another provider; `unavailableAfterRefusal(label)`.
- `recordProviderSuccess(name)`, `assertCanBook(ctx)` → `integrationState.assertCanCall(ctx.provider)`, `resendBlocked(ctx)` → `getProviderSuspension(ctx.provider)`, `conflictingShipment(orderId, invoice, providerName)`.
- `bookOne(orderId, {provider: requested, overrides, actor, canOverrideCod, now})`: `name = await resolveProvider(requested)`; `retry` uses `shipment.provider`.

**Tests (nock sandbox, `useLogScan`):** Pathao book → 201 path: one `POST /aladdin/api/v1/orders` whose body equals `create-order.json` `request` (for an order built to match), Shipment `provider:"pathao"`, `status` from `pathaoStatus.mapStatus("Pending")`, `consignmentId:"DL0000000001"`, `deliveryCharge:80`, `storeId:"130820"`, `weightKg:0.5`, `sync.nextPollAt:null`; `Order.courier.name:"pathao"`; event text "Booked with Pathao: consignment DL0000000001"; COD 1249.5 → payload `amount_to_collect:1250`, shipment `codOverride.reason:"rounded to integer"`; weight 12 → 422 `COURIER_VALIDATION_FAILED` with `fields.weightKg` and no HTTP, no Shipment; Pathao 422 envelope → shipment `failed`, 422 with provider fields; token refused → shipment `failed`, `CourierIntegrationState{provider:"pathao", authStatus:"failed"}`, next book refused before HTTP with the Pathao message; `retry` of a failed Pathao shipment re-sends with the stored invoice; Steadfast suites unchanged.

**Commit:** `feat(courier): ShipmentService books with the order's chosen courier (Pathao included)`

## Task 8: Preview, Ready to Ship and the request shape for Pathao

**Files:** `backend/src/service/couriers/shipment.service.js` (`previewBooking`, `listReady`), `backend/src/service/couriers/destinationSuggest.js` (new), `backend/src/validation/shipment.validation.js`, `backend/src/controller/shipment.controller.js`, `backend/tests/integration/pathaoPreview.test.js` (new), `backend/tests/unit/destinationSuggest.test.js` (new).

- Joi: `bookOneSchema`/`previewSchema` gain `provider: joi.string().pattern(/^[a-z]{2,20}$/)`; `overridesSchema` gains `storeId: joi.string().pattern(/^\d{1,12}$/)`, `weightKg: joi.number().min(0).max(100)` (the mapper refuses > 10 with its own message), `itemType: valid("parcel","document")`, `deliverySpeed: valid("normal","on_demand")`, `itemQuantity: joi.number().integer().min(1).max(1000)`, `destination: {cityId: posInt.required(), zoneId: posInt.allow(null), areaId: posInt.allow(null), cityName/zoneName/areaName: string max 100 allow(null), source: valid("staff","history","auto")}`. `readyQuerySchema` gains `provider`.
- `suggestDestination({order, provider, ctx}) → Promise<{cityId, zoneId, areaId, cityName, zoneName, areaName, source} | null>`: (1) history — latest `Shipment{provider: provider.name, status ∉ [failed], "destination.zoneId": number}` whose `recipient.phone` equals the order's phone after `normalizePhone` and whose `recipient.address` equals the order's built address (trimmed, whitespace collapsed, case-folded) → `source:"history"`; (2) `provider.suggestCity(ctx, order.shippingInfo.city)` → city only, `source:"auto"`; (3) `null`. Only for `capabilities().locations`.
- `previewBooking(orderId, overrides, {shipmentId, provider})` adds `provider`, `label`, `capabilities`, and for `capabilities().stores`: `booking: {storeId, weightKg, itemType, deliverySpeed, itemQuantity, destination}` (from the built input; `destination` = overrides', else the suggestion). Retry preview uses the failed shipment's provider.
- `listReady({..., provider})`: ctx/provider from `resolveProvider(provider)`; field check through `provider.toPayload` (`:921-922`).
- Controller: `book`, `preview`, `listReady` pass `req.body.provider` / `req.query.provider`; `UNKNOWN_MESSAGE` becomes `${label} is slow to answer; we are checking the booking` (label from the settled shipment).

**Tests:** preview for Pathao → `booking.weightKg:0.5`, `booking.storeId:"130820"`, `booking.destination.source:"auto"` with Dhaka matched; same customer + same address with an earlier booked Pathao shipment → `source:"history"` with its zone; unknown city → `destination:null`; Steadfast preview unchanged (snapshot of today's body keys); `GET /shipments/ready?provider=pathao` with no store saved → row `INVALID_FIELDS` with `fields.storeId`; Joi: `weightKg:"x"`, `itemType:"box"`, `destination:{zoneId:5}` → 400; `provider:"DHL!"` → 400.

**Commit:** `feat(courier): Pathao booking preview with defaults and destination suggestion`

## Task 9: Unknown booking waits for the webhook instead of reconciling

**Files:** `backend/src/service/couriers/shipment.service.js`, `backend/src/queues/courier.queue.js`, `backend/src/workers/courier.worker.js`, `backend/src/service/couriers/bulkBooking.service.js:268,344,360`, `backend/tests/integration/pathaoUnknownBooking.test.js` (new), `backend/tests/unit/courierQueue.test.js` (extend or create).

- `AWAIT_WEBHOOK_MS = 30 * 60000` (exported). `markUnknown` on a provider with `invoiceLookup:false` also sets `awaitingWebhookUntil: now + AWAIT_WEBHOOK_MS` in the same conditional update.
- `followUpUnknown(shipment) → Promise<void>` (never throws): `invoiceLookup` → today's `scheduleSafely`; otherwise `scheduleAwaitWebhook(shipment, {delayMs: max(0, awaitingWebhookUntil - now)})`. Replace the call sites `:625`, `:834` and the bulk `toReconcile` loop.
- Queue: `scheduleAwaitWebhook(shipment, {delayMs, now})` → job `"await-webhook"`, data `{shipmentId}`, id `await-webhook-<id>-<dueMinute>`, best effort (false on failure, fixed warning).
- `expireAwaitWebhook(shipmentId, {now}) → {result: "skipped"|"unconfirmed"}`: only when the shipment is still `unknown_booking` and `awaitingWebhookUntil <= now`; sets `reconcile.lastResult:"unconfirmed"`, writes event `type:"error"`, dedupeKey `booking:unconfirmed:<awaitingWebhookUntil ms>`, text `${label} did not confirm this booking. Search the ${label} portal for merchant order id ${invoice}.`, then `notify`. Worker `processAwaitWebhookJob` + branch in `processCourierJob` (`:197-207`).

**Tests:** create_order times out (`nock …replyWithError({code:"ETIMEDOUT"})`) → 202, Shipment `unknown_booking`, `awaitingWebhookUntil` = now + 30 min (fake `now`), exactly one `create_order` intercepted, one `await-webhook-…` job delayed 30 min, **no** `reconcile-…` job; 500 reply → same; Steadfast unknown still schedules `reconcile` only; `expireAwaitWebhook` before the deadline → `skipped`; after → event written once (second run no new event), socket `courier:shipment:updated` published; a shipment booked meanwhile → `skipped`; worker routes `"await-webhook"`.

**Commit:** `feat(courier): an uncertain Pathao booking waits 30 minutes for its webhook, never a reconcile`

## Task 10: Nothing re-sends a Pathao booking behind staff's back

**Files:** `backend/src/service/couriers/shipment.service.js` (`reconcile`), `backend/src/jobs/courierReconcileSweep.job.js:58-71`, `backend/src/controller/shipment.controller.js` (`check`), `backend/src/service/couriers/shipmentQuery.service.js:87,118`, `backend/src/service/couriers/shipmentDto.js:36-45`, `backend/tests/integration/pathaoNoResend.test.js` (new), `backend/tests/integration/shipmentList.test.js`.

- `reconcile(id)`: when `getProvider(shipment.provider).capabilities().invoiceLookup` is false → `parkUnconfirmed(shipment, {now})`: a `booking` shipment whose lease is free/expired becomes `unknown_booking` through `markUnknown` (which stamps `awaitingWebhookUntil`), then `followUpUnknown`; returns `{result:"awaiting"}` with no provider call. `"awaiting"` joins `TERMINAL` in `courier.worker.js:65`.
- Sweeper query adds `awaitingWebhookUntil: null` (Pathao shipments already parked are never swept; a crashed `booking` one still is, and gets parked).
- `check`: a shipment whose provider lacks `invoiceLookup` → 422 `ACTION_NOT_SUPPORTED` "Use Resolve for this booking." before taking the slot.
- Attention arm `unknown` (`:87`, `:118`): also `$or: [{awaitingWebhookUntil: null}, {awaitingWebhookUntil: {$lte: now}}]`.
- DTO actions gain `canCheck: SETTLEABLE.includes(status) && caps.invoiceLookup && can("courier-delivery","edit")` and `canResolve: status === "unknown_booking" && !caps.invoiceLookup && can("courier-delivery","add")`; `canRefresh` also requires `caps.statusSource === "poll"` (Pathao refresh is Sprint 4).

**Tests:** Pathao `booking` shipment with an expired lease → `reconcile` → `unknown_booking`, `awaitingWebhookUntil` set, nock records zero requests; sweeper run picks it once, then never again; Steadfast reconcile suites unchanged; `POST /shipments/:id/check` on Pathao → 422; Needs attention: Pathao unknown at 20 min absent, at 31 min reason `unknown` with `actions.canResolve:true`, `canCheck:false`; Steadfast unknown keeps `canCheck:true`, `canResolve:false`.

**Commit:** `fix(courier): reconcile, sweeper and Check again never re-send an uncertain Pathao booking`

## Task 11: Resolve an unconfirmed booking (PH2, PFR-SH6)

**Files:** `backend/src/service/couriers/shipment.service.js` (`resolveUnknown`), `backend/src/controller/shipment.controller.js`, `backend/src/routes/api/shipment.api.js`, `backend/src/validation/shipment.validation.js`, `backend/tests/integration/pathaoResolve.test.js` (new). Plus route bookkeeping.

- `POST /shipments/:id/resolve` — `authorize("courier-delivery","add")`, `validate(idParamSchema,"params")`, `validate(resolveSchema)`, `requireCourierV2`. `resolveSchema = joi.object({found: joi.boolean().required(), consignmentId: joi.string().trim().pattern(/^[\w-]{4,40}$/).when("found",{is:true, then: required(), otherwise: forbidden()})})`.
- `resolveUnknown(id, {found, consignmentId, actor, now})`: not `unknown_booking` → 409 `SHIPMENT_NOT_UNKNOWN`; provider with `invoiceLookup` → 422 `ACTION_NOT_SUPPORTED`.
  - `found:true`: `assertCanCall`; `provider.getStatus(ctx, {consignmentId})`; 404 → 422 `RESOLVE_MISMATCH` "Pathao does not know this consignment."; `merchantOrderId !== shipment.invoice` → 422 `RESOLVE_MISMATCH` "That consignment belongs to merchant order id X, not Y."; another shipment holds the consignment → 409 `CONSIGNMENT_TAKEN`; else `finalizeBooked(shipment, {outcome:"booked", consignmentId, trackingCode: consignmentId, providerStatus}, {actor, source:"dashboard"})`, event "Found in Pathao by staff". `200` booked.
  - `found:false`: `awaitingWebhookUntil > now` → 409 `RESOLVE_TOO_EARLY` with `data.retryAt` (D6); `assertCanBook`; flip `unknown_booking → booking` conditionally (guard `status:"unknown_booking"` + free lease; loser → 409 `SHIPMENT_NOT_UNKNOWN`), clear `awaitingWebhookUntil`, take a single lease, event "Not in Pathao — booking again (staff)"; `sendAndSettle(shipment, inputFromSnapshot(shipment), ctx)`; release lease; unknown → `followUpUnknown`. Answer like H13 (D5).
  - Both: a batch shipment → `bulkBooking.recordReconciled(shipment)`; audit `UPDATE shipment` with `{resolved: found, consignmentId}`.

**Tests (nock):** found with matching `order-info.json` (invoice `ORD-TEST-0001`) → 200, `booked`, `consignmentId`, `Order.courier` set; mismatching `merchant_order_id` → 422 `RESOLVE_MISMATCH`, shipment unchanged; 404 info → 422; consignment on another shipment → 409; not unknown → 409; found:false at 10 min → 409 `RESOLVE_TOO_EARLY` + `retryAt`, zero requests; at 31 min → one `create_order` with `merchant_order_id` = the stored invoice, 201; two concurrent found:false → one request, one 409; found:false then timeout again → 202 and a new 30-min window; batch item moves out of `checking`; `courier-delivery:view` only → 403; Steadfast shipment → 422.

**Commit:** `feat(courier): staff resolve an unconfirmed Pathao booking (found it / book again)`

## Task 12: Charge quote with a tenant cache (PH1, PFR-SH2)

**Files:** `backend/src/service/couriers/courierQuote.service.js` (new), `backend/src/controller/shipment.controller.js`, `backend/src/routes/api/shipment.api.js`, `backend/src/validation/shipment.validation.js`, `backend/tests/integration/pathaoQuote.test.js` (new). Plus route bookkeeping.

- `POST /shipments/quote` (before `/:id`) — `authorize("courier-delivery","add")`, `validate(quoteSchema)`, `requireCourierV2`. `quoteSchema`: `provider` required pattern, `storeId` digit string optional, `itemType`, `deliverySpeed`, `weightKg: number 0–10`, `cityId`, `zoneId` positive integers (required by the provider, not Joi, so the 422 comes from it), `codAmount: number 0–1000000` default 0.
- `quote(providerName, body) → {finalPrice, price, discount, promoDiscount, additionalCharge, codPercentage, codEnabled, planId, codFeeEstimate, cachedAt}`: `chargeQuote` false → 422 `ACTION_NOT_SUPPORTED`; `assertCanCall`; cache key `courier:<provider>:quote:<inputHash>` via `cache.util` (→ `t:<tenantId>:courier:pathao:quote:<hash>`), TTL 3600 s; `inputHash = sha256(JSON.stringify([provider.accountKey(ctx), storeId ?? ctx.storeId, itemType, deliverySpeed, round2(weightKg), cityId, zoneId])).slice(0, 32)` — `codAmount` never in the hash; `codFeeEstimate = round2(codAmount × codPercentage)` computed after the cache. Cache faults fall back to a direct call with one fixed warning `[Courier:quote] cache unavailable`.

**Tests:** quote → 200 `finalPrice:80`, `codFeeEstimate:12.5` for `codAmount:1250`; second identical call (different `codAmount`) → no upstream request, `codFeeEstimate` recomputed; key `t:<tenant>:courier:pathao:quote:<32 hex>` TTL ≤ 3600; different zone → new call; missing zone → 422 `COURIER_VALIDATION_FAILED` with `fields["destination.zoneId"]`, no request; steadfast → 422; paused account → 503 `COURIER_RATE_LIMITED`; Pathao 500 ×3 → 502 `COURIER_UNAVAILABLE`; tenants A and B same input → two upstream calls.

**Commit:** `feat(courier): Pathao charge quote, cached per store for an hour`

## Task 13: Bulk books Pathao one by one (PFR-SH7)

**Files:** `backend/src/service/couriers/bulkBooking.service.js`, `backend/src/validation/shipment.validation.js:59`, `backend/src/controller/shipment.controller.js` (`startBulk`, `toBatchDto`), `backend/tests/integration/pathaoBulk.test.js` (new), `backend/tests/integration/shipmentBulk.test.js` (unchanged, green).

- `bulkSchema` gains `provider` and `options: {storeId, weightKg (0.5–10), itemType, deliverySpeed}` (same rules as Task 8's overrides). `startBulk(orderIds, {provider, options, actor, now})`: `resolveProvider`; batch `provider: name`, `options`; `precheck` builds with the provider's capabilities and `provider.toPayload` (`:503-504`, drops the steadfast mapper import `:13`). Chunk size for `capabilities().bulk === "queued"`: `COURIER_QUEUED_CHUNK_SIZE || 50`.
- `processBulkChunk`: ctx/provider from `loadContext(batch.provider)`. For `bulk:"queued"` → `processQueuedChunk(items, …)`: a pool of `QUEUED_CONCURRENCY = 2` workers; each takes the next pending item and does `lockItem` (with `batch.options` as overrides and `leaseKind:"single"`) → claim `pending→sending` → `sendAndSettle`-equivalent single `provider.book(providerCtx(ctx, shipment._id), input)` → `settleResult` → `settledItem` → release lease → unknown `followUpUnknown`. An account-level code (`COURIER_AUTH_FAILED`, `COURIER_ACCOUNT_RESTRICTED`, `COURIER_RATE_LIMITED`, `COURIER_NOT_CONFIGURED`) stops the pool: items not yet locked fail with that code and no HTTP. `bulk:"sync"` keeps `sendAndSettleChunk` unchanged.
- `rateAlert` uses `batch.provider` (already does). `toBatchDto` adds `provider`.

**Tests (nock, limiter override):** 10 orders, replies booked ×6, 422 ×2, timeout ×2 → counts `{booked:6, failed:2, checking:2, pending:0}`, batch `completed_with_errors`, `checking` items have `unknown_booking` shipments with `awaitingWebhookUntil`, exactly 10 `create_order` requests; injected limiter spy → `acquire` once per item; a slow nock (`delay(50)`) never sees more than 2 in flight (counter in the interceptor); auth refused after 3 items → remaining 7 `failed` `COURIER_AUTH_FAILED`, 3 requests total; chunk job re-run after completion → zero new requests; `options.weightKg:2` reaches every payload as `item_weight:2`; `retryFailed` re-queues only failed items on their own invoices; batch DTO `provider:"pathao"`.

**Commit:** `feat(courier): Pathao bulk books one by one, two at a time, under the rate limiter`

## Task 14: Steadfast-pinned modules leave Pathao shipments alone

**Files:** `backend/src/service/couriers/shipmentSync.service.js`, `backend/src/jobs/courierPollScheduler.job.js`, `backend/src/service/couriers/courierReturn.service.js`, `backend/tests/integration/pathaoPinnedGuards.test.js` (new).

- `refreshShipment` (`:279`), `syncShipment` (`:340`), `refreshTracking`, `requestCancel`, `recall` (`courierReturn.service.js:62,116`): a shipment whose `provider !== PROVIDER` → 422 `ACTION_NOT_SUPPORTED` (`syncShipment`/`refreshTracking` from jobs → `{result:"skipped"}`), before any courier call.
- `dueShipments` / `activeDueQuery` in the poll scheduler and the list queries in `courierReturn.service.js` add `provider: PROVIDER`.

**Tests:** a booked Pathao shipment with `sync.nextPollAt` in the past is not enqueued by `runPollScheduler`; `POST /shipments/:id/refresh` → 422 with zero Steadfast/Pathao requests; `cancel-request` and `return-request` → 422; a `sync` job for it → `skipped`; Steadfast suites `shipmentSync`, `courierPollScheduler`, `shipmentCancelRecall` green.

**Commit:** `fix(courier): Steadfast sync, poll and returns never act on a Pathao shipment`

## Task 15: Legacy Pathao routes proxy to the new handlers

**Files:** `backend/src/middleware/courierLegacyProxy.middleware.js`, `backend/src/routes/api/courier.api.js:15-44`, `backend/src/validation/shipment.validation.js`, `backend/tests/integration/pathaoLegacyProxy.test.js` (new), `backend/tests/integration/courier.test.js`.

- Every route at `courier.api.js:15-44` gets `deprecated(<successor>)` first (`Deprecation: true` + `Link`): `pathao-create-order` → `/shipments`, `pathao-bulk-create-orders` → `/shipments/bulk`, `order-shortinfo/:id` → `/shipments/:id`, `cities` → `/courier-locations/pathao/cities`, `zone/:cityId` → `/courier-locations/pathao/cities/:cityId/zones`, `areas/:zoneId` → `/courier-locations/pathao/zones/:zoneId/areas`. No `retireGate` (Sprint 5).
- `proxyPathaoCreate` / `proxyPathaoBulk` (courierV2 store and `COURIER_LEGACY_PROXY !== "false"`, as `proxyActive`): create → `shipmentController.book` with `{orderId, provider:"pathao", overrides:{}}`; bulk → sequential `bookOne(…, {provider:"pathao"})` capped at 100 (`legacyBulkSchema`), rows as `proxySteadfastBulk`. Otherwise fall through to the legacy handler.
- `proxyPathaoLocations(level)`: always active unless `COURIER_LEGACY_PROXY === "false"`; calls the `courierLocations.controller` lookup and answers the legacy body shape `{data: {data: [...]}}` with `city_id/city_name`, `zone_id/zone_name`, `area_id/area_name/home_delivery_available/pickup_available` mapped back from `items`.
- `proxyPathaoShortInfo`: courierV2 store → `Shipment{provider:"pathao", consignmentId: :id}` (404 if none) → `provider.getStatus` → `{consignment_id, merchant_order_id, order_status, order_status_slug, updated_at}`.

**Tests:** each of the six routes carries `Deprecation: true` even on 401; v2 store `pathao-create-order` → Shipment created, `PathaoCourier.prototype.createOrder` never called (spy); non-v2 store → legacy handler; `COURIER_LEGACY_PROXY=false` → legacy for all six; `/courier/cities` returns the legacy shape from cache (second call no upstream); short-info for an unknown consignment → 404; existing `courier.test.js` Pathao lookup cases green (adjust only expected headers).

**Commit:** `feat(courier): legacy Pathao routes proxy to the new booking and location handlers`

## Task 16: Zero duplicate parcels under uncertain outcomes

**Files:** `backend/tests/integration/pathaoNoDuplicates.test.js` (new).

One shared counter: a nock interceptor on `POST /aladdin/api/v1/orders` records `merchant_order_id` per request; every case ends with `max(count per merchant_order_id) <= 1` (and `== 1` for orders that were sent).

**Cases:** (a) write timeout → 202; then run `reconcile`, the sweeper, `expireAwaitWebhook`, and `POST /check` → count stays 1. (b) 500 reply → same. (c) connection reset after the request body (`replyWithError({code:"ECONNRESET"})`) → same. (d) process "crash" between `lockNew` and `provider.book` (stub `provider.book` to throw a non-coded error once) → shipment `unknown_booking`, count 0, sweeper + reconcile still 0. (e) concurrent `POST /shipments` ×2 for one order → one request, one 409 `SHIPMENT_EXISTS`. (f) bulk of 20 with 5 timeouts, chunk job processed twice (`processBulkChunk` called again after completion) → 20 requests total. (g) BullMQ re-delivery of a `sync` and a `reconcile` job for a Pathao shipment → 0 new requests. (h) "Book again" pressed in two tabs after the deadline → 2 requests total for that invoice (original + one re-send). (i) `retry` of a Pathao `unknown_booking` → refused (`NOT_FAILED`), 0 requests.

**Commit:** `test(courier): an uncertain Pathao booking is never sent twice`

## Task 17: Bulk of 200 finishes with correct counts

**Files:** `backend/tests/integration/pathaoBulk200.test.js` (new).

- 200 Confirmed orders (`helpers/bulk.js` `makeOrders`), Pathao configured (sandbox, store 130820), limiter override, real worker (`startCourierWorker`) as `shipmentBulk.test.js` does.
- Replies chosen by `merchant_order_id` index: `i % 20 === 0` → 422 (10 items), `i % 25 === 1` → timeout (8 items), else booked with consignment `DL<i>`.
- `POST /shipments/bulk {provider:"pathao", orderIds, options:{weightKg:1}}` → 202; wait for the batch to finish (`eventually`, ≤ 60 s).

**Assertions:** batch `completed_with_errors`, `counts {booked:182, failed:10, checking:8, skipped:0, pending:0}`, `total:200`; 200 `create_order` requests, each `merchant_order_id` exactly once; 182 shipments `booked` with distinct consignment ids; 8 `unknown_booking` with `awaitingWebhookUntil`; `courier:batch:progress` published with final counts; no secret in logs (`useLogScan`).

**Commit:** `test(courier): a Pathao bulk of 200 ends with the right counts`

## Task 18: New routes stay inside their store

**Files:** `backend/tests/security/pathaoBookingSecurity.test.js` (new).

**Tests (`useLogScan`, nock):** for `POST /shipments` (pathao), `/shipments/quote`, `/shipments/:id/resolve`, `/shipments/couriers`, `/shipments/couriers/pathao/stores`, `/shipments/bulk` (pathao): no body or header contains a `TEST_CREDS` value or a token fixture value; tenant B cannot resolve tenant A's shipment (404) and never reads A's quote cache key; an audit row for resolve holds ids only; tenant A's token with B's `x-tenant` header → refused like the other courier routes; full phone never in logs.

**Commit:** `test(courier): Pathao booking routes leak no secret and stay inside their store`

## Task 19: Dashboard API, keys and types for Pathao booking

**Files:** `dashbaord/src/components/courier/api.ts`, `queryKeys.ts`, `types.ts`, `dashbaord/src/components/courier/courierBookingApi.test.ts` (new).

- `courierApi.couriers()` → `GET /shipments/couriers`; `courierStores(provider)` → `GET /shipments/couriers/:provider/stores`; `locations(provider, level: "city"|"zone"|"area", parentId?)` → the three `/courier-locations/:provider/...` routes, returning `items`; `quote(input: QuoteInput)` → `POST /shipments/quote`; `resolve(id, body: {found:true; consignmentId:string} | {found:false})` → `toBookResult`. `book(orderId, overrides, provider?)`, `preview(orderId, overrides?, shipmentId?, provider?)`, `bulk(orderIds, provider?, options?)`, `ready(q)` with `q.provider` — `provider` sent only when given.
- Keys: `ck.couriers()`, `ck.courierStores(provider)`, `ck.locations(provider, level, parentId ?? null)`, `ck.quote(input)` — all under `["courier"]` (frontend-design's `["courier-loc",…]` would escape the one-prefix rule).
- Types: `ChargeQuote` replaced by the backend shape `{finalPrice:number|null; price:number|null; discount:number|null; promoDiscount:number|null; additionalCharge:number|null; codPercentage:number|null; codEnabled:boolean; planId:number|null; codFeeEstimate:number|null; cachedAt:string}`; `CourierCapabilities` gains `invoiceLookup: boolean`; `ConnectedCourier`; `PathaoBookingDefaults = {storeId:string|null; weightKg:number; itemType:"parcel"|"document"; deliverySpeed:"normal"|"on_demand"; itemQuantity:number; destination: PathaoDestination | null}`; `PathaoDestination` gains nullable `zoneId` and names + `source`; `BookOverrides` gains `storeId, weightKg, itemType, deliverySpeed, itemQuantity, destination`; `BookingPreview` gains `provider, label, capabilities, booking?`; `ShipmentActions` gains `canCheck, canResolve`; `BatchView.provider`; `ReadyQuery.provider`; `BulkOptions`.

**Tests:** each call hits the right URL/verb/body and unwraps `data`; `book` without provider sends no `provider` key; `npx tsc -b` clean.

**Commit:** `feat(dashboard): courier booking API for couriers, stores, locations, quote and resolve`

## Task 20: `useCouriers` and `CourierPicker`

**Files:** `dashbaord/src/components/courier/hooks/useCouriers.ts` (new), `dashbaord/src/components/courier/booking/CourierPicker.tsx` (new), `dashbaord/src/components/courier/booking/CourierPicker.test.tsx` (new).

- `useCouriers()` → `{couriers, defaultProvider, isLoading, error}` from `ck.couriers()`, `staleTime` 5 min. Last choice remembered in `localStorage` key `courier:lastProvider` (try/catch, ignored when that courier is no longer connected).
- `CourierPicker {value: string; onChange(p: string): void; couriers: ConnectedCourier[]; disabled?: boolean}`: a radio group (`fieldset`/`legend` "Courier") showing each `label`, plus a "SANDBOX" text badge when `environment === "sandbox"`; renders nothing when one courier. Use the unslop skill, keep it accessible.

**Tests:** two couriers → two radios, default checked; choosing Pathao calls `onChange("pathao")` and stores it; one courier → renders nothing; stored choice for a disconnected courier → falls back to the default; sandbox badge text present.

**Commit:** `feat(dashboard): choose the courier for a booking`

## Task 21: `LocationPicker`

**Files:** `dashbaord/src/components/courier/pathao/LocationPicker.tsx` (new), `LocationPicker.test.tsx` (new).

Props `{provider: string; value: PathaoDestination | null; onChange(v: PathaoDestination | null): void; suggestedCityName?: string | null; disabled?: boolean}`. Three native `<select>`s with labels "City", "Zone", "Area (optional)"; zone list from `ck.locations(provider,"zone",cityId)` loads when a city is chosen, areas when a zone is; `staleTime` 24 h. Changing the city clears zone and area; changing the zone clears area. Areas with `homeDelivery === false` disabled with " (no home delivery)". Each choice emits names and `source:"staff"`; a prefilled value keeps its `source` until the user changes it, shown as hint "Matched from “<suggestedCityName>”" (`auto`) or "From this customer's last parcel" (`history`). Loading → `aria-busy`; load error → "Could not load Pathao locations." + Try again. Use the unslop skill, keep it accessible.

**Tests:** choosing city 1 loads zones for 1 and emits `{cityId:1, zoneId:null, areaId:null, cityName:"Dhaka", source:"staff"}`; city change clears zone/area; area without home delivery disabled; `auto` hint text; error state + retry refetches.

**Commit:** `feat(dashboard): Pathao city, zone and area picker`

## Task 22: `WeightInput` and the Pathao booking form rules

**Files:** `dashbaord/src/components/courier/pathao/WeightInput.tsx` (new), `dashbaord/src/components/courier/pathao/pathaoBookingForm.ts` (new), `WeightInput.test.tsx` (new), `pathaoBookingForm.test.ts` (new).

- `WeightInput {id: string; value: string; onChange(v: string): void; min?: number (0.5); max?: number (10); unit?: "kg"; error?: string | null}`: `inputMode="decimal"`, suffix "kg", hint "0.5–10 kg", error bound with `aria-describedby`.
- `pathaoBookingForm.ts`: `type PathaoForm = {storeId: string; weightKg: string; itemType: "parcel"|"document"; deliverySpeed: "normal"|"on_demand"; itemQuantity: string; destination: PathaoDestination | null}`; `initialPathaoForm(b: PathaoBookingDefaults): PathaoForm`; `pathaoErrors(f): FieldErrors` with exact messages: `storeId` "Choose a pickup store"; `weightKg` "Enter a weight in kg" (not a number) / "Pathao takes up to 10 kg per parcel" (> 10) / "Use at most 2 decimals"; `itemQuantity` "Enter a whole number of at least 1"; `destination.zoneId` none (optional). `pathaoOverrides(f, initial): BookOverrides` (only changed keys; weight < 0.5 sent as typed — the server raises it); `codRoundingNote(cod: number): string | null` → `Rounded from ৳1,249.50` when not an integer.

**Tests:** each message at its edge (10, 10.01, 0.4 no error, 1.234, "", "2.5"); unchanged form → `{}`; changed weight → `{weightKg: 2}`; destination change → sent with `source:"staff"`; rounding note for 1249.5 and null for 1250.

**Commit:** `feat(dashboard): Pathao weight input and booking form rules`

## Task 23: `ChargeQuote`

**Files:** `dashbaord/src/components/courier/pathao/ChargeQuote.tsx` (new), `ChargeQuote.test.tsx` (new).

Props `{input: QuoteInput | null}` (null when city or zone is missing). Debounced 500 ms, query `ck.quote(input)`, `staleTime` 10 min, `retry: false`. Output in an `aria-live="polite"` region: no input → "Quote shows after you pick a zone. Pathao can also match the zone from the address."; loading → "Getting the delivery charge…"; ok → `Delivery charge ৳70 · COD fee ~৳12.50 (1%)` (`takaRounded`; COD part only when `codAmount > 0` and `codEnabled`); error → "Quote unavailable" (never blocks booking). Use the unslop skill, keep it accessible.

**Tests (fake timers):** no request before 500 ms, one after; typing twice within 500 ms → one request; ok text exact; COD 0 → no COD part; error → "Quote unavailable"; null input → hint text, no request.

**Commit:** `feat(dashboard): debounced Pathao charge quote`

## Task 24: Book modal Pathao section (PFR-SH1–SH5)

**Files:** `dashbaord/src/components/courier/booking/BookOrderModal.tsx`, `dashbaord/src/components/courier/pathao/PathaoBookingFields.tsx` (new), `dashbaord/src/components/courier/booking/BookOrderModal.test.tsx`, `dashbaord/src/components/courier/shipmentMeta.ts`.

- Props gain `provider?: string`. The modal reads `useCouriers()`; `CourierPicker` above the form when > 1 courier; changing the courier refetches the preview with `provider` (key `[...ck.preview(orderId), provider]`). Title "Book with <label> — <invoice>".
- When `preview.capabilities.locations`: render `PathaoBookingFields {preview, form, onChange, messageFor, disabled}` — `StorePicker` fed by `courierApi.courierStores(provider)` (add optional `queryKey`/`queryFn` props to `StorePicker`, default unchanged), `LocationPicker` (prefilled from `preview.booking.destination`, `suggestedCityName` = order city), `WeightInput`, quantity, item type radios (Parcel / Document), speed radios (Normal (48 h) / On demand (12 h)), COD with `codRoundingNote`, `ChargeQuote` with `{provider, storeId, itemType, deliverySpeed, weightKg, cityId, zoneId, codAmount}`. The Home delivery / Hub pick-up radios render only when `!capabilities.locations` (Steadfast, as today). Server field keys `storeId`, `weightKg`, `itemQuantity`, `destination.cityId`, `destination.zoneId` show under their control (extend `INPUT_KEYS`).
- Submit merges `overridesFrom` + `pathaoOverrides`; client errors block submit.
- 202 → amber notice "Checking with <label>" (`unknownBookingLabel(provider)`), toast `${label} is slow to answer; …`, Book button stays disabled for that order (PFR-SH5). Replace the Steadfast literals `SLOW_TEXT`, "Booked with Steadfast" copy and `problemFor` suspension text with `providerName(provider)`.
- `ReadyToShipTable` passes the chosen provider into `courierApi.ready` and the modal.

**Tests:** Pathao preview renders store, city/zone/area, weight 0.5, Parcel/Normal checked, quantity; Steadfast preview unchanged (existing tests green); picking a zone shows the quote; weight 12 → error under weight, no request; submit sends `provider:"pathao"` and only changed overrides; 422 `fields.weightKg` shows under weight; 202 → "Checking with Pathao", button disabled; COD 1249.5 → "Rounded from ৳1,249.50"; switching courier refetches the preview.

**Commit:** `feat(dashboard): Book modal books with Pathao (store, location, weight, quote)`

## Task 25: `ResolveBookingDialog` and Needs attention (PFR-SH6)

**Files:** `dashbaord/src/components/courier/booking/ResolveBookingDialog.tsx` (new), `ResolveBookingDialog.test.tsx` (new), `dashbaord/src/components/tables/CourierTable/NeedsAttentionTable.tsx`, `dashbaord/src/components/courier/ShipmentDetailModal.tsx`.

- `ResolveBookingDialog {shipment: Shipment; onClose(): void; onResolved(s: Shipment): void}` per wireframe §3: title "<label> did not confirm <invoice>"; "We sent this order to <label> at HH:MM but got no answer."; merchant order id with Copy (`useCopyCode`); radios "I found it — consignment id" (input, pattern `^[\w-]{4,40}$`) and "It is not in <label> — book it again"; Confirm. Errors: `RESOLVE_MISMATCH` → server message under the id field; `RESOLVE_TOO_EARLY` → "You can book again at HH:MM. <label> may still confirm it."; `CONSIGNMENT_TAKEN` → "Another shipment already has this consignment id."; 202 → "Checking with <label>" and close. Invalidates `ck.shipment(id)`, `ck.attentionAll()`, `ck.countsAll()`, `ck.byOrder(orderId)`.
- Needs attention: reason `unknown` row label becomes `unknownBookingLabel(item.provider)`; shows "Resolve" (opens the dialog) when `actions.canResolve`, "Check again" only when `actions.canCheck`. Shipment detail shows the same "Resolve" button.

**Tests:** found + id → `resolve(id,{found:true, consignmentId:"DL121224VS8TTJ"})`, success closes and invalidates; empty id → field error, no request; mismatch message shown; too early text with time; not-found branch sends `{found:false}`; Needs attention Pathao row has Resolve, no Check again; Steadfast row unchanged.

**Commit:** `feat(dashboard): resolve an unconfirmed Pathao booking from Needs attention`

## Task 26: Bulk defaults for Pathao

**Files:** `dashbaord/src/components/courier/bulk/BulkConfirmModal.tsx`, `BulkConfirmModal.test.tsx` (new or extend), `dashbaord/src/components/tables/CourierTable/ReadyToShipTable.tsx`, `dashbaord/src/components/courier/bulk/BulkProgressModal.tsx`.

- `BulkConfirmModal` props gain `courier: ConnectedCourier` and `onStart(options?: BulkOptions)`. Title "Book N orders with <label>". For a courier with `capabilities.stores`: store (booking `StorePicker`), weight (`WeightInput`), item type, speed, prefilled from `courier.defaults`; note "Orders without a zone use Pathao's address matching." and "One by one at about 60 a minute: 200 orders take about 4 minutes." (`Math.ceil(n/60)` minutes). Invalid weight disables Start.
- `ReadyToShipTable`: the selected courier (same `CourierPicker` above the list, value shared with the Book modal) goes into `courierApi.ready`, `courierApi.bulk(ids, provider, options)`; `MAX_BULK` = `courier.capabilities.bulkMax`.
- `BulkProgressModal`: the "checking" count reads "Checking with <label>" from `batch.provider`.

**Tests:** Pathao confirm shows defaults and the two notes; Start sends `{provider:"pathao", options:{storeId:"130820", weightKg:0.5, itemType:"parcel", deliverySpeed:"normal"}}`; weight 11 disables Start; Steadfast confirm unchanged; progress label for a Pathao batch.

**Commit:** `feat(dashboard): bulk booking with Pathao defaults`

## Task 27: Sprint gate

- `npx jest tests/unit/pathao* tests/unit/courier* tests/unit/steadfast* tests/unit/bookingInput.test.js tests/unit/destinationSuggest.test.js --forceExit` green 3 runs in a row.
- `npx jest tests/integration/pathao* tests/integration/shipment* tests/integration/courier* tests/integration/integrationConfig.test.js tests/security tests/contract --forceExit` green.
- `pathaoNoDuplicates.test.js` and `pathaoBulk200.test.js` green 3 runs in a row.
- Full backend suite `npx jest --coverage --forceExit`: failing suites ⊆ the known list; coverage thresholds unchanged (pure Pathao modules ≥ 95 % lines, PNFR-7).
- `git grep -n "steadfastMapper" backend/src/service/couriers/shipment.service.js backend/src/service/couriers/bulkBooking.service.js` → only `computeCodAmount`.
- `git grep -n '"pathao"' backend/src/service/couriers/shipment.service.js backend/src/service/couriers/bulkBooking.service.js backend/src/service/couriers/shipmentQuery.service.js` → empty.
- `useLogScan` in every new Pathao test file; `docs/openapi.yaml` test green; route matrix lists `/shipments/couriers`, `/shipments/couriers/:provider/stores`, `/shipments/quote`, `/shipments/:id/resolve`.
- Dashboard: `npx tsc -b` clean; `npx vitest run src/components/courier src/components/tables/CourierTable src/pages/Courier` green.
- Acceptance: PFR-SH1 (Tasks 5, 8, 21–24), SH2 (12, 23), SH3 (1, 22, 24), SH4 (7), SH5 (9, 24), SH6 (9–11, 25), SH7 (13, 17, 26); zero duplicates (16); bulk 200 (17). Report pre-existing failures separately.

---

## Owner / manual (not tasks)

- **Sandbox booking of 10 parcels by hand** (Pathao shared sandbox credentials from CI env vars, never in git; courierV2 on): book 4 good parcels (with zone, without zone, with area, prepaid COD 0) and one parcel per validation error — recipient name 2 chars, phone `0171234567`, address 9 chars after trim with no city, weight 11 kg, quantity 0, note > 255 chars. Expected: the 4 good ones booked with a consignment id and delivery fee; each bad one refused with its field message and **no** parcel in the Pathao sandbox portal. Then one bulk of 5 from Ready to Ship.
- **Timeout simulation → resolve:** on a staging API set `COURIER_HTTP_WRITE_TIMEOUT_MS=1` (or block the sandbox host at the proxy) and book once → "Checking with Pathao". Look up the merchant order id in the sandbox portal. If the parcel exists: after 30 min (or with a lowered `AWAIT_WEBHOOK_MS` on staging) the row is in Needs attention → Resolve → "I found it" with the portal's consignment id → booked. If it does not exist: "Not in Pathao — book again" → exactly one parcel in the portal.
- **Deploy:** no migration this sprint. Workers must be redeployed with the API (new `await-webhook` job).

## Carry to Sprint 4

- Webhook `order.created` matches `unknown_booking`/`booking` Pathao shipments by `merchant_order_id` + `store_id` (index from 027) and finalizes them through `finalizeBooked`, clearing `awaitingWebhookUntil`; the 30-min job of Task 9 stays as the fallback.
- Pathao status refresh (H12) and safety-net polling with `nextPollDelay`: lift Task 14's guards for providers with `statusSource:"webhook"`, set `sync.nextPollAt` in `finalizeBooked` from `nextPollDelay`, and re-enable `canRefresh`.
- Pathao client does not feed `CourierApiLog` (`onCall`) nor `recordSuccess`; add both so the integration logs and NO_SUCCESS_2H work for Pathao.
- Cancel request (H14) instructions are Steadfast-worded; PFR-RT2 portal instructions for Pathao; DTO `canCancelRequest` by capability.
- `CourierWebhookEvent.provider` and `CourierPayout.provider` enums still `["steadfast"]`; `ShipmentEvent.type` additions for Pathao events.
- Delivery fee "quote vs actual": store `quote{finalPrice, codPercentage, planId, at}` on the shipment when the Book modal had a quote (needs the quote id/value passed in overrides).
- `bulkMode:"endpoint"` (PQ7) after sandbox proof, with its deadline job on `awaitingWebhookUntil`.
- Legacy screen `KeepForPathao` (`legacyCourierRoutes.tsx`) can redirect to Ready to Ship once Pathao booking is live in the new modal; the legacy Pathao routes are removed in Sprint 5.
- Booking staff still cannot see Pathao auth/pause health on courier pages (`/shipments/health` is Steadfast-only); show the Pathao banner (interaction-flows "Auth failed").
