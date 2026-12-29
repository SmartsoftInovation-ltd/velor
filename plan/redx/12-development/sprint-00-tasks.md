# Sprint 00 — Seller connects RedX (implementation tasks)

> Spec: [../08-sprints/sprint-00.md](../08-sprints/sprint-00.md), [../05-architecture/backend-design.md](../05-architecture/backend-design.md) §3, [../05-architecture/security-design.md](../05-architecture/security-design.md) §1, [../09-dashboard-api-integration/internal-api-contracts.md](../09-dashboard-api-integration/internal-api-contracts.md) RS1–RS3, [../09-dashboard-api-integration/configuration-ui.md](../09-dashboard-api-integration/configuration-ui.md), [../01-project-discovery/existing-courier-analysis.md](../01-project-discovery/existing-courier-analysis.md). Pattern to copy: Steadfast [sprint-00-tasks](../../steadfast/12-development/sprint-00-tasks.md) (commit `8132438`).
> Defaults used until the owner answers: RQ2 sellers own their RedX accounts; RQ6 default weight 500 g; RQ4 closed box off.

## Global Constraints

- **Branch `developement`.** Never push to or touch `main`. Commit only your task's files. Never commit `plan/` or `courier-api-report.md`.
- **No RedX API call** in this sprint except through `nock` in tests. Do not paste any real token anywhere.
- **Secrets:** `sandboxToken` and `liveToken` are `secret` fields. They are never returned by any API (owners see `{isSet}`), never logged, never in audit diffs (field names only, as `saveCourierSettings` does today).
- **Seller-editable RedX fields:** `enabled`, `mode`, `sandboxToken`, `liveToken`, `defaultPickupStoreId`, `defaultWeightGrams`, `closedBoxDefault`. Platform-only: `sandboxBaseUrl`, `liveBaseUrl`, `webhookToken`, `webhookTokenPrevious`, `webhookTokenRotatedAt`.
- **Header:** `API-ACCESS-TOKEN: Bearer <token>`. On save, strip one leading `Bearer ` (case-insensitive) and surrounding whitespace from either token.
- **Permission slug** `courier-merchant`: `view` to read, `edit` to save or test. Test limited by the existing `courierTestLimiter` (5 per 10 min per store).
- **No new npm dependency** (ADR-008). CommonJS, 2-space indent, double quotes. Comments explain why.
- **TDD:** failing test first, see it fail for the expected reason, implement, green, then the wider suites.
- **Test commands:** backend `npx jest <file>` and `npm test` from `backend/`; dashboard `npx vitest run <file>`, `npm test`, `npx tsc -b` from `dashbaord/`.
- **Commits** end with the Co-Authored-By line given in your dispatch.

## Task 1: `redx` settings section

Files: `backend/src/settings/definitions.js`, `backend/src/settings/settings.service.js`, `backend/src/settings/testers.js` (only `requiredFor`), tests in `backend/tests/integration/settings*` or a new `backend/tests/unit/settingsRequiredWhen.test.js`.

