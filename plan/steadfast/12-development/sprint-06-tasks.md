# Sprint 06 — Hardening, security / load / failure-recovery tests, alerts, legacy deprecation and 410 gate, migrations 024–025, rollout tooling, and the legacy-removal branch (implementation tasks)

> Spec: [../08-sprints/sprint-06.md](../08-sprints/sprint-06.md) (binding scope), [../08-sprints/sprint-overview.md](../08-sprints/sprint-overview.md), [../07-implementation-plan/migration-strategy.md](../07-implementation-plan/migration-strategy.md) (stages S3–S5, §3 rollback, §4 release procedure, §5 reconciliation checks, rehearsal rule), [../07-implementation-plan/testing-strategy.md](../07-implementation-plan/testing-strategy.md) (§2 security and compatibility rows, §3 stub server, §4 load, §5 failure recovery, §6 coverage), [../10-developer-work-procedure/definition-of-done.md](../10-developer-work-procedure/definition-of-done.md) (release level), [../10-developer-work-procedure/step-by-step-workflow.md](../10-developer-work-procedure/step-by-step-workflow.md) (§3 local Steadfast, §4 migrations, operations runbook), [../02-requirements/non-functional-requirements.md](../02-requirements/non-functional-requirements.md) (NFR-1..17), [../02-requirements/functional-requirements.md](../02-requirements/functional-requirements.md) (FR-MG-2, FR-MG-3, FR-MG-4, FR-OP-5), [../05-architecture/security-design.md](../05-architecture/security-design.md) (§1 T1–T15, §3 RBAC, §4 webhook security, §6 rate limiting, §8 monitoring), [../05-architecture/database-design.md](../05-architecture/database-design.md) (§7 migrations 022–024, §8 backward compatibility), [../11-risk-and-decisions/technical-risks.md](../11-risk-and-decisions/technical-risks.md) (R7, R9, R16, R17), [../11-risk-and-decisions/open-questions.md](../11-risk-and-decisions/open-questions.md) (Q3, Q4, Q8, Q11, Q12, Q14), `backend/BUGS_FOUND.md` (BUG-073), [sprint-05-tasks.md](sprint-05-tasks.md) (structure, Deferred table), [sprint-04-tasks.md](sprint-04-tasks.md) and [sprint-03-tasks.md](sprint-03-tasks.md) (Deferred tables), the Sprint 4 ledger `.superpowers/sdd/sprint-04-tasks/progress.md` + `final-review.md`, the Sprint 5 ledger `.superpowers/sdd/sprint-05-tasks/progress.md` + `final-review.md` + `final-rereview-1.md` + `final-rereview-2.md`, and the Sprint 3 ledger `.superpowers/sdd/sprint-03-tasks/progress.md` (minors named in the Sprint 4 Deferred row). Owner decisions that still hold:
> - Q3: automatic order status is off by default (`steadfast.autoUpdateOrderStatus` false).
> - Q4: stock comes back only when staff confirm receipt.
> - Q8: COD has 2 decimals and is shown rounded.
> - Q12: keys and webhook tokens are stored as plain text.
> - `courierV2` gates every new route and screen.

