# Pathao Sprint 00 — Log hotfix and owner actions (implementation tasks)

> Spec: [../08-sprints/sprint-01.md](../08-sprints/sprint-01.md#pre-sprint-hotfix), [../01-project-discovery/existing-courier-analysis.md](../01-project-discovery/existing-courier-analysis.md) (D1, D7, D9, D16), [../05-architecture/security-design.md](../05-architecture/security-design.md).

## Global Constraints

- Branch `developement`; never push or touch `main`. Commit only this task's files. Never commit `plan/` or `courier-api-report.md`.
- **Behaviour must not change** except for what is logged and the removed non-tenant fallback. No refactor of `PathaoCourier` beyond the lines named here; the class is replaced later.
- Never call the real Pathao API. Tests use `nock` / mocks only.
- No new dependencies.

## Task 1: Stop logging the bearer token and webhook bodies

**Files:** `backend/src/service/couriers/PathaoCourier.js`, test `backend/tests/unit/pathaoLogHotfix.test.js` (new).

**Changes**
1. Delete `console.log("Access Token:", accessToken); // Debug` (`PathaoCourier.js:177`).
2. Replace `console.log("Pathao webhook received:", req.body)` (`:212`) with `console.log(\`[Courier:pathao] webhook \${req.body?.event || "-"} consignment=\${req.body?.consignment_id || "-"}\`)`.
3. `:67` `console.log(err.response.data)` → `console.warn(\`[Courier:pathao] create_order \${err.response?.status || "ERR"}\`)` (fixes the `TypeError` that masked the real error, D7).
4. `:193` `err.response.data || err.message` → `console.warn(\`[Courier:pathao] order_info \${err.response?.status || "ERR"}\`)`.
5. `:148-151`, `:162` (bulk) and `:229`, `:239`, `:243` (webhook processing): replace object arguments with string-only lines of the same `[Courier:pathao] …` form. Keep the returned error objects unchanged (D21 is fixed by the new provider later).

**Test cases**
1. `getOrderInfo("DL1")` with a stubbed token `"tok-SECRET-123"` and nock 200: captured `console.*` output does not contain `tok-SECRET-123`.
2. `createOrder` where `order.save()` rejects (mock): the thrown error's message is not `Cannot read properties of undefined`.
3. `getOrderInfo` with a network error (nock `replyWithError`): no `TypeError`; thrown `customError`.
4. `handlePathaoWebhook` with a valid secret and a body containing `recipient_phone: "01712345678"`: captured output does not contain the phone.
5. Every captured console argument is a string.

**Acceptance:** cases pass; `tests/unit/pathaoWebhook.test.js`, `pathaoAuth.test.js`, `integration/courier.test.js` still pass.

**Commit:** `fix(courier): stop logging the Pathao token and webhook bodies`

## Task 2: Remove the hard-coded sandbox login

**Files:** `backend/src/service/couriers/PathaoAuth.js`, `backend/tests/unit/pathaoAuth.test.js`.

**Change:** `issuePayload()` (`PathaoAuth.js:22-44`): keep the `username && password` branch. Replace the fallback (`:34-43`) with `throw new customError("Pathao login (email and password) is not configured", 422, "COURIER_NOT_CONFIGURED")`. This removes the literal sandbox email and password and the non-API `base_url` field.

**Test cases**
1. Settings-shaped merchant with username/password → payload has `grant_type: "password"` and the given values (existing test keeps passing).
2. Merchant without username/password → `issueToken()` rejects with `code === "COURIER_NOT_CONFIGURED"`; nock records **no** request.
3. `PathaoAuth.js` no longer contains the literal sandbox email `test@pathao.com` or any 10-character password literal from the old fallback (assert by reading the file; compare against the value removed in the diff, never paste it into a test).

**Acceptance:** cases pass; BUG-004 test (`integration/courier.test.js:48`) still passes.

**Commit:** `fix(courier): drop hard-coded Pathao sandbox login`

## Task 3: Record the defects

Add BUG-076 … for D1–D4 (High) from the [audit](../01-project-discovery/existing-courier-analysis.md#6-defects-found) to `backend/BUGS_FOUND.md`, marking D1 (and D9) as fixed with strikethrough on both the table row and the `### BUG-xxx` heading (project rule). Commit: `docs(bugs): record legacy Pathao defects`.

## Task 4: Owner actions (no code)

PO1–PO7 from [sprint-01](../08-sprints/sprint-01.md#owner-actions-before-pathao-sprint-1). Track as checkboxes in the sprint issue. PO1 and PO2 block Pathao Sprint 4 testing; PO5 blocks the sandbox contract suite.

## Gate

`npm test` in `backend/` green (pre-existing failures listed separately); a grep of the backend for `console.log(` with a non-string Pathao argument returns nothing in `PathaoCourier.js`.
