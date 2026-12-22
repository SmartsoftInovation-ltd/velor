# Sprint 00 — Seller Steadfast credentials (implementation tasks)

> Spec: [../02-requirements/functional-requirements.md](../02-requirements/functional-requirements.md) (FR-CM), [../05-architecture/security-design.md](../05-architecture/security-design.md). Decisions taken by the owner on 2026-12-22: sellers enter their own Steadfast keys (Q2 = yes), keys stored as plain text (Q12, ADR-006 option A), webhooks deferred.

## Global Constraints

- Branch `developement`; never push or touch `main`. Commit only your task's files.
- Multi-tenant: every query runs in the tenant context; no cross-store reads.
- Secrets are stored as typed (plain text) but **never** returned by any API, logged, or written to audit diffs. Responses carry `{isSet, last4, updatedAt}` only.
- Seller-editable Steadfast fields: `enabled`, `apiKey`, `secretKey`. `baseUrl` (default `https://portal.packzy.com/api/v1`) and `webhookToken` stay platform-only.
- Steadfast locks a key for 60 minutes after 10 failures in 5 minutes: connection tests are limited to 5 per 10 minutes per store, and a 401/403/429 is explained, never retried.
- Permission slug `courier-merchant`: `view` to read, `edit` to save or test.

## Task 0: Verify and commit the seller Steadfast settings slice

The code is already written in the working tree (uncommitted). Verify it, fix what fails, and commit.

Files (already present):
- Backend: `backend/src/settings/definitions.js` (steadfast fields `ownerEditable`, baseUrl default), `backend/src/settings/testers.js` (`STEADFAST_REJECTIONS` messages for 401/403/429), `backend/src/middleware/rateLimit.middleware.js` (`courierTestLimiter`), `backend/src/controller/courierSettings.controller.js` (new), `backend/src/routes/api/courier.api.js` (`GET|PATCH /courier/settings/:courier`, `POST /courier/settings/:courier/test`), `backend/src/service/couriers/steadFast/SteadFastCourier.js` (D2 hotfix: no longer logs the axios response/error objects that carry the Api-Key and Secret-Key headers), `backend/tests/integration/courierSettings.test.js` (new, 13 tests).
- Dashboard: `dashbaord/src/components/courier/SteadfastSettings.tsx` (new card reusing `pages/Settings/StoreSettings/IntegrationForm.tsx`), `dashbaord/src/components/courier/SteadfastSettings.test.tsx` (new), `dashbaord/src/pages/Courier/Courier.tsx` (card added above the legacy form, legacy card titled "Other couriers"), `dashbaord/src/components/courier/CourierForm.tsx` ("SteadFast" removed from the legacy courier list).

Steps:
1. Backend: run `npx jest tests/integration/courierSettings.test.js tests/integration/settings tests/integration/courier tests/integration/integrationConfig tests/integration/migrations tests/integration/platformSettingsApi tests/integration/sellerSettingsRemoved tests/integration/webhookHooks tests/integration/appBoot` from `backend/`. All must pass (104 passed before this task).
2. Dashboard: run `npx vitest run src/components/courier src/pages/Settings/StoreSettings src/pages/Courier` from `dashbaord/`, then `npx tsc -b`. Fix any failure in the new files (not by weakening assertions).
3. Grep the whole SteadFastCourier.js for any remaining `console.log`/`console.error` that prints an axios response, error or config object; replace with `.message` / `response.data` only.
4. Run the full backend suite (`npm test` in `backend/`) and full dashboard suite (`npm test` in `dashbaord/`). Report pre-existing failures separately from new ones (check with `git stash` only if needed to prove a failure is pre-existing; restore immediately).
5. Commit backend and dashboard files above in one commit: `feat(courier): sellers connect their own Steadfast account` (body: what and why; end with the Co-Authored-By line given in your dispatch). Do not commit `plan/` or `courier-api-report.md`.

Acceptance:
- All targeted suites green; tsc clean.
- No API response, log line or audit entry contains a key value (the backend tests assert this).
- The legacy Pathao/RedX/PaperFly/eCourier form still works unchanged.