> Rulings made for this sprint (open points closed here so work is not blocked). Format: **Ruling: decision** — why — cost if wrong.
>
> *Binding rulings from the controller:*
> - **Ruling: `developement` stays deployable to stores with `courierV2` off. No real pilot has happened, so every legacy screen and route stays live for flag-off stores.** On `developement` this sprint adds: `Deprecation` headers on the legacy `/courier/steadfast-*` routes (and the other retiring routes, Task 11); a 410 gate driven by a config switch that is off by default (Task 11); old dashboard routes redirecting to the new screens **only for courierV2 stores** (Task 13); migration 024 written and tested but **not run** (Task 12); the security, load and failure-recovery tests (Tasks 16–19); the hardening and carry-ins (Tasks 1–10, 14–15). The **deletion** tasks are last, in the section "Legacy removal — branch `sprint-06-legacy-removal`" (Tasks 22–24): `SteadFastCourier.js`, the Merchant controller / routes / validation, the `curierReturn` routes, the `CourierTable` / `CourierForm` / `CourierUpdate` / `CourierMerchant*` / `CourierReturn*` components, and the BUG-073 strike. They are built on a local branch cut from `developement` and are never merged by us. — Deleting legacy code before GA breaks every flag-off store. — Cost if wrong: the owner merges that branch at GA, or asks for it on `developement` (a fast-forward of three commits).
> - **Ruling: pilot, GA, the 2-week waits, choosing pilot sellers, the signed readiness report and the real rollback rehearsal are Non-code items.** Dev work provides what makes them executable: a rollout / rollback runbook (`backend/docs/courier-runbook.md`), a readiness report template, a reconciliation check script, a per-tenant flag script and a rehearsal script that runs against a local or test DB (Task 20). — They need real sellers, real time and sign-offs. — Cost if wrong: none in code; the scripts are reusable for UAT.
> - **Ruling: the load test uses a Steadfast stub, runs locally at scaled-down defaults, and takes the 30 k / 10 × 500 figures as parameters. It is a script plus a report template, not a jest suite in the default run** (Task 19). — A 30 k run takes minutes and needs the perf stack. — Cost if wrong: a CI job wraps the script later.
> - **Ruling: health-job notifications use the channel the codebase already has.** It has one: the tenant-aware BullMQ `emailQueue` (`src/queues/email.queue.js`), already used by `orderNotification.service.js`; its worker sends through the store's own email settings and skips with `email not configured`. A newly raised alert emails the store owner (Task 10). The `courier:integration-status` socket event already carries alerts (Sprint 5 Task 10). SMS alerts get a Deferred row. — Reuse, no new model. — Cost if wrong: an owner who wants SMS waits for the Deferred row.
> - **Ruling: the owner decisions above (Q3, Q4, Q8, Q12, `courierV2` gating) still hold unchanged.**
>
> *Rulings added for this sprint:*
> - **Ruling: there is no Steadfast stub server in the repo; Task 16 builds `backend/scripts/steadfastStub.js`.** testing-strategy §3 proposes it and step-by-step-workflow §3 calls it a "Sprint 4 deliverable", but `backend/scripts/` holds only `phase2-report.mjs`; the "stub" used so far is the nock fixture set. The stub serves the v1 routes from those same fixtures, keeps consignments in memory, signs webhooks like Steadfast, and is used by the load test, the rehearsal and local manual work. — The load test and rehearsal need an HTTP Steadfast. — Cost if wrong: one task.
> - **Ruling: migration 024 is never in the default runner list.** `runner.js` gains `OPT_IN_MIGRATIONS = [024]`, run only by `npm run migrate -- --tenant <slug> --only 024-purge-merchant-secrets --confirm-irreversible`. A plain `npm run migrate` never applies it, on `developement` or on the removal branch. — `runMigrations` applies every listed migration not yet recorded for the tenant, so listing 024 would purge at the next routine migrate. — Cost if wrong: the operator types two flags.
> - **Ruling: 024 purges Steadfast `Merchant` documents only, and also overwrites their `merchantID`.** For Steadfast, `merchantID` **is** the API key (`SteadFastCourier` reads `this.ApiKey = merchant.merchantID`), so it becomes `"purged-<_id>"` (the unique index needs a unique value). Pathao `Merchant` documents are untouched (FR-MG-4): `courier.controller.resolveMerchant` and `pathaoTokenStore.MerchantTokenStore` still fall back to them. The `Merchant` model and collection stay; Q11's "drop the collection after 90 days" becomes a Deferred row. — A purge that leaves the key in `merchantID` purges nothing; dropping the collection breaks Pathao's fallback. — Cost if wrong: a Pathao store whose secrets the owner also wanted purged needs a second, Pathao-aware migration.
> - **Ruling: Merchant CRUD retires for both providers (FR-MG-3).** Pathao keys live in Store Settings → Integrations (`integrationMeta.tsx`, imported from Merchant documents by migration 001), so the Merchant screens are not needed for Pathao either. The model stays read-only for the fallback above. — One retirement path, as FR-MG-3 says. — Cost if wrong: a Pathao store configured only through a Merchant document must enter its keys in Store Settings before the removal branch merges (Non-code check).
> - **Ruling: Pathao booking keeps a screen (FR-MG-4).** The legacy `CourierTable` books both Steadfast and Pathao and is the only Pathao booking UI. On `developement`, `/create-courier-delivery` redirects a courierV2 store to `/courier/ready` **unless Pathao is enabled**; for a v2 store with Pathao the page stays, with the Steadfast option hidden and a link to Ready to ship. On the removal branch `CourierTable.tsx` is deleted and replaced by a Pathao-only `PathaoBookingTable.tsx`. — "Pathao untouched" outranks "delete CourierTable" literally. — Cost if wrong: one extra component.
> - **Ruling: the 410 switch is the env var `COURIER_LEGACY_RETIRED`, read per request, default off.** When `"true"`, every retiring route answers 410 `LEGACY_RETIRED` for **every** store (retirement is declared only after GA, when all stores are v2). Covered: `POST /courier/steadfast-create-order`, `POST /courier/steadfast-bulk-create-orders`, every `/merchant/*` route, both `/courier-return/*` routes. **Not covered: the Steadfast webhook** — Steadfast never retries a 4xx, so a 410 would silently lose events; the legacy webhook handler goes with the removal branch. Same style as `COURIER_LEGACY_PROXY` (read per request, no restart). — An env switch is ops-friendly and matches the existing rollback switch. — Cost if wrong: a platform-level flag replaces one function (`legacyRetired()`).
> - **Ruling: deprecation headers are `Deprecation: true` plus `Link: <successor>; rel="successor-version"`, on every response of a retiring route, whatever the store's flag.** No `Sunset` header: no GA date exists. `Deprecation: true` matches the header the Sprint 3 proxy already sends. — Consistency. — Cost if wrong: a header value changes in one middleware.
> - **Ruling: the runbook is committed as `backend/docs/courier-runbook.md`.** `plan/` is never committed, so the "operations runbook" in step-by-step-workflow.md gets a one-line pointer as a Non-code item. — The runbook must ship with the code that it operates. — Cost if wrong: the owner copies it into the plan.
> - **Ruling: alert email goes to `Tenant.ownerUserId` → `User.email`, once per alert code per Dhaka day** (jobId `courier-alert-<tenantId>-<code>-<yyyymmdd>`), only when `setAlert` reports a **new** raise. No owner email, or no email integration → nothing is sent (the worker already skips), and the banner still shows. Body: fixed sentences, the same as the dashboard copy (`CourierHealthCard.tsx`), plus the store name and a link path `/courier/settings`; never a key, token, phone or address. `COURIER_ALERT_EMAIL=off` disables it. — FR-OP-5's "email to owner" proposal with no new model. — Cost if wrong: an owner gets at most four emails a day.
> - **Ruling: `WEBHOOK_UNSIGNED` needs 3 signature failures in 24 h** (Sprint 5 T10 minor: one bad event raised it). — A single replayed or mangled delivery is noise; three is a pattern. — Cost if wrong: a real token mismatch shows up after the third delivery (minutes).
> - **Ruling: the webhook limit (Sprint 5 T5 minor and final M5).** (a) The global per-IP limiter skips `/hooks/*`, because every store's webhooks come from Steadfast's few egress IPs. (b) `steadfastHookLimiter` becomes a **ceiling of 1,200 requests/min per webhook key** on a Redis store (security-design §6 says Redis; today it is a `MemoryStore`). (c) A **failure budget** of `COURIER_WEBHOOK_RATE_PER_MIN` (120) per key per minute is spent **only by unauthenticated requests**, checked in the controller after `verifyWebhook` fails: over budget → 429 with nothing stored. A correctly signed delivery never spends the budget, so someone who knows the URL but not the token cannot starve Steadfast's real deliveries. Both fail open on a Redis error. No new dependency: a small `RedisRateStore` implements the express-rate-limit v8 `Store` interface on the existing ioredis `cache` client. — A valid delivery needs the token, so only unauthenticated traffic can flood. — Cost if wrong: one HMAC per junk request (body capped at 64 KB).
> - **Ruling: `webhookTokenRotatedAt` becomes `internal: true`** (written only by S4 through `internalValues`, like `keyHash`). — Sprint 5 T5 minor: an operator PATCH could extend the 48 h grace. — Cost if wrong: an operator cannot hand-edit the rotation time (they rotate again instead).
> - **Ruling: cancel vs receive cannot double-restore (Sprint 5 T8 carry-in, the ledger's guard design).** H16 writes the order **inside its transaction** with `Order.updateOne({_id, orderStatus: {$ne: "Cancelled"}}, {$set: {"courier.updatedAt": at}}, {session})` and takes `stockBack` from that write's `matchedCount` (not from the earlier read). `changeOrderStatus` claims the move into `Cancelled` with a conditional `Order.updateOne({_id, orderStatus: <loaded status>}, {$set: {orderStatus: "Cancelled"}})` **before** computing the net; zero matched → 409 `ORDER_CHANGED` "This order changed while you were editing it. Reload and try again.". Whichever commits first wins: a cancel first makes H16 stamp with no stock; an H16 first makes the cancel's net exclude the received units. — The write on the order document serialises the two. — Cost if wrong: a rare 409 for a staff member who edited a stale page.
> - **Ruling: automatic order status writes with one conditional update** (Sprint 5 T3 minors). `applyAutoStatus` uses `Order.updateOne({_id, orderStatus: <seen>, "courier.lastAutoStatus": <seen last>}, {$set: {orderStatus: target, followUp, "courier.lastAutoStatus": target}})`. Zero matched → result `conflict` and the note "Order status was changed by staff; not updated". `changeOrderStatus` is not used for this path because no auto target is `Cancelled` and no source is `Cancelled` (asserted by a unit test on `TARGET`), so no stock can move. The status and `lastAutoStatus` land in one write, so "error after a successful move" disappears. — Closes the read-then-save race with a staff edit. — Cost if wrong: if a future target adds `Cancelled`, the unit test fails first.
> - **Ruling: N7 — a returned parcel with nothing usable can be closed.** H16 accepts `{lines: [], note, nothingBack: true}`; `note` is then required (5–500 chars). It stamps `returnReceivedAt`, writes a `return_received` event "Closed with nothing put back in stock: <note>", and an audit `STOCK_ADJUST` with `units: 0`. No `CourierReturn` row, no stock. Without `nothingBack`, an empty receive keeps answering 422 `NOTHING_RECEIVED` (Sprint 5 M1). — The M1 guard otherwise leaves such parcels in "To receive" forever. — Cost if wrong: one checkbox in the modal.
> - **Ruling: N4 and the `keyHash` backfill are migration `025-repair-legacy-shipments`, in the default runner list, idempotent, a no-op where 022 never ran.** It marks legacy final parcels `importedFinal` (with `createdAt` from the order and a non-"now" `finalAt`), and stamps `steadfast.keyHash` for stores that never re-saved; duplicate hashes are reported, not refused. — Stores where the old 022 already ran (rereview-1 N4) and stores saved before R7 (Sprint 5 Deferred row) need a one-off. — Cost if wrong: one more record in `migrations`.
> - **Ruling: N5 — one JSON status table pins both sides.** `backend/tests/fixtures/steadfast/status-table.json` lists `mapStatus(word).status` for every Steadfast and return word. A backend test asserts `mapStatus` matches it; a dashboard test reads the same file and asserts `courierStatusOf` matches it. `Order.courier.status` is still not rewritten (the Sprint 5 I5 ruling stands). — Drift becomes a failing test on whichever side changes. — Cost if wrong: one fixture to regenerate when the table changes on purpose.
> - **Ruling: the batch sweeper is a new cron job `courierBatchSweep.job.js`** (`COURIER_BATCH_SWEEP_CRON`, default `*/10 * * * *`, lock `p:courier:cron:batch-sweep`, 540 s). Per v2 tenant it looks at batches `queued` / `running` not updated for 15 min. Per (round, chunk) with pending items: no job in BullMQ → re-add the chunk job (same id, safe: a re-run touches only pending items); a job in the `failed` state → `failChunkPending`. Covers F25 (job lost with Redis), final M10 and the stuck-batch half of I1. — The reconcile sweeper covers shipments, not batch rows. — Cost if wrong: a stuck batch row for up to 25 min.
> - **Ruling: the rollout scripts keep their logic in `src/service/couriers/courierRollout.service.js` (tested, with coverage) and a thin CLI in `src/scripts/courierRollout.js` (excluded from coverage like the other scripts).** The rehearsal refuses any database that is not local (`localhost`, `127.0.0.1`, `::1` or a perf container name) or whose name does not contain `rehearsal` or `test`, reusing the parser in `perf/lib/guard.js`. — The rehearsal writes and deletes data. — Cost if wrong: the UAT rehearsal (Non-code) uses a local copy of the UAT dump.
> - **Ruling: 022 and 023 gain executable `down` functions** (they carry `down` text only). The rehearsal needs "migration reverse where possible" (DoD release item 3). 024 has no `down` (irreversible by design). — Cost if wrong: two small functions nobody calls in production.
> - **Ruling: failure-recovery tests are jest suites under `backend/tests/recovery/`, small scale, in the default run.** "Steadfast returns HTML 502 for 10 min" uses an injected clock across scheduler and health runs, not wall time. "Worker kill" is a forced `worker.close(true)` with a held-open Steadfast call plus a short BullMQ lock, then a second worker; a real `kill -9` lives in the load script's `--chaos` flag. "Redis restart" is covered by `FLUSHDB` on the test Redis (the stronger case: data loss). — Deterministic and fast. — Cost if wrong: a real process-kill run is a Non-code step with `--chaos`.
> - **Ruling: the load test runs on the existing perf stack** (`npm run perf:up`, `docker-compose.perf.yml`, guarded by `perf/lib/guard.js`), with the stub and courier workers in-process. — The guard already refuses non-local databases. — Cost if wrong: a developer without Docker cannot run it (the jest suites still cover correctness).
> - **Ruling: flakes in scope are the courier ones** (`shipmentReconcile`, `bulkChunk`, `courier.worker`, `migration021`). `image.worker` gets a Deferred row. `reports.smoke.test.js` (the UTC `endDate`) is fixed in the test: `today` is the Asia/Dhaka calendar day. — Product code already runs in Asia/Dhaka (`config/timezone.js`); only the test computed the day in UTC. — Cost if wrong: none.
> - **Ruling: the non-courier crons (`reconcilePayments`, `purgeAuditLogs`, `cleanTempFiles`) take `acquireCronLock` in this sprint** (Sprint 3 and 4 Deferred rows "Cron lock for non-courier crons — Sprint 6"). One line each, same helper. — R13. — Cost if wrong: if Redis is down these three skip a run (fail closed), as the courier crons already do.
> - **Ruling: permission labels change in display only on `developement`.** `permissionCatalog.ts` gains `MODULE_LABELS = { "Courier Merchant": "Courier Settings" }` (ADR-012), the group label "Courier & Merchant" becomes "Courier", and the three courier modules get one-line action hints from security-design §3. Actions are trimmed (Courier Settings: view, edit; Courier Delivery and Courier Return: view, add, edit) **only on the removal branch**, because flag-off stores still use Merchant `add` / `delete`. — Cost if wrong: two lists change.
> - **Ruling: seller help text is in-app** (a "How Steadfast shipping works" panel on Courier Settings, Task 13), not a separate document. — Sellers read the screen, not docs. — Cost if wrong: copy moves.
> - **Ruling: on the removal branch the `courierV2` flag stays as a gate; a flag-off store has no Steadfast UI and its webhook answers 404; the removed legacy paths answer 410 `LEGACY_RETIRED` from one small `legacyGone` router for one release** (FR-MG-3 "410 for one release, then removed"). Rollback after S5 is `git revert` (migration-strategy §3). — Cost if wrong: the `legacyGone` router is removed in the next release (Deferred row).
> - **Ruling: no new npm dependency** (ADR-008). Node `crypto`, ioredis, BullMQ, express-rate-limit, node-cron, Joi, nock, supertest, `mongodb-memory-server`, @tanstack/react-query and Testing Library are already there.

## Global Constraints

Binding on every task, verbatim from the dispatch: secrets (API keys, secret keys, webhook tokens and HMAC secrets, signatures) never appear in logs, error messages, error.data, return values, stored docs or fixtures — log fixed strings only, never error objects; branch `developement`; never commit `plan/` or `courier-api-report.md`; never push; never touch uncommitted changes under `frontend/` or `plan/`; run jest with `--forceExit` and write its output with `| tee`, never `> file`; never use pkill; the dashboard follows `dashbaord/.claude/rules/ui-redesign.md` and must be accessible; per-file coverage thresholds for new files in `backend/jest.config.js`.

The same rules spelled out, with the sprint's own additions:

- **Never push, and never merge to `main`.** Tasks 1–21 work on branch `developement`. Tasks 22–24 work on the local branch `sprint-06-legacy-removal`, cut from `developement` after Task 21, which is **never merged and never pushed** by us.
- **Never commit `plan/` or `courier-api-report.md`.**
- **Never touch the uncommitted changes under `frontend/` or `plan/`.** The storefront work in progress is `frontend/src/**`, `frontend/src/proxy.ts`, `plan/steadfast/08-sprints/sprint-06.md` and `plan/steadfast/12-development/sprint-0{2,3,4,5}-tasks.md` (and this file). It stays unstaged. Implementers do not edit any file under `plan/`; plan updates are Non-code items.
- **Secrets never appear** in logs, error messages, `error.data`, return values, stored documents or fixtures. This covers API keys, secret keys, webhook tokens / HMAC secrets and `X-Signature` values. Log fixed strings only, never error objects (`console.warn("[Courier:x] failed")`, never `console.warn(err)` or `err.message`). Fixtures use the placeholders `test-api-key`, `test-secret-key`, `test-webhook-token`; security tests use the canaries listed in Task 17.
- **Internal-only codes map to `COURIER_UNAVAILABLE` in DTOs.**
- **Tenancy goes through `tenantPlugin` / `runForTenant` / `runAsPlatform`.** Every job carries `tenantId` (`tenantAwareQueue`) and runs in `tenantJob`. Cron reads tenants under `runAsPlatform` and works inside `runForTenant`. Redis keys include the tenant id (or the webhook key).
- **Nothing changes for stores without `courierV2` on `developement`**, except the added `Deprecation` / `Link` headers and the 410 gate, which is off by default. The legacy routes, the legacy webhook handler and the legacy screens behave as in Sprint 5. `tests/integration/courier.test.js` keeps passing, including its `test.failing` "[BUG-073]" until Task 22.
- **Polling is the truth (ADR-005).** Only `shipmentSync.applyProviderStatus` changes `Shipment.status` after booking. A webhook never calls it. `orderStatus` is written by `courierOrderStatus.applyAutoStatus` (Task 1 changes how, not who) and by staff through `changeOrderStatus`.
- **Idempotency (ADR-003).** Job ids carry no `:`. Every cron job takes `acquireCronLock` (fails closed). Migrations are idempotent and record `down` notes in their result.
- **Git details.**
  - Commit only your own task's files, staged by explicit path; never `git add -A` / `git add .`.
  - Every commit message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
  - New dashboard folders that `dashbaord/.gitignore` would hide (it already needed an un-ignore for `src/components/courier/logs/`) get an un-ignore line in the same commit.
- **Precondition.**
  - Sprint 5 is committed: `git log --oneline` shows `f64eec6 fix(dashboard): explain COD left out of outstanding; tidy returnsUi (re-review N2, N8)` or later.
  - `git status` shows nothing beyond `plan/`, `courier-api-report.md` and the storefront files above. Otherwise stop and report.
  - Before Task 1, from `backend/`: `npx jest --maxWorkers=2 --forceExit 2>&1 | tee ../.superpowers/sdd/sprint-06-tasks/baseline-backend.txt`. Known baseline failures at `f64eec6`: `customerInvoiceProfit`, `reportIsolation`, `platformTenants`, and `reports.smoke` when run near Dhaka midnight. Known load flakes: `shipmentReconcile`, `bulkChunk`, `courier.worker`, `migration021`, `image.worker`.
  - Before Task 2 (the first dashboard change), from `dashbaord/`: `npx vitest run 2>&1 | tee ../.superpowers/sdd/sprint-06-tasks/baseline-dashboard.txt` and `npx tsc -b 2>&1 | tee -a ../.superpowers/sdd/sprint-06-tasks/baseline-dashboard.txt` (754 tests, tsc clean at `f64eec6`).
- **Error codes.** Reused: every Sprint 2–5 code. New: `ORDER_CHANGED` (409, Task 1), `LEGACY_RETIRED` (410, Task 11), reason `ORDER_DELETED` inside `data.reasons` (Task 2). Joi errors stay 400. A missing shipment, batch, payout or tenant stays a plain 404. Add `GONE: 410` to `src/constant/constant.js` `statusCodes` (Task 11).
- **Permissions (ADR-012, existing slugs, unchanged).** `courier-delivery:view|add|edit`, `courier-return:view|add|edit`, `courier-merchant:view|edit`; platform routes use `platformGuard`; the webhook has no staff auth.
- **Env (all optional, defaults in code; added to `.env.sample` in Task 21):** `COURIER_LEGACY_RETIRED` (unset = off), `COURIER_BATCH_SWEEP_CRON` (`*/10 * * * *`, `off` disables), `COURIER_WEBHOOK_CEILING_PER_MIN` (1200), `COURIER_WEBHOOK_RATE_PER_MIN` (120, now the unauthenticated failure budget), `COURIER_ALERT_EMAIL` (`on`; `off` disables).
- **No real Steadfast calls.** The Sprint 3–5 nock rules apply (`TEST_BASE_URL`, `loadFixture`, `nock.disableNetConnect()` / `enableNetConnect(/127\.0\.0\.1|localhost/)`, `nock.cleanAll()` in `afterEach`). The stub (Task 16) listens on `127.0.0.1` only.
- **Backend test commands** (from `backend/`):
  - One file: `npx jest <file> --forceExit 2>&1 | tee /tmp/claude-1001/<task>-<file>.txt` (any scratch path; never `> file`).
  - Everything: `npx jest --maxWorkers=2 --forceExit 2>&1 | tee <path>`.
  - Integration tests use `useIntegrationApp()`, `api(ctx.server, {token, tenant})`, `createUserIn` / `tokenFor`, `tenantFactory`, `settings.updateSection(...)` + `settings.clearSettingsCache()` and the Sprint 2 fixture order. Worker tests use `useWorkerEnv()`, `waitForJob` / `eventually`, and close `courierQueue` in `afterAll`. Cron tests call the exported function with an injected `redis` and `now`; never `cron.schedule`.
  - Never `pkill`. A stray process is stopped by its PID from your own `jobs -l` / the PID your script printed.
- **Dashboard test commands** (from `dashbaord/`): `npx vitest run <file> 2>&1 | tee <path>`, `npx vitest run`, `npx tsc -b`. Mock `courierApi`, `usePermission`, `useAuth`, `useFeature` and `useIsMobile` as the Sprint 5 courier tests do. Render in `QueryClientProvider` with `retry: false`; query by role and label only.
- **Dashboard UI rules.** Use the existing kit (`Modal` with `ariaLabelledBy`, `Button`, `ComponentCard`, `PageBreadcrumb`, `PageMeta`, `ListEmptyState`, `MobileCardList` / `MobileCardRow`, `OptionsMenu`, `Alert`, `Tooltip`, `shipmentMeta.ts` helpers, `takaRounded` from `courier/money.tsx`, `DateTimeStamp`). Follow `dashbaord/.claude/rules/ui-redesign.md` and the house-style skills **`action-buttons`**, **`date-time-columns`** and **`responsive-layout-builder`**. Accessibility in every UI task: a visible `<label htmlFor>` or `aria-label` on every input; `aria-label` and a visible focus ring on icon-only buttons; tabs with arrow keys and roving `tabIndex`; Escape closes modals (except the one-time token view); async results in `aria-live="polite"`, errors with `role="alert"`; pills carry text; charts have a text summary or a visually hidden table. Money is shown rounded (Q8); CSVs keep 2 decimals. Run the **`unslop`** skill on each UI task's screens before committing.
- **Code style.** Backend: CommonJS, 2-space indent, double quotes, `asynchandeler` + `apiResponse.sendSuccess`, `statusCodes.X`; comments explain *why*. Dashboard: TypeScript function components, the existing import style.

## Review Focus

- **A staff cancel and an H16 receive on the same order at the same moment**: stock rises by the shipped quantity exactly once. Task 1 cases 1–3.
- **A store that knows a webhook URL but not its token floods it**: Steadfast's signed deliveries for that store still get 200. Task 4 cases 1–3.
- **A bulk batch whose chunk job vanished with Redis**: the sweeper re-adds it, nothing is booked twice, and the batch finishes. Task 5 cases 1–2, Task 18 case 4.
- **Any courier route, log line, stored document or queued job containing a canary key, secret, token or signature**: the security suite fails. Task 17 cases 1–4.
- **`npm run migrate` on `developement` or the removal branch**: 024 is not applied. Task 12 case 4.
- **A flag-off store on `developement`**: its legacy booking, webhook and screens work as before, only with the added headers. Task 11 cases 1, 5; Task 13 case 4.

---

# Part A — Hardening carry-ins (`developement`)

## Task 1: Stock and order-status races — cancel vs receive, guarded auto status

**Goal:** Close the Sprint 5 T8 race (cancel vs receive double restore) and the T3 minors (auto-status read-then-save race; "error" reported after a successful move), per the Rulings.

**Files**
- Modify: `backend/src/service/orderStatus.service.js` (claim `Cancelled` first; call `returnedStock.netOfReceived` through the module object so tests can interleave)
- Modify: `backend/src/service/couriers/courierReturn.service.js` (`receiveReturn`: conditional order write inside the transaction)
- Modify: `backend/src/service/couriers/courierOrderStatus.js` (conditional update)
- Modify: `backend/src/controller/order.controller.js` only if it catches errors from `changeOrderStatus` in a way that would hide the 409 (check; no change expected)
- Create: `backend/tests/integration/courierStockRaces.test.js`
- Modify: `backend/tests/integration/courierOrderStatus.test.js`, `backend/tests/unit/courierOrderStatus.test.js` (if present; else add the unit cases to the integration file)

**Interfaces**
```js
// orderStatus.service.js
const returnedStock = require("./returnedStock.service"); // not destructured: tests spy on netOfReceived
changeOrderStatus(order, nextStatus, { actorId, shippingInfo })
  // nextStatus === "Cancelled" && order.orderStatus !== "Cancelled":
  //   const claim = await Order.updateOne({ _id: order._id, orderStatus: order.orderStatus }, { $set: { orderStatus: "Cancelled" } });
  //   claim.matchedCount === 0 → throw new customError("This order changed while you were editing it. Reload and try again.", 409, "ORDER_CHANGED")
  //   then restoreStock(await returnedStock.netOfReceived(order)), then the existing field updates and order.save()
  // every other path unchanged (un-cancel keeps retakeStock(net) with its 409)

// courierReturn.service.js receiveReturn, inside session.withTransaction, after the returnReceivedAt claim:
//   const live = await Order.updateOne({ _id: current.order, orderStatus: { $ne: "Cancelled" } },
//     { $set: { "courier.updatedAt": at } }, { session });
//   const stockBack = live.matchedCount > 0;   // replaces the pre-transaction read for the stock decision
//   stockBack false → no CourierReturn rows, no restoreStock; returnReceivedAt + event still written (T8 ruling)
//   the pre-transaction read stays only for messages and the NOTHING_RECEIVED check

// courierOrderStatus.js
applyAutoStatus(shipment, { now }) → { result: "moved" | "unchanged" | "skipped" | "staff_changed" | "conflict" | "error" }
  // const res = await Order.updateOne(
  //   { _id: order._id, orderStatus: order.orderStatus, "courier.lastAutoStatus": order.courier?.lastAutoStatus ?? null },
  //   { $set: { orderStatus: target, followUp: order.followUp ?? null, "courier.lastAutoStatus": target } });
  // res.matchedCount === 0 → note event "Order status was changed by staff; not updated" (dedupeKey "auto-conflict-<shipmentId>-<target>"), result "conflict"
  // audit STATUS_CHANGE (actor "system:courier-sync") only after a matched write; never throws
```

**Test cases** (write first; RED is the race reproduced or the missing 409)
- `courierStockRaces.test.js` (`useIntegrationApp`, one tenant with courierV2, an order of 3 units on a `cancelled` Shipment that is receivable, stock 10):
  1. **Cancel first:** spy on `returnedStock.netOfReceived`; inside the spy, before calling through, run `courierReturn.receiveReturn(shipmentId, {lines: [3 units]})`. Then the cancel completes. Result: stock 13 (not 16), the shipment has `returnReceivedAt`, zero `CourierReturn` rows, and the receive's event exists.
  2. **Receive first:** receive commits (stock 13, 1 `CourierReturn` row of 3), then `PATCH` the order to `Cancelled` → stock stays 13 (net 0).
  3. **Stale editor:** load the order document, change `orderStatus` to `Packaging` with a direct `Order.updateOne`, then call `changeOrderStatus(staleDoc, "Cancelled")` → 409 `ORDER_CHANGED`, stock unchanged, `orderStatus` still `Packaging`.
  4. Un-cancel (Cancelled → Confirmed) after case 2 retakes only the net (unchanged behaviour, regression pin).
  5. 20 parallel attempts (10 cancels via the API, 10 receives) on fresh orders: per order, stock rose by exactly 3 (the ordered quantity) and never 6.
- `courierOrderStatus.test.js` (added):
  6. Staff change between the read and the write (spy on `Order.findById` to resolve, then `Order.updateOne` the status to `Hold` before the auto write) → result `conflict`, `orderStatus` stays `Hold`, one note event, no audit entry.
  7. A normal move writes `orderStatus` and `courier.lastAutoStatus` in one update (spy: exactly one `Order.updateOne` call with both fields), and the audit entry exists.
  8. `TARGET` contains no `"Cancelled"` value, and `decide` never returns a move for an order whose status is `Cancelled`.
  9. A failing note insert after a successful move reports `moved` (not `error`): the move is already durable.

**TDD steps**
1. Write the tests; `npx jest tests/integration/courierStockRaces.test.js tests/integration/courierOrderStatus.test.js --forceExit 2>&1 | tee <path>` (cases 1, 3, 6, 9 fail).
2. Implement; run again (green).
3. `npx jest tests/integration/shipmentReturns.test.js tests/integration/supplierAndOrders.routes.test.js tests/integration/commerce.routes.test.js tests/integration/shipmentBooking.test.js --forceExit` (green: order screens, payments and booking unaffected).

**Acceptance:** no interleaving restores stock twice; a stale cancel answers 409; auto status never overwrites a staff change.

**Commit:** `fix(courier): cancel and receive cannot both restore stock; auto order status writes conditionally`

## Task 2: Returns edges — close with nothing returned (N7), deleted orders (M8), recall claim on an uncertain failure

**Goal:** Close rereview-1 N7, final M8 and the Sprint 5 T7 minor, backend and the receive modal.

**Files**
- Modify: `backend/src/validation/shipment.validation.js` (`receiveSchema`)
- Modify: `backend/src/service/couriers/courierReturn.service.js` (`receiveReturn` nothingBack; `requestRecall` uncertain path)
- Modify: `backend/src/service/couriers/shipmentDto.js` (`isReceivable` false when the order is gone)
- Modify: `backend/src/controller/shipment.controller.js` (H17 passes `orderDeleted` to the DTO; H16 passes `nothingBack` and `note`)
- Modify: `backend/tests/integration/shipmentReturns.test.js`, `backend/tests/integration/shipmentCancelRecall.test.js`
- Modify: `dashbaord/src/components/courier/returns/ReceiveReturnModal.tsx`, `dashbaord/src/components/courier/api.ts`, `dashbaord/src/components/courier/types.ts`
- Modify: `dashbaord/src/components/courier/returns/returnsModals.test.tsx`

**Interfaces**
```js
// receiveSchema
{ lines: Joi.array().items({ productId, variantId, quantity: Joi.number().integer().min(0) }).max(200).required(),
  note: Joi.string().trim().max(500).allow(""),
  nothingBack: Joi.boolean().default(false) }
  .custom: nothingBack true → every quantity is 0 (else 400 "Leave the quantities at 0 when nothing came back.")
           and note length ≥ 5 (else 400 "Say what happened to the parcel (at least 5 characters).")

// receiveReturn(id, { lines, note, nothingBack = false, actor, now })
//   nothingBack: same guards as today (receivable, not received, not importedFinal), then in one transaction:
//   claim returnReceivedAt; event { type: "return_received", source: "staff",
//     message: `Closed with nothing put back in stock: ${note}` (note capped at 500) };
//   audit STOCK_ADJUST { shipmentId, units: 0, nothingBack: true } → { shipment, units: 0, received: [] }
//   no CourierReturn row, no stock, no order write

// shipmentDto: isReceivable(s, { orderDeleted }) → false when orderDeleted is true
// H17 listReturns already populates the order: orderDeleted = !row.order (field name as the list builds it)
// H16 on a shipment whose order is missing → 422 notEligible([{ code: "ORDER_DELETED",
//   message: "This order was deleted, so there is nothing to put back in stock." }])

// requestRecall: a non-coded throw AFTER the provider call started (anything but the account errors
// COURIER_AUTH_FAILED / COURIER_RESTRICTED / COURIER_LOCKED_OUT / COURIER_SUSPENDED) keeps the claim:
//   returnRequest { externalId: null, status: "pending" } + event "Recall sent; Steadfast did not confirm"
//   (the same as provider outcome "unknown"); a throw BEFORE the call still releases the claim
```
```ts
// api.ts
courierApi.receive(id: string, body: { lines: ReceiveLine[]; note?: string; nothingBack?: boolean })
```

**Test cases**
- Backend (`shipmentReturns.test.js`, added):
  1. `nothingBack: true` with quantities 0 and note "Box crushed, items destroyed" → 200 `{units: 0}`, `returnReceivedAt` set, the event text starts "Closed with nothing put back in stock:", one audit entry with `units: 0`, zero `CourierReturn` rows, stock unchanged. The parcel leaves "To receive" (tab count −1).
  2. `nothingBack: true` with a quantity of 1 → 400. With a note of 3 characters → 400. Without `nothingBack` and all zero → 422 `NOTHING_RECEIVED` (unchanged).
  3. A second receive after case 1 → 409 `ALREADY_RECEIVED`.
  4. An orphaned receivable shipment (order removed directly): H17 row `actions.canReceive false`; H16 → 422 with reason `ORDER_DELETED`; no stamp.
  5. `courier-return:view` only → H16 403 (pin).
- Backend (`shipmentCancelRecall.test.js`, added):
  6. Provider `requestReturn` throws a plain `Error` after nock received the request (simulate with nock `.replyWithError("socket hang up")` and the provider mapping it) → 200 with `returnRequest.status "pending"`, `externalId null`, the event, and a second H15 → 422 `NOT_RECALLABLE` (claim kept). A throw from `loadContext` before HTTP → the claim is released (a later H15 is allowed).
- Dashboard (`returnsModals.test.tsx`, added):
  7. The receive modal has a checkbox "Nothing usable came back". Ticking it disables and zeroes the quantity inputs, shows a required textarea labelled "What happened to the parcel?", and the submit button reads "Close without restocking". Submitting calls `courierApi.receive(id, {lines: [zeros], note, nothingBack: true})`; success is announced in the live region: "Return closed. Nothing was added to stock."
  8. Ticking it with a note under 5 characters keeps submit disabled with the hint "At least 5 characters." linked by `aria-describedby`. Unticking restores the quantities.

**TDD steps**
1. Tests first; `npx jest tests/integration/shipmentReturns.test.js tests/integration/shipmentCancelRecall.test.js --forceExit` and `npx vitest run src/components/courier/returns/returnsModals.test.tsx` (fail).
2. Implement; green.
3. `npx jest tests/integration/shipments.test.js tests/integration/migration022.test.js --forceExit`; `npx tsc -b`.

**Acceptance:** a parcel with nothing usable can be closed with a reason and no stock change; deleted-order parcels show no Receive action; an uncertain recall is never re-sent.

**Commit:** `feat(courier): close a return with nothing restocked; no receive for deleted orders; keep the recall claim on an uncertain failure`

## Task 3: Sync and scheduler hardening

**Goal:** Close the Sprint 5 sync carry-ins: the 45-day check skipped for settled parcels (T2), the 500-parcel tracking cap that always picks the same parcels (T10), cancelled parcels starving behind active ones and the flat 15-min failure retry (T4), H12 refresh and `syncShipment` not sharing the claim (final M6), the stale-legacy first-poll `finalAt` (N6), and the stale count lost when an enqueue throws (T10).

**Files**
- Modify: `backend/src/service/couriers/shipmentSync.service.js`
- Modify: `backend/src/jobs/courierPollScheduler.job.js`
- Modify: `backend/src/jobs/courierNightly.job.js`
- Modify: `backend/tests/integration/shipmentSync.test.js`, `backend/tests/integration/courierPollScheduler.test.js`, `backend/tests/integration/courierNightlyHealth.test.js`, `backend/tests/integration/shipmentRefresh.test.js`

**Interfaces and exact values**
```js
// shipmentSync.service.js
nextPollAt(shipment, { webhookHealthy, now })
  // NEW: a settled parcel whose (bookedAt ?? createdAt) is older than STALE_AFTER_MS (45 d) → { at: null, stale: false }
  //      (stops; not "stale", because it is settled). Checked before the 7-day settled rule.
const failureRetryMs = (failures) => Math.min(6 * 3600000, 15 * 60000 * 2 ** Math.max(0, failures - 1));
  // replaces FAILED_RETRY_MS: failures 1 → 15 min, 2 → 30, 3 → 60, 4 → 120, 5 → 240, ≥6 → 360 min
  // the $inc happens first; the retry uses the incremented count
refreshShipment(id, { actor, now })
  // takes the same claim as syncShipment before HTTP:
  //   Shipment.updateOne({ _id, $or: [{ "sync.lastPolledAt": null }, { "sync.lastPolledAt": { $lte: now - MIN_GAP_MS } }] },
  //     { $set: { "sync.lastPolledAt": now } }) — zero matched → the existing REFRESH_TOO_SOON 429 (no HTTP)
  // its nextPollAt write is applied only when sync.nextPollAt != null (a stopped parcel stays stopped)
// first applied status of a source:"legacy" parcel whose sync.lastPolledAt was null before this poll,
// when the new status is final and finalAt is not yet set (N6):
//   sync.finalAt = order.courier.updatedAt ?? shipment.bookedAt ?? shipment.createdAt   (never now, never in the future)
//   importedFinal stays false (the parcel stays receivable and counts in COD; the I3 ruling covers only parcels final AT import)

// courierPollScheduler.job.js dueShipments(now, limit)
const CANCELLED_SHARE = 0.25;
//   cancelled = find({ status: "cancelled", "sync.nextPollAt": { $lte: now } }).sort({ "sync.nextPollAt": 1 }).limit(Math.ceil(limit * CANCELLED_SHARE))
//   active    = find({ active: true, ... }).limit(limit - cancelled.length)
//   returns [...cancelled, ...active] (cancelled first: they are the starving ones)

// courierNightly.job.js
//   tracking query sort becomes { trackingFetchedAt: 1, _id: 1 } (null sorts first in Mongo): the 500 least recently fetched
//   markStale(now) result is added to `stale` even if a later enqueue in the same tenant throws
//   (wrap the enqueue block in its own try/catch with the fixed text "[Courier:nightly] enqueue failed")
```

**Test cases**
- `shipmentSync.test.js` (added):
  1. A `delivered` parcel booked 46 days ago, `finalAt` 2 days ago → `nextPollAt` `{at: null, stale: false}`. Booked 44 days ago → a 12 h interval (unchanged).
  2. Failure backoff: three consecutive 503 polls → `nextPollAt` = now + 15, then +30, then +60 minutes; `sync.failures` 3. A success resets failures to 0 and uses the normal interval.
  3. N6: a legacy `booked` parcel (never polled) that Steadfast reports `delivered`, with `order.courier.updatedAt` 5 days ago → `finalAt` = that date, `importedFinal` false. The same with no `order.courier.updatedAt` → `bookedAt`. A non-legacy parcel → `finalAt` = now (unchanged). A second poll does not move `finalAt`.
- `shipmentRefresh.test.js` (added):
  4. A scheduled sync claimed 20 s ago → H12 answers 429 `REFRESH_TOO_SOON` with **zero** Steadfast requests (nock `isDone()` false for the status scope).
  5. H12 on a parcel with `nextPollAt null` (stopped) succeeds and leaves `nextPollAt null`.
- `courierPollScheduler.test.js` (added):
  6. Tenant with 300 due active and 80 due cancelled, `limit 200` → 50 cancelled and 150 active enqueued; the oldest-due first in each group.
- `courierNightlyHealth.test.js` (added):
  7. 600 in-transit parcels, the first 500 by `_id` fetched yesterday, 100 never fetched → tonight's 500 include all 100 never-fetched; a second run (with the first run's fetch times written) picks the 100 not taken last time first.
  8. `enqueue.tenantSync` throws → the run still reports the stale count marked for that tenant, and other tenants are processed.

