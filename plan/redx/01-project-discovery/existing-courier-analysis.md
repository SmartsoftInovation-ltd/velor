# Existing RedX Code — Audit

> Phase 1 · Checked 2026-12-22 with `grep -rni redx` over `backend/`, `dashbaord/`, `frontend/` and `docs/` (excluding `node_modules`), then each hit read by hand. For the Steadfast and Pathao audit see [the Steadfast audit](../../steadfast/01-project-discovery/existing-courier-analysis.md).

## Verdict

**No RedX integration exists.** There is no RedX client, route, settings section, webhook handler, model field or test that talks to RedX. What exists is dashboard UI that **offers RedX as a choice** and one booking path that would fail with 404 if used.

## Every hit

| # | File:line | What it is | Works? | Action |
|---|---|---|---|---|
| L1 | `dashbaord/src/components/tables/CourierTable/CourierTable.tsx:194` | `<option value="redx">RedX</option>` in the "send to courier" dropdown | **No.** `handleCourierSend` builds `/courier/${selectedCourier}-create-order` (`:141`) → `POST /courier/redx-create-order`, which no route defines (`backend/src/routes/api/courier.api.js` has only Pathao and Steadfast routes). The seller gets a 404 toast | Remove the option in Sprint 00 (or hide it until the new booking flow ships). Superseded by the shared booking modal |
| L2 | `dashbaord/src/components/tables/CourierTable/CourierTable.tsx:130` | Reads a `merchantId_redx` value from localStorage for the same dropdown | No backend reads it | Goes with L1 |
| L3 | `dashbaord/src/components/courier/CourierForm.tsx:17` | `couriers = ["Pathao", "RedX", "PaperFly", "eCourier"]` in the legacy "Other couriers" form, which saves a `Merchant` document through `POST /merchant/create-merchant` (`:68`) | Saves a record, but **nothing ever reads a RedX Merchant**. `Merchant.serviceProvider` is a free string (`backend/src/models/marchant.model.js:10`, Joi `marchant.validation.js:22`), so "RedX" is accepted and ignored. The form also has no field for a bearer token | Remove "RedX" from the list in Sprint 00; RedX is connected from its own card (like `SteadfastSettings.tsx`) |
| L4 | `dashbaord/src/components/courier/CourierUpdate.tsx:14` | Same list on the legacy edit page | Same as L3 | Same as L3 (keep editable for any existing record; see below) |
| L5 | `dashbaord/src/components/tables/OrderTable/FraudCheckModal.tsx:9` | Sample row `{ courier: "RedX", total: 25, … }` in hard-coded `SAMPLE_COURIER_STATS`; the modal says the figures are samples | Display only | None (out of scope; no RedX fraud/success-rate API exists in S4) |
| L6 | `backend/perf/seed/transactions.js:316` | Perf seed picks `courier.name` from `["steadfast", "pathao", "redx"]` | Test data only | None. Confirms `Order.courier.name` is a free string (`order.model.js:167-177`) |
| L7 | `backend/tests/integration/courierSettings.test.js:127` | `await as().get("/courier/settings/redx").expect(404)` | Asserts RedX is **not** a known courier today | **Must change** in Sprint 00 when `redx` joins `COURIERS` (`courierSettings.controller.js:16`). Replace with another unknown name (for example `paperfly`) and add RedX cases |
| L8 | `docs/dashboard-backend-multitenant-architecture.md:360`, `:821` | "couriers.redx … same pattern, when those integrations are built"; open question "Keep redx … in scope? backend has no clients" | Docs | Update the doc's row after Sprint 00 |

## What is absent (checked)

| Place | Result |
|---|---|
| `backend/src/service/couriers/**` | No RedX file. Shared framework only (`providers/CourierProvider.js`, `providers/index.js` with `BUILT_IN = { steadfast }`) |
| `backend/src/settings/definitions.js` | No `redx` section (only `pathao`, `steadfast` under couriers) |
| `backend/src/settings/settings.service.js:182` | `getFeatures().couriers` has `pathao`, `steadfast` only |
| `backend/src/settings/settings.service.js:266-277` | `getWebhookUrls` returns `sslcommerz`, `pathao`, `steadfast` only |
| `backend/src/routes/api/hooks.api.js` | No `/redx/:webhookKey` route |
| `backend/src/settings/testers.js` | No `redx` tester |
| `backend/src/models/**` | No RedX field. `Order.shippingInfo` has free-text `address`, `city`, `postalCode` and `deliveryZone` (`inside_dhaka|outside_dhaka|sub_area`); commented-out `city/zone/area` ids (`order.model.js:46-57`). `Order.productWeight` is "in grams" (`:69`) |
| `frontend/` (storefront) | No hit |
| Migrations | None mention RedX (last is `020-dashboard-sale-profit-option.js`) |

## Existing RedX Merchant records

A tenant may have saved a `Merchant` document with `serviceProvider: "RedX"` through L3. It holds `merchantID`, `merchantSecret`, `store_id`, `baseURL` fields shaped for Pathao, not a RedX bearer token. Nothing reads it. Plan ([migration-strategy](../07-implementation-plan/migration-strategy.md)):

- Do **not** import those values into the new `redx` settings section: the field shapes do not match a RedX token, and a guessed import could put a wrong secret into live use.
- Count them once (platform script, read-only) so support can tell those sellers to connect RedX from the new card.
- Leave the records in place; the legacy form can still edit or delete them.

## Bugs found

None that need a `BUGS_FOUND.md` entry: L1 is a dead UI option rather than broken behaviour of a shipped feature. It is fixed by removing the option (Sprint 00, [task 4](../12-development/sprint-00-tasks.md)).