Steps:
1. Test: a section field with `requiredWhen: (s) => s.mode === "live"` is missing only when the predicate is true; plain `required` still works for every existing section (run the existing settings suites).
2. Add `requiredWhen` support to `missingRequired` (`settings.service.js:113`) and `requiredFor` (`testers.js:88`).
3. Add the `redx` section exactly as [backend-design §3](../05-architecture/backend-design.md#3-settings), with `isConfigured: (s) => Boolean(s.mode === "live" ? s.liveToken : s.sandboxToken)`. `defaultWeightGrams` integer 1–30,000 (add `min`/`max` if the schema supports them; otherwise a pattern or a custom Joi rule in `fieldSchema`).
4. Token normalisation: in `updateSection`, for `redx.sandboxToken`/`redx.liveToken` only, strip a leading `Bearer ` before storing. Keep it generic: a field option `stripPrefix: /^\s*bearer\s+/i` applied before validation, then `trim()`.
5. `getFeatures().couriers.redx = configured("redx")`.

Acceptance: enabling RedX in `live` without `liveToken` → 400 "Cannot enable redx: missing liveToken"; in `sandbox` with a sandbox token → OK; `Bearer abc` stored as `abc`; masked view shows `{isSet: true}`.

## Task 2: RedX connection test

Files: `backend/src/settings/testers.js`, `backend/tests/unit/settingsTesters.redx.test.js` (or the existing testers test file).

Steps:
1. Tests with `nock` on `https://sandbox.redx.com.bd/v1.0.0-beta/pickup/stores` and the live host: 200 `{"pickup_stores":[…]}` → `{mode, pickupStores: n}`; 401 → message "RedX rejected the access token. Paste a new token from the RedX portal (Developer APIs) and test again."; 403 → "RedX refused this account. Finish the RedX profile and check the Developer APIs page."; 5xx → generic failure; the request carries header `API-ACCESS-TOKEN: Bearer <token>` exactly; the token never appears in the returned message (`scrub`).
2. Implement `TESTERS.redx` using `axios` with a 15 s timeout, choosing base URL and token by `s.mode`.

Acceptance: tests green; `npx jest tests/integration/courierSettings.test.js` green after Task 3.

## Task 3: Seller settings API for RedX

Files: `backend/src/controller/courierSettings.controller.js`, `backend/tests/integration/courierSettings.test.js`.

Steps:
1. Change the "404s an unknown courier" test (line 127) to probe `/courier/settings/paperfly`.
2. Add RedX cases mirroring the Steadfast ones: view (schema has only owner fields, no base URLs or webhook fields), save, `Not allowed to change: liveBaseUrl` (403), test (nock), permissions, audit entry contains field names only (`redx.sandboxToken`), no token in any response body.
3. `COURIERS = ["steadfast", "redx"]`.

Acceptance: all `courierSettings.test.js` cases green; no response or audit document contains the token string (assert with `JSON.stringify(...).includes(token) === false`).

## Task 4: `courierLog` keys

Files: `backend/src/service/couriers/courierLog.js`, `backend/tests/unit/courierLog.test.js`.

Steps: tests that `redact({"API-ACCESS-TOKEN": "Bearer x"})` → `[redacted]` and `redact({customer_phone: "01712345678"})` masks the phone; extend `SECRET_KEY` with `api[-_]?access[-_]?token` and `PHONE_KEYS` with `customer_phone`. Keep the coverage gate for `courierLog.js` (lines 95, branches 90).

## Task 5: Dashboard RedX card and legacy cleanup

Files: `dashbaord/src/components/courier/RedxSettings.tsx` (+ `.test.tsx`), `dashbaord/src/pages/Courier/Courier.tsx`, `dashbaord/src/components/courier/CourierForm.tsx:17`, `dashbaord/src/components/courier/CourierUpdate.tsx:14`, `dashbaord/src/components/tables/CourierTable/CourierTable.tsx:194`.

Steps:
1. Tests (copy `SteadfastSettings.test.tsx` structure, `vi.mock` for `useAxiosSecure`, `usePermission`, `AuthContext`): renders schema fields; secrets show "saved" not values; save sends only changed fields; test button shows store count or the 401/403 message; read-only without `courier-merchant:edit`.
2. Build `RedxSettings.tsx` with `IntegrationForm`, query key `["courier-settings", "redx"]`, Mode as the enum field, help texts from [configuration-ui](../09-dashboard-api-integration/configuration-ui.md). `defaultPickupStoreId` is a plain text field this sprint (the store select arrives in Sprint 03).
3. Mount it in `Courier.tsx` under `SteadfastSettings`.
4. Remove `"RedX"` from the two legacy lists and the `<option value="redx">` (they never worked: [audit](../01-project-discovery/existing-courier-analysis.md) L1–L4). Leave any existing `Merchant` records untouched.

Acceptance: vitest + `tsc -b` green; manual check in the dev dashboard: card saves, tests (against a nock-free local tenant the test fails with a network/401 message, never a crash).

## Task 6: Full suites and commit

1. Backend `npm test`, dashboard `npm test` and `npx tsc -b`. Report pre-existing failures separately.
2. Grep the diff for `eyJ` and `Bearer ` followed by more than 10 characters: zero hits outside test placeholders like `Bearer test-token`.
3. Commit: `feat(courier): sellers connect their own RedX account` (body: what and why).