**TDD steps**
1. Tests first; run the four files (cases 1–8 fail).
2. Implement; green.
3. `npx jest tests/integration/shipmentTrackingEnqueue.test.js tests/worker/courierSync.test.js tests/integration/migration022.test.js --forceExit` (green); `shipmentSync.service.js` keeps its 100 / 98 coverage entry (`npx jest --coverage --collectCoverageFrom=src/service/couriers/shipmentSync.service.js tests/integration/shipmentSync.test.js tests/integration/shipmentRefresh.test.js tests/worker/courierSync.test.js --forceExit`).

**Acceptance:** no parcel polls forever; no parcel is starved by the cap or the batch size; failures back off; refresh and sync make one Steadfast read per minute between them.

**Commit:** `fix(courier): stop settled parcels at 45 days, rotate the tracking cap, share the poll batch with cancelled parcels, back off failures, one claim for refresh and sync`

## Task 4: Webhook hardening — rate limits, ordering, alert fields, token rotation time

**Goal:** Close Sprint 5 T5 (rate limit keyed on the webhook key; operator-editable rotation time), T6 minors (COD change overwrites `serviceAlert`; cancel `externalId` without `String()`), final M5 (global limiter) and M7 (a `cancel_request` webhook overwrites `providerCancelRequest` wholesale).

**Files**
- Create: `backend/src/middleware/redisRateStore.js`
- Modify: `backend/src/middleware/rateLimit.middleware.js` (`steadfastHookLimiter` → ceiling on the Redis store; export `hookFailureBudget`)
- Modify: `backend/src/app.js` (global limiter skips `/hooks/`)
- Modify: `backend/src/controller/courierHook.controller.js` (failure budget after a failed verify)
- Modify: `backend/src/service/couriers/courierWebhook.service.js` (`cancel_request` merge and ordering; COD change keeps `serviceAlert`; `String(externalId)`)
- Modify: `backend/src/settings/definitions.js` (`webhookTokenRotatedAt: { type: "string", internal: true }`)
- Modify: `backend/src/controller/courierSettings.controller.js` (S4 writes `webhookTokenRotatedAt` through `internalValues`)
- Create: `backend/tests/unit/redisRateStore.test.js`
- Modify: `backend/tests/integration/courierWebhook.test.js`, `backend/tests/worker/courierWebhookJob.test.js`, `backend/tests/integration/courierSettings.test.js`

**Interfaces and exact values**
```js
// redisRateStore.js — express-rate-limit v8 Store on the existing ioredis cache client; never throws
class RedisRateStore {
  constructor({ prefix, client = require("../config/redis.config").cache }) {}
  init(options)           // keeps options.windowMs
  async increment(key)    // SET <prefix><key> 0 PX windowMs NX; INCR; PTTL → { totalHits, resetTime: new Date(Date.now() + pttl) }
                          // Redis error → { totalHits: 0, resetTime: undefined } with console.warn("[RateLimit:redis] unavailable") (fail open)
  async decrement(key)    // DECR, errors swallowed
  async resetKey(key)     // DEL, errors swallowed
  localKeys = false
}
// rateLimit.middleware.js
steadfastHookLimiter = rateLimit({ store: new RedisRateStore({ prefix: "p:rl:steadfast-hook:" }), windowMs: 60000,
  limit: Number(process.env.COURIER_WEBHOOK_CEILING_PER_MIN) || 1200, keyGenerator: (req) => req.params.webhookKey, ... same 429 body })
hookFailureBudget(webhookKey, { now = Date.now(), client } = {}) → Promise<boolean /* true = still within budget */>
  // key `p:courier:hook-fail:<webhookKey>:<Math.floor(now / 60000)>`, INCR then EXPIRE 120 on the first hit;
  // within = count <= (Number(process.env.COURIER_WEBHOOK_RATE_PER_MIN) || 120); Redis error → true (fail open)
// app.js: rateLimit({... skip: (req) => req.path.startsWith(`${BASE}/hooks/`) })   (BASE = process.env.BASE_URL || "/api/v1")
// courierHook.controller.js v2 path, when !verdict.ok:
//   if (!(await hookFailureBudget(req.params.webhookKey))) return res.status(429).json({ status: "error", message: "Too many requests" }); // nothing stored
//   else the existing recordUnauthorized + 401
// the legacy (flag-off) path is unchanged apart from the ceiling limiter now on Redis

// courierWebhook.service.js cancel_request:
//   upsert like courierReturn.upsertCancelRequest: merge fields, never reset a verifyStatus already "approved" / "closed" / "rejected" to null;
//   skip (result "stale", no write) when parsed.updatedAt <= providerCancelRequest.requestedAt;
//   externalId stored as String(value) or null
// COD change: $set "serviceAlert" only when the shipment has none; otherwise keep it and add the COD note event only
```

**Test cases**
- `redisRateStore.test.js` (test Redis from the harness):
  1. Five increments in one window → totalHits 1..5 and a `resetTime` within `windowMs`; after the window expires (use `windowMs: 200` and wait 250 ms) → 1 again. `resetKey` → 1 on the next increment. A client whose `set` rejects → `{totalHits: 0}` and one fixed warning, no throw.
- `courierWebhook.test.js` (added):
  2. 130 requests with a wrong Bearer to store A's key inside one minute → the first 120 answer 401 (each stored at most once a minute as today), the rest 429 with nothing stored; meanwhile 5 correctly signed deliveries to A's key all answer 200 and are stored.
  3. 1,201 correctly signed deliveries in one minute (distinct `Idempotency-Key`, `COURIER_WEBHOOK_CEILING_PER_MIN=20` for the test) → the 21st and later answer 429. Store B's key is unaffected (keys are separate).
  4. 70 deliveries from one IP across two stores do not trip the global per-IP limiter (`RATE_LIMIT_MAX=50` for the test); a non-hook route from the same IP does.
  5. Redis unavailable for the failure budget (stub `cache.incr` to reject) → a bad request still gets 401 (fail open), no throw, no secret in the warning.
- `courierWebhookJob.test.js` (added):
  6. A `cancel_request` replayed after the nightly sync marked it `approved` (new Idempotency-Key, older `updated_at`) → result `stale`, `verifyStatus` stays `approved`, no attention change. A newer one with a numeric id → merged; `externalId` is a string.
  7. A COD-change webhook on a shipment that already has `serviceAlert` keeps the existing alert text and adds the note event.
- `courierSettings.test.js` (added):
  8. A platform PATCH with `webhookTokenRotatedAt` → 400 (unknown/read-only field) and the stored value unchanged. S4 still sets it (the 48 h grace test from Sprint 5 stays green).

**TDD steps**
1. Tests first; run `tests/unit/redisRateStore.test.js tests/integration/courierWebhook.test.js tests/worker/courierWebhookJob.test.js tests/integration/courierSettings.test.js` (fail).
2. Implement; green.
3. `npx jest tests/integration/courier.test.js tests/integration/isolation.test.js tests/contract/routeMatrix.test.js --forceExit` (green: legacy webhook and route matrix unaffected).

**Acceptance:** Steadfast's signed deliveries cannot be starved by unauthenticated traffic; limits survive multiple replicas; late or replayed events never undo newer state.

**Commit:** `fix(courier): webhook limits on Redis with an unauthenticated-only budget, skip the global limiter for hooks, ordered cancel-request merge, keep service alerts, internal rotation time`

## Task 5: Bulk batch sweeper and batch item fixes

**Goal:** Close the Sprint 4 carry-ins: the batch sweeper for chunks lost with Redis (F25, final M10, the stuck half of I1), the `failChunkPending` residual (an item failed while its shipment later books), M1 (reconcile scheduled inside the chunk lease), M7 (event write failing after `lockNew`), M8 (stalled re-run race) and T1 (`countsOf` accepts Infinity / negatives).

**Files**
- Create: `backend/src/jobs/courierBatchSweep.job.js`
- Modify: `backend/index.js` (register `scheduleBatchSweep()` beside the other courier crons)
- Modify: `backend/src/service/couriers/bulkBooking.service.js` (`recordReconciled` from list; `recordItem` extra match; schedule reconciles after the lease release; M8 skip rule)
- Modify: `backend/src/models/courierBatch.model.js` (`countsOf` guard)
- Create: `backend/tests/integration/courierBatchSweep.test.js`
- Modify: `backend/tests/worker/bulkChunk.test.js`, `backend/tests/integration/courierBatch.test.js`

**Interfaces and exact values**
```js
// courierBatchSweep.job.js
const LOCK_KEY = "p:courier:cron:batch-sweep"; const LOCK_SECONDS = 540;
const IDLE_MS = 15 * 60000; const PER_TENANT = 50;
runBatchSweep({ now = new Date(), redis, queue = courierQueue } = {}) → { result: "locked" | "done", tenants, readded, failedChunks }
  // tenants: pollEligibleTenants() (courierV2 on, Steadfast enabled) under runAsPlatform; per tenant in runForTenant:
  //   CourierBatch.find({ status: { $in: ["queued", "running"] }, updatedAt: { $lt: now - IDLE_MS } }).limit(PER_TENANT)
  //   per distinct (round, chunk) with ≥1 pending item:
  //     job = await queue.getJob(bulkChunkJobId(batchId, round, chunk))
  //     !job → courierQueue.add("bulk-chunk", { batchId, chunk, round }, { jobId: bulkChunkJobId(...), attempts: 3, backoff: exponential 30000 }) → readded++
  //     (await job.getState()) === "failed" → bulkBooking.failChunkPending(batchId, { chunk, round }, { now: () => now }) → failedChunks++
  //     any live state → leave it
  //   then finishAndPublish when nothing is pending or sending
  // fixed-text warnings only; never throws
scheduleBatchSweep()  // COURIER_BATCH_SWEEP_CRON || "*/10 * * * *"; "off" registers nothing; timezone Asia/Dhaka
module.exports = { LOCK_KEY, LOCK_SECONDS, IDLE_MS, runBatchSweep, scheduleBatchSweep };

// bulkBooking.service.js
recordItem(batchId, orderId, { from, to, shipment, invoice, code, message, match = {} })
  // match: extra $elemMatch fields, e.g. { shipment: { $in: [null, shipmentId] } }
recordReconciled(shipment)
  // when to === "booked": from ["checking", "sending", "skipped", "failed"], with match { shipment: { $in: [null, shipment._id] } }
  // (a failed item moves to booked only if it names no shipment or this one: failChunkPending and M7 leave shipment null)
// sendAndSettleChunk / lockItem: collect shipments that need a reconcile; call scheduleSafely for each AFTER the finally
//   that releases the chunk's leases (M1)
// lockItem: when releaseOnThrow fires after lockNew created the shipment, record the failed item WITH shipment: <id> (M7)
// prepareBooking skip in a chunk: when the order's active shipment has batch === this batchId, record nothing for the item
//   (the run that locked it settles it; M8)

// courierBatch.model.js
countsOf(items) // ignores non-finite and negative counters: Number.isFinite(n) && n >= 0 ? n : 0
```

**Test cases**
- `courierBatchSweep.test.js` (`useWorkerEnv`, injected `now` and `redis`):
  1. A `running` batch idle 20 min with chunk 1 pending and **no** job in the queue (removed with `job.remove()`) → `readded 1`; the worker books chunk 1; the batch completes; each order has exactly one Shipment and one `create_order` call (nock scope per invoice `.once()`).
  2. The same with chunk 1's job in the `failed` state → `failedChunks 1`; its pending items become `failed` with `COURIER_UNAVAILABLE` and the fixed chunk-stopped message; the batch finishes as `completed_with_errors`.
  3. A batch idle 5 min, or with a live (`active` / `waiting`) job → untouched. A second run within the lock → `locked`. A flag-off tenant → skipped.
  4. `COURIER_BATCH_SWEEP_CRON=off` → `scheduleBatchSweep` registers nothing (spy on `cron.schedule`).
- `bulkChunk.test.js` (added):
  5. Residual: an item failed by `failChunkPending` while its order's shipment (stamped with the batch) is in `booking`; reconcile later books it → the item moves `failed → booked` with the shipment id, counts adjust (failed −1, booked +1), and a `batch-progress` event is published.
  6. A failed item that names a **different** shipment is not moved.
  7. M1: a chunk whose settle loop marks an item `unknown` → the reconcile job is added after the lease release (spy order: `releaseLease` before `scheduleReconcile`), and the first reconcile run is not `skipped, leased`.
  8. M7: the event insert after `lockNew` throws → the item is `failed` **with** its `shipment` id; when reconcile later books the order, case 5's rule moves it to `booked`.
  9. M8: run B meets an active shipment stamped with the same batch → the item is not touched (stays `sending`), and no SHIPMENT_EXISTS skip is recorded.
- `courierBatch.test.js` (added):
  10. `countsOf` with `Infinity`, `-3` and `NaN` counters → treated as 0.

**TDD steps**
1. Tests first; `npx jest tests/integration/courierBatchSweep.test.js tests/worker/bulkChunk.test.js tests/integration/courierBatch.test.js --forceExit` (fail).
2. Implement; green.
3. `npx jest tests/integration/shipmentBulk.test.js tests/integration/courierCron.test.js tests/worker/courier.worker.test.js --forceExit`; keep `bulkBooking.service.js` at its 99 / 86 entry.

**Acceptance:** no batch stays `queued` / `running` for more than ~25 min without work in flight; a batch never under-reports a booked order; no order is booked twice by a re-run or re-add.

**Commit:** `feat(courier): batch sweeper for lost or failed chunk jobs; batch items follow late bookings; reconcile after the chunk lease`

## Task 6: Finance and COD hardening

**Goal:** Close rereview-2 M-c (COD CSV has no unreconciled note), final M10 (CSV filename uses the UTC day) and the Sprint 5 T9 minors (balance cache read before `assertCanCall`; zero-parcel payout re-read every sync; `providerCreatedAt` rewritten on upsert; a watched unpaid payout absent from the list walks `maxPages` for 30 days).

**Files**
- Modify: `backend/src/service/couriers/courierPayout.service.js`
- Modify: `backend/src/controller/courierFinance.controller.js`
- Modify: `backend/src/models/courierPayout.model.js` (only if a `detailCheckedAt` field is needed; see below)
- Modify: `backend/tests/integration/courierFinance.test.js`, `backend/tests/unit/courierPayout.branches.test.js` (if present)
- Modify: `dashbaord/src/components/courier/finance/PayoutsAndCod.tsx` and its test (read the new header)

**Interfaces and exact values**
```js
// CSV (format=csv): after the data rows, when summary.unreconciled > 0, one extra row:
//   first cell "Note", second cell `Excludes ${unreconciled.toFixed(2)} BDT from parcels delivered before payout tracking started`, rest empty
//   and the header X-Unreconciled: <2-decimal amount>, plus Access-Control-Expose-Headers gains X-Unreconciled (next to X-Truncated)
// Content-Disposition filename day = the Asia/Dhaka calendar day of `to` (or of now when `to` is absent):
//   new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit", day: "2-digit" }).format(date)
// balance({ now }): assertCanCall(...) runs BEFORE the cache read, so a paused or failed store gets its coded error, not a stale number
// syncPayouts upsert: providerCreatedAt in $setOnInsert (never rewritten)
// zero-parcel detail: a payout whose getPayout returned 0 parcels is re-read only when its status changed since the last read
//   (store `detailStatus` = the status label at the last detail read; re-read when listed status !== detailStatus)
// watched unpaid payouts: the list walk stops at the first page whose oldest providerCreatedAt is older than now − UNPAID_WINDOW_MS;
//   a watched payout not found by then is read directly with getPayout(paymentId) (one call), not by walking more pages
```
```ts
// dashboard: courierApi.codReportCsv → CsvDownload { blob, truncated, unreconciled: number | null, filename }
// PayoutsAndCod shows after a download, when unreconciled > 0: "The file ends with a note: it excludes ৳X from parcels delivered before payout tracking started."
```

**Test cases** (`courierFinance.test.js`, added; dashboard test added)
1. CSV with an imported parcel outside the 30-day window → last line `Note,Excludes 5000.00 BDT …`, header `X-Unreconciled: 5000.00`; with `unreconciled 0` → no note row and no header.
2. `to = 2026-06-30T18:30:00.000Z` (00:30 on 1 July in Dhaka) → filename `cod-report-2026-07-01.csv`.
3. A store in a 429 lock-out with a warm balance cache → H-balance answers the lock-out code, and the cache is not served.
4. A re-sync of a payout already stored keeps its original `providerCreatedAt` when Steadfast's value differs.
5. A zero-parcel payout with an unchanged status is not re-read on the next sync (nock scope for its detail not called); with a changed status it is.
6. A watched unpaid payout missing from page 1 (whose oldest row is older than 30 days) → exactly one `getPayout` call and no page-2 request.
7. Dashboard: the CSV download with `X-Unreconciled: 9000.00` announces the note sentence with `৳9,000`.

**TDD steps**
1. Tests first; `npx jest tests/integration/courierFinance.test.js --forceExit`, `npx vitest run src/components/courier/finance` (fail).
2. Implement; green.
3. `npx jest tests/integration/shipmentOverview.test.js tests/worker/courier.worker.test.js --forceExit`; `npx tsc -b`.

**Acceptance:** the CSV explains its own totals; filenames use the store's day; a paused store never sees a stale balance; payout syncs read no more than needed.

**Commit:** `fix(courier): COD CSV unreconciled note and Dhaka-day filename; balance obeys the pause; leaner payout syncs`

## Task 7: Migrations — 022 link repair, migration 025 (N4 repair and keyHash backfill), R7 post-write re-check

**Goal:** Close Sprint 5 T13 minors (022 steps not atomic; R7 check-then-write race), rereview-1 N4, and the Sprint 5 Deferred row "keyHash backfill for stores that never re-save".

**Files**
- Modify: `backend/src/migrations/022-backfill-steadfast-shipments.js`
- Create: `backend/src/migrations/025-repair-legacy-shipments.js`
- Modify: `backend/src/migrations/runner.js` (append 025 to `MIGRATIONS`)
- Modify: `backend/src/settings/settings.service.js` (post-write re-check)
- Create: `backend/tests/integration/migration025.test.js`
- Modify: `backend/tests/integration/migration022.test.js`, `backend/tests/integration/courierSettings.test.js`, `backend/tests/integration/migrations.test.js` (025 listed)

**Interfaces and exact values**
```js
// 022 backfill: an order whose Shipment exists with source "legacy" but whose order.courier.shipmentId is null
//   → set courier.shipmentId / consignmentId (timestamps false) and ensure the import ShipmentEvent
//     (dedupeKey "legacy-import" on the unique {shipment, dedupeKey} index; E11000 = already there)
//   → counted in a new result field `repaired` (not in skipped.exists)
// result: { orders, created, repaired, skipped: { exists, noInvoice, duplicateInvoice, noRecipient }, down }

// 025-repair-legacy-shipments.js
module.exports = { name: "025-repair-legacy-shipments", up: async ({ tenant, now = new Date() }) => runForTenant(tenant._id, () => repair({ now })) }
repair({ now }) → { checked, markedImported, createdAtFixed, keyHash: "stamped" | "present" | "none" | "duplicate", down }
  // Shipment.find({ source: "legacy", importedFinal: { $ne: true }, status: { $in: FINAL_STATUSES }, returnReceivedAt: null })
  //   for each: skip if CourierReturn.exists({ orderId: s.order }); skip if the parcel moved to final AFTER import
  //   (a ShipmentEvent { source: "poll", type: "status" } exists after the import event) — those are genuine post-switch finals;
  //   else $set importedFinal true; if createdAt differs from the order's createdAt → createdAt = order.createdAt (timestamps false);
  //   if sync.finalAt is null or ≥ the import event time → finalAt = order.courier.updatedAt ?? bookedAt ?? order.createdAt (never future)
  // keyHash: settings steadfast.apiKey set and no keyHash → keyFingerprint(apiKey) via updateSection(..., { internalValues: { keyHash } })
  //   when keyUsedElsewhere(...) → keyHash still stamped, result "duplicate" (reported for the operator; never refused, never logged with the key)
  // down: "Unset importedFinal on the shipments listed by id in this result; createdAt/finalAt originals are listed too"
  //   (the result lists { id, createdAt, finalAt } before the change, capped at 5,000 rows, plus a count)

// settings.service.js updateSection with uniqueKey:true, after the write:
//   if (await keyUsedElsewhere(sectionKey, hash, tenantId)) → restore the previous section values and keyHash with one write,
//   then throw the existing 409 COURIER_KEY_IN_USE (both concurrent writers may get 409; a retry then succeeds for one)
```

**Test cases**
- `migration022.test.js` (added):
  1. Simulate the non-atomic failure: create the legacy Shipment, leave the order unlinked and no event → re-run → `repaired 1`, order linked, one import event; a third run → `repaired 0`, `exists 1`.
- `migration025.test.js` (`connectTestDb`, tenant fixture):
  2. A store where the old 022 ran: a legacy `cancelled` parcel with `createdAt` = migration time and `finalAt` = first-poll time, no `CourierReturn` → `importedFinal true`, `createdAt` = order's, `finalAt` = `order.courier.updatedAt`; it leaves the Returns "To receive" list.
  3. A legacy parcel that turned `delivered` by a poll **after** import (poll status event after the import event) → untouched. A parcel with a `CourierReturn` row → untouched. A non-legacy parcel → untouched.
  4. keyHash: a store with an `apiKey` and no hash → `stamped`, hash = `keyFingerprint(apiKey)` (16 hex), not in the masked settings view. Two stores with the same key → the second reports `duplicate`, both keep their settings. No log line contains the key (console capture).
  5. Re-run → `markedImported 0`, `keyHash "present"`. Tenant isolation: running for A changes nothing in B. The result carries `down`.
- `courierSettings.test.js` (added):
  6. Race: two stores PATCH the same new key in parallel (`Promise.all`) → at most one 200; any 409 store's settings equal their previous values; afterwards at most one store holds the hash. Run 10 times in a loop inside the test.
- `migrations.test.js`: the runner lists 025 after 023 and before nothing else; 024 is **not** in `MIGRATIONS` (pins the Task 12 ruling early).

**TDD steps**
1. Tests first; `npx jest tests/integration/migration022.test.js tests/integration/migration025.test.js tests/integration/courierSettings.test.js tests/integration/migrations.test.js --forceExit` (fail).
2. Implement; green.
3. `npx jest tests/integration/migration021.test.js tests/integration/migration023.test.js tests/integration/courierFinance.test.js tests/integration/shipmentReturns.test.js --forceExit`.

**Acceptance:** re-running 022 repairs a half-done import; stores migrated by the old 022 get the Sprint 5 fixes; every connected store has a `keyHash`; two stores can never both keep one key.

**Commit:** `feat(courier): 022 repairs half-done imports; migration 025 repairs old imports and backfills key hashes; R7 re-check after write`

## Task 8: Infrastructure minors (Sprints 2–3) and cron locks for the non-courier crons

**Goal:** Close the backend Sprint 2–3 minors tabled in the Sprint 4 Deferred row and the "cron lock for non-courier crons" rows.

**Files**
- Modify: `backend/src/service/couriers/courierRateLimiter.js` (NaN guard)
- Modify: `backend/src/service/couriers/courierEvents.js` (channel scoped by environment)
- Modify: `backend/src/service/couriers/courierIntegrationState.service.js` (publish only on a health change)
- Modify: `backend/src/service/couriers/shipment.service.js` (stalled-in-booking event text)
- Modify: `backend/src/jobs/courierReconcileSweep.job.js` (no duplicate jobs while the worker is down; poison rows rotate)
- Modify: `backend/src/jobs/courierProviderProbe.job.js` (a non-auth `ping` failure does not spend the probe budget)
- Modify: `backend/src/service/couriers/courierPayout.service.js` only if the balance null fix lives there; else `steadfastProvider.js` (null `current_balance` → `null`, not 0)
- Modify: `backend/src/jobs/reconcilePayments.job.js`, `backend/src/jobs/purgeAuditLogs.job.js`, `backend/src/jobs/cleanTempFiles.job.js` (cron lock)
- Modify: `backend/tests/scripts/generateInventory.js` (swapped audit flags for preview vs book)
- Modify: the matching tests: `tests/integration/courierRateLimiter.test.js`, `tests/integration/courierEvents.test.js`, `tests/integration/courierIntegrationState.test.js`, `tests/integration/courierCron.test.js`, `tests/integration/shipmentReconcile.test.js` (only the sweep cases), and the three non-courier cron tests (create `tests/integration/cronLocks.test.js` if none exist)

**Interfaces and exact values**
```js
// courierRateLimiter: a Lua result that is not a finite number → allow (fail open) with console.warn("[Courier:rate] bad limiter reply")
// courierEvents.CHANNEL = `${queuePrefix()}:courier-events`  (e.g. "bull-production:courier-events"); API and worker share queuePrefix()
// integrationState.recordAccountEvent / pause paths: publishHealth only when toHealth() differs from the last published value
//   (compare authStatus, pauseReason, pausedUntil, providerSuspended, alerts codes)
// stalled booking event message: "Steadfast did not answer while booking; checking whether the parcel exists" (was "booking")
// reconcile sweep: before adding a job, skip when a job for that shipment exists in any live state (getJob by the
//   current-minute id AND the previous-minute id); after selecting a row, bump reconcile.nextAt by +5 min so a poison row
//   is not first again next sweep
// probe: only COURIER_AUTH_FAILED / COURIER_RESTRICTED / COURIER_LOCKED_OUT results count against the 3-per-10-min probe budget
// balance: current_balance null, "" or non-numeric → balance null (the dashboard shows "—")
// non-courier crons: acquireCronLock("p:cron:reconcile-payments", 240), ("p:cron:purge-audit-logs", 3000), ("p:cron:clean-temp-files", 3000)
//   (TTL below each schedule's interval; read each job's cron expression and keep TTL < interval; a skipped run returns { result: "locked" })
```

**Test cases**
1. Rate limiter: a stubbed `eval` resolving `"nan"` → the call proceeds, one fixed warning.
2. Events: with `NODE_ENV=test` the channel is `bull-test:courier-events`; a publish on the old bare channel is not received by the bridge.
3. Health: three consecutive 401 events → one `courier:integration-status` publish, not three. A change of pause reason → a second publish.
4. Reconcile sweep: worker down (no consumer), three sweeps 5 min apart → one job per shipment in the queue, not three. A row that throws every time is not the first row selected on the next sweep.
5. Probe: two `ping` timeouts do not block a third probe in the same 10 min; two 401s do.
6. Balance: fixture with `current_balance: null` → `{ balance: null }`.
7. Each non-courier cron: two calls with the same injected `redis` → the second returns `locked` and does no work; Redis down → `locked` (fail closed).
8. Generator: `TEST_INVENTORY.md` shows the audit flag on the book row and not on the preview row (regenerate and assert by reading the rows in a unit test of the generator's row builder).
9. The weak `courierEvents` assertions (Sprint 3 minor) assert exact payload fields instead of `toBeDefined`.

**TDD steps**
1. Tests first; run the touched files (fail).
2. Implement; green.
3. `npx jest tests/integration/courierCron.test.js tests/integration/shipmentNotify.test.js tests/worker/courier.worker.test.js tests/integration/commerce.routes.test.js --forceExit`.

**Acceptance:** every Sprint 2–3 backend minor in the Sprint 4 Deferred row is fixed or has a Deferred row here; every cron in the API process takes a lock.

**Commit:** `fix(courier): Sprint 2–3 hardening minors; cron locks for payment reconcile, audit purge and temp cleanup`

## Task 9: Test hygiene — courier flakes, the reports.smoke day bug, the status drift fixture, Sprint 4 test minors

**Goal:** Make the courier suites reliable under `--maxWorkers=4`, fix the reports.smoke UTC-day bug, add the N5 drift fixture, and close the Sprint 4 T15 test minors.

**Files**
- Modify: `backend/tests/integration/shipmentReconcile.test.js`, `backend/tests/worker/bulkChunk.test.js`, `backend/tests/worker/courier.worker.test.js`, `backend/tests/integration/migration021.test.js` (isolation fixes found by diagnosis)
- Create: `backend/tests/helpers/day.js`
- Modify: `backend/tests/integration/reports.smoke.test.js`
- Create: `backend/tests/fixtures/steadfast/status-table.json`, `backend/tests/unit/steadfastStatusDrift.test.js`
- Create: `dashbaord/src/components/courier/shipmentMetaDrift.test.ts`
- Modify: `dashbaord/src/components/courier/hooks/useCopyCode.ts` test file (create `useCopyCode.test.ts` if absent), the Sprint 4 announce-reset and loose filter assertions in `ShipmentsTable.test.tsx` / `NeedsAttentionTable.test.tsx`

**Interfaces**
```js
// tests/helpers/day.js
dhakaDay(date = new Date()) → "YYYY-MM-DD"   // Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka", ... })
// reports.smoke.test.js: const today = dhakaDay(); the "end of today" bodies use `${today}T23:59:59.999+06:00`
// status-table.json: { "source": "steadfastStatus.mapStatus", "statuses": { "<word>": "<our status>", ... } }
//   every STEADFAST_STATUSES and STEADFAST_RETURN_STATUSES word, plus "unknown"
```

**Steps and test cases**
1. Diagnose each flake: run `for i in 1 2 3 4 5; do npx jest tests/integration/shipmentReconcile.test.js tests/worker/bulkChunk.test.js tests/worker/courier.worker.test.js tests/integration/migration021.test.js --maxWorkers=4 --forceExit 2>&1 | tail -5; done | tee <path>` alongside a parallel `npx jest tests/integration --maxWorkers=4 --forceExit` to create load. Record the cause per file (shared Redis keys without a tenant or test prefix, wall-clock waits, a queue not drained between tests, an index-count assertion racing `createTenantIndexes`). Fix the test (own prefixes, `eventually` with explicit predicates instead of fixed sleeps, drain/obliterate in `afterEach`, count only the indexes it declares). No product change unless the diagnosis finds a product bug; then stop and report.
2. `dhakaDay`: `dhakaDay(new Date("2026-12-24T18:30:00Z"))` → `"2026-12-25"`; `dhakaDay(new Date("2026-12-24T17:59:59Z"))` → `"2026-12-24"` (unit test in `tests/unit/day.test.js`).
3. `reports.smoke.test.js` no longer depends on the hour: its bodies are built by a small `rangeBodies(day)` function inside the file; an added case calls `rangeBodies(dhakaDay(new Date("2026-12-24T19:30:00Z")))` and asserts every `endDate` starts with `2026-12-25` (no fake timers: they would stall the in-memory Mongo).
4. `steadfastStatusDrift.test.js`: for every word in the fixture, `mapStatus(word).status` equals the fixture value; the fixture has exactly the words of `STEADFAST_STATUSES ∪ STEADFAST_RETURN_STATUSES ∪ {"unknown"}`.
5. `shipmentMetaDrift.test.ts`: reads `../../../../backend/tests/fixtures/steadfast/status-table.json` with `fs` (vitest node APIs) and asserts `courierStatusOf(word)` equals the fixture value for each word; and our own status words pass through.
6. Sprint 4 T15 minors: a `useCopyCode` test (copies, announces "Copied", resets after 2 s with fake timers); the announce-reset test asserts the live region empties; filter assertions name exact rows instead of `length > 0`.
7. Gate: the loop in step 1 shows 5 / 5 green for each of the four files.

**Acceptance:** the four courier flakes pass 5 / 5 under load; reports.smoke no longer depends on the hour; status drift between backend and dashboard fails a test.

**Commit:** `test(courier): isolate reconcile, bulk-chunk, worker and 021 suites; Dhaka day in reports smoke; status table drift fixture`

---

# Part B — Alerts and the legacy transition (`developement`)

## Task 10: Alerts wiring — owner email on a newly raised health alert

**Goal:** FR-OP-5 "email to owner" (Sprint 5 Deferred row) through the existing email queue, plus the `WEBHOOK_UNSIGNED` threshold and the Sprint 5 T10 inline-require minor.

**Files**
- Create: `backend/src/service/couriers/courierAlertMail.js`
- Modify: `backend/src/jobs/courierHealth.job.js` (threshold; call the mailer on a new raise; comment the inline require in the probe or hoist it)
- Modify: `backend/src/service/couriers/bulkBooking.service.js` (`rateAlert` also mails on a new `BULK_FAILURE_RATE` raise)
- Create: `backend/tests/integration/courierAlertMail.test.js`
- Modify: `backend/tests/integration/courierNightlyHealth.test.js`

**Interfaces and exact values**
```js
// courierAlertMail.js — never throws; fixed-text warnings only
const ALERT_TEXT = {
  NO_SUCCESS_2H: "No answer from Steadfast for 2 hours. Tracking may be out of date.",
  BULK_FAILURE_RATE: "Many orders in the last bulk booking failed.",
  WEBHOOK_UNSIGNED: "Steadfast's last webhooks failed the signature check. Generate a new token and paste it into Steadfast.",
  WEBHOOK_SILENT: "No signed webhooks for 24 hours. Polling keeps statuses current.",
};
alertJobId(tenantId, code, now) → `courier-alert-${tenantId}-${code}-${dhakaDaySlot(now)}`
mailAlert(code, { tenantId = getTenantId(), now = new Date(), queue = emailQueue } = {}) → "queued" | "off" | "no-owner-email" | "failed"
  // COURIER_ALERT_EMAIL === "off" → "off"
  // owner: runAsPlatform(Tenant.findById(tenantId).select("ownerUserId name")) → User.findById(ownerUserId).select("email") (in the tenant)
  // no email → "no-owner-email"
  // queue.add("send-courier-alert", { to, subject: `Steadfast alert: ${storeName}`, html }, { jobId: alertJobId(...) })
  // html: escaped store name, the ALERT_TEXT sentence, "Open Courier Settings: /courier/settings", and nothing else
// courierHealth.job.js: apply(code, on): when setAlert(...) returns truthy (newly raised) → await mailAlert(code, { tenantId, now })
//   WEBHOOK_UNSIGNED raised when the 24 h count of signature failures is >= 3 (was > 0)
```

**Test cases** (`courierAlertMail.test.js`; the email queue's `add` is spied; no SMTP)
1. A newly raised `NO_SUCCESS_2H` → one `add` with `to` = the owner's email, subject `Steadfast alert: <store name>`, the exact sentence in `html`, and jobId `courier-alert-<tenantId>-NO_SUCCESS_2H-<yyyymmdd>`.
2. The alert already raised (second health run) → no `add`. A clear then a re-raise on the same Dhaka day → `add` called with the same jobId (BullMQ dedupes; assert one job in the queue).
3. Owner without an email → `no-owner-email`, no `add`, the alert still set. `COURIER_ALERT_EMAIL=off` → `off`.
4. `add` rejects → `failed`, the health run continues, one fixed warning without the error object.
5. Security: the html and the job data contain no API key, secret, webhook token, phone or address (canaries from the settings fixture and a shipment with a recipient; JSON-stringify the job data).
6. `BULK_FAILURE_RATE`: a batch finishing with > 20 % failed raises and mails once.
7. `courierNightlyHealth.test.js`: 2 signature failures in 24 h → no `WEBHOOK_UNSIGNED`; 3 → raised.
8. The email worker processes `send-courier-alert` with its existing `processEmailJob` (it reads `to, subject, html`): one worker-level test with `sendEmail` mocked.

**TDD steps**
1. Tests first; `npx jest tests/integration/courierAlertMail.test.js tests/integration/courierNightlyHealth.test.js --forceExit` (fail).
2. Implement; green.
3. `npx jest tests/worker/email.worker.test.js tests/integration/shipmentBulk.test.js --forceExit`.

**Acceptance:** an owner with an email learns of each alert once per day; no secret or personal data is mailed.

**Commit:** `feat(courier): email the store owner when a courier health alert is raised; three signature failures before WEBHOOK_UNSIGNED`

## Task 11: Legacy deprecation headers and the 410 retirement gate

**Goal:** FR-MG-2 (legacy routes keep working, with `Deprecation`) and the FR-MG-3 410 window, per the Rulings.

**Files**
- Create: `backend/src/middleware/legacyCourier.middleware.js`
- Modify: `backend/src/routes/api/courier.api.js` (the two Steadfast routes)
- Modify: `backend/src/routes/api/merchant.api.js` (all five)
- Modify: `backend/src/routes/api/courierReturn.api.js` (both)
- Modify: `backend/src/constant/constant.js` (`GONE: 410`)
- Modify: `backend/src/middleware/courierLegacyProxy.middleware.js` (drop its own `res.set("Deprecation", ...)`; the new middleware sets it for every store)
- Create: `backend/tests/integration/legacyRetirement.test.js`
- Modify: `backend/tests/integration/courier.test.js` (header assertions on the existing legacy cases)

**Interfaces and exact values**
```js
// legacyCourier.middleware.js
const legacyRetired = () => process.env.COURIER_LEGACY_RETIRED === "true"; // read per request
deprecated(successorPath) → (req, res, next) => { res.set("Deprecation", "true");
  res.set("Link", `<${BASE}${successorPath}>; rel="successor-version"`); next(); }   // BASE = process.env.BASE_URL || "/api/v1"
retireGate(req, res, next) → legacyRetired()
  ? next(new customError("This screen was replaced by Steadfast shipping. Use Courier → Ready to ship.", statusCodes.GONE, "LEGACY_RETIRED"))
  : next()
// successors:
//   POST /courier/steadfast-create-order       → "/shipments"
//   POST /courier/steadfast-bulk-create-orders → "/shipments/bulk"
//   /merchant/* (five routes)                  → "/courier/settings/steadfast"
//   POST /courier-return/create-courier-return → "/shipments/returns"
//   GET  /courier-return/get-all-courier-returns → "/shipments/returns"
// chain order: deprecated(...), retireGate, then the existing authGuard, authorize, proxy / refuseCourierV2, controller.
// If tests/contract/routeMatrix.test.js requires authGuard first in a protected chain, place both right after authGuard instead
// and say so in the commit body.
```

**Test cases** (`legacyRetirement.test.js`)
1. Switch off, flag-off store: `POST /courier/steadfast-create-order` reaches the legacy handler (nock Steadfast as `courier.test.js` does), and the response carries `Deprecation: true` and `Link: </api/v1/shipments>; rel="successor-version"`. The same headers on a 401 (no token) and a 404 (Merchant not found).
2. Switch off, v2 store: the proxy answers as in Sprint 5 with the same two headers (exactly one `Deprecation` header).
3. Switch off: every `/merchant/*` route and both `/courier-return/*` routes carry the headers with their successor; `GET /merchant/get-all-merchants` still lists.
4. `COURIER_LEGACY_RETIRED=true`: each of the nine routes answers 410 `{statusCode: 410, code: "LEGACY_RETIRED", message: <exact text>}` for a flag-off store and a v2 store, with the headers, and **zero** Steadfast requests and no Merchant / stock writes.
5. `COURIER_LEGACY_RETIRED=true`: the legacy Steadfast webhook (`POST /hooks/steadfast/:key` for a flag-off store with a valid Bearer) still answers 200 (not gated); Pathao routes are unaffected (`POST /courier/pathao-create-order` not 410).
6. Switching the env back to unset between two requests in one test (no restart) restores normal answers.
7. The `/courier/steadfast-*` cases in `courier.test.js` assert the headers; its `test.failing` "[BUG-073]" stays failing for flag-off stores.

**TDD steps**
1. Tests first; `npx jest tests/integration/legacyRetirement.test.js tests/integration/courier.test.js --forceExit` (fail).
2. Implement; green.
3. `npx jest tests/contract --forceExit` (route matrix, envelope, OpenAPI: the 410 is documented in Task 21; if `openapi.test.js` fails on an undocumented 410, add the 410 to the overrides now and leave the rest to Task 21).

**Acceptance:** every retiring route announces its successor; one env switch turns them into 410s for everyone and back without a restart; the webhook and Pathao are untouched.

**Commit:** `feat(courier): Deprecation and successor headers on legacy courier routes; COURIER_LEGACY_RETIRED 410 gate (off by default)`

## Task 12: Migration 024 — purge Steadfast Merchant secrets (written, tested, not run)

**Goal:** database-design §7 migration 024 and FR-MG-3 "secrets purged", as an opt-in migration the default runner never applies.

**Files**
- Create: `backend/src/migrations/024-purge-merchant-secrets.js`
- Modify: `backend/src/migrations/runner.js` (`OPT_IN_MIGRATIONS`, `only`, `confirmIrreversible`)
- Modify: `backend/src/migrations/cli.js` (`--only <name>`, `--confirm-irreversible`)
- Create: `backend/tests/integration/migration024.test.js`
- Modify: `backend/tests/integration/migrations.test.js`

**Interfaces and exact values**
```js
// 024-purge-merchant-secrets.js
module.exports = { name: "024-purge-merchant-secrets", irreversible: true,
  up: async ({ tenant, now = new Date() }) => runForTenant(tenant._id, () => purge({ now })) }
purge({ now }) → { matched, purged, down: "Not reversible by design: Steadfast Merchant secrets were removed (database-design §7). Restore from the pre-migration backup if needed." }
  // raw driver write (bypasses the schema's required merchantSecret), tenant-scoped filter:
  // Merchant.collection.updateMany(
  //   { tenantId, serviceProvider: { $regex: /^steadfast$/i }, purgedAt: { $exists: false } },
  //   [{ $set: { merchantID: { $concat: ["purged-", { $toString: "$_id" }] }, isActive: false, purgedAt: now } },
  //    { $unset: ["merchantSecret", "webhookSecret", "access_token", "refresh_token", "token_expiry"] }])
  // Pathao documents never match. Ids, baseURL and serviceProvider stay for history.
// runner.js
const OPT_IN_MIGRATIONS = [require("./024-purge-merchant-secrets")];
runMigrations({ tenantSlug, force, only = null, confirmIrreversible = false })
  // only === null → MIGRATIONS only (never OPT_IN)
  // only === "<name>" → that one migration from MIGRATIONS or OPT_IN_MIGRATIONS;
  //   an irreversible one without confirmIrreversible → throw Error("024-purge-merchant-secrets is irreversible: add --confirm-irreversible after a backup")
// cli.js: --only <name>, --confirm-irreversible
```

**Test cases**
1. Tenant A with one Steadfast Merchant (`merchantID "test-api-key"`, `merchantSecret "test-secret-key"`, `webhookSecret`) and one Pathao Merchant → `purged 1`; the Steadfast doc has `merchantID "purged-<_id>"`, no secret fields, `isActive false`, `purgedAt`; the Pathao doc is byte-identical to before.
2. Re-run → `matched 0`. Tenant B's Steadfast Merchant is untouched by A's run.
3. A stored document anywhere in the test DB still containing `test-secret-key` after the run → none (scan `merchants`).
4. `runMigrations({tenantSlug})` (no `only`) applies every default migration and **not** 024 (no `migrations` record named 024). `only: "024-purge-merchant-secrets"` without `confirmIrreversible` → throws the exact message, nothing purged. With it → applied and recorded.
5. Pathao still books after the purge: `courier.controller.resolveMerchant("pathao", <pathao merchant id>)` still returns the Pathao document (unit-level call inside the tenant).

**TDD steps**
1. Tests first; `npx jest tests/integration/migration024.test.js tests/integration/migrations.test.js --forceExit` (fail).
2. Implement; green.
3. `npx jest tests/integration/courier.test.js --forceExit` (Pathao cases green).

**Acceptance:** 024 exists, is tested, removes every Steadfast Merchant secret including the key in `merchantID`, leaves Pathao alone, and cannot run by accident.

**Commit:** `feat(courier): migration 024 purges Steadfast Merchant secrets, opt-in only with --confirm-irreversible`

## Task 13: Dashboard — old routes redirect for courierV2 stores, permission labels, seller help text

**Goal:** sprint-06 Frontend rows "Redirect old routes" (v2 stores only on `developement`) and "Fix permission labels", plus the seller help text.

**Files**
- Create: `dashbaord/src/components/routes/LegacyCourierRoute.tsx` (+ `LegacyCourierRoute.test.tsx`)
- Modify: `dashbaord/src/App.tsx` (wrap the five legacy routes)
- Modify: `dashbaord/src/components/tables/CourierTable/CourierTable.tsx` (prop `steadfastHidden`)
- Modify: `dashbaord/src/pages/Courier/CreateCourierDelivery.tsx` (passes `steadfastHidden` for v2 stores; note link)
- Modify: `dashbaord/src/lib/permissionCatalog.ts` (+ `permissionCatalog.test.ts`)
- Modify: `dashbaord/src/pages/RolePermission/AssignRolePermission.tsx`, `CreateUserPermission.tsx` (display `moduleLabel`, show action hints)
- Create: `dashbaord/src/components/courier/CourierHelp.tsx` (+ test)
- Modify: `dashbaord/src/pages/Courier/CourierSettingsPage.tsx`

**Interfaces and exact values**
```tsx
// LegacyCourierRoute.tsx
export default function LegacyCourierRoute({ to, keep = false, children }: { to: string; keep?: boolean; children: ReactNode })
  // useFeature("courierV2") && !keep → <Navigate to={to} replace />; otherwise children (unchanged legacy page)
// App.tsx mapping
//   /courier                  → /courier/settings
//   /courier-merchant-list    → /courier/settings
//   /update-merchant/:id      → /courier/settings
//   /courier-return-list      → /courier/returns
//   /create-courier-delivery  → /courier/ready, keep = useFeature("couriers.pathao")
// CreateCourierDelivery for a v2 store with Pathao: <CourierTable steadfastHidden /> and a note
//   "Steadfast parcels are booked from Courier → Ready to ship." with a link to /courier/ready
// CourierTable steadfastHidden: the courier select lists only Pathao and defaults to it

// permissionCatalog.ts
export const MODULE_LABELS: Record<string, string> = { "Courier Merchant": "Courier Settings" };
export const moduleLabel = (name: string): string => MODULE_LABELS[name] ?? name;
export const ACTION_HINTS: Record<string, Partial<Record<Action, string>>> = {
  "Courier Delivery": { view: "See shipments, overview and payouts", add: "Book parcels", edit: "Retry, cancel request, refresh, change COD" },
  "Courier Return":   { view: "See returns", add: "Recall a parcel", edit: "Confirm returned items (adds stock)" },
  "Courier Merchant": { view: "See courier settings and logs", edit: "Save keys, test, make a webhook token" },
};
// group label "Courier & Merchant" → "Courier"; actionsForModule unchanged on developement
```
```tsx
// CourierHelp.tsx — a <details> with <summary>How Steadfast shipping works</summary> and this list, verbatim:
// 1. "Connect your Steadfast account with your API key and secret key, then press Test."
// 2. "Book parcels from Courier → Ready to ship, one order or many at once."
// 3. "Statuses update by themselves every 30–60 minutes, and within minutes once the webhook is set up."
// 4. "A returned parcel goes back into stock only when you confirm what came back."
// 5. "Payouts and COD are read from Steadfast every night."
```

**Test cases**
1. `LegacyCourierRoute`: v2 store at `/courier-merchant-list` → lands on `/courier/settings` (MemoryRouter, assert the settings page heading); flag-off store → the legacy page renders.
2. v2 store with Pathao at `/create-courier-delivery` → the page stays, the courier select has no "SteadFast" option (query by role `combobox` and its options), and the note link points to `/courier/ready`. v2 store without Pathao → redirected to `/courier/ready`.
3. `/update-merchant/abc` for a v2 store → `/courier/settings`; `/courier-return-list` → `/courier/returns`; `/courier` → `/courier/settings`.
4. Flag-off store: all five legacy routes render their legacy pages exactly as before (one assertion per route on its existing heading text).
5. `permissionCatalog.test.ts`: `moduleLabel("Courier Merchant") === "Courier Settings"`; the group label is "Courier"; `actionsForModule` unchanged; every `ACTION_HINTS` module exists in the group.
6. AssignRolePermission shows "Courier Settings" (not "Courier Merchant") and each courier action toggle has its hint as accessible description (`toHaveAccessibleDescription`).
7. `CourierHelp`: collapsed by default; the summary is keyboard-operable; expanded shows the five sentences.

**TDD steps**
1. Tests first; `npx vitest run src/components/routes src/lib/permissionCatalog.test.ts src/components/courier/CourierHelp.test.tsx src/pages/Courier` (fail).
2. Implement; green. Run `unslop` on CreateCourierDelivery, CourierSettingsPage and the two role pages.
3. `npx vitest run src/layout src/pages/RolePermission`; `npx tsc -b`.

**Acceptance:** v2 staff following an old bookmark land on the new screen; flag-off stores see no change; the role screens use "Courier Settings" with plain action hints; sellers have a five-line explanation.

**Commit:** `feat(dashboard): old courier routes redirect for courierV2 stores, Courier Settings label and action hints, Steadfast help panel`

## Task 14: Dashboard accessibility batch (courier lists, charts, banners, sidebar, logs, platform card)

**Goal:** Close the Sprint 5 a11y minors: table semantics on the courier lists (T16), chart contrast (T16), the unbounded `providerSuspended` message (T14), the sidebar badge `role="status"` (final M11), the seller logs column headers / platform View focus ring / tabs without a tabpanel link (T17), the `aria-label` on a span (T14), the dash `aria-label` without a role (T16) and two-sentence notices (T14).

**Files**
- Modify: `dashbaord/src/components/tables/CourierTable/{ShipmentsTable,ReadyToShipTable,NeedsAttentionTable,ReturnsTable}.tsx`
- Modify: `dashbaord/src/components/courier/logs/IntegrationLogs.tsx`, `dashbaord/src/components/courier/finance/PayoutsAndCod.tsx`
- Modify: `dashbaord/src/components/courier/overview/DailyChart.tsx`
- Modify: `dashbaord/src/components/courier/CourierAuthBanner.tsx`
- Modify: `dashbaord/src/layout/AppSidebar.tsx`
- Modify: `dashbaord/src/pages/PlatformConsole/CourierHealthCard.tsx`
- Modify: `dashbaord/src/components/orders/OrderTable.tsx` (CourierCell sr-only text; find the exact path with `grep -rn "CourierCell" dashbaord/src`)
- Modify: the matching `*.test.tsx`

**Exact values**
- Desktop lists (≥ 768 px) that are CSS-grid `div`s get ARIA table roles: container `role="table"` with `aria-label` ("Shipments", "Ready to ship", "Needs attention", "Returns", "Integration logs", "Payouts"), header row `role="row"` with `role="columnheader"` cells, each data row `role="row"` with `role="cell"` children; the row's action cell stays a cell containing buttons. Mobile card lists are unchanged.
- DailyChart: each series colour has ≥ 3:1 contrast against the chart background in light and dark mode (pick from the existing palette tokens; the "Booked" series was the failing one); the visually hidden table already present stays.
- `providerSuspended`: the quoted Steadfast text is cut at 160 characters with "…" and the full text goes in `title`; the sentence becomes `Steadfast has paused bookings: "<text>". We'll retry automatically.` (unchanged wording).
- Sidebar badge: remove `role="status"`; the link's accessible name becomes "Needs attention, 7 items" (`aria-label` on the link; the badge text `aria-hidden`).
- CourierCell: replace `aria-label` on the `span` with visible pill text plus an `sr-only` suffix when the pill shows only a short form.
- The dash placeholder "—" with an `aria-label` gets `role="img"` or is replaced by `<span aria-hidden>—</span><span className="sr-only">Not available</span>`.
- Notices that are two sentences become one (list them in the commit body).
- CourierHealthCard View button: `focus-visible:ring-2` like the kit buttons; the tabs get `aria-controls` → tabpanel `id`, and the panel `role="tabpanel"` with `aria-labelledby`.

**Test cases**
1. Each of the six lists at desktop width: `getByRole("table", {name})`, `getAllByRole("columnheader")` with the visible header texts, and the first data row's cells by `getAllByRole("cell")`.
2. Banner with a 400-character suspension message: visible text ≤ 160 characters plus "…", and `title` holds the full text.
3. Sidebar: no element with `role="status"` inside the nav; the attention link's name is "Needs attention, 7 items".
4. CourierHealthCard: tab `aria-controls` matches the panel id; the View button has the focus-ring class.
5. DailyChart: a unit test of the colour constants against the computed contrast helper (write `contrastRatio(hexA, hexB)` in the test file) ≥ 3 for each series in both themes.
6. OrderTable courier cell: no `span[aria-label]`; the pill text is visible.

**TDD steps**
1. Tests first; run the touched test files (fail).
2. Implement; green; run `unslop` on the six lists, the Overview chart and the platform card.
3. `npx vitest run src/components/courier src/components/tables src/layout src/pages/PlatformConsole`; `npx tsc -b`.

**Acceptance:** screen-reader users get real table navigation on every courier list, a quiet sidebar, bounded banners and linked tabs; charts meet contrast.

**Commit:** `fix(dashboard): table semantics on courier lists, chart contrast, bounded suspension banner, quiet attention badge, linked platform tabs`

## Task 15: Dashboard polish batch (bulk progress, Sprint 3–4 dashboard minors, one money helper)

**Goal:** Close the remaining dashboard minors: Sprint 4 M2 (stale batch-progress patch), M3 (progress bar name), M4 ("groups of 100"), M5 (H4 502 wording), T9 (Modal Escape guard, kit Alert, ShipmentPanel test router wrap, QUIET `transition-all`), T10 (counts failure silent), T13 (just-queued orders stay selectable), the Sprint 3 dashboard minors (modal focus trap not pulling focus back from `body`; retry-row tooltip drops field messages; skeleton replaces the list on filter change; badge shows "Auth failed" during a lock-out), and Sprint 5 T16 (two money helpers, double border).

**Files**
- Modify: `dashbaord/src/components/courier/hooks/useCourierSocket.tsx` (M2)
- Modify: `dashbaord/src/components/courier/bulk/BulkProgressModal.tsx` (M3), `BulkConfirmModal.tsx` (M4)
- Modify: `dashbaord/src/components/tables/CourierTable/ReadyToShipTable.tsx` (M5, T13, retry tooltip, skeleton)
- Modify: `dashbaord/src/components/courier/ShipmentDetailModal.tsx` (T9 Escape guard, kit Alert), `courierUi.ts` (QUIET transition), `ShipmentPanel.test.tsx` (router wrap)
- Modify: `dashbaord/src/components/courier/useFocusTrap.ts` (focus back from `body`)
- Modify: `dashbaord/src/pages/Courier/Shipments.tsx` or the tab component that renders counts (T10)
- Modify: `dashbaord/src/components/courier/SteadfastSettings.tsx` (badge during lock-out)
- Modify: `dashbaord/src/components/courier/money.tsx` and its importers (one helper), `finance/PayoutsAndCod.tsx` (double border)
- Modify: the matching tests

**Exact values**
- M2: a `courier:batch-progress` patch is applied only when its done-count (`booked + failed + skipped + checking`) is ≥ the cached one; it is always followed by the invalidate.
- M3: progress bar `aria-label="Processed so far"`.
- M4: confirm copy "We'll book them in groups. You can close this window; booking continues." (no number).
- M5: the H4 502 alert headline is the MAY_HAVE_STARTED note "Some orders may have been sent. Check Shipments before booking again."; the server message moves below it.
- T13: after a 202, the orders that were queued are removed from the selection (the rest stay selected).
- Retry-row tooltip: shows each `data.fields` message, one per line, after the main message.
- Skeleton: on a filter change with data already shown, keep the old rows with `aria-busy="true"` on the list and a small inline spinner; the skeleton only shows on the first load.
- Badge during a lock-out (`pauseReason "lockout"`): "Paused" with the tooltip "Steadfast paused this key after failed attempts. It reopens at <time>." instead of "Auth failed".
- Escape guard: ShipmentDetailModal closes on Escape only when it is the top-most open dialog (a child modal open → Escape closes the child only).
- Focus trap: when focus is on `body` (e.g. after a click outside), Tab moves to the first focusable element in the dialog.
- T10: when the counts request fails, the tabs show no number and a visually hidden "Counts unavailable" on the tab list.
- Money: `takaRounded` is the one helper; `orderMeta.taka` stays for order screens; courier files import only `takaRounded`.

**Test cases:** one test per bullet above in the component's existing test file (14 cases), each asserting the exact text, attribute or call.

**TDD steps**
1. Tests first; run the touched test files (fail).
2. Implement; green; `unslop` on Ready to ship, the bulk modals and the shipment detail.
3. `npx vitest run src/components/courier src/components/tables`; `npx tsc -b`.

**Acceptance:** every dashboard minor from Sprints 3–5 is fixed or has a Deferred row.

**Commit:** `fix(dashboard): bulk progress ordering and copy, selection after queueing, focus and Escape handling, lock-out badge, one courier money helper`

---

# Part C — Security, failure recovery and load (`developement`)

## Task 16: Steadfast stub server

**Goal:** testing-strategy §3 item 2 and step-by-step-workflow §3: a local HTTP Steadfast for the load test, the rehearsal and manual work.

**Files**
- Create: `backend/scripts/steadfastStub.js`
- Create: `backend/tests/unit/steadfastStub.test.js`
- Modify: `backend/package.json` (`"stub:steadfast": "node scripts/steadfastStub.js"`)

**Interface**
```js
// steadfastStub.js — Express app; in-memory; answers from tests/fixtures/steadfast shapes; binds 127.0.0.1 only
createStub({ latencyMs = 0, rpmPerKey = 1000, now = () => new Date() } = {}) → {
  app, listen(port = 4010) → Promise<server>, close(),
  stats() → { requests, byKeyPerMinute: { [apiKeyLast4]: { [minute]: n } }, createsByInvoice: { [invoice]: n }, maxPerKeyPerMinute },
  setMode(mode)  // "ok" | "html502" (every route returns the html_gateway_error.html fixture with 502) | "timeout" (never answers)
  advance(consignmentId, status) // sets the stored status; optional webhook (below)
  reset()
}
// routes under /api/v1 (headers Api-Key / Secret-Key required, else 401 like the fixture):
//   POST /create_order, POST /create_order/bulk-order/extended ({data:[...]} ≤ 500; duplicate invoice → the duplicate fixture item),
//   GET /status_by_cid/:id, /status_by_invoice/:invoice, /status_by_trackingcode/:code,
//   GET /status_with_return_status_by_cid/:id (if the provider calls it; mirror the provider's client),
//   GET /get_balance, GET /payments, GET /payments/:id, GET /parcel_states/:state,
//   POST /create_return_request, GET /get_return_requests, GET /trackings/:invoice (if used)
//   per key above rpmPerKey/min → the 429 fixture
// helpers: POST /__advance/:cid/:status with body { webhookUrl, token } → stores the status and, when given, POSTs a
//   delivery_status webhook signed like Steadfast: Authorization Bearer <token>, X-Signature = hex HMAC-SHA256(raw, token),
//   Idempotency-Key, User-Agent "Steadfast-Webhook/1.0"; GET /__stats; POST /__mode/:mode; POST /__reset
// CLI: `node scripts/steadfastStub.js --port 4010 --latency 150` prints "Steadfast stub on http://127.0.0.1:4010/api/v1" and
//   never prints a key or token
```

**Test cases** (`steadfastStub.test.js`, supertest against `createStub().app`; no network)
1. `create_order` with the request fixture → 200 with a numeric `consignment_id` and `tracking_code`; `stats().createsByInvoice[invoice] === 1`; a second create of the same invoice → the duplicate fixture shape.
2. Bulk with 3 items, one duplicate invoice → mixed `success` / `error` items matched by invoice (the `bulk_extended.mixed.json` shape).
3. Status by cid after `advance(cid, "delivered")` → `delivery_status: "delivered"`.
4. Missing `Api-Key` → 401 fixture. 1,001 requests in one minute for a key with `rpmPerKey: 1000` → the 1,001st is the 429 lock-out fixture; `maxPerKeyPerMinute` is 1,001.
5. `setMode("html502")` → every route answers 502 HTML; `setMode("ok")` restores.
6. `__advance` with a `webhookUrl` (a local express receiver in the test) posts a body whose `X-Signature` verifies with `tests/helpers/webhook.js` `signWebhook(raw, token)`, with `Idempotency-Key` and the user agent.
7. The real provider talks to it: `steadfastProvider.book(ctx with baseUrl http://127.0.0.1:<port>/api/v1, ...)` books and parses (the stub listening on an ephemeral port; `nock.enableNetConnect(/127\.0\.0\.1/)`).
8. Captured console output of a run contains neither `test-api-key` nor the webhook token.

**TDD steps**
1. Tests first; `npx jest tests/unit/steadfastStub.test.js --forceExit` (fails: module not found).
2. Implement; green.
3. Manual smoke: `node scripts/steadfastStub.js --port 4010` prints the line; stop it with Ctrl-C (no pkill).

**Acceptance:** the stub books, tracks, refuses, rate-limits, fails on demand and signs webhooks like Steadfast, and the real provider works against it.

**Commit:** `feat(courier): local Steadfast stub server for load tests, rehearsal and manual testing`

## Task 17: Security suite — log scan, secret-in-response scan, RBAC matrix, isolation matrix

**Goal:** sprint-06 Testing row 2, NFR-6, NFR-7, NFR-10, NFR-11, security-design T1–T5, T9, T11; DoD release item 2 (security). Also the Sprint 5 T12 `maskBody` minor.

**Files**
- Create: `backend/tests/security/canaries.js` (shared fixture builder)
- Create: `backend/tests/security/courierSecrets.test.js`
- Create: `backend/tests/security/courierRbacMatrix.test.js`
- Create: `backend/tests/security/courierIsolationMatrix.test.js`
- Modify: `backend/src/service/couriers/courierLogs.service.js` (`maskBody` masks a top-level string or a JSON-string value)
- Modify: `backend/tests/scripts/generateInventory.js` only if it must learn the `tests/security` folder

**Interfaces and exact values**
```js
// canaries.js
const CANARY = { apiKey: "SFKEY-CANARY-7f3a91", secretKey: "SFSECRET-CANARY-91bd04", webhookToken: "whk-CANARY-55c2e8a1",
  phone: "01799000111", address: "Canary Road 7, Dhaka" };
seedCanaryStore(ctx) → { tenant, owner, token, shipment, batch, payout, webhookEvent, returnShipment }  // courierV2 on, keys = canaries
scanForCanaries(text) → string[]  // which canaries (and any signature value captured during the run) appear in text
// signature canary: every X-Signature computed by the suite is pushed to a list and scanned for too
```

**Test cases**
- `courierSecrets.test.js` (console fully captured: `console.log/info/warn/error` spied; `process.stdout.write` spied):
  1. **Log scan.** Run every courier flow with nock: settings save, test, S1 read, S4 rotate (the token answer is the only allowed place), book single, preview, bulk (3 orders), refresh, check, a valid webhook, a bad-signature webhook, a wrong-Bearer webhook, cancel request, recall, receive, payouts sync, balance, COD CSV, S5 logs, P1, P2, the health job, the nightly job, the poll scheduler and one sync job in the worker. Afterwards `scanForCanaries(allConsoleOutput)` is empty. The address and phone may appear only masked (`017****0111` pattern).
  2. **Stored documents.** After case 1, every document in `courierapilogs`, `courierwebhookevents`, `auditlogs`, `shipmentevents`, `shipments`, `courierbatches`, `courierpayouts`, `courierintegrationstates` and the `migrations` collection, JSON-stringified, has no key, secret, token or signature canary (the address and phone are allowed only in `shipments.recipient` and order documents).
  3. **Queued jobs.** Every BullMQ job hash in the test Redis under the courier and email queue prefixes (`SCAN` + `HGETALL`, read `data`) has no canary of any kind.
  4. **Every courier response.** For each route from `routeInventory()` whose `fullPath` matches `/^\/api\/v1\/(courier|shipments|courier-finance|hooks\/steadfast|platform\/tenants\/:tenantId\/(courier|settings))/`, call it as the owner (platform routes as an operator) with the params from a `CALLS` map; body and headers (stringified) contain no canary, except S4's `token` field, which must equal the new token and no stored canary. A route that is neither in `CALLS` nor in an explicit `SKIP` map with a reason fails the test ("new courier route not covered: <method> <path>").
  5. **Settings never return secret values** (testing-strategy §2): S1 and the platform settings GET show `isSet` / `last4` only; `keyHash` and `webhookTokenRotatedAt` never appear.
  6. **Masking (NFR-11):** S5 for a non-owner returns `body: null`; for the owner, recipient phone / name / address keys are `"<redacted>"`. `maskBody("{\"phone\":\"01799000111\"}")` (a JSON string) and `maskBody("01799000111")` (a top-level string) return `"<redacted>"`.
  7. **TTL (NFR-10):** `CourierApiLog` and `CourierWebhookEvent` indexes include `expireAfterSeconds: 2592000` (30 days) on their time field.
- `courierRbacMatrix.test.js`:
  8. `EXPECTED` maps each courier route to its `[slug, action]` (from security-design §3 and the Sprint 5 Global Constraints). It must equal the `permission` the route inventory reads from each chain (the test fails if a route's permission changes without updating `EXPECTED`).
  9. For each route: a staff user holding every courier permission **except** that one gets 403; a user holding exactly that one gets anything but 401/403 (a 400, 404 or 422 from missing data is fine). Platform routes: a tenant owner token gets 401/403; an operator gets through. The webhook: any staff token is irrelevant (no staff auth); without a valid Bearer it is 401.
- `courierIsolationMatrix.test.js` (tenants A and B, each from `seedCanaryStore` with different canaries):
  10. Every `:id` route (shipment, batch, payout, events, receive, recall, cancel, refresh, check) with A's token and B's ids → 404, and B's documents unchanged (`updatedAt` equal).
  11. Every list route with A's token (shipments, ready, attention, returns, payouts, COD rows, logs, overview counts) contains none of B's ids or invoices.
  12. A signed webhook to A's key naming B's consignment id → stored for A, no change to B's shipment, no event for B.
  13. A `sync` job stamped with tenant A and B's `shipmentId` → result `skipped` / not found; B's shipment unchanged. A `webhook` job with A's tenant and B's event id → not found.
  14. P1 / P2 for A return A's health and logs only (no B ids).
  15. Redis keys written during cases 10–14 that carry a tenant id never carry B's id from A's requests.

**TDD steps**
1. Write the suite; run `npx jest tests/security --forceExit 2>&1 | tee <path>`. Expect case 6 to fail (maskBody) and possibly others. Any other failure is a **finding**: fix it in this task if it is a one-file change in courier code; otherwise stop and report with the exact route or document.
2. Fix `maskBody`; green.
3. `npx jest tests/contract tests/integration/isolation.test.js tests/integration/rbac.test.js --forceExit`.

**Acceptance:** the four scans pass; every courier route is covered or explicitly skipped with a reason; RBAC and isolation hold for every route and job.

**Commit:** `test(security): courier log, storage, queue and response secret scans; RBAC and tenant isolation matrices; mask top-level strings`

## Task 18: Failure-recovery suite — worker kill, Redis flush, Steadfast HTML 502

**Goal:** testing-strategy §5, NFR-4, NFR-15; DoD release item 2 (failure recovery).

**Files**
- Create: `backend/tests/recovery/workerKill.test.js`
- Create: `backend/tests/recovery/redisFlush.test.js`
- Create: `backend/tests/recovery/steadfastOutage.test.js`
- Modify: `backend/src/workers/courier.worker.js` only if `startCourierWorker(options)` does not already pass BullMQ options (`lockDuration`, `stalledInterval`, `concurrency`) through; then add the pass-through

**Test cases**
- `workerKill.test.js` (`useWorkerEnv`; worker A and B with `lockDuration: 1500`, `stalledInterval: 1000`):
  1. A bulk of 300 orders (3 chunks). Nock answers chunk 0 normally and holds chunk 1's request open (`.delay(60000)`). When chunk 1's items are `sending`, `await workerA.close(true)`. Start worker B. Within 30 s (`eventually`): the batch is finished; every order has exactly one non-failed Shipment; chunk 1's `sending` items were settled by reconcile through `status_by_invoice` (nock) with **no** second `create_order` for them; no item is `pending` or `sending`.
  2. A `sync` job interrupted the same way → the next scheduler run re-enqueues it (the claim's `nextPollAt` + 15 min has passed in the injected clock) and it completes once; one status event.
- `redisFlush.test.js`:
  3. 50 due shipments; scheduler run → 50 sync jobs; `FLUSHDB` on the test Redis; scheduler run again with `now + 16 min` → the jobs are rebuilt from `nextPollAt`; after the worker drains, each shipment has one poll and no duplicate events.
  4. A bulk batch whose chunk job is lost by `FLUSHDB` → `runBatchSweep` (Task 5) re-adds it; the batch completes; one Shipment per order.
  5. A stored webhook event not yet processed, then `FLUSHDB` → `runCourierHealth` re-enqueues it after 2 min (injected clock) and it is processed once.
  6. Cron locks are gone after the flush → the next scheduler run takes the lock and runs (no stuck lock).
- `steadfastOutage.test.js` (nock every Steadfast route with the `html_gateway_error.html` body and 502; injected clock):
  7. Over a simulated 10 minutes (three scheduler runs at +0, +5, +10 and worker drains): every sync fails, `sync.failures` grows with the Task 3 backoff, no `Shipment.status` changes, no status events, no API-log body contains HTML beyond the stored snippet limit.
  8. Health job at +2 h 15 min → `NO_SUCCESS_2H` raised (and Task 10's email queued). Restore nock to normal answers; the next poll succeeds; the next health run clears the alert.
  9. NFR-4: during the outage, `POST /order` (create a web order through the existing route) answers 201; `POST /shipments` answers 502/503 `COURIER_UNAVAILABLE` with the existing message, and the order is either free to book again or held by an `unknown_booking` that reconcile resolves after the outage (no second `create_order` for its invoice).
  10. Bulk during the outage → items `checking` / `failed` per the Sprint 4 rules, never booked twice after recovery.

**TDD steps**
1. Write the suite; `npx jest tests/recovery --forceExit 2>&1 | tee <path>`. Failures are findings: fix in this task when the fix is local to courier code and small; otherwise stop and report.
2. Green, then run the folder 3 times in a row to prove it is not flaky.
3. `npx jest tests/worker --forceExit`.

**Acceptance:** losing a worker, Redis data or Steadfast for 10 minutes loses no shipment state, books nothing twice, raises the alert, and recovers by itself.

**Commit:** `test(courier): failure-recovery suites for a killed worker, a flushed Redis and a Steadfast HTML 502 outage`

## Task 19: Load test script and report template

**Goal:** testing-strategy §4, NFR-1, NFR-2, NFR-3, NFR-5, NFR-8, NFR-17; DoD release item 2 (load). A script and a report template, not a jest suite (Rulings).

**Files**
- Create: `backend/perf/courier/loadTest.js` (CLI)
- Create: `backend/perf/courier/seed.js` (tenants, settings, shipments, orders)
- Create: `backend/perf/courier/metrics.js` (pure: percentiles, per-minute maxima, verdicts)
- Create: `backend/perf/courier/REPORT_TEMPLATE.md`
- Create: `backend/tests/unit/courierLoadMetrics.test.js`
- Modify: `backend/package.json` (`"perf:courier": "node perf/lib/guard.js && node perf/courier/loadTest.js"`)
- Modify: `backend/.gitignore` (`perf/courier/out/`)

**Interface and exact values**
```text
npm run perf:up                      # existing perf stack (Mongo 27018 replica set, Redis 6380)
npm run perf:courier -- [flags]      # assertPerfTarget() first; refuses a non-local or non-"perf" database
Flags (defaults = scaled down; full figures in brackets):
  --tenants 20 [200]  --parcels 2000 [30000]  --workers 2 [4]  --concurrency 5
  --batches 2 [10]  --batchSize 100 [500]  --webhooks 500 [5000]  --webhookRps 50 [200]
  --listShipments 5000 [50000]  --minutes 15 [60]  --stubLatencyMs 150  --chaos false
Run: start the stub (Task 16) in-process on an ephemeral port; seed tenants (courierV2 on, baseUrl = stub, distinct fake keys
"perf-key-<n>"), parcels spread across tenants as booked / in_transit with nextPollAt due over the first 10 minutes, and one tenant
with --listShipments shipments; start --workers in-process courier workers (startCourierWorker({ concurrency }));
call runPollScheduler every 60 s of wall time for --minutes; run --batches concurrent bulk batches of --batchSize through
bulkBooking.startBulk; fire --webhooks signed deliveries at the API (an in-process app on an ephemeral port) at --webhookRps;
time listShipments for the big tenant 50 times; --chaos true kills one worker process (child process with a recorded PID,
process.kill(pid, "SIGKILL")) half way and starts a new one.
Measures → verdicts (metrics.js):
  per-key max requests in any minute ≤ 800                     (NFR-8; stub stats)
  poll lag p95 ≤ 10 min (lastPolledAt − due nextPollAt)        (NFR-5 / testing-strategy §4)
  scheduler query explain: IXSCAN on the nextPollAt partial index, no COLLSCAN   (testing-strategy §4)
  each bulk batch finished ≤ 120 s; zero invoices created twice at the stub        (NFR-3, NFR-1)
  webhook answer p99 ≤ 1000 ms                                  (NFR-17)
  H7 list p95 ≤ 500 ms at --listShipments                       (NFR-2)
  with --chaos: batches still finish, zero duplicates
Output: perf/courier/out/<ISO time>.json (raw) and .md (REPORT_TEMPLATE filled: parameters, environment, each measure, verdict,
PASS/FAIL line); exit code 1 when any verdict fails. Fixed-text logs only; never prints keys.
```

**Test cases** (`courierLoadMetrics.test.js`, pure)
1. `percentile([..], 95)` and `percentile([..], 99)` on known arrays (nearest-rank).
2. `maxPerMinute({ key: { m1: 700, m2: 812 } })` → 812 and the verdict fails at limit 800.
3. `explainVerdict(plan)` passes for a winning plan with `IXSCAN` on `sync.nextPollAt` and fails for `COLLSCAN` (fixture plans).
4. `renderReport(results)` fills every `{{placeholder}}` of `REPORT_TEMPLATE.md` (none left) and prints `PASS` only when all verdicts pass.

**Steps**
1. Tests first; `npx jest tests/unit/courierLoadMetrics.test.js --forceExit` (fail); implement `metrics.js`; green.
2. Write `seed.js` and `loadTest.js`.
3. If Docker is available: `npm run perf:up`, then `npm run perf:courier -- --minutes 5` and attach the `.md` report to the hand-off; then `npm run perf:down`. If Docker is not available, say so in the hand-off; the full run is a Non-code item either way.

**Acceptance:** one command runs the scaled-down load locally and writes a filled report with PASS / FAIL per NFR; the full 30 k / 10 × 500 run is the same command with flags.

**Commit:** `test(perf): courier load test script with Steadfast stub, NFR verdicts and report template`

---

# Part D — Rollout tooling and docs (`developement`)

## Task 20: Rollout tooling — reconciliation check, per-tenant flag, rollback rehearsal, executable `down`, runbook and readiness template

**Goal:** migration-strategy §3–§5, DoD release items 3 and 5, FR-MG checks; the scripts and checklists that make the Non-code rollout executable.

**Files**
- Create: `backend/src/service/couriers/courierRollout.service.js`
- Create: `backend/src/scripts/courierRollout.js` (CLI)
- Modify: `backend/src/migrations/022-backfill-steadfast-shipments.js` (export `down`)
- Modify: `backend/src/migrations/023-courier-permission-grants.js` (export `down`)
- Create: `backend/tests/integration/courierRollout.test.js`
- Modify: `backend/package.json` (`courier:check`, `courier:flag`, `courier:rehearse`)
- Create: `backend/docs/courier-runbook.md`
- Create: `backend/docs/courier-readiness-report.md`

**Interfaces**
```js
// courierRollout.service.js
reconcileCheck() → {                       // inside runForTenant; read-only
  legacyOrders,            // Order { "courier.name": /^steadfast$/i, "courier.trackingId": non-empty }
  legacyShipments,         // Shipment { source: "legacy" }
  backfillMatches,         // legacyShipments === legacyOrders − (orders skipped as noInvoice/noRecipient, recomputed)
  bookedWithoutConsignment,// Shipment status in booked+ and consignmentId null, excluding source legacy with no raw
  ordersWithTwoActive,     // must be 0 (index guarantees)
  ordersWithTwoLiveParcels,// orders with ≥ 2 shipments having a consignmentId and status not in [cancelled, failed]  ← "duplicate parcels"
  duplicateConsignments,   // consignmentId shared by ≥ 2 shipments
  ok                       // all "must be 0" counts are 0 and backfillMatches
}
setCourierV2(tenantId, on, { actor = "script:courier-rollout" }) → { tenantId, courierV2: on }
  // settings.updateSection(tenantId, "steadfast", { courierV2: on }, { allowReadOnly: true, updatedBy: null }) + logAudit UPDATE
rehearse({ now = new Date(), stubUrl }) → { steps: [{ name, ok, detail }], ok }
  // steps, in order (each a pure check that never throws; the first failing step stops the run):
  //  1 seed      — one tenant "rehearsal-store", 20 legacy Steadfast orders (statuses spread), 2 Pathao orders, roles from the seeder
  //  2 snapshot  — the 22 orders' order.courier and orderStatus, stock of their products
  //  3 migrate   — runMigrations for 021, 022, 023, 025 (never 024)
  //  4 check     — reconcileCheck().ok
  //  5 flag-on   — setCourierV2(true); one runPollScheduler + worker drain against the stub (statuses advance on the stub)
  //  6 legacy-data — every legacy order still has courier.name / trackingId (storefront tracking)
  //  7 flag-off  — setCourierV2(false); the legacy proxy is inactive (proxyActive() false) and pollEligibleTenants() excludes it
  //  8 poll-off  — with COURIER_POLL_CRON=off, schedulePollScheduler registers nothing
  //  9 reverse   — 023.down(result) then 022.down(): no source:"legacy" shipments, no order.courier.shipmentId on them,
  //                 orderStatus and stock equal to the snapshot; Pathao orders byte-equal
  // 10 cleanup   — drop the rehearsal tenant's data
// 022.down({ tenant }) → { deletedShipments, deletedEvents, unlinkedOrders }   (source:"legacy" only; $unset courier.shipmentId / consignmentId)
// 023.down({ tenant, result }) → { roles, users }   (removes exactly the actions listed in the recorded result)

// CLI (src/scripts/courierRollout.js)
//   npm run courier:check -- --tenant <slug> | --all        prints the reconcileCheck JSON per tenant; exit 1 when any ok is false
//   npm run courier:flag -- --tenant <slug> --on | --off   prints { tenant, courierV2 }
//   npm run courier:rehearse                               uses REHEARSAL_MONGO_URI and REHEARSAL_REDIS_URL; refuses unless every
//     host is local and the database name contains "rehearsal" or "test" (reuse parseMongoUri / isLocalHost from perf/lib/guard.js);
//     starts the stub in-process; prints each step and a final "REHEARSAL PASSED" / "REHEARSAL FAILED at <step>"
```

**Docs (exact sections)**
- `backend/docs/courier-runbook.md`: 1. Deploy order (API with flag off, `worker:courier`, `/healthz`, `createTenantIndexes` notes from Sprints 4–6). 2. Per-tenant migrations (`npm run migrate -- --tenant <slug>` runs 021–023 and 025; 024 never by default). 3. Pre-flip checklist per store: KYC approved, callback URL set to the WebhookPanel URL (Q13), Q14 account confirmed, `courier:check` ok, legacy cancelled / partially delivered parcels restocked through the legacy screen **before** the flip (rereview-1 N3), `keyHash` present (025), owner email set for alerts. 4. Pilot: `courier:flag --on` for the pilot stores, the 48 h watch list (migration-strategy §4 step 8, plus `NO_SUCCESS_2H`, `BULK_FAILURE_RATE`, webhook 401 / 429 counts, first-pass call volume of legacy final parcels), daily `courier:check` (zero `ordersWithTwoLiveParcels`). 5. GA: flag on for all, 2 weeks stable. 6. Retirement: set `COURIER_LEGACY_RETIRED=true`, 410 window of one release (≥ 2 weeks), watch 410 counts. 7. Removal: merge `sprint-06-legacy-removal` (owner), deploy. 8. Migration 024: backup first, then `npm run migrate -- --tenant <slug> --only 024-purge-merchant-secrets --confirm-irreversible`. 9. Rollback per stage (migration-strategy §3 table, with the exact env switches: `COURIER_POLL_CRON=off`, `COURIER_LEGACY_PROXY=false`, `courier:flag --off`, `COURIER_STEADFAST_ENABLED=false`, `COURIER_LEGACY_RETIRED` unset, `022.down` / `023.down` through `courier:rehearse` logic only on a copy). 10. Alerts table: the existing runbook rows plus `NO_SUCCESS_2H`, `BULK_FAILURE_RATE`, `WEBHOOK_UNSIGNED`, `WEBHOOK_SILENT`, a stuck batch (batch sweeper), 410 spikes, with check and action for each.
- `backend/docs/courier-readiness-report.md`: a template with one row per NFR-1..17 (requirement, evidence: test file / script report / UAT note, result, date), FR-MG-1..4, pilot metrics (stores, weeks, parcels, duplicate parcels = 0, cross-tenant incidents = 0, P1 bugs), the rollback rehearsal result, the load report link, and sign-off lines (PO, DevOps, Tech lead) with "Ready / Not ready".

**Test cases** (`courierRollout.test.js`)
1. `reconcileCheck` on a store after 022: counts match the seeded legacy orders; `ok true`. Two live shipments with consignments on one order (inserted raw) → `ordersWithTwoLiveParcels 1`, `ok false`. A cancelled first attempt plus a booked second attempt → 0 (legitimate rebook).
2. `setCourierV2` on / off writes the flag and an audit entry; `settings.getSettings` reflects it after `clearSettingsCache`.
3. `022.down` removes only `source: "legacy"` shipments and their events and unlinks only those orders; a v2-booked shipment survives. `023.down` with the recorded result removes exactly the added actions; a re-run of `023.up` after `down` re-adds them.
4. `rehearse({ stubUrl })` against the in-memory test DB and a stub on an ephemeral port → every step `ok`, final `ok true`. Forcing step 9 to fail (spy `022.down` to throw) → `ok false` with `failedAt: "reverse"` and no throw.
5. The CLI's guard function refuses `mongodb://db.example.com/velor_test` and `mongodb://localhost/velor` (no "rehearsal"/"test") and accepts `mongodb://127.0.0.1:27018/velor_rehearsal` (unit-level call of the exported guard).

**TDD steps**
1. Tests first; `npx jest tests/integration/courierRollout.test.js tests/integration/migration022.test.js tests/integration/migration023.test.js --forceExit` (fail).
2. Implement; green. Write the two docs.
3. Local dry run if the perf stack is up: `REHEARSAL_MONGO_URI=mongodb://127.0.0.1:27018/velor_rehearsal REHEARSAL_REDIS_URL=redis://127.0.0.1:6380/5 npm run courier:rehearse 2>&1 | tee <path>`; attach the output to the hand-off.

**Acceptance:** the operator has a read-only health check per store, a one-line flag switch, a rehearsal that proves flag-off + worker stop + migration reverse on a local copy, a runbook and a readiness template.

**Commit:** `feat(courier): rollout tooling (reconciliation check, flag switch, rollback rehearsal), executable 022/023 down, runbook and readiness template`

## Task 21: OpenAPI final, env sample, coverage gates and the Sprint 6 gate on `developement`

**Goal:** sprint-06 Docs row (OpenAPI final), DoD task items 2–3, and prove `developement` is green against the baselines before the removal branch is cut.

**Files**
- Modify: `backend/tests/scripts/generateInventory.js` (OVERRIDES below)
- Regenerate: `backend/docs/openapi.yaml`, `backend/tests/TEST_INVENTORY.md` (`npm run test:inventory`)
- Modify: `backend/.env.sample` (`# Courier (Steadfast)` block)
- Modify: `backend/jest.config.js` (per-file thresholds)

**OVERRIDES to add or change**

| Key | Change |
|---|---|
| `GET /courier-finance/cod-report` | typed `200` JSON schema: `{ summary: { delivered, paidOut, outstanding, unreconciled, … all number }, rows[], nextCursor }`; CSV `200` `text/csv` with headers `X-Truncated`, `X-Unreconciled` |
| `GET /shipments/overview` | `cod` object typed with `unreconciled` |
| `POST /shipments/{id}/receive` | body gains `nothingBack: boolean`; `422` lists `NOTHING_RECEIVED`, `ORDER_DELETED` |
| `POST /hooks/steadfast/{webhookKey}` | `429` description "over the per-key ceiling, or unauthenticated requests over the failure budget" |
| `POST /courier/steadfast-create-order`, `POST /courier/steadfast-bulk-create-orders`, every `/merchant/*`, both `/courier-return/*` | `deprecated: true`; response headers `Deprecation`, `Link`; `410` `LEGACY_RETIRED` |
| `PATCH /order/{id}` (or the order status route) | `409` `ORDER_CHANGED` |

**`.env.sample` lines** (commented, defaults):
- `# COURIER_LEGACY_RETIRED=` ("true" turns the legacy courier routes into 410 for every store; unset = off)
- `# COURIER_BATCH_SWEEP_CRON=*/10 * * * *` ("off" disables)
- `# COURIER_WEBHOOK_CEILING_PER_MIN=1200`
- `# COURIER_WEBHOOK_RATE_PER_MIN=120` (comment updated: "unauthenticated requests per webhook key per minute")
- `# COURIER_ALERT_EMAIL=on` ("off" stops the owner alert emails)
- `# REHEARSAL_MONGO_URI=` / `# REHEARSAL_REDIS_URL=` (local only; `npm run courier:rehearse`)

**Coverage thresholds** (under `// Courier (Sprint 6): hardening, alerts, legacy gate, rollout`)
```js
"./src/middleware/redisRateStore.js": { lines: 100, branches: 95 },
"./src/middleware/legacyCourier.middleware.js": { lines: 100, branches: 100 },
"./src/jobs/courierBatchSweep.job.js": { lines: 95, branches: 85 },
"./src/service/couriers/courierAlertMail.js": { lines: 100, branches: 90 },
"./src/service/couriers/courierRollout.service.js": { lines: 90, branches: 80 },
"./src/migrations/024-purge-merchant-secrets.js": { lines: 100, branches: 100 },
"./src/migrations/025-repair-legacy-shipments.js": { lines: 95, branches: 85 },
// raise to the measured value if higher; never lower the Sprint 1–5 entries
```

**Steps**
1. Edit the generator; `npm run test:inventory`; `npx jest tests/contract --forceExit` green; spot-check `docs/openapi.yaml` (deprecated flags, 410s, the COD schema, the webhook 429 text).
2. `git status`: only this sprint's files changed, plus untracked `plan/`, `courier-api-report.md` and the storefront WIP (untouched). `git log --oneline -25` shows Tasks 1–20.
3. Backend: `npx jest --maxWorkers=2 --forceExit 2>&1 | tee ../.superpowers/sdd/sprint-06-tasks/gate-backend.txt`. **Gate:** no failing suite outside the baseline; `reports.smoke` now passes at any hour; the four courier flakes pass. A failure not in the baseline is proven pre-existing by re-running it at `f64eec6` in a read-only `git worktree`, or fixed in the task that owns it.
4. `npm run test:coverage 2>&1 | tee ../.superpowers/sdd/sprint-06-tasks/gate-coverage.txt`: global and every courier threshold pass (no `istanbul ignore`, no lowering).
5. Scans:
   - `grep -rn "console\.\(log\|warn\|error\)(.*err" backend/src/service/couriers backend/src/jobs/courier* backend/src/middleware/redisRateStore.js backend/src/middleware/legacyCourier.middleware.js backend/src/controller/courierHook.controller.js` is empty.
   - `grep -n "024" backend/src/migrations/runner.js` shows it only in `OPT_IN_MIGRATIONS`.
   - `grep -rn "jobId: \`\(sync\|tracking\|webhook\|payouts\|returns\|parcel\|bulk\|courier-alert\)" backend/src` shows no `:` inside the template of any courier job id.
   - `grep -rln "models/" backend/src/service/couriers/providers` is empty.
6. Dashboard: `npx tsc -b` clean and `npx vitest run 2>&1 | tee ../.superpowers/sdd/sprint-06-tasks/gate-dashboard.txt`; no new failing file vs `baseline-dashboard.txt`.
7. Smoke (no Steadfast call): `npm run worker:courier` once against local Mongo and Redis shows `✅ Courier Worker ready`; `node -e "require('./src/jobs/courierBatchSweep.job.js')"` loads; stop the worker by its PID (no pkill).
8. Hand-off report: suite table (passed / failed / skipped / duration), new tests per file, coverage per new file, the security / recovery suite results, the load report (or "Docker unavailable"), the rehearsal output, and this mapping:
   - NFR-1 → Task 5 cases 1, 5–9; Task 18 cases 1, 4, 9–10; Task 19 duplicate verdict.
   - NFR-2, NFR-3, NFR-8, NFR-17 → Task 19 verdicts. NFR-5 → Task 3, Task 19 poll lag.
   - NFR-4 → Task 18 case 9. NFR-15 → Task 18 cases 3–6. NFR-16 → Task 20 case 4, Task 11 case 6.
   - NFR-6 → Task 17 cases 1–5, 9; Task 4. NFR-7 → Task 17 cases 10–15. NFR-10 → Task 17 case 7. NFR-11 → Task 17 case 6.
   - NFR-12 → full gate (Pathao suites green). NFR-14 → Tasks 13–15.
   - FR-MG-2 → Task 11 cases 1–3, 7. FR-MG-3 → Task 11 case 4, Task 12, Tasks 22–23. FR-MG-4 → Task 12 case 5, Task 11 case 5, gate.
   - FR-OP-5 (email) → Task 10. Carry-ins → Tasks 1–9, 14–15 (each commit body lists the ledger items it closes).

**Acceptance:** `developement` is green against the baselines, documented, coverage-gated, and ready for the removal branch to be cut.

**Commit:** `docs(openapi): Sprint 6 legacy deprecation and 410s, COD schema, receive nothingBack, webhook limits; env sample and coverage gates`

---

# Part E — Legacy removal — branch `sprint-06-legacy-removal`

> Cut after Task 21: `git switch -c sprint-06-legacy-removal developement`. Never merged, never pushed by us (Rulings). The owner merges it at GA + 2 weeks (Non-code items). Everything else in the Global Constraints applies unchanged on this branch.

## Task 22: Backend legacy removal and the BUG-073 strike

**Goal:** sprint-06 Backend rows "Remove `SteadFastCourier.js`, Merchant controller / routes / validation, broken `curierReturn.controller.js` routes" and the legacy proxies; FR-MG-3 (410 for one release via `legacyGone`); DoD release item 6 (BUG-073 struck).

**Files**
- Delete: `backend/src/service/couriers/steadFast/SteadFastCourier.js` (and the empty folder)
- Delete: `backend/src/middleware/courierLegacyProxy.middleware.js` (and its jest coverage entry)
- Delete: `backend/src/controller/marchant.controller.js`, `backend/src/routes/api/merchant.api.js`, `backend/src/validation/marchant.validation.js`
- Delete: `backend/src/controller/curierReturn.controller.js`, `backend/src/routes/api/courierReturn.api.js`
- Delete: `backend/src/middleware/legacyCourier.middleware.js` (replaced by `legacyGone`), and `refuseCourierV2` from `courierV2.middleware.js` if nothing else uses it
- Modify: `backend/src/controller/courier.controller.js` (remove `createSteadFastOrder`, `bulkSteadFastOrder`, `handleSteadfastHook`, the `SteadFastCourier` require; keep Pathao and `resolveMerchant`)
- Modify: `backend/src/routes/api/courier.api.js` (remove the two Steadfast routes)
- Modify: `backend/src/routes/index.js` (remove the `/merchant` and `/courier-return` mounts; mount `legacyGone`)
- Create: `backend/src/routes/api/legacyGone.api.js`
- Modify: `backend/src/controller/courierHook.controller.js` (flag-off store → 404, no legacy handler)
- Modify: `backend/src/validation/shipment.validation.js` (remove `legacyCreateSchema`, `legacyBulkSchema` if unused)
- Modify: `backend/.env.sample` (remove `COURIER_LEGACY_PROXY` and `COURIER_LEGACY_RETIRED` lines)
- Modify: `backend/tests/integration/courier.test.js` (remove the Steadfast legacy blocks, including the `test.failing` "[BUG-073]"; Pathao blocks unchanged)
- Delete: `backend/tests/integration/legacyRetirement.test.js`; Create: `backend/tests/integration/legacyGone.test.js`
- Modify: `backend/BUGS_FOUND.md` (BUG-073 strike)
- Modify: any test that imports a deleted module (find with `grep -rln "SteadFastCourier\|courierLegacyProxy\|marchant\.\|curierReturn\|legacyCourier.middleware" backend/tests`)

**Interfaces**
```js
// legacyGone.api.js — mounted at the root router; answers 410 for the removed paths, every method, every store, no auth needed
const GONE = ["/courier/steadfast-create-order", "/courier/steadfast-bulk-create-orders", "/merchant", "/courier-return"];
//   router.all([...exact paths, "/merchant/*", "/courier-return/*"], (req, res, next) =>
//     next(new customError("This screen was replaced by Steadfast shipping. Use Courier → Ready to ship.", statusCodes.GONE, "LEGACY_RETIRED")))
//   mounted BEFORE the remaining routers so /courier/steadfast-* does not fall through to the courier router's 404
// courierHook.controller.handleSteadfast: !steadfast.courierV2 → res.status(404).json({ status: "error", message: "Not found" })
```

**BUGS_FOUND.md edits** (exact)
- Table row: `| High     | BUG-073 | ~~Every Steadfast booking fails after Steadfast accepts it~~ **Fixed** | `integration/shipments.test.js` |` (keep the column widths of neighbouring rows).
- Heading: `### ~~BUG-073 — Every Steadfast booking fails after Steadfast accepts it (High)~~`
- Replace the `- **Status:**` bullet with `- **Fixed:** the legacy SteadFastCourier class and the /courier/steadfast-* routes are removed (Sprint 6 legacy removal); every Steadfast booking goes through ShipmentService (POST /shipments), which never writes orderStatus. tests/integration/shipments.test.js "[BUG-073]" passes; the legacy test.failing is removed with the route.`

**Test cases**
1. `legacyGone.test.js`: each removed path (POST create, POST bulk, GET/POST/PUT/DELETE under `/merchant/...`, POST/GET under `/courier-return/...`) → 410 `LEGACY_RETIRED` with the exact message, without a token and with one.
2. Pathao: `POST /courier/pathao-create-order` and `/hooks/pathao/:key` behave as before (the existing `courier.test.js` Pathao blocks green).
3. Webhook: a flag-off store's `POST /hooks/steadfast/:key` → 404; a v2 store's signed delivery → 200 (Sprint 5 suites green).
4. `tests/integration/shipments.test.js` "[BUG-073]" passes.
5. `grep -rn "SteadFastCourier\|courierLegacyProxy\|marchant.controller\|merchant.api\|curierReturn\|COURIER_LEGACY_PROXY\|COURIER_LEGACY_RETIRED" backend/src backend/.env.sample` is empty (asserted in a unit test with `fs` + `child_process.execFileSync("git", ["grep", ...])` or by walking files).
6. The `Merchant` model is still loadable and `courier.controller.resolveMerchant` still falls back to it for Pathao (unit-level).

**TDD steps**
1. Write `legacyGone.test.js` and the grep test; run (fail).
2. Delete and modify; run `npx jest tests/integration/legacyGone.test.js tests/integration/courier.test.js tests/integration/shipments.test.js tests/integration/courierWebhook.test.js --forceExit` (green).
3. `npx jest tests/contract --forceExit` (route matrix and OpenAPI may need Task 24's regeneration; if `openapi.test.js` fails only on removed routes, regenerate now with `npm run test:inventory`).

**Acceptance:** no legacy Steadfast, Merchant CRUD or legacy return code remains; removed paths answer 410 for one release; Pathao works; BUG-073 is struck in both places.

**Commit:** `refactor(courier)!: remove the legacy Steadfast class, proxies, webhook handler, Merchant CRUD and legacy return routes; 410 for one release; BUG-073 fixed`

## Task 23: Dashboard legacy removal

**Goal:** sprint-06 Frontend row "delete CourierTable, CourierForm, CourierUpdate, CourierMerchant*, CourierReturn*", with Pathao booking kept (Rulings) and permanent redirects.

**Files**
- Delete: `dashbaord/src/components/courier/CourierForm.tsx`, `CourierUpdate.tsx`, `CourierMerchantList.tsx`, `CourierReturnList.tsx`, `CourierReturnList.test.tsx`
- Delete: `dashbaord/src/components/tables/CourierTable/CourierTable.tsx`, `CourierMerchantTable.tsx`, `CourierReturnTable.tsx`
- Delete: `dashbaord/src/pages/Courier/Courier.tsx`, `dashbaord/src/components/routes/LegacyCourierRoute.tsx` (+ test)
- Create: `dashbaord/src/components/tables/CourierTable/PathaoBookingTable.tsx` (+ `PathaoBookingTable.test.tsx`)
- Modify: `dashbaord/src/pages/Courier/CreateCourierDelivery.tsx` (title "Pathao delivery"; uses `PathaoBookingTable`; no Merchant List button)
- Modify: `dashbaord/src/App.tsx` (permanent redirects)
- Modify: `dashbaord/src/layout/sidebarNav.tsx` (+ `sidebarNav.test.tsx`)
- Modify: `dashbaord/src/lib/permissionCatalog.ts` (+ test) (actions trimmed)
- Modify: `dashbaord/src/pages/Courier/CourierPages.test.tsx` (remove legacy page cases)

**Exact values**
- Redirects (`<Navigate replace>`, every store): `/courier` → `/courier/settings`; `/courier-merchant-list` → `/courier/settings`; `/update-merchant/:id` → `/courier/settings`; `/courier-return-list` → `/courier/returns`; `/create-courier-delivery` renders the Pathao page when `couriers.pathao` is enabled, else → `/courier/ready`.
- `PathaoBookingTable`: the Pathao half of `CourierTable` unchanged in behaviour (same endpoint `/courier/pathao-create-order`, the same `merchantId` from scoped storage when present, the same city / zone / area pickers); no courier select.
- Sidebar: the legacy "Courier & Merchant" group is gone; the v2 "Courier" item shows when `courierV2`; a "Pathao delivery" item (`/create-courier-delivery`, `courier-delivery:add`) shows when `couriers.pathao`.
- `actionsForModule`: "Courier Merchant" → `["view", "edit"]`; "Courier Delivery" and "Courier Return" → `["view", "add", "edit"]`; `MODULE_LABELS` and `ACTION_HINTS` stay.

**Test cases**
1. Each old path redirects as listed (MemoryRouter; assert the landing page heading).
2. `/create-courier-delivery` with Pathao on → "Pathao delivery" page with the Pathao table; booking calls `axiosSecure.post("/courier/pathao-create-order", …)` (mocked) with the same payload shape as before; with Pathao off → `/courier/ready`.
3. Sidebar: no "Create Courier Merchant", "Courier Merchant List" or "Courier Return List" entries; "Pathao delivery" only with Pathao on.
4. `permissionCatalog`: the trimmed action lists.
5. `grep -rn "CourierForm\|CourierUpdate\|CourierMerchant\|CourierReturnList\|CourierReturnTable\|tables/CourierTable/CourierTable\"\|/merchant/" dashbaord/src` is empty apart from `PathaoBookingTable` (assert in a vitest with `fs` walking `src`).

**TDD steps**
1. Tests first; `npx vitest run src/components/tables/CourierTable/PathaoBookingTable.test.tsx src/layout src/lib/permissionCatalog.test.ts src/pages/Courier` (fail).
2. Delete and modify; green; `unslop` on the Pathao page.
3. `npx vitest run`; `npx tsc -b` (clean).

**Acceptance:** no legacy Steadfast or Merchant screen remains; old bookmarks land on the new screens; Pathao sellers keep their booking page.

**Commit:** `refactor(dashboard)!: remove legacy courier, merchant and return screens; permanent redirects; Pathao-only delivery page`

## Task 24: Removal branch gate

**Goal:** prove `sprint-06-legacy-removal` is green and self-consistent, and hand it over unmerged.

**Steps**
1. `npm run test:inventory` (from `backend/`): the removed routes are gone from `docs/openapi.yaml`; the `legacyGone` paths are documented as `410` (add OVERRIDES for them, `deprecated: true`); `npx jest tests/contract --forceExit` green.
2. `jest.config.js`: remove the entries for deleted files (`courierLegacyProxy.middleware.js`, `legacyCourier.middleware.js`); add `"./src/routes/api/legacyGone.api.js": { lines: 100 }`.
3. Backend: `npx jest --maxWorkers=2 --forceExit 2>&1 | tee ../.superpowers/sdd/sprint-06-tasks/gate-removal-backend.txt`; same gate rule as Task 21 against `gate-backend.txt` (removed legacy tests are expected to disappear, nothing else).
4. `npm run test:coverage`: all thresholds pass.
5. Dashboard: `npx tsc -b`, `npx vitest run 2>&1 | tee ../.superpowers/sdd/sprint-06-tasks/gate-removal-dashboard.txt`.
6. Checks: `git grep -n "SteadFastCourier\|merchant.api\|curierReturn" -- backend/src dashbaord/src` empty; `grep -n "BUG-073" backend/BUGS_FOUND.md` shows the struck row and heading; `grep -n "024" backend/src/migrations/runner.js` still only in `OPT_IN_MIGRATIONS`.
7. `git log --oneline developement..sprint-06-legacy-removal` shows exactly Tasks 22–24. The branch stays local: no push, no merge.
8. Hand-off: the suite tables, the list of deleted files, the redirect table, the Pathao check result, and the owner's merge instructions ("merge at GA + 2 weeks, deploy, then run 024 per the runbook §8").

**Acceptance:** the removal branch is green, documented and ready for the owner to merge at GA + 2 weeks.

**Commit:** `docs(openapi): legacy routes removed, 410 placeholders documented; coverage entries for the removal branch`

---

## Deferred

| Item | Why deferred (ruling) | Target |
|---|---|---|
| SMS alerts for FR-OP-5 | Email through the existing queue covers "notify the owner"; SMS costs per message and the SMS module is the seller's marketing channel (Rulings) | Post-GA, on request |
| Drop the `Merchant` collection (Q11 default "keep 90 days, then drop") | Pathao's legacy fallback (`resolveMerchant`, `MerchantTokenStore`) still reads it (Rulings) | After Pathao moves onto the provider interface (post-v1) |
| Remove the `legacyGone` 410 router | FR-MG-3: 410 for one release, then removed | The release after the removal branch merges |
| A Pathao-aware secret purge | 024 is Steadfast-only by FR-MG-4 | Only if the owner asks |
| Cancel a running batch (`cancelled` status) | Chunks finish in seconds; the batch sweeper ends stuck ones; no pilot need | Post-v1 |
| Webhook routing by consignment lookup for a shared platform account | Q2 settled on one account per store | Only if Q2 changes |
| Pickup requests; `return_list_accepted` / `user_update` actions; Steadfast `/stats` cross-check | Not in v1 scope (Sprint 5 Deferred rows, unchanged) | Post-v1, after real payloads (R2) |
| Field encryption for settings secrets (R9, ADR-006) | Q12: plain text in v1; a platform-wide task | Separate platform task |
| `webhookKey` rotation (Q9) | Token rotation covers compromise | Post-v1 |
| Sprint 5 T1 `changedNames` readability; `lastPage` rule duplicated in two provider readers | Readability only; no behaviour | Won't do in v1 |
| Sprint 5 T4 claim written after `add` | Harmless: the claim only delays a re-pick | Won't do |
| Sprint 5 T7 fallback-id edge (an approved fallback-id request followed by a new request on the same consignment keeps "approved") | Needs real `cancel_request` payloads (R2); Steadfast refuses a second open request | Post-v1, after UAT payloads |
| Sprint 5 T12 S5 validates before the courierV2 gate (400 vs 404 for flag-off) | By design: the Global Constraints chain order (authGuard, authorize, validate, gate) | Won't do |
| Sprint 5 T15 Returns "Updated" column source; actions rely on server flags | Server-truthful by design | Won't do |
| Sprint 4 T6 provider failure after the refresh slot → 429 for 60 s | Same rule as check: a call that reached Steadfast spends the minute; the UI shows a countdown | Won't do |
| Sprint 4 T13 extract `useBulkSelection`; `internal-api-contracts.md:129` skipped shape stale | Refactor; the doc is under `plan/` (Non-code) | Post-v1 refactor; plan edit in Non-code items |
| Sprint 3 legacy bulk rows skip `publicErrorCode`; a non-`customError` mid legacy bulk drops booked rows | Code is deleted on the removal branch (Task 22) | Resolved by removal |
| Sprint 3 T6 test 12 does not prove the failed-`$lookup` tenant clause; `computeCodAmount` computed twice | Test-only gap and a tiny double computation; the isolation matrix (Task 17) covers the tenant clause end to end | Won't do |
| rereview-2 M-a: the 30-day COD window is relative to now | Accepted approximation; the UI and CSV now explain the excluded amount (Task 6) | Won't do |
| "Old cancelled legacy parcels flood the Returns list" (Sprint 5 T13) | Already resolved by the Sprint 5 I3 fix (`importedFinal` excluded from the tabs) and Task 7 (025) | Resolved |
| `Order.courier.status` normalised for migrated parcels (N5, second half) | Sprint 5 I5 ruling: the raw word stays for legacy readers; Task 9 adds the drift test | Won't do |
| `image.worker` load flake | Not courier code | Separate test-hygiene ticket |
| A real connection-drop "Redis restart" test | `FLUSHDB` (data loss) is the stronger case and is covered (Task 18) | Won't do |

## Non-code items (owner / ops follow-ups; manual steps, not dev tasks)

| Item | Owner |
|---|---|
| **Choose 2 pilot sellers.** Each: Steadfast KYC approved (R18), Q13 / R19 answered, callback URL set to the WebhookPanel URL, Q14 account confirmed, owner email set, the runbook §3 pre-flip checklist done (including restocking legacy cancelled / partially delivered parcels through the legacy screen **before** the flip, rereview-1 N3) | Owner + PO |
| **Per-tenant migrations at pilot:** `npm run migrate -- --tenant <slug>` (021, 022, 023, 025; never 024); compare `npm run courier:check -- --tenant <slug>` with the §5 counts; record results and `down` notes | DevOps + BE |
| **Pilot: 2 weeks.** `npm run courier:flag -- --tenant <slug> --on`; the runbook §4 48 h watch; daily `courier:check` with zero `ordersWithTwoLiveParcels`; zero cross-tenant incidents; no P1 bugs. Watch the first scheduler pass's call volume for legacy final parcels (one read each) | DevOps + QA |
| **GA:** flag on for all stores; run 023 for every tenant (if not already); 2 weeks stable | PO + DevOps |
| **Declare retirement:** set `COURIER_LEGACY_RETIRED=true` after GA + 2 weeks; keep it for one release (≥ 2 weeks); watch 410 counts | DevOps |
| **Merge `sprint-06-legacy-removal`** (Tasks 22–24) after the 410 window; deploy; then the `legacyGone` router lives one more release (Deferred row) | Owner |
| **Migration 024, last:** Mongo snapshot of `merchants` first, then `npm run migrate -- --tenant <slug> --only 024-purge-merchant-secrets --confirm-irreversible` per tenant; record the result | DevOps, after PO sign-off |
| **Pathao check before the removal merge:** list tenants with Pathao `Merchant` documents but no Pathao keys in Store Settings; have them enter keys (Rulings) | Platform operator |
| **Real rollback rehearsal** on a local copy of the UAT dump with `npm run courier:rehearse` (and on UAT itself per migration-strategy §3): flag off + worker stop + migration reverse; record the output in the readiness report | DevOps + BE |
| **Full load run:** `npm run perf:up && npm run perf:courier -- --tenants 200 --parcels 30000 --workers 4 --batches 10 --batchSize 500 --webhooks 5000 --webhookRps 200 --listShipments 50000 --minutes 60` and once with `--chaos true`; attach both reports | QA + DevOps |
| **Readiness report** (`backend/docs/courier-readiness-report.md`): fill every NFR / FR-MG row with evidence (Task 21 mapping, load report, rehearsal output, pilot metrics); signed by PO, DevOps and the tech lead | PO + DevOps |
| **Plan docs (not committed by devs):** add a pointer from step-by-step-workflow.md's operations runbook to `backend/docs/courier-runbook.md`; update PROGRESS / the sprint file with what shipped; fix `internal-api-contracts.md:129` (skipped shape); add the Sprint 4 M10 batch-sweeper row to `sprint-04-tasks.md` Deferred (now done) | Tech lead |
| **Email for alerts:** confirm each pilot store's email integration and the owner's email address so alert emails are delivered | Owner |
| **Deploy notes:** register the batch sweep cron by deploying the API (it runs in the API process with its lock); no new index in this sprint; `createTenantIndexes` notes from Sprints 4–5 still apply to any environment that ran 021 earlier | DevOps |
| **Sprint 5 UAT carry-overs still open:** real webhook payloads for the six inferred events (with the account owner's consent), the first real payout and return-request fixtures, the UAT rehearsal of 022 / 023, and the PO sign-off of the auto-status mapping copy | Owner + BE + PO |
| **Q11:** confirm the Merchant document retention (the collection is kept; see Deferred) | PO |

### Critical Files for Implementation
- /home/desktop/Desktop/velor/backend/src/service/orderStatus.service.js, /home/desktop/Desktop/velor/backend/src/service/couriers/courierReturn.service.js, /home/desktop/Desktop/velor/backend/src/service/couriers/courierOrderStatus.js (Task 1–2 races and returns)
- /home/desktop/Desktop/velor/backend/src/service/couriers/shipmentSync.service.js, /home/desktop/Desktop/velor/backend/src/jobs/courierPollScheduler.job.js, /home/desktop/Desktop/velor/backend/src/jobs/courierNightly.job.js, /home/desktop/Desktop/velor/backend/src/jobs/courierHealth.job.js
- /home/desktop/Desktop/velor/backend/src/controller/courierHook.controller.js, /home/desktop/Desktop/velor/backend/src/middleware/rateLimit.middleware.js, /home/desktop/Desktop/velor/backend/src/app.js
- /home/desktop/Desktop/velor/backend/src/service/couriers/bulkBooking.service.js, /home/desktop/Desktop/velor/backend/src/queues/courier.queue.js, /home/desktop/Desktop/velor/backend/src/workers/courier.worker.js
- /home/desktop/Desktop/velor/backend/src/migrations/runner.js, cli.js, 022-backfill-steadfast-shipments.js, 023-courier-permission-grants.js
- /home/desktop/Desktop/velor/backend/src/routes/api/courier.api.js, merchant.api.js, courierReturn.api.js, /home/desktop/Desktop/velor/backend/src/middleware/courierLegacyProxy.middleware.js, /home/desktop/Desktop/velor/backend/src/controller/courier.controller.js, /home/desktop/Desktop/velor/backend/src/service/couriers/steadFast/SteadFastCourier.js
- /home/desktop/Desktop/velor/backend/tests/helpers/routeInventory.js, /home/desktop/Desktop/velor/backend/perf/lib/guard.js, /home/desktop/Desktop/velor/backend/tests/fixtures/steadfast/
- /home/desktop/Desktop/velor/dashbaord/src/App.tsx, /home/desktop/Desktop/velor/dashbaord/src/layout/sidebarNav.tsx, /home/desktop/Desktop/velor/dashbaord/src/lib/permissionCatalog.ts, /home/desktop/Desktop/velor/dashbaord/src/components/tables/CourierTable/, /home/desktop/Desktop/velor/dashbaord/src/components/courier/
