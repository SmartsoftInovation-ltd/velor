# Sprint 05 — Status sync, returns and finance: polling, signed webhooks, auto status, cancel / recall / stock-in, payouts and COD, overview, logs, platform health, migrations 022–023 (implementation tasks)

> Spec: [../08-sprints/sprint-05.md](../08-sprints/sprint-05.md), [../08-sprints/sprint-overview.md](../08-sprints/sprint-overview.md), [../05-architecture/backend-design.md](../05-architecture/backend-design.md) (§3 ShipmentSyncService, `requestCancel`, `requestRecall`, `courierReturn.service`, `courierPayout.service`, `orderStatus.service`; §5 `returnSchema`, `receiveSchema`; §6 `sync`, `tracking`, `webhook`, `returns-sync`, `payouts-sync` jobs; §7 cron; §8 webhook handler; §10 balance cache), [../05-architecture/data-flow.md](../05-architecture/data-flow.md) (§3 webhook, §4 polling, §5 retry, §7 recall / return progress / stock-in), [../05-architecture/database-design.md](../05-architecture/database-design.md) (§3.1 settings `webhookTokenPrevious` / `webhookTokenRotatedAt`, §3.2 Order, §3.3 CourierReturn, §4.5 CourierWebhookEvent, §4.6 CourierPayout, §7 migrations 022 / 023), [../05-architecture/security-design.md](../05-architecture/security-design.md) (§4 webhook security, §6 rate limiting, §7 audit), [../05-architecture/frontend-design.md](../05-architecture/frontend-design.md) (§1 placement, §3 data fetching, §4 realtime, §7 Platform Console), [../04-api-guide/webhooks/README.md](../04-api-guide/webhooks/README.md), [../04-api-guide/webhooks/polling-alternative.md](../04-api-guide/webhooks/polling-alternative.md), [../04-api-guide/business-rules/status-lifecycle.md](../04-api-guide/business-rules/status-lifecycle.md) (order-status mapping, returns, polling stop rule), [../06-ui-ux/wireframes.md](../06-ui-ux/wireframes.md) (§1 webhook panel, §2 banners, §3 Overview, §9 Cancel, §9b Recall, §11 Returns, §12 Payouts & COD, §13 Integration Logs), [../06-ui-ux/dashboard-requirements.md](../06-ui-ux/dashboard-requirements.md) (§1 attention badge; screens 1–3, 6, 9–13; §3 flags; §4 copy), [../06-ui-ux/interaction-flows.md](../06-ui-ux/interaction-flows.md) (F6, F7, F8), [../06-ui-ux/component-design.md](../06-ui-ux/component-design.md), [../09-dashboard-api-integration/internal-api-contracts.md](../09-dashboard-api-integration/internal-api-contracts.md) (H10, H14–H19, F1–F4, W1, S1, S4, S5, P1, P2, §3 events), [../09-dashboard-api-integration/frontend-api-mapping.md](../09-dashboard-api-integration/frontend-api-mapping.md), [../02-requirements/functional-requirements.md](../02-requirements/functional-requirements.md) (FR-CM-5, FR-TR-1, FR-TR-2, FR-TR-5, FR-TR-7, FR-TR-10, FR-RT-1..5, FR-RT-7, FR-MN-1..4, FR-OP-1..6, FR-MG-1), [../07-implementation-plan/migration-strategy.md](../07-implementation-plan/migration-strategy.md) (stages S2–S4, rollback, rehearsal rule), [../07-implementation-plan/testing-strategy.md](../07-implementation-plan/testing-strategy.md), [../11-risk-and-decisions/architecture-decisions.md](../11-risk-and-decisions/architecture-decisions.md) (ADR-004, 005 amended, 007, 012, 015, 016, 017), [../11-risk-and-decisions/technical-risks.md](../11-risk-and-decisions/technical-risks.md) (R2, R6, R7, R16, R19), [../11-risk-and-decisions/open-questions.md](../11-risk-and-decisions/open-questions.md) (Q3, Q4, Q13, Q14), `courier-api-report.md` §1.3 (`/parcel_states/{state}`, `/create_return_request`, `/get_return_requests`, `/payments`, `/payments/{id}`), §1.4, §1.5, [sprint-04-tasks.md](sprint-04-tasks.md) (the modules this sprint builds on, and its Deferred table) and the Sprint 4 ledger `.superpowers/sdd/sprint-04-tasks/progress.md` + `final-review.md` (triage rows tagged "Sprint 5"). Owner decisions taken on 2026-12-22 (unchanged):
> - Q2: sellers enter their own keys. This shipped in Sprint 0.
> - Q12: keys are stored as plain text. Webhook tokens too.
> - Webhooks are deferred (see the first Ruling for what this means for Sprint 5).
> - Q3: automatic order status is off (a tenant flag, default off).
> - Q4: stock-in needs a manual confirm.
> - Q8: COD is sent as-is with 2 decimals and shown rounded.
> - `courierV2` gates every new route and screen.
>
> Rulings made for this sprint (open points closed here so work is not blocked):
> - **Ruling: "Webhooks are deferred" meant "deferred until the webhook sprint", which is Sprint 5. The W1 handler is built fully per ADR-017, but polling stays the source of truth and a webhook never sets a shipment status by itself.**
>   - Where it comes from: the owner decision of 2026-12-22, first written in the `sprint-00-tasks.md` header and repeated in every later plan. Every Deferred row that cites it gives the target "Webhook sprint (Sprint 5)" (Sprint 2 S4 row, Sprint 3 webhook-panel row, Sprint 4 webhook row) or "Sync sprint (Sprint 5) or later" (the Sprint 1 `steadfastWebhook.js` row). `sprint-05.md` scopes the rewrite, ADR-017 is Accepted, and FR-TR-1 is in this sprint's acceptance list. No document says "not in v1".
>   - How the decision is still honoured: polling alone keeps every shipment current (Tasks 2 and 4, FR-TR-2). A webhook only stores raw data, adds timeline rows and flags, and **asks for an immediate poll** (ADR-005 amendment). The route stays shut (401) for a store until a seller makes a token with S4 and pastes our URL into the Steadfast portal. R19 and Q13 still block that step in production (Non-code items).
>   - Cost if wrong (the owner meant "not in v1"): nothing flows, because no store has a token, and status stays correct by polling. To remove it, revert Tasks 5 and 6 and the WebhookPanel part of Task 17. Tasks 2, 4 and 7–13 do not depend on them, since `payment_request` and `cancel_request` only speed up the nightly syncs.
> - **Ruling: a store without `courierV2` keeps today's webhook behaviour byte for byte** (`courier.controller.handleSteadfastHook`: Bearer only, legacy `applyWebhook`). The ADR-017 handler runs only when the flag is on. Why: "nothing changes for stores without `courierV2`". Cost: a flag-off store's legacy webhook stays weak (Bearer only, no HMAC) until Sprint 6 removes it.
> - **Ruling: the poll scheduler only picks stores with `courierV2` on, Steadfast enabled, and calls allowed (`authStatus` not `failed` / `restricted`, not locked out).** Shipments backfilled by 022 for flag-off stores get `sync.nextPollAt = now` and simply wait. The first scheduler runs after the flag flips work through the backlog, 200 per store per run. Why: polling writes `Order.courier.status` with our statuses, which would change what the legacy screens show. Cost: until its flag flips, a flag-off store's backfilled shipments are not updated (they were not updated before either).
> - **Ruling: poll intervals.** Each poll sets `sync.nextPollAt = now + interval` (never less than 60 s after the last poll, because Steadfast caches status for 60 s):
>   - `booked`: 30 min.
>   - `in_transit`, `on_hold`: 60 min.
>   - `awaiting_approval`: **90 min**, not the 3 h in polling-alternative.md. FR-TR-2 says "delivered within 2 h without a webhook", and approval-pending → delivered is the last step.
>   - `exception`: 6 h.
>   - `cancelled`, `partially_delivered` with no `*_return_received` yet: 6 h, read with `status_with_return_status_by_cid`.
>   - `delivered`, or a return received: 12 h until 7 days after `sync.finalAt`, then stop (`nextPollAt null`).
>   - Any shipment older than 45 days (`bookedAt ?? createdAt`): stop, and `sync.stale = true`.
>   - A store whose webhooks are healthy (`lastSignedWebhookAt` within 24 h): every interval × 3, except `awaiting_approval`, because the webhook triggers a poll anyway.
>   - Cost if wrong: about 24 status reads per in-transit parcel per day, well inside 1,000/min per key.
> - **Ruling: a final status never changes to a different final status** (the Sprint 4 T6 carry-in). `delivered → cancelled` and `cancelled → delivered` are recorded as a `note` event "Steadfast reported <x> after <y>; kept <y>" with result `regression`. `*_approval_pending` is not final (ADR-016), so `awaiting_approval → delivered` is a normal step. Return statuses (`*_return_*`) keep the same final status: they update `returnProgress`, not `status`. Why: a parcel's money and stock follow its final status. A silent flip would undo both. Cost: a genuine Steadfast correction needs a human (it lands in Needs Attention as `exception` only if Steadfast says `unknown`). Otherwise staff see the note in the timeline.
> - **Ruling: webhook ordering uses `updated_at`.** It carries no time zone, so it is read as Asia/Dhaka (+06:00, A9). An event whose `updated_at` ≤ `sync.providerUpdatedAt` is stored with result `stale` and changes nothing. `providerUpdatedAt` only moves forward (`$max`). Polls carry no time and are never stale: they are the truth.
> - **Ruling: automatic order status (FR-TR-5) is behind `steadfast.autoUpdateOrderStatus` (default `false`, Q3), which becomes seller-editable (`ownerEditable: true`) with the mapping spelled out on the settings card.** When on, a status change applied by sync calls `orderStatus.service.changeOrderStatus` with:
>   - `booked → "Courier"`, `in_transit` / `on_hold → "Shipped"`, `delivered` / `partially_delivered → "Delivered"`.
>   - Nothing for `awaiting_approval`, `exception`, `cancelled` or return progress. "Cancelled" restores stock, which happens only by manual receive (Q4, R6).
>   - Never backwards: the order rank `Pending < Hold < Confirmed < Packaging < CourierPending < Courier < Shipped < Delivered`. A `Cancelled` order is never touched.
>   - Never over a human change: the last status sync wrote is kept in `order.courier.lastAutoStatus`. If the order's `orderStatus` differs from it (and it is set), staff changed it, so sync leaves it and writes a `note` event "Order status was changed by staff; not updated".
>   - Cost if wrong: a seller who turns it on gets forward-only moves. Turning it off stops them at once (the flag is read on every apply).
> - **Ruling: stock comes back only when staff confirm receipt (Q4), and never twice.**
>   - H16 is allowed when the shipment is `cancelled` or `partially_delivered`, or its recall is `completed`, and `returnReceivedAt` is null. It does not wait for Steadfast's `*_return_received`, because the box can arrive before Steadfast updates. Steadfast's "received" only moves the row to the "To receive" tab.
>   - H16 writes CourierReturn lines, adds the stock (variant → `stockVariant`, else product `stock`, and `totalSales −q`, the same rule as `onlinePayment.restoreStock`), sets `returnReceivedAt` and writes the event and the audit entry, all in one transaction.
>   - A later order **Cancel** or **delete** gives back only `quantity − already received by CourierReturn` per line (`orderStatus.service.changeOrderStatus` and `order.controller.deleteOrder` gain that subtraction).
>   - Why: without the subtraction, cancelling a returned order would add its stock a second time.
>   - Cost: one extra CourierReturn query on every cancel and delete (indexed by `orderId`).
> - **Ruling: H14 "Cancel request" is local only (ADR-004).** It records `cancelRequest {at, by, reason}`, writes a `cancel_requested` event and an audit entry, and answers the portal link and phone. It is offered only on `booked` with no earlier request. Steadfast's own cancel requests (`cancel_request` webhook, `/parcel_states/return_requests`) fill `providerCancelRequest`. A request that disappears from the Steadfast list gets `verifyStatus "closed"`, and `closed` joins the attention arm's `$nin`.
> - **Ruling: H15 recall is a write with an uncertain outcome.**
>   - A 201 stores `returnRequest {externalId, status: "pending"}`.
>   - A Steadfast 422 → 422 `RECALL_NOT_ALLOWED` with Steadfast's sentence in `data.reason`, and nothing stored.
>   - A timeout, 5xx or non-JSON answer → `returnRequest {externalId: null, status: "pending"}` plus a `return_requested` event "Recall sent; Steadfast did not confirm". The nightly `returns-sync` links it by consignment id.
>   - Why: re-sending is harmless (Steadfast refuses a second open request with 422), but showing "not recalled" for a parcel Steadfast is bringing back is not.
> - **Ruling: the shape of `/payments/{id}` and `/get_return_requests` is not documented (courier-api-report §1.3).** The provider reads them tolerantly. Parcels come from the first array found at `data.parcels`, `data.consignments`, `parcels`, `consignments` or `data`. Each row needs an `invoice` or a `consignment_id`. Rows with neither are dropped and counted. The fixtures are marked `"source": "assumed"`. Payouts match shipments **by invoice** (FR-MN-2), falling back to consignment id. Cost: if the real shape differs, matched counts stay 0 and the payout list still shows totals. The first real payout fixes the fixture (Non-code items).
> - **Ruling: health moves to a delivery-readable endpoint, `GET /shipments/health` (`courier-delivery:view`)** (the Sprint 4 T11 carry-in). `CourierAuthBanner` reads it for everyone. "Go to settings" still needs `courier-merchant:view`. The banner is one sentence in wireframe §2 copy, with no bold title that repeats the body. The socket patches `ck.health()` as well as `ck.settings()`.
> - **Ruling: FR-OP-5 alerts are health alerts, not a new notification model.** `CourierIntegrationState.alerts: [{code, at}]` with codes:
>   - `NO_SUCCESS_2H`: active shipments, and no successful call for 2 h;
>   - `BULK_FAILURE_RATE`: the last finished batch had > 20 % failed;
>   - `WEBHOOK_UNSIGNED`: signature failures in the last 24 h;
>   - `WEBHOOK_SILENT`: a token is set, but nothing signed in 24 h while statuses moved.
>   - They are published with `courier:integration-status` and shown by the banner and the Settings health card. The "email to owner" proposal is deferred (Sprint 6). Why: the app has no notification model, and the banner already reaches every courier page.
> - **Ruling: new settings routes follow the Sprint 0 path rule** (Sprint 2 Ruling): S4 is `POST /courier/settings/steadfast/webhook-token` and S5 is `GET /courier/settings/steadfast/logs`. Finance is a new mount, `/courier-finance/steadfast/*`, with `/courier-finance/cod-report`, as in the contract.
> - **Ruling: S4 makes the token on the server** (`crypto.randomBytes(32).toString("base64url")`) and returns it once. The old token moves to `webhookTokenPrevious`, `webhookTokenRotatedAt = now`, and stays valid for 48 h. `webhookToken` stays out of PATCH (not `ownerEditable`): only S4 writes it. Plain text at rest (Q12). Never logged, never in audit `after` (field names only).
> - **Ruling: webhook storage keeps no secret.** Headers are allowlisted to `user-agent`, `content-type`, `content-length` and `idempotency-key`. `Authorization` and `X-Signature` are never stored or logged. S5 / P2 serve the webhook body **masked**: any key matching `/phone|address|name|email/i`, and every value under `values`, becomes `"<redacted>"`. Only users with the `owner` role and platform operators get it; everyone else gets `body: null`.
> - **Ruling: the webhook answer never waits on the queue for more than 1,500 ms.** The event is stored first. If the enqueue loses a race against 1,500 ms or throws, the answer is still 200, and the health job re-enqueues events whose `processedAt` is null after 2 min. The answer is 5xx **only** when the event could not be stored, so Steadfast retries.
> - **Ruling: one new job class per concern, ids without `:`** (Sprint 3 Ruling):
>   - `sync-<shipmentId>-<dueMinute>` (attempts 1);
>   - `tracking-<shipmentId>-<5-min slot>` (1);
>   - `webhook-<eventId>` (3, exponential 30 s);
>   - `returns-sync-<tenantId>-<yyyymmdd>` and `parcel-states-sync-<tenantId>-<yyyymmdd>` (3);
>   - `payouts-sync-<tenantId>-<yyyymmdd>` (3), and `payouts-sync-<tenantId>-hook-<10-min slot>` when a `payment_request` webhook triggers it.
>   - A failed `sync` never retries in BullMQ. It adds 1 to `sync.failures` and sets `nextPollAt = now + 15 min`, so the scheduler picks it up again. Why: BullMQ retries would pile up behind a Steadfast outage, while Mongo's `nextPollAt` is the work list (polling-alternative "Recovery").
> - **Ruling: cancelled parcels are polled although they are `active: false`.** The scheduler runs two queries per store: `{active: true, "sync.nextPollAt": {$lte: now}}` (the existing partial index) and `{status: "cancelled", "sync.nextPollAt": {$lte: now}}` (the `{status, createdAt}` index). Why: no index change and no index migration.
> - **Ruling: H10 still makes no Steadfast call.** Opening a timeline whose `trackingFetchedAt` is older than 5 min (or null) on a refreshable shipment enqueues a `tracking` job (best effort). The rows arrive by the socket's `shipment-updated` → `ck.events` invalidation. Why: the Sprint 4 Ruling (opening a detail costs no token), and the contract's "cached fetch if stale > 5 min" is met asynchronously.
> - **Ruling: tracking codes of adopted shipments (null since the Sprint 2 Ruling) are filled by the nightly `parcel-states-sync` job from `/parcel_states/in_review` and `/delivery_processing` (`data[].tracking_code` by `consignment_id`, at most 5 pages of 100 each).** `Order.courier.trackingId` is written only when it is null (FR-TR-7: the storefront keeps the code it shows).
> - **Ruling: migration 023 also grants `courier-return:add` to every role that holds `courier-return:edit`.** It is the same D9 defect: H15 recall needs `add`, and the seeded manager role has only `view, edit`. Every action added is recorded in the result for `down`.
> - **Ruling: R7 (two stores on one Steadfast key) is checked at save.**
>   - `saveCourierSettings` stores `steadfast.keyHash = keyFingerprint(apiKey)`, a new platform-only, non-secret field.
>   - It refuses 409 `COURIER_KEY_IN_USE` when another tenant's settings carry the same `keyHash` (a `runAsPlatform` read).
>   - Cost: stores saved before this sprint have no `keyHash` until they next save or test. During the pilot only one store books.
> - **Ruling: R16.** `DELETE` of an order that holds an active Shipment answers 409 `SHIPMENT_EXISTS` ("This order has a live Steadfast shipment. Cancel or finish it with Steadfast first."). An orphaned shipment's H9 DTO carries `orderDeleted: true`, and the detail panel shows "Order deleted" in place of the order link.
> - **Ruling: new error codes.**
>   - `RECALL_NOT_ALLOWED` (422, `data.reason`), `ALREADY_RECEIVED` (409), `COURIER_KEY_IN_USE` (409).
>   - New reason codes inside `data.reasons`: `NOT_CANCELLABLE`, `CANCEL_ALREADY_REQUESTED`, `NOT_RECALLABLE`, `NOT_RECEIVABLE`, `QUANTITY_EXCEEDS_SHIPPED`, `UNKNOWN_LINE`.
>   - Every other answer reuses Sprint 2–4 codes.
> - **Ruling: provider capabilities become `returnRequest: "recall"`, `payouts: true` and `webhookAuth: "hmac"`.** This lights up `actions.canRecall` (already coded on `caps.returnRequest === "recall"`) and the S1 capabilities block.
> - **Ruling: UAT work is a manual ops step, not a dev task.** Developers cannot capture real webhook payloads (it needs the account owner's consent and a live parcel) or rehearse 022 on a UAT copy (it needs UAT data access). Both are in Non-code items with an owner. Dev tasks build and test against S4 examples, inferred and assumed fixtures, and an in-memory copy.
> - **Ruling: no new npm dependency** (ADR-008). Node `crypto`, `express.raw`, `express-rate-limit`, BullMQ, node-cron, Joi, nock, @tanstack/react-query, react-apexcharts (already used by dashboard charts) and react-hot-toast are already there.

## Global Constraints

Binding on every task, verbatim from the dispatch: never push/merge to main; branch developement; never commit plan/ or courier-api-report.md; never touch uncommitted changes under frontend/ or plan/; secrets (API keys, secret keys, webhook tokens/HMAC secrets) never in logs, error messages, error.data, return values or fixtures — log fixed strings only, never error objects; internal-only codes map to COURIER_UNAVAILABLE in DTOs; tenancy via tenantPlugin/runForTenant; UI accessible (labels, live regions, focus) and not AI-generic; TDD with RED evidence.

The same rules spelled out, with the sprint's own additions:

- **Never push or merge to `main`.** Work on branch `developement`.
- **Never commit `plan/` or `courier-api-report.md`.**
- **Never touch the uncommitted changes under `frontend/` or `plan/`.**
- **Secrets never appear** in logs, error messages, `error.data`, return values or fixtures. This covers API keys, secret keys, and webhook tokens / HMAC secrets. Log fixed strings only, never error objects.
- **Internal-only codes map to `COURIER_UNAVAILABLE` in DTOs.**
- **Tenancy goes through `tenantPlugin` / `runForTenant`.**
- **The UI is accessible** (labels, live regions, focus) and not AI-generic.
- **TDD with RED evidence.**
- **Git details.**
  - Commit only your own task's files, staged by explicit path, never `git add -A` / `git add .`.
  - The storefront work in progress is `frontend/src/**`, `frontend/src/proxy.ts`, `plan/steadfast/08-sprints/sprint-06.md` and `plan/steadfast/12-development/sprint-0{2,3,4}-tasks.md`. It stays unstaged.
  - Every commit message ends with the Co-Authored-By line given in your dispatch.
- **Precondition.**
  - Sprint 4 is committed: `git log --oneline` shows `961ccb9 fix(courier): bulk-chunk retries with a safe last-attempt failure, …` or later.
  - `git status` shows nothing beyond `plan/`, `courier-api-report.md` and the storefront files above. Otherwise stop and report.
  - Before Task 1, run `npx jest --maxWorkers=2` in `backend/` and save its summary to `.superpowers/sdd/sprint-05-tasks/baseline-backend.txt`.
  - Before Task 14 (the first dashboard task), run `npx vitest run` and `npx tsc -b` in `dashbaord/` and save both to `.superpowers/sdd/sprint-05-tasks/baseline-dashboard.txt`.
- **Nothing changes for stores without `courierV2`.**
  - Every new tenant route (`/shipments/*`, `/courier-finance/*`, S4, S5) answers 404 for them (`requireCourierV2`, last in the chain).
  - Their webhook keeps the legacy handler (Rulings). The scheduler skips them.
  - The dashboard shows none of the new screens, and the legacy routes behave as in Sprint 4.
- **Polling is the truth (ADR-005).**
  - Only `shipmentSync.applyProviderStatus` changes `Shipment.status` after booking. The booking path in `shipment.service.js` is unchanged, apart from `finalizeBooked` seeding `sync.nextPollAt` (Task 2).
  - A webhook never calls `applyProviderStatus` directly.
  - `orderStatus` is written only by `courierOrderStatus.applyAutoStatus` (Task 3) and H16 never writes it.
- **Multi-tenancy.**
  - Every job carries `tenantId` (`tenantAwareQueue`) and runs in `tenantJob`.
  - Cron reads tenants under `runAsPlatform` and works inside `runForTenant`.
  - The webhook tenant comes from `:webhookKey` only (`resolveWebhookTenant`).
  - CourierWebhookEvent, CourierPayout, CourierReturn and Shipment reads go through the tenant plugin, so another store's id is a 404.
  - Redis keys include the tenant id.
- **Secrets, beyond the rule above.**
  - Job data is ids only: `{shipmentId}`, `{eventId}`, `{}` for the per-tenant syncs.
  - Webhook headers are allowlisted (Rulings). Tests grep captured console output for the test token and for `X-Signature` values, which must be absent.
  - Fixtures carry the placeholder token `test-webhook-token` only.
  - The S4 answer is the only place a token leaves the server.
- **Idempotency (ADR-003).**
  - Webhook dedupe uses `Idempotency-Key` (fallback `sha256(raw)`) on the unique `{tenantId, dedupeKey}` index.
  - Timeline rows use the unique `{shipment, dedupeKey}` index. H16 is guarded by `returnReceivedAt: null` inside the transaction plus the CourierReturn unique index. Payout upserts use `{provider, paymentId}`.
  - Every cron job takes `acquireCronLock` (fails closed).
- **Error codes.** Reused: every Sprint 2–4 code. New ones are listed in the Rulings. Joi errors stay 400. A missing shipment, payout or tenant is a plain 404.
- **Permissions (ADR-012, existing slugs).**
  - `courier-delivery:view`: H19, `GET /shipments/health`, F1–F4.
  - `courier-delivery:edit`: H14.
  - `courier-return:add`: H15. `courier-return:edit`: H16. `courier-return:view`: H17.
  - `courier-merchant:edit`: S4. `courier-merchant:view`: S5.
  - Platform: P1 and P2 for any operator (`platformGuard`).
  - W1 has no staff auth.
- **Env (all optional, defaults in code; added to `.env.sample` in Task 18):**
  - `COURIER_POLL_CRON` (`*/5 * * * *`, `off` disables), `COURIER_POLL_BATCH` (200).
  - `COURIER_NIGHTLY_CRON` (`30 2 * * *`), `COURIER_HEALTH_CRON` (`*/15 * * * *`).
  - `COURIER_WEBHOOK_RATE_PER_MIN` (120), `COURIER_BALANCE_CACHE_SEC` (300).
- **No real Steadfast calls.** The Sprint 3–4 nock rules apply (`TEST_BASE_URL`, `loadFixture`, `disableNetConnect` / `enableNetConnect(/127\.0\.0\.1|localhost/)`, `cleanAll` in `afterEach`). Webhook requests are signed by the test helper `signWebhook(raw, token)` from `tests/helpers/webhook.js` (Task 1).
- **Backend test commands** (from `backend/`):
  - `npx jest <file>`; everything with `npx jest --maxWorkers=2`.
  - Integration tests use `useIntegrationApp()`, `api(ctx.server, {token, tenant})`, `createUserIn` / `tokenFor`, `tenantFactory`, `settings.updateSection(...)` + `settings.clearSettingsCache()` and the Sprint 2 "fixture order".
  - Worker tests use `useWorkerEnv()` and `waitForJob` / `eventually`, and close `courierQueue` in `afterAll`.
  - Cron tests call the exported function with an injected `redis` and `now`; they never use `cron.schedule`.
  - Known hang: `courierCron.test.js` / `platformSettingsApi.test.js` may keep a handle open. Do not add `--forceExit`; Task 18 records it.
- **Dashboard test commands** (from `dashbaord/`):
  - `npx vitest run <file>`, `npm test`, `npx tsc -b`.
  - Mock `courierApi`, `usePermission`, `useAuth`, `useFeature` and `useIsMobile` as the Sprint 4 courier tests do.
  - Render in `QueryClientProvider` with `retry: false`, and query by role and label only.
- **Dashboard UI rules.**
  - Use the existing kit: `Modal` (`ariaLabelledBy`), `Button`, `ComponentCard`, `PageBreadcrumb`, `PageMeta`, `ListEmptyState`, `MobileCardList` / `MobileCardRow`, `OptionsMenu`, `Alert`, `Tooltip`, `PILL` / `TONE_CLASSES` / `shipmentStatusMeta` / `providerStatusLabel` / `courierErrorText` from `shipmentMeta.ts`, `taka()` from `orderMeta.ts`, `DateTimeStamp`, `useCopyCode`, `useShipmentParam`, `useIsMobile`, `useDebounce`, `OrderDateFilter` + `dateRangeParams`, `react-apexcharts` (as the existing dashboard charts use it), and `react-hot-toast`.
  - Follow `dashbaord/.claude/rules/ui-redesign.md` and the house-style skills: **`action-buttons`** (every row action), **`date-time-columns`** (every date column) and **`responsive-layout-builder`** (table → `MobileCardList` below 768 px, bottom sheets).
  - Accessibility, in every UI task:
    - Every input has a visible `<label htmlFor>` or an `aria-label`.
    - Icon-only buttons have `aria-label`, and focus is visible.
    - Tabs use arrow keys with roving `tabIndex`. Escape closes modals.
    - Async results are announced in `aria-live="polite"`, with `role="alert"` for errors.
    - Pills carry text, not colour only.
    - Charts have a text summary or a visually hidden data table.
  - Money is shown rounded (`taka(Math.round(x))`, Q8). CSVs keep 2 decimals.
  - Run the **`unslop` skill** on each UI task's screens before committing.
- **Code style.**
  - Backend: CommonJS, 2-space indent, double quotes, `asynchandeler` + `apiResponse.sendSuccess`, `statusCodes.X`. Comments explain *why*.
  - Dashboard: TypeScript function components, the existing import style.

## Review Focus

- **A webhook signed over a re-serialised body** (a proxy reformatting JSON): HMAC must be computed over the exact raw bytes, so a pretty-printed copy of a valid body gets 401. Task 5 case 4.
- **The same parcel hit by a webhook-triggered sync and a scheduled sync in the same minute**: one Steadfast read, one status event, no duplicate timeline row. Task 4 case 7.
- **Stock received, then the order cancelled by staff**: stock rises once, not twice. Task 8 case 7.
- **A `delivered` parcel later reported `cancelled` by a poll or a stale webhook**: it stays `delivered` with a note, and the order status is untouched. Task 2 case 4, Task 6 case 9.
- **A store whose keys failed mid-sprint**: polls stop with no HTTP, nightly jobs skip it, the banner shows for booking staff, and nothing retries in a loop. Task 4 case 5, Task 10 case 3, Task 14 case 4.

---

## Task 1: Provider — webhook verify and parse, recall, cancel-request, return and payout reads

**Goal:** Give the Steadfast provider everything this sprint calls, as pure or HTTP-only code with contract tests, so later tasks never parse Steadfast bodies themselves (ADR-017, ADR-015; R2 "parser tolerant").

**Files**
- Create: `backend/src/service/couriers/providers/steadfast/steadfastWebhook.js`
- Modify: `backend/src/service/couriers/providers/steadfast/steadfastProvider.js`
- Create: `backend/tests/helpers/webhook.js`
- Create: `backend/tests/fixtures/steadfast/webhooks/` — `delivery_status.json`, `tracking_update.json`, `consignment_update.json` (`"source": "S4"`); `cancel_request.json`, `return_request.json`, `payment_request.json` (`"source": "inferred"`); `unknown_type.json`; `pickup_request.json` (`"source": "inferred"`). Each file is `{ source, body }` with redacted values.
- Create: `backend/tests/fixtures/steadfast/payment.detail.json` and `return_requests.list.json` (`"source": "assumed"`, `httpStatus 200`)
- Create: `backend/tests/unit/steadfastWebhook.test.js`
- Modify: `backend/tests/contract/steadfastProvider.contract.test.js`
- Modify: `backend/tests/unit/steadfastFixtures.test.js` (the webhook folder loads; every file has `source` and `body`)

**Public interface**
```js
// steadfastWebhook.js (pure; Node crypto only; never throws on input)
const NOTIFICATION_TYPES = ["delivery_status","tracking_update","consignment_update","return_list_accepted","payment_request",
  "cancel_request","return_request","pickup_request","user_update"];
const WEBHOOK_STATUSES = ["pending","delivered","partial_delivered","cancelled","unknown"];
const PREVIOUS_TOKEN_GRACE_MS = 48 * 3600000;
parseDhakaTime(value) → Date | null      // "YYYY-MM-DD HH:mm:ss" → that wall time at +06:00; a string with Z/offset → Date(value); else null
verifyWebhook(headers, rawBody /* Buffer */, { token, previousToken = null, rotatedAt = null, now = () => new Date() })
  → { ok: true, matched: "current" | "previous" } | { ok: false, authOk: boolean, signatureOk: false | null, reason: "NO_TOKEN"|"BAD_AUTH"|"NO_SIGNATURE"|"BAD_SIGNATURE" }
  // Bearer: secretEquals against token; previousToken only while now - rotatedAt < PREVIOUS_TOKEN_GRACE_MS
  // signature: header x-signature, trimmed, lowercased; expected = hmac sha256(rawBody, matched token) hex;
  //   crypto.timingSafeEqual on equal-length Buffers (unequal length → BAD_SIGNATURE without compare)
parseWebhook(body) → { notificationType: string|null, recognised: boolean, consignmentId: string|null, invoice: string|null,
  status: string|null, deliveryCharge: number|null, codAmount: number|null, trackingMessage: string|null, updatedAt: Date|null,
  changed: string[] , cancelRequest: { externalId, reasonId, note, verifyStatus } | null,
  returnRequest: { externalId, status, reason } | null, paymentRequestId: string|null }
  // numbers via Number(); NaN → null; strings trimmed and capped at 500; changed = Array of strings only (field NAMES, never values)
module.exports = { NOTIFICATION_TYPES, WEBHOOK_STATUSES, PREVIOUS_TOKEN_GRACE_MS, parseDhakaTime, verifyWebhook, parseWebhook };

// steadfastProvider.js (additions)
verifyWebhook(headers, rawBody, secrets) → steadfastWebhook.verifyWebhook(...)
parseWebhook(headers, body) → steadfastWebhook.parseWebhook(body)
requestReturn(ctx, { consignmentId }, reason) →
  { outcome: "requested", externalId: String(id), status: "pending" }
  | { outcome: "refused", reason: <Steadfast sentence> }          // 422
  | { outcome: "unknown" }                                         // timeout, 5xx, non-JSON (write is uncertain)
  // coded account errors (401/403/429/suspended) propagate unchanged, as for book()
listCancelRequests(ctx, { page = 1, perPage = 100 }) → { items: [{ externalId, consignmentId, reasonId, reason, note, requestedAt }], lastPage }
  // client.getParcelStates("return_requests", { perPage, page }); requestedAt via parseDhakaTime or Date
listParcels(ctx, state /* "in_review" | "delivery_processing" */, { page, perPage = 100 }) → { items: [{ consignmentId, invoice, trackingCode }], lastPage }
listReturns(ctx, { page = 1 }) → { items: [{ externalId, consignmentId, invoice, status, reason, updatedAt }], hasMore }
listPayouts(ctx, { page = 1 }) → { items: [{ paymentId, amount, charges, total, dueBills, paidBills, method, statusLabel,
  providerCreatedAt, readyAt, paidAt }], hasMore }      // sort "desc"; dates via parseDhakaTime (A9); hasMore = items.length === 10
getPayout(ctx, paymentId) → { paymentId, parcels: [{ consignmentId, invoice, codAmount, charge }], dropped: number }   // tolerant (Rulings)
capabilities() → { ...today, returnRequest: "recall", payouts: true, webhookAuth: "hmac" }
// any !env.ok on a read (not 404) → throw unavailable("Steadfast <thing> unavailable"); 404 → empty list / null
```
```js
// tests/helpers/webhook.js
signWebhook(raw /* string|Buffer */, token = "test-webhook-token") → hex hmac-sha256
webhookHeaders(raw, { token = "test-webhook-token", idempotencyKey = "idem-1", signature } = {}) → { authorization, "x-signature", "idempotency-key", "content-type": "application/json", "user-agent": "Steadfast-Webhook/1.0" }
loadWebhookFixture(name) → { source, body, raw: JSON.stringify(body) }
```

**Test cases**
- `steadfastWebhook.test.js`:
  1. A valid Bearer and signature → `{ok: true, matched: "current"}`. A wrong Bearer → `authOk false, reason "BAD_AUTH"`. A right Bearer with a wrong signature → `BAD_SIGNATURE`. No `x-signature` → `NO_SIGNATURE`. No stored token → `NO_TOKEN`.
  2. Previous token: valid 47 h after `rotatedAt` (`matched "previous"`, and the signature is checked with the previous token), refused at 49 h.
  3. The signature covers the raw bytes: the same JSON re-serialised with spaces fails. An uppercase hex signature passes. A signature of a different length fails without throwing.
  4. `parseDhakaTime("2025-03-02 12:45:30")` → `2025-03-02T06:45:30.000Z`. `"2026-09-20T07:05:31.000000Z"` keeps its own zone. `"bad"`, `null` and `42` → `null`.
  5. Each fixture parses:
     - `delivery_status` gives `consignmentId "12345"`, `deliveryCharge 100`, `status "delivered"` and `updatedAt` in UTC;
     - `consignment_update` gives `changed ["cus_address"]` and **no address value anywhere in the result**;
     - `cancel_request` fills `cancelRequest`; `payment_request` fills `paymentRequestId`;
     - `unknown_type` → `recognised false` with the type kept.
  6. Garbage (`null`, `[]`, `"x"`, `{notification_type: 5}`) → `recognised false` and no throw.
- `steadfastProvider.contract.test.js` (added; nock on `TEST_BASE_URL`):
  7. `requestReturn` sends `POST /create_return_request` with body exactly `{consignment_id: 1424107, reason}` → `requested` with `externalId "1"` (`return.created`). `return.422` → `refused` with Steadfast's sentence. A timeout (`COURIER_HTTP_WRITE_TIMEOUT_MS=100`, `.delay(500)`) → `unknown`. A 401 throws `COURIER_AUTH_FAILED`.
  8. `listCancelRequests` with `parcel_states.return_requests` reads the `request_id`, `reason`, `note`, `requested_at` and consignment id. It sends `per_page=100`.
  9. `listPayouts` with `payments.list` (`status: 1`) gives `paymentId "SFC-88213"`, a `paidAt` in UTC from Dhaka time, and `hasMore false`. A 500 throws `COURIER_UNAVAILABLE`.
  10. `getPayout` with `payment.detail` (assumed) gives parcels with invoices. A body whose parcels sit under `data.consignments` also works. Rows with neither an invoice nor a consignment id are counted in `dropped`.
  11. `listReturns` with `return_requests.list` gives items. A 404 gives `{items: [], hasMore: false}`.
  12. `listParcels("in_review")` reads `tracking_code` by `consignment_id`.
  13. `capabilities()` has `returnRequest "recall"`, `payouts true` and `webhookAuth "hmac"`.
  14. `grep -rln "models/" src/service/couriers/providers` is still empty (asserted with `fs`).

**TDD steps:**
1. Write the tests and fixtures, then `npx jest tests/unit/steadfastWebhook.test.js tests/contract/steadfastProvider.contract.test.js` (fails: module not found / not a function).
2. Implement and run again (green).
3. `npx jest tests/unit/steadfast* tests/unit/courierProvider*` (green).

**Acceptance:**
- All cases pass.
- No secret or address value reaches a parse result.
- Account-level errors still propagate unchanged.

**Commit:** `feat(courier): Steadfast webhook verification and parsing, recall, cancel-request, return and payout reads`

## Task 2: `applyProviderStatus` grows up — stale, regression, return progress, next poll, and `syncShipment`

**Goal:** One place turns a Steadfast answer into our state (backend-design §3 ShipmentSyncService steps 1–6): stale and regression guards (T6 carry-in), return progress, dedupe, `nextPollAt` by the Rulings' table, the stop rule, and a `syncShipment` that the poll job and webhooks call.

**Files**
- Modify: `backend/src/service/couriers/shipmentSync.service.js`
- Modify: `backend/src/models/shipment.model.js` (`sync.finalAt: { type: Date, default: null }`)
- Modify: `backend/src/service/couriers/shipment.service.js` (`finalizeBooked` sets `sync.nextPollAt = bookedAt + 30 min`; this is the only change there)
- Create: `backend/tests/integration/shipmentSync.test.js`
- Modify: `backend/tests/integration/shipmentRefresh.test.js` (only if an assertion on `sync.nextPollAt` changes; say so in the hand-off)

**Public interface (`shipmentSync.service.js`, additions)**
```js
const MIN_GAP_MS = 60000;
const INTERVAL_MS = { booked: 30*60000, in_transit: 60*60000, on_hold: 60*60000, awaiting_approval: 90*60000,
  exception: 6*3600000, returning: 6*3600000, settled: 12*3600000 };
const STOP_AFTER_FINAL_MS = 7 * 86400000;
const STALE_AFTER_MS = 45 * 86400000;
const HEALTHY_FACTOR = 3;
const RETURN_STATUSES = ["cancelled", "partially_delivered"];

// Pure. null = stop polling.
nextPollAt(shipment, { webhookHealthy = false, now = new Date() } = {}) → { at: Date | null, stale: boolean }
  // age = now - (bookedAt ?? createdAt) > STALE_AFTER_MS → { at: null, stale: true }
  // delivered, or a return received (returnProgress.providerStatus ends "_return_received"):
  //   finalAt && now - finalAt > STOP_AFTER_FINAL_MS → { at: null } else settled
  // cancelled / partially_delivered without a received return → returning; status → INTERVAL_MS[status]
  // healthy && status !== "awaiting_approval" → × HEALTHY_FACTOR; at = max(now + interval, lastPolledAt + MIN_GAP_MS)
  // booking / unknown_booking / failed → { at: null } (reconcile owns them)

applyProviderStatus(shipment, { providerStatus, source = "poll", actor = null, updatedAt = null, now = () => new Date() })
  → Promise<{ shipment, changed, result: "applied" | "unchanged" | "stale" | "regression" | "return_progress" }>
  // 1. updatedAt && sync.providerUpdatedAt && updatedAt <= providerUpdatedAt → "stale" (no write beyond nothing)
  // 2. mapped = mapStatus(providerStatus)
  //    mapped.returnProgress && mapped.status === shipment.status → conditional $set returnProgress { providerStatus, at },
  //      ShipmentEvent type "return_progress", dedupeKey `return_progress:<providerStatus>`, notify → "return_progress"
  //    current final && (!mapped.final || mapped.status !== current) → ShipmentEvent type "note", source,
  //      text `Steadfast reported ${reported} after ${current}; kept ${current}`, dedupeKey `regression:<reported>:<current>` → "regression"
  //    unchanged → "unchanged"
  // 3. conditional update as today, plus sync.finalAt = at when mapped.final; $max sync.providerUpdatedAt = updatedAt (when given)
  // 4. status event + Order courier.status + notify, as today; then (Task 3) the auto-status hook — leave a call site
  //    `await autoStatusHook(updated, { previous: shipment.status, at })` with a default no-op export so Task 3 fills it
  // Existing callers that read { shipment, changed } keep working.

syncShipment(id, { source = "poll", now = () => new Date(), webhookHealthy } = {})
  → Promise<{ result: "applied"|"unchanged"|"stale"|"regression"|"return_progress"|"skipped"|"deferred"|"failed", shipment }>
  // load (null → "skipped"); !consignmentId or status in booking/unknown_booking/failed → "skipped"
  // lastPolledAt within MIN_GAP_MS → $set nextPollAt = lastPolledAt + MIN_GAP_MS, "skipped" (no HTTP; the 60 s cache)
  // assertCanCall → a coded error → $set nextPollAt = now + 10 min, "deferred" (no HTTP)
  // RETURN_STATUSES.includes(status) ? provider.getReturnProgress : provider.getStatus (providerCtx(ctx, id))
  // COURIER_UNAVAILABLE / any non-account throw → $inc sync.failures, nextPollAt = now + 15 min, "failed" (fixed warn line "[Courier:sync] read failed shipment=<id>")
  // success → applyProviderStatus; then $set sync.lastPolledAt = now, sync.failures = 0, sync.stale, sync.nextPollAt from nextPollAt()
  // webhookHealthy defaults to (state.lastSignedWebhookAt within 24 h) from integrationState.getState
module.exports adds: MIN_GAP_MS, INTERVAL_MS, nextPollAt, syncShipment, autoStatusHook (settable for Task 3)
```

**Test cases** (`useIntegrationApp`; booked shipments written with `Shipment.create` in `couriershop` with `courierV2:true`, keys and `baseUrl: TEST_BASE_URL`; nock `status_by_cid` / `status_with_return_status_by_cid`)
1. `nextPollAt` table (pure, fixed `now`):
   - booked +30 min; `in_transit` +60; `awaiting_approval` +90; `exception` +6 h; cancelled with no return +6 h; delivered with `finalAt` 2 days ago +12 h, 8 days ago `null`;
   - 46 days old → `{at: null, stale: true}`;
   - healthy × 3 except `awaiting_approval`;
   - `lastPolledAt` 20 s ago → at least `lastPolledAt + 60 s`;
   - `unknown_booking` → `null`.
2. `syncShipment` on a booked shipment answered `pending` → `applied`: status `in_transit`, `sync.lastPolledAt` set, `nextPollAt` ≈ now + 60 min, one `status` event (`source "poll"`, `actor null`), Order `courier.status "in_transit"`, `orderStatus` unchanged (flag off), one `courier:shipment-updated` publish.
3. Same answer again after 61 s → `unchanged`, no new event, `nextPollAt` moved.
4. **T6:** a `delivered` shipment answered `cancelled` → `regression`. The status stays `delivered`, one `note` event with the "kept delivered" text, and a second identical poll adds no second note (dedupe). `awaiting_approval` answered `delivered` → `applied` with `sync.finalAt` set.
5. Return progress: a `cancelled` shipment is read with `status_with_return_status_by_cid` (nock asserts the path, and `status_by_cid` has no interceptor):
   - `cancelled_return_rider_assigned` → `return_progress`: `returnProgress.providerStatus` set, status still `cancelled`, one `return_progress` event;
   - `cancelled_return_received` → `nextPollAt` +12 h;
   - `partially_delivered` uses the same endpoint.
6. Stale: `applyProviderStatus(s, {providerStatus: "pending", updatedAt: t0})` after `providerUpdatedAt = t1 > t0` → `stale`, nothing written. With `t2 > t1` → applied, and `providerUpdatedAt = t2`.
7. 60 s guard: `lastPolledAt` 10 s ago → `skipped` with no HTTP (nock has no interceptor), and `nextPollAt = lastPolledAt + 60 s`.
8. Store paused (`authStatus "failed"`) → `deferred` with no HTTP, and `nextPollAt` ≈ now + 10 min.
9. Steadfast 503 (three read attempts) → `failed`: `sync.failures 1`, `nextPollAt` ≈ now + 15 min, one fixed warning line, and the shipment otherwise unchanged. The next success resets `failures` to 0.
10. 46-day-old in-transit shipment → after a sync, `sync.stale true` and `nextPollAt null`.
11. `unknown_approval_pending` → `exception`. Unrecognised `"foo"` → `exception` with `providerStatus "foo"` (the existing mapper behaviour, now through sync).
12. Concurrency: two parallel `syncShipment` calls on the same shipment → one status event, and the conditional update lets one win.
13. FR-TR-7: after syncs to `delivered`, `Order.courier.trackingId` still equals the booked tracking code, and `GET /shop/track/<invoiceId>` (existing route) still answers with it.
14. `finalizeBooked` (through a nock'd single booking) sets `sync.nextPollAt` ≈ `bookedAt + 30 min`. `shipmentBooking.test.js` passes unchanged.
15. Tenant isolation: `syncShipment(<A's id>)` run inside tenant B → `skipped` with no HTTP.

**TDD steps:**
1. Write the test, then `npx jest tests/integration/shipmentSync.test.js` (fails: not exported).
2. Implement and run again (green).
3. `npx jest tests/integration/shipmentRefresh.test.js tests/integration/shipment* tests/integration/courier.test.js` (green).

**Acceptance:**
- All cases pass.
- No final → different final move.
- At most one Steadfast read per shipment per 60 s from sync.
- `grep -n "orderStatus" src/service/couriers/shipmentSync.service.js` is empty (the hook lives in Task 3's module).

**Commit:** `feat(courier): status sync with stale and regression guards, return progress, next-poll schedule and the stop rule`

## Task 3: Automatic order status (FR-TR-5), off by default

**Goal:** Q3 and R6: when the store turns it on, a confirmed status moves the order forward through the shared stock-aware path (ADR-007). It is never backwards, never over staff, never to Cancelled and never on approval-pending. Sellers can switch it.

**Files**
- Create: `backend/src/service/couriers/courierOrderStatus.js`
- Modify: `backend/src/service/couriers/shipmentSync.service.js` (wire `autoStatusHook` to `applyAutoStatus`)
- Modify: `backend/src/models/order.model.js` (`courier.lastAutoStatus: { type: String, default: null }`)
- Modify: `backend/src/settings/definitions.js` (`autoUpdateOrderStatus` → `ownerEditable: true`, default `false` unchanged)
- Create: `backend/tests/integration/courierOrderStatus.test.js`

**Public interface**
```js
const ORDER_RANK = ["Pending", "Hold", "Confirmed", "Packaging", "CourierPending", "Courier", "Shipped", "Delivered"];
const TARGET = Object.freeze({ booked: "Courier", in_transit: "Shipped", on_hold: "Shipped", delivered: "Delivered", partially_delivered: "Delivered" });
targetFor(status) → string | null       // pure; awaiting_approval, exception, cancelled → null
decide(order, target) → "apply" | "none" | "backwards" | "cancelled" | "staff_changed"   // pure
  // !target → none; order.orderStatus === "Cancelled" → cancelled;
  // order.courier?.lastAutoStatus && order.orderStatus !== order.courier.lastAutoStatus → staff_changed
  // rank(target) <= rank(order.orderStatus) → backwards (a same-status no-op counts here); else apply
applyAutoStatus(shipment, { now = () => new Date() } = {}) → Promise<{ result: "applied" | "off" | <decide result> }>
  // settings.getSettings(getTenantId()).steadfast.autoUpdateOrderStatus !== true → "off" (read every call)
  // Order.findById (a document); decide; "apply" → changeOrderStatus(order, target, { actorId: null });
  //   Order.updateOne courier.lastAutoStatus = target; ShipmentEvent type "note", source "system",
  //   text `Order status set to ${target}`, dedupeKey `auto-status:${target}`;
  //   logAudit({ user: { _id: null, name: "Courier sync" }, action: "UPDATE", entityType: "order", entityId, entityLabel: invoiceId,
  //     before: { orderStatus: previous }, after: { orderStatus: target } })
  // "staff_changed" → note event "Order status was changed by staff; not updated", dedupeKey `auto-status-skip:${shipment.status}`
  // any throw → console.warn("[Courier:auto-status] failed shipment=<id>") and { result: "error" }; never fails the sync
module.exports = { ORDER_RANK, TARGET, targetFor, decide, applyAutoStatus };
```
The hook runs only after an `applied` status change, never for `return_progress`, `regression`, `stale` or `unchanged`.

**Test cases** (`useIntegrationApp`; fixture order `Confirmed` with stock on its product; booked shipment; nock status answers)
1. Flag off (default): a sync to `in_transit` leaves `orderStatus "Confirmed"`, and no auto-status event.
2. Flag on:
   - Booking itself never moves the order (Sprint 2 Ruling). A first sync answered `in_review` on a shipment already `booked` is `unchanged`, so no auto-status runs: the order stays `Confirmed`.
   - A shipment stored as `booked` with `providerStatus null`, synced to `in_review` → `applied` (provider status changed) → `"Courier"`.
   - Sync to `in_transit` → `"Shipped"`, `lastAutoStatus "Shipped"`, one note event and one audit entry. Stock is unchanged (only a move into or out of Cancelled moves stock).
   - Sync to `awaiting_approval` → unchanged.
   - Then `delivered` → `"Delivered"`.
3. Never backwards: an order already `Delivered` (manual) with a sync to `in_transit` → `backwards`, unchanged.
4. Staff change wins: after the auto move to `Shipped`, staff set `Packaging` through the order API, then a sync to `delivered` → `staff_changed`. The order stays `Packaging`, and the note says so. A second such sync adds no second note.
5. Cancelled is never written: a sync to `cancelled` with the flag on leaves `orderStatus` and the stock unchanged. An order already `Cancelled` stays so on `delivered`.
6. `partially_delivered` → `"Delivered"`, and `Order.courier.status "partially_delivered"` stays as the partial flag.
7. A throw inside `changeOrderStatus` (spy rejects) → the sync result is still `applied`, the shipment status is updated, and one fixed warning line.
8. Settings: a seller (`courier-merchant:edit`) PATCHes `autoUpdateOrderStatus: true` through `/courier/settings/steadfast` → 200 and `editable` includes it. The default for a new store is `false`.
9. Pure `decide` / `targetFor` table cases for every status and every order status.

**TDD steps:**
1. Write the test, then `npx jest tests/integration/courierOrderStatus.test.js` (fails).
2. Implement and run again (green).
3. `npx jest tests/integration/orderStatusService.test.js tests/integration/shipmentSync.test.js tests/integration/courierSettings.test.js tests/integration/sellerSettingsRemoved.test.js` (green; update `sellerSettingsRemoved` only if it pins the editable list, and say so in the hand-off).

**Acceptance:**
- All cases pass.
- With the flag off, no code path writes `orderStatus`.
- Cancelled is never written by sync.

**Commit:** `feat(courier): optional automatic order status — forward only, never over staff, never cancelled`

## Task 4: `sync` and `tracking` jobs, the poll scheduler, and H10's stale-tracking enqueue

**Goal:** FR-TR-2: shipments stay current with no staff effort. A cron every 5 min (with a lock) queues due shipments per store. The worker reads and applies them. H10 asks for fresh tracking without making a call itself.

**Files**
- Modify: `backend/src/queues/courier.queue.js` (`syncJobId`, `enqueueSync`, `trackingJobId`, `enqueueTracking`)
- Modify: `backend/src/workers/courier.worker.js` (`sync`, `tracking` jobs)
- Modify: `backend/src/service/couriers/shipmentSync.service.js` (`refreshTracking`)
- Create: `backend/src/jobs/courierPollScheduler.job.js`
- Modify: `backend/index.js` (`schedulePollScheduler()` beside `scheduleReconcileSweep()`)
- Modify: `backend/src/controller/shipment.controller.js` (`listEvents` enqueues tracking when stale)
- Create: `backend/tests/worker/courierSync.test.js`
- Create: `backend/tests/integration/courierPollScheduler.test.js`

**Public interface**
```js
// courier.queue.js
syncJobId(shipmentId, dueAt) → `sync-${shipmentId}-${Math.floor(dueAt.getTime() / 60000)}`
enqueueSync(shipment, { delayMs = 0, now = () => new Date(), reason = "poll" } = {}) → Promise<boolean>   // best effort, never throws; attempts 1
trackingJobId(shipmentId, now) → `tracking-${shipmentId}-${Math.floor(now.getTime() / 300000)}`
enqueueTracking(shipment, { now } = {}) → Promise<boolean>   // best effort; attempts 1

// shipmentSync.service.js
refreshTracking(id, { now } = {}) → Promise<{ result: "done" | "skipped" | "deferred", eventsAdded }>
  // !isRefreshable → skipped; assertCanCall throw → deferred; provider.getTracking → insertEvents(trackingDocs);
  // $set sync.trackingFetchedAt = now; eventsAdded > 0 → notify(shipment)

// courier.worker.js
processSyncJob(job, { sync = shipmentSync.syncShipment } = {}) → sync(job.data.shipmentId, { source: job.data.reason === "webhook" ? "webhook" : "poll" })
processTrackingJob(job, { refresh = shipmentSync.refreshTracking } = {})
// processCourierJob gains "sync" and "tracking"

// courierPollScheduler.job.js
const LOCK_KEY = "p:courier:cron:poll"; const LOCK_SECONDS = 240;
pollEligibleTenants() → Promise<tenantId[]>   // runAsPlatform: TenantSettings data.steadfast.enabled true AND data.steadfast.courierV2 true
runPollScheduler({ now = new Date(), redis, enqueue = enqueueSync, limit = Number(process.env.COURIER_POLL_BATCH) || 200 } = {})
  → { result: "locked" | "done", queued, tenants }
  // per tenant in runForTenant: getState → failed/restricted/pausedUntil > now → skip (count skipped)
  // ids = Shipment.find({ active: true, "sync.nextPollAt": { $lte: now } }).sort({ "sync.nextPollAt": 1 }).limit(limit)
  //   + Shipment.find({ status: "cancelled", "sync.nextPollAt": { $lte: now } }).limit(limit - n)   (Rulings)
  // enqueueSync(s, { delayMs: 0, now: () => now }); one tenant's throw → console.warn("[Courier:poll] tenant failed") and continue
schedulePollScheduler() → cron COURIER_POLL_CRON || "*/5 * * * *", "off" → not registered, timezone Asia/Dhaka
```
`listEvents`: after reading, if `isRefreshable(s)` and (`!s.sync?.trackingFetchedAt` or older than 5 min) → `enqueueTracking(s)` without awaiting the answer's shape. The answer is unchanged.

**Test cases**
- `courierSync.test.js` (`useWorkerEnv()`; worker on; nock):
  1. A `sync` job for a booked shipment answered `pending` completes with `result "applied"`, and the shipment is `in_transit`.
  2. `enqueueSync` twice in the same minute → one job (`syncJobId` dedupe). The job id contains no `:`. Job data is `{shipmentId, reason, tenantId}` only.
  3. A `tracking` job stores the `trackings` fixture row once. A second job in another 5-min slot with the same answer adds nothing and publishes nothing.
  4. A job for a shipment of another tenant (data tampered) → `skipped`.
  5. Store `authStatus "failed"` → the sync job result is `deferred` and there is no HTTP.
- `courierPollScheduler.test.js` (`useIntegrationApp`; injected `redis` = `testRedis()`; `enqueue` spy):
  6. Two stores with `courierV2:true` and one with it off. Due shipments in each (`nextPollAt` in the past), plus a not-due one and a `cancelled` due one. The spy gets exactly the due ones of the two v2 stores, including the cancelled one, and none from the flag-off store.
  7. Webhook-triggered and scheduled sync in the same minute (Review Focus): `enqueueSync(s, {reason: "webhook"})` plus a scheduler run → one job and, after the worker runs, one Steadfast read and one status event.
  8. A second run inside the lock window → `{result: "locked"}` with no enqueue. Redis down for the lock → `locked` (fails closed).
  9. `limit 2` with 5 due → 2 queued, earliest `nextPollAt` first.
  10. A paused store (`pausedUntil` in the future) and a `restricted` store are skipped with no enqueue.
  11. One store whose `Shipment.find` throws (spy) does not stop the others, and logs one fixed line.
  12. `schedulePollScheduler` with `COURIER_POLL_CRON=off` registers nothing (spy on `cron.schedule`).
- H10 (added to `courierSync.test.js` or `shipmentRefresh.test.js`):
  13. `GET /shipments/:id/events` on a refreshable shipment with `trackingFetchedAt` null enqueues one `tracking` job and still makes no HTTP during the request. With a fetch 1 min ago it enqueues nothing.

**TDD steps:**
1. Write the tests, then `npx jest tests/worker/courierSync.test.js tests/integration/courierPollScheduler.test.js` (fails).
2. Implement and run again (green).
3. `npx jest tests/worker/courier.worker.test.js tests/worker/bulkChunk.test.js tests/integration/courierCron.test.js tests/integration/shipmentRefresh.test.js` (green).

**Acceptance:**
- All cases pass.
- No store without `courierV2` is polled.
- Polling stops by itself per the Rulings' table.
- H10 makes no Steadfast call.

**Commit:** `feat(courier): poll scheduler with sync and tracking jobs; stale timelines fetch in the background`

## Task 5: W1 — the signed webhook receiver (ADR-017), token rotation (S4) and the webhook URL in S1

**Goal:** FR-TR-1 and FR-CM-5 on the API. The handler verifies Bearer **and** HMAC over the raw body, dedupes by `Idempotency-Key`, stores the raw event, enqueues it and answers 200 within 1 s. A bad signature gets 401, and 5xx is returned only when the event could not be stored. Sellers can make a token and see the URL.

**Files**
- Create: `backend/src/controller/courierHook.controller.js`
- Modify: `backend/src/app.js` (raw body for the Steadfast hook path only, mounted **before** `express.json()`)
- Modify: `backend/src/routes/api/hooks.api.js` (`/steadfast/:webhookKey` → `resolveWebhookTenant, steadfastHookLimiter, courierHook.handleSteadfast`)
- Modify: `backend/src/middleware/rateLimit.middleware.js` (`steadfastHookLimiter`)
- Modify: `backend/src/settings/definitions.js` (`webhookTokenPrevious: { type: "secret" }`, `webhookTokenRotatedAt: { type: "string" }`, both platform-only)
- Modify: `backend/src/controller/courierSettings.controller.js` (`rotateWebhookToken`; `viewOf` adds `webhookUrl` and the masked `webhookToken`)
- Modify: `backend/src/routes/api/courier.api.js` (`POST /courier/settings/:courier/webhook-token`)
- Modify: `backend/src/service/couriers/courierIntegrationState.service.js` (`recordWebhook(provider, { signed, now })`, debounced 60 s)
- Modify: `backend/src/queues/courier.queue.js` (`webhookJobId`, `enqueueWebhook`)
- Create: `backend/tests/integration/courierWebhook.test.js`

**Public interface**
```js
// app.js — before app.use(express.json()):
// app.use(`${BASE}/hooks/steadfast`, express.raw({ type: () => true, limit: "64kb" }))
//   body-parser marks req._body, so express.json skips these requests; nothing else changes

// rateLimit.middleware.js
steadfastHookLimiter = rateLimit({ windowMs: 60000, limit: Number(process.env.COURIER_WEBHOOK_RATE_PER_MIN) || 120,
  keyGenerator: (req) => `steadfast:${req.params.webhookKey}`, store: newStore(), standardHeaders: true, legacyHeaders: false })

// courier.queue.js
webhookJobId(eventId) → `webhook-${eventId}`
enqueueWebhook(event, { timeoutMs = 1500 } = {}) → Promise<boolean>   // attempts 3, backoff exponential 30000; races timeoutMs; never throws

// courierHook.controller.js
const ALLOWED_HEADERS = ["user-agent", "content-type", "content-length", "idempotency-key"];
handleSteadfast(req, res)   // asynchandeler; tenant context from resolveWebhookTenant
  // 1. { steadfast } = settings.getSettings(tenantId); !steadfast.courierV2 → legacy: req.body = JSON.parse(raw) (bad JSON → 400 as legacy did)
  //    and delegate to courierController.handleSteadfastHook (Rulings; unchanged behaviour)
  // 2. !enabled || !webhookToken → verify result NO_TOKEN
  // 3. v = provider.verifyWebhook(req.headers, req.body, { token, previousToken, rotatedAt })
  //    !ok → recordUnauthorized (one stored row per tenant per minute: Redis SET p:courier:hook:unauth:<tenantId> NX EX 60;
  //      CourierWebhookEvent { authOk, signatureOk, result: "unauthorized", dedupeKey: `unauth:${sha256(raw)}`, headers: allowlisted, body: null })
  //      → 401 { status: "error", message: "Unauthorized" }   (never 5xx; the store is best effort)
  // 4. body = JSON.parse(raw) (failure → body null, parsed { notificationType: null }, result "unrecognised", processedAt now)
  //    parsed = provider.parseWebhook(req.headers, body)
  // 5. dedupeKey = `steadfast:${idempotency-key trimmed ≤ 200}` || `steadfast:sha256:${sha256(raw)}`
  //    CourierWebhookEvent.create({ provider, receivedAt, authOk: true, signatureOk: true, dedupeKey, headers: allowlisted,
  //      body, sourceIp: req.ip, parsed: { notificationType, consignmentId, invoice, status, deliveryCharge, codAmount, updatedAt } })
  //    E11000 → 200 { status: "success" } (duplicate, no enqueue); any other throw → 503 { status: "error" } (Steadfast retries)
  // 6. recordWebhook("steadfast", { signed: true }); enqueueWebhook(event) unless already processed; → 200 { status: "success" }
  // Never logs a header or the body; the only log lines are fixed text plus the event id.

// courierSettings.controller.js
rotateWebhookToken(req, res)   // courier-merchant:edit; requireCourierV2
  // token = crypto.randomBytes(32).toString("base64url"); updateSection(tenantId, "steadfast",
  //   { webhookToken: token, webhookTokenPrevious: <old or null>, webhookTokenRotatedAt: now ISO }, { allowedFields: [those three] })
  // audit UPDATE courier-settings with after { changed: ["steadfast.webhookToken"] } only
  // → 200 { token, previousValidUntil: old ? rotatedAt + 48 h ISO : null }   (the only time the token leaves the server)
// viewOf adds: webhookUrl: settings.getWebhookUrls(tenant).steadfast, webhookToken: { isSet, last4 } (from masked settings)
```

**Test cases** (`useIntegrationApp`; tenant `couriershop` with `courierV2:true`, `enabled:true`, `webhookToken: "test-webhook-token"`; a booked shipment for the S4 example consignment `12345` / invoice `INV-67890`; `courierQueue.add` spied unless stated; raw bodies sent with `.set("content-type", "application/json").send(raw)`)
1. A signed `delivery_status` → 200 `{status: "success"}`. One CourierWebhookEvent with `authOk true`, `signatureOk true`, `parsed.consignmentId "12345"` and allowlisted headers only (no `authorization`, no `x-signature`). One `webhook-<id>` job enqueued. `lastSignedWebhookAt` is set.
2. A wrong Bearer → 401, no job, and at most one `unauthorized` row per minute (send 3 → 1 row). A right Bearer with a missing signature → 401. A wrong signature → 401.
3. Token rotation: after S4, a webhook signed with the previous token passes within 48 h and fails after (`webhookTokenRotatedAt` set 49 h back).
4. **Raw body:** the same JSON pretty-printed, signed over the compact form → 401 (HMAC covers the bytes).
5. **Dedupe across Steadfast's 3 attempts:** the same `Idempotency-Key` sent 3 times → three 200s, one event row and one job. No `Idempotency-Key` → dedupe by the body's sha256, so the same body twice gives one row.
6. **Ack time:** a `courierQueue.add` that never resolves → 200 in under 2,000 ms, the event is stored with `processedAt null`, and one fixed warning line. Typical answer (spy resolving) under 1,000 ms (`Date.now()` around the request).
7. Mongo write failure (`CourierWebhookEvent.create` rejecting once with a non-duplicate error) → 503 and no job.
8. Not JSON (`"not json"`, signed) → 200, stored with result `unrecognised` and `processedAt` set, and no job. An `unknown_type` body → 200, stored, job enqueued (the worker marks it, Task 6).
9. Body over 64 KB → 413, and nothing stored. 121 requests in a minute → the 121st gets 429.
10. Flag off (`courierV2:false`): a Bearer-only legacy request behaves exactly as Sprint 4's `courier.test.js` webhook cases (200 and `order.courier.status` set by `applyWebhook`). No CourierWebhookEvent is written. Run `courier.test.js` unchanged.
11. Tenant isolation: tenant A's key with a body signed with B's token → 401. An event stored for A is not visible inside B.
12. Secrets: across this file, captured `console.*` output never contains `test-webhook-token` or any `x-signature` value sent.
13. S4: a `courier-merchant:edit` user → 200 `{token}` with a 43-character base64url token. The masked S1 then shows `webhookToken.isSet true`, `last4` equal to the token's last 4, and `webhookUrl` ending `/hooks/steadfast/<webhookKey>`. A view-only user → 403. Flag off → 404. The audit entry holds field names only. `PATCH` with `webhookToken` is rejected (not editable).
14. Unknown tenant key → 404 (existing middleware). Steadfast disabled → 401.

**TDD steps:**
1. Write the test, then `npx jest tests/integration/courierWebhook.test.js` (fails).
2. Implement and run again (green).
3. `npx jest tests/integration/courier.test.js tests/integration/courierSettings.test.js tests/contract/routeMatrix.test.js tests/integration/app*.test.js` (green; the route matrix gains S4).

**Acceptance:**
- All cases pass.
- No route other than `/hooks/steadfast/*` sees a raw body.
- No secret is stored or logged.
- Flag-off stores are unchanged.

**Commit:** `feat(courier): signed Steadfast webhook receiver with raw-body HMAC, dedupe and fast ack; webhook token rotation`

## Task 6: Webhook processing — what each event does (FR-TR-10)

**Goal:** The worker's `webhook` job applies each stored event per backend-design §8 and records `result`. A webhook never sets a status itself: `delivery_status` and `consignment_update` ask for a sync.

**Files**
- Create: `backend/src/service/couriers/courierWebhook.service.js`
- Modify: `backend/src/workers/courier.worker.js` (`webhook` job)
- Modify: `backend/src/queues/courier.queue.js` (`payoutsJobId(tenantId, slot)` → `payouts-sync-<tenantId>-<slot>`; `enqueuePayoutsSync({ slot = <yyyymmdd> })`, attempts 3, best effort)
- Create: `backend/tests/worker/courierWebhookJob.test.js`

**Public interface**
```js
processWebhookEvent(eventId, { now = () => new Date() } = {})
  → Promise<{ result: "applied" | "duplicate" | "stale" | "ignored" | "unrecognised" | "error", shipmentId: string | null }>
  // load event (missing → { result: "ignored" }); processedAt set → return its result (re-run safe)
  // shipment = consignmentId ? findOne({ consignmentId }) : null ?? (invoice ? findOne({ invoice }) : null)
  // dispatch on parsed.notificationType:
  //   delivery_status: no shipment → ignored. updatedAt <= sync.providerUpdatedAt → stale.
  //     $set deliveryCharge (when a number), codCollected = codAmount when status is delivered / partial_delivered;
  //     $max sync.providerUpdatedAt, sync.lastWebhookAt = now; ShipmentEvent type "note", source "webhook",
  //     text `Steadfast says: ${status}${trackingMessage ? " — " + trackingMessage : ""}`, dedupeKey `hook:${event.dedupeKey}`;
  //     enqueueSync(shipment, { reason: "webhook", delayMs: max(0, lastPolledAt + 60 s - now) }) → applied
  //   tracking_update: event type "tracking", source "webhook", externalId sha1(`${updated_at}|${message}`).slice(0,24),
  //     dedupeKey `tracking:<externalId>`, occurredAt updatedAt ?? now → applied
  //   consignment_update: note "Changed at Steadfast: <changed.join(", ")>" (names only); changed includes a COD field
  //     (/cod/i) → serviceAlert { code: "CONSIGNMENT_CHANGED", message: "COD changed at Steadfast. Check the order.", at };
  //     enqueueSync → applied
  //   cancel_request: providerCancelRequest { externalId, reasonId, note, verifyStatus, requestedAt: updatedAt ?? now, syncedAt: now };
  //     event type "provider_cancel_request" → applied (it appears in Needs Attention by the existing arm)
  //   return_request: returnRequest.externalId / status (valid enum value only), syncedAt; event "return_status" → applied
  //   payment_request: enqueue payouts-sync for this tenant (Task 9's enqueuePayoutsSync, hook slot) → applied
  //   pickup_request, return_list_accepted, user_update → ignored
  //   not recognised → unrecognised
  // every write that changes a shipment → shipmentService.notify(shipment)
  // finally: event.result, shipment, processedAt = now; a throw → result "error", error "Processing failed" (fixed), rethrow (BullMQ retries 3)
reenqueueUnprocessed({ now = new Date(), limit = 200 } = {}) → Promise<number>   // inside one tenant: processedAt null, authOk true,
  //   receivedAt < now - 2 min → enqueueWebhook; used by the health job (Task 10)
module.exports = { processWebhookEvent, reenqueueUnprocessed };
```

**Test cases** (`useWorkerEnv()`; events written with `CourierWebhookEvent.create` exactly as Task 5 stores them, from the Task 1 fixtures; a booked shipment `consignmentId "12345"`, invoice `INV-67890`)
1. `delivery_status` (`delivered`, charge 100, cod 1500): `deliveryCharge 100`, `codCollected 1500`, one note event, one `sync-…` job queued with `reason "webhook"`, result `applied`, and **the status is still `booked`** (a webhook never sets it). After the queued sync runs against nock `status_by_cid` → `delivered`.
2. Ordering: an older `delivery_status` (`updated_at` earlier than the stored `providerUpdatedAt`) → `stale`, no charge write and no sync job.
3. `tracking_update` twice (two events with different idempotency keys, the same message and time) → one tracking row.
4. `consignment_update` with `changed ["cod_amount"]` → note "Changed at Steadfast: cod_amount", the `serviceAlert` code `CONSIGNMENT_CHANGED`, and a sync job. No value from `values` appears in any event text, alert or log line.
5. `cancel_request` → `providerCancelRequest` set. The shipment then appears in `GET /shipments/attention?reason=provider-cancel-request` (integration call in the same test env, or `listAttention` direct).
6. `return_request` with status `approved` → `returnRequest.status "approved"`. An invalid status `"weird"` stores the id and leaves the status unchanged.
7. `payment_request` → one `payouts-sync-<tenant>-hook-<slot>` job (this task adds `enqueuePayoutsSync({ slot })` to `courier.queue.js`, queue side only; Task 9 adds the processor). Two in the same 10-min slot → one job.
8. `pickup_request` → `ignored`. `unknown_type` → `unrecognised`. A shipment not found → `ignored` with `shipment null`.
9. Final protection (Review Focus): a `delivered` shipment receiving `delivery_status` `cancelled` (newer `updated_at`) → note, sync job, and after the sync (nock `cancelled`) the status is still `delivered` with the Task 2 regression note.
10. Re-run: processing the same event twice → the second returns the stored result and writes nothing.
11. A throw inside processing (spy on `Shipment.updateOne` once) → `result "error"`, job failed with a retry left. On the retry → `applied`.
12. `reenqueueUnprocessed`: two events with `processedAt null` (one 3 min old, one 30 s old) → 1 enqueued. Unauthorized rows are never enqueued.
13. Tenant isolation: an event in A never touches B's shipment with the same consignment id.

**TDD steps:**
1. Write the test, then `npx jest tests/worker/courierWebhookJob.test.js` (fails).
2. Implement and run again (green).
3. `npx jest tests/worker/courierSync.test.js tests/integration/courierWebhook.test.js tests/integration/shipmentList.test.js` (green).

**Acceptance:**
- All cases pass.
- Every recognised event has its action.
- No event sets `Shipment.status` directly.
- Every stored event ends with a `result`.

**Commit:** `feat(courier): process Steadfast webhook events — charges, timeline, cancel and return flags, payout trigger, poll on status`

## Task 7: H14 cancel request, H15 recall, and the return / cancel-request syncs

**Goal:** FR-RT-1/2/3/4/7 and F6/F7 on the API. Staff record a cancel request (Steadfast has no cancel API) or recall an undelivered parcel. Nightly jobs keep recall statuses, Steadfast cancel requests and adopted tracking codes in sync.

**Files**
- Create: `backend/src/service/couriers/courierReturn.service.js`
- Modify: `backend/src/validation/shipment.validation.js` (`cancelRequestSchema`, `returnSchema`)
- Modify: `backend/src/routes/api/shipment.api.js`
- Modify: `backend/src/controller/shipment.controller.js` (`cancelRequest`, `recall`)
- Modify: `backend/src/service/couriers/shipmentQuery.service.js` (`provider-cancel-request` arm: `$nin: ["approved", "rejected", "closed"]`)
- Modify: `backend/src/queues/courier.queue.js` (`enqueueTenantSync(name, { slot })` for `returns-sync` / `parcel-states-sync`)
- Modify: `backend/src/workers/courier.worker.js` (`returns-sync`, `parcel-states-sync`)
- Create: `backend/tests/integration/shipmentCancelRecall.test.js`
- Create: `backend/tests/worker/courierReturnSync.test.js`

**Routes**
```js
POST /shipments/:id/cancel-request   authorize("courier-delivery","edit")  validate(idParamSchema,"params") validate(cancelRequestSchema)
POST /shipments/:id/return-request   authorize("courier-return","add")     validate(idParamSchema,"params") validate(returnSchema)
const cancelRequestSchema = joi.object({ reason: joi.string().trim().max(250).allow("").default("") });
const returnSchema = joi.object({ reason: joi.string().trim().max(500).allow("").default("") });   // Steadfast limit
```

**Service (`courierReturn.service.js`)**
```js
const PORTAL_URL = "https://steadfast.com.bd/login"; const PORTAL_PHONE = "09678045045";
requestCancel(id, { actor, reason, now }) → { shipment, instructions: { portalUrl, phone } }
  // 404; status !== "booked" → notEligible([{ code: "NOT_CANCELLABLE", message: "Only a booked parcel that is not picked up yet can be cancelled." }])
  // cancelRequest set → notEligible([{ code: "CANCEL_ALREADY_REQUESTED", message: "A cancel request is already recorded." }])
  // conditional updateOne({ _id, status: "booked", cancelRequest: null }) $set cancelRequest { at, by: actor.id, reason }
  //   (0 matched → re-read and throw the matching reason); event type "cancel_requested", source "staff", actor; notify
requestRecall(id, { actor, reason, now }) → { shipment, outcome: "requested" | "unconfirmed" }
  // 404; !actionsOf-rule (RECALLABLE status, no returnRequest, no returnProgress, active) →
  //   notEligible([{ code: "NOT_RECALLABLE", message: "Only an undelivered parcel with no open request can be recalled." }])
  // loadContext + assertCanCall; r = provider.requestReturn(providerCtx(ctx, id), { consignmentId }, reason)
  //   refused → withData(new customError("Steadfast can't recall this parcel.", 422, "RECALL_NOT_ALLOWED"), { reason: r.reason })
  //   requested → $set returnRequest { externalId, status: "pending", reason, at, by }; event "return_requested" "Recall requested"
  //   unknown  → $set returnRequest { externalId: null, status: "pending", ... }; event "return_requested" "Recall sent; Steadfast did not confirm"
  // conditional on returnRequest: null (a double click → the second gets NOT_RECALLABLE); audit CREATE "courier-recall"; notify
syncReturnRequests({ now, maxPages = 10 }) → { seen, updated }
  // provider.listReturns pages until !hasMore or maxPages; match by externalId, else consignmentId, else invoice;
  // status change (valid enum) → $set returnRequest.status / externalId / syncedAt, event "return_status" `Recall ${status}`
syncParcelStates({ now, maxPages = 5 }) → { cancelRequests, closed, trackingCodes }
  // listCancelRequests pages → providerCancelRequest upsert by consignment (verifyStatus "pending" when unknown) + event once
  //   (dedupeKey `provider-cancel:<externalId>`); shipments with an open providerCancelRequest not in the listing → verifyStatus "closed"
  // listParcels("in_review" | "delivery_processing") → shipments with consignmentId and trackingCode null → $set trackingCode;
  //   Order courier.trackingId only when null (Rulings)
module.exports = { PORTAL_URL, PORTAL_PHONE, requestCancel, requestRecall, syncReturnRequests, syncParcelStates };
```
**Controller:** `cancelRequest` → 200 `{ shipment: DTO, instructions }` "Cancel request recorded". `recall` → 200 `{ shipment: DTO, outcome }` "Recall requested". Each writes an audit entry (FR-OP-3) with ids and reason length only.

**Test cases**
- `shipmentCancelRecall.test.js` (`useIntegrationApp`; booked, in-transit, delivered and cancelled shipments; nock):
  1. H14 on `booked` → 200 with the instructions. `cancelRequest.by` is the user, one `cancel_requested` event, and the DTO `flags.cancelRequested true` / `actions.canCancelRequest false`. A second call → 422 `CANCEL_ALREADY_REQUESTED`. On `in_transit` → 422 `NOT_CANCELLABLE`. No HTTP in any case.
  2. H15 on `in_transit` → nock `POST /create_return_request` 201 → 200 `outcome "requested"`, `returnRequest {externalId "1", status "pending"}`, `actions.canRecall false`, and `flags.returnStatus "pending"`.
  3. Steadfast 422 → 422 `RECALL_NOT_ALLOWED` with `data.reason` equal to Steadfast's sentence, and nothing stored.
  4. Timeout → 200 `outcome "unconfirmed"`, with `returnRequest.externalId null` and the "did not confirm" event.
  5. On `delivered` (and on a shipment with `returnProgress`) → 422 `NOT_RECALLABLE` with no HTTP. Store paused → its coded error with no HTTP.
  6. Two parallel H15 → one HTTP call, one 200 and one 422.
  7. Permissions: `courier-return:["view"]` → 403 on H15; `courier-delivery:["view","add"]` → 403 on H14. Flag off → 404 on both. Another store's id → 404.
  8. Audit: one entry per action, with no reason text in `after`.
- `courierReturnSync.test.js` (`useWorkerEnv()`; nock):
  9. `returns-sync` job: `return_requests.list` page 1 (10 rows) + page 2 (2 rows). The matched recall moves `pending → approved` with one `return_status` event. A recall with `externalId null` is linked by consignment id. Unmatched rows are ignored. A re-run adds no event.
  10. `parcel-states-sync`: `parcel_states.return_requests` sets `providerCancelRequest` on the matching shipment with one event. A second run with an empty list sets `verifyStatus "closed"`, and the shipment leaves `GET /shipments/attention?reason=provider-cancel-request`.
  11. Tracking-code fill: an adopted shipment (`consignmentId` set, `trackingCode null`) gets its code from `in_review`, and the Order's `courier.trackingId` too. An order that already has a `trackingId` keeps it.
  12. Job ids `returns-sync-<tenantId>-<yyyymmdd>` and `parcel-states-sync-…` contain no `:`. Data is `{}` + tenant. A Steadfast 503 fails the job (BullMQ retries; attempts 3).

**TDD steps:**
1. Write the tests, then `npx jest tests/integration/shipmentCancelRecall.test.js tests/worker/courierReturnSync.test.js` (fails).
2. Implement and run again (green).
3. `npx jest tests/integration/shipmentList.test.js tests/integration/shipments.test.js tests/contract/routeMatrix.test.js` (green).

**Acceptance:**
- All cases pass.
- No cancel call to Steadfast exists.
- A recall is sent at most once per shipment.
- Steadfast's refusal reason reaches the client verbatim.

**Commit:** `feat(courier): cancel request and recall, with nightly sync of recalls, Steadfast cancel requests and missing tracking codes`

## Task 8: H17 returns list, H16 receive (stock-in, Q4) and the no-double-restock guard

**Goal:** FR-RT-5 and F7. A Returns list in four tabs, and staff confirm what came back. Stock rises once, in a transaction, idempotently. A later cancel or delete of the order does not add it again.

**Files**
- Modify: `backend/src/service/couriers/courierReturn.service.js` (`listReturns`, `receiveReturn`, `receivedQuantities`)
- Modify: `backend/src/service/couriers/shipmentDto.js` (`canReceive`; `returnReceivedAt`; `orderDeleted` passthrough for Task 13)
- Modify: `backend/src/service/couriers/shipmentQuery.service.js` (H7 `status` accepts the buckets `returning`, `returned`)
- Modify: `backend/src/validation/shipment.validation.js` (`returnsQuerySchema`, `receiveSchema`; `statusList` accepts the two buckets)
- Modify: `backend/src/routes/api/shipment.api.js` (`GET /returns` before `/:id`; `POST /:id/receive`)
- Modify: `backend/src/controller/shipment.controller.js` (`returns`, `receive`)
- Modify: `backend/src/service/orderStatus.service.js` and `backend/src/controller/order.controller.js` (`deleteOrder`): restore only what CourierReturn has not already given back
- Create: `backend/tests/integration/shipmentReturns.test.js`

**Interfaces**
```js
// validation
const returnsQuerySchema = joi.object({ tab: joi.string().valid("recalls","coming-back","to-receive","received").default("to-receive"),
  from: joi.date().iso(), to: joi.date().iso(), cursor: objectId, limit: joi.number().integer().min(1).max(100).default(25) });
const receiveSchema = joi.object({ lines: joi.array().min(1).max(100).items(joi.object({ productId: objectId.required(),
  variantId: objectId.allow(null), quantity: joi.number().integer().min(0).max(100000).required() })).required(),
  note: joi.string().trim().max(250).allow("") });

// courierReturn.service.js
const RECEIVED = /_return_received$/;
TAB_MATCH = {
  recalls:       { returnRequest: { $ne: null } },
  "coming-back": { returnReceivedAt: null, $or: [ { status: { $in: ["cancelled","partially_delivered"] }, "returnProgress.providerStatus": { $not: RECEIVED } },
                                                  { "returnRequest.status": { $in: ["approved","processing"] } } ] },
  "to-receive":  { returnReceivedAt: null, $or: [ { "returnProgress.providerStatus": RECEIVED }, { "returnRequest.status": "completed" } ] },
  received:      { returnReceivedAt: { $ne: null } },
}
listReturns({ tab, from, to, cursor, limit }) → { items: [{ shipment, type: "recall" | "cancelled" | "partial", stage }], nextCursor, counts: { <tab>: n } }
  // keyset _id desc as H7; from/to on createdAt; counts = one countDocuments per tab (4)
isReceivable(s) → (["cancelled","partially_delivered"].includes(s.status) || s.returnRequest?.status === "completed") && !s.returnReceivedAt
receiveReturn(id, { lines, note, actor, now }) → { shipment, received: [{ productId, variantId, quantity }] }
  // 404; !isReceivable → notEligible([{ code: "NOT_RECEIVABLE", message: "This parcel is not on its way back yet." }])
  //   (returnReceivedAt set → 409 ALREADY_RECEIVED "This return is already received.")
  // order lines by (product, variant ?? null); an unknown line → notEligible([{ code: "UNKNOWN_LINE", ... }]);
  //   quantity > shipped quantity → notEligible([{ code: "QUANTITY_EXCEEDS_SHIPPED", message: "<name>: at most <n>." }])
  // session.withTransaction:
  //   Shipment.updateOne({ _id, returnReceivedAt: null }, { $set: { returnReceivedAt: now } }) — 0 matched → throw ALREADY_RECEIVED
  //   CourierReturn.insertMany(lines with quantity > 0 → { orderId, product, variant, receivedQuantity, courierName: "steadfast",
  //     shipment, reason: recall ? "return_request" : status === "partially_delivered" ? "partial_delivery" : "cancelled_return",
  //     receivedBy, receivedAt }, { session })
  //   stock: variant → Variant $inc stockVariant +q, totalSales -q; else Product $inc stock +q, totalSales -q (session)
  //   ShipmentEvent "return_received" source "staff", text "Returned items received: <n> units", actor (session)
  // after commit: refreshCatalogue (bump product/variant ns), audit CREATE "courier-return" { shipmentId, units }, notify
  // never writes orderStatus (Q4)
receivedQuantities(orderId) → Promise<Map<"<product>:<variant|null>", number>>   // CourierReturn sum by line, for one order

// orderStatus.service.js — into Cancelled: restoreStock(items.map(i => ({ ...i, quantity: max(0, i.quantity - received(i)) })).filter(q > 0))
// order.controller.deleteOrder — the same subtraction (deleting a non-cancelled order)
// shipmentDto actions.canReceive = isReceivable(s) && can("courier-return", "edit"); dto.returnReceivedAt = iso(s.returnReceivedAt)
```
**Routes:** `GET /shipments/returns` (`courier-return:view`, `returnsQuerySchema` query) → `{ items: [{ ...DTO, type, stage }], nextCursor, counts }`. `POST /shipments/:id/receive` (`courier-return:edit`, `receiveSchema`) → 200 `{ shipment: DTO, received }` "Returned items added to stock".

**Test cases** (`useIntegrationApp`; an order of 2 lines, T-Shirt L variant ×2 and Cap product ×1, with known stock; shipments in each return state)
1. Tabs:
   - a recall → `recalls`;
   - a `cancelled` shipment with `cancelled_return_rider_assigned` → `coming-back`;
   - `cancelled_return_received` → `to-receive`;
   - a recall `completed` → `to-receive`;
   - after receive → `received`.
   - `counts` match the lists. `tab=bogus` → 400.
2. H16 happy path: lines T-Shirt 2 and Cap 0 → 200. The variant's `stockVariant` rises by 2 and `totalSales` drops by 2. The Cap is unchanged. One CourierReturn row (quantity 0 is not written) with `reason "cancelled_return"` and `receivedBy`. `returnReceivedAt` is set, with one `return_received` event, one audit entry, `actions.canReceive false`, and `orderStatus` unchanged.
3. A second H16 → 409 `ALREADY_RECEIVED`, and the stock is unchanged. Two parallel H16 → one 200 and one 409, and the stock rose once.
4. T-Shirt quantity 3 → 422 `QUANTITY_EXCEEDS_SHIPPED`. An unknown product → 422 `UNKNOWN_LINE`. A `booked` shipment → 422 `NOT_RECEIVABLE`. Joi: `lines: []` → 400.
5. A transaction failure (spy: `Product.updateOne` rejects inside the session) → 500, with no CourierReturn row, no stock change and `returnReceivedAt` still null.
6. Receive allowed before Steadfast says received (a `cancelled` shipment with no `returnProgress`) → 200 (Rulings).
7. **No double restock (Review Focus):** after receiving T-Shirt 2, staff cancel the order through the order status API → the T-Shirt variant gets nothing more, and the Cap gets +1. Same for `DELETE` of the order (a cancelled shipment is not active, so R16 does not block it).
8. Characterisation: an order with no CourierReturn rows → cancel and delete restore exactly as before (`orderStatusService.test.js` unchanged and green).
9. H7 `status=returning` lists shipments whose return progress is under way. `status=returned` lists received ones.
10. Permissions: `courier-return:["view"]` → 200 on H17 and 403 on H16. No `courier-return` → 403. Flag off → 404. Another store's shipment → 404.
11. `partially_delivered` → reason `partial_delivery`. A recall completed → `return_request`.

**TDD steps:**
1. Write the test, then `npx jest tests/integration/shipmentReturns.test.js` (fails).
2. Implement and run again (green).
3. `npx jest tests/integration/orderStatusService.test.js tests/integration/shipmentList.test.js tests/integration/supplierAndOrders.routes.test.js tests/contract/routeMatrix.test.js` (green).

**Acceptance:**
- All cases pass.
- Stock-in only by H16 (Q4).
- Each received unit raises stock once across receive, cancel and delete.
- Atomic on failure.

**Commit:** `feat(courier): returns list and stock-in of returned parcels, never counted twice`

## Task 9: Payouts sync and F1–F4 (balance, payouts, payout detail, COD report with CSV)

**Goal:** FR-MN-1..4. The Steadfast balance (cached 5 min), payouts synced nightly and on `payment_request`, payout parcels matched to our shipments by invoice, and a COD reconciliation report with a CSV that counts only confirmed deliveries (ADR-016).

**Files**
- Create: `backend/src/service/couriers/courierPayout.service.js`
- Create: `backend/src/controller/courierFinance.controller.js`
- Create: `backend/src/routes/api/courierFinance.api.js` (mounted at `/courier-finance` in `routes/index.js`)
- Create: `backend/src/validation/courierFinance.validation.js`
- Modify: `backend/src/workers/courier.worker.js` (`payouts-sync` job → `syncPayouts`; the enqueue comes from Task 6)
- Modify: `backend/src/routes/index.js`
- Create: `backend/tests/integration/courierFinance.test.js`

**Interfaces**
```js
// courierPayout.service.js
syncPayouts({ now, maxPages = 10 }) → { fetched, created, detailed, matched }
  // listPayouts pages (desc) until a page holds a paymentId already stored with parcels, or !hasMore, or maxPages
  // upsert by { provider, paymentId } (amount, charges, total, dueBills, paidBills, method, statusLabel, dates, syncedAt; raw = the list row)
  // for each payout with parcels empty: getPayout → $set parcels; match each parcel: Shipment by invoice, else consignmentId;
  //   $set shipment.payout { payoutId, paymentId, paidAt } (only when not already set to this payout); matchedShipments = count
balance({ now }) → { balance, cachedAt }   // Redis cache key p:courier:balance:<tenantId>, TTL COURIER_BALANCE_CACHE_SEC || 300; cache errors → call through
codSummary({ from, to }) → { booked, awaitingApproval, delivered, paidOut, outstanding, deliveryCharges, counts: { booked, delivered, paidOut } }
  // on Shipments created in [from, to], status not in booking/unknown_booking/failed:
  //   booked = Σ codAmount; awaitingApproval = Σ codAmount where status awaiting_approval;
  //   delivered = Σ (codCollected ?? codAmount) where status in delivered, partially_delivered (never awaiting, ADR-016)
  //   paidOut = Σ (codCollected ?? codAmount) of delivered ones with payout set; outstanding = delivered - paidOut;
  //   deliveryCharges = Σ deliveryCharge (nulls skipped). Every sum rounded to 2 decimals.
codRows({ from, to, cursor, limit }) → keyset rows for the report and CSV
toCsv(rows) → string   // header "Invoice,Consignment,Status,COD,Collected,Delivery charge,Payment,Paid at"; every cell quoted;
  //   a cell starting = + - @ gets a leading '; amounts with 2 decimals; "\r\n"
module.exports = { syncPayouts, balance, codSummary, codRows, toCsv };
```
**Routes** (`authGuard, authorize("courier-delivery","view"), validate, requireCourierV2`)
```js
GET /courier-finance/steadfast/balance                 → { balance, cachedAt }        (F1; a Steadfast failure → 502 COURIER_UNAVAILABLE)
GET /courier-finance/steadfast/payouts                 query { status: "ready"|"paid", from, to, cursor, limit ≤ 100 } → { items, nextCursor, lastSyncedAt }
GET /courier-finance/steadfast/payouts/:paymentId      → { payout, parcels: [{ invoice, consignmentId, codAmount, charge, shipment: DTO | null }] }   (404 unknown)
GET /courier-finance/cod-report                        query { from, to, cursor, limit, format: "json"|"csv" }
  // json → { summary: codSummary, items, nextCursor }; csv → text/csv; charset=utf-8, Content-Disposition attachment
  //   "steadfast-cod-<from>-<to>.csv", all rows (cap 10 000, header X-Truncated: true when capped)
// payout item: { paymentId, amount, charges, total, method, statusLabel, status: paidAt ? "paid" : "ready", readyAt, paidAt, matchedShipments }
```

**Test cases** (`useIntegrationApp` + worker where noted; nock `payments` / `payments/{id}` / `get_balance`)
1. `payouts-sync` job: `payments.list` (1 payout) + `payment.detail` with 2 parcels, one matching a delivered shipment by invoice and one unknown → payout stored, `matchedShipments 1`, and the shipment `payout.paymentId "SFC-88213"`. A re-run fetches page 1, stops (known payout with parcels) and makes no second detail call.
2. A detail whose parcels carry only `consignment_id` still match by consignment.
3. F2 lists newest first with `status "paid"`, and `status=ready` filters. `lastSyncedAt` is set. F3 returns the parcels with the matched shipment DTO, and `null` for the unknown one. Unknown id → 404.
4. F1: the first call hits Steadfast, a second within 300 s does not (nock interceptor used once), and Redis down → calls through. A negative balance (`balance.negative`) is returned as is. Steadfast 503 → 502 `COURIER_UNAVAILABLE`. Store paused → its coded error with no HTTP.
5. F4 summary over a fixed set: booked, awaiting-approval (counted apart and **not** in delivered), delivered (uses `codCollected` when set), paid-out, outstanding and charges equal the hand-computed values to 2 decimals. Sums of `1060.5 + 0.25` stay `1060.75`.
6. F4 CSV: the header line, one quoted row per shipment, a recipient-controlled invoice starting with `=` prefixed with `'`, `content-type text/csv` and the attachment filename.
7. `payment_request` path end to end: a stored `payment_request` event processed by the worker leads to a `payouts-sync` job that runs `syncPayouts` (nock as case 1).
8. Permissions: `courier-delivery:["view"]` → 200 on all four. None → 403. Flag off → 404. Tenant isolation: B never sees A's payouts, and A's payout id in B → 404.

**TDD steps:**
1. Write the test, then `npx jest tests/integration/courierFinance.test.js` (fails).
2. Implement and run again (green).
3. `npx jest tests/worker/courierWebhookJob.test.js tests/contract/routeMatrix.test.js tests/contract/envelope.test.js` (green; the CSV answer is exempt from the envelope test the way other file downloads are, so add it to that list if needed and say so).

**Acceptance:**
- All cases pass.
- Delivered COD never includes approval-pending parcels.
- The CSV is injection-safe.
- Payouts match by invoice.

**Commit:** `feat(courier): payouts sync matched by invoice, balance, payouts list and detail, COD report with CSV`

## Task 10: Nightly and health cron jobs, alerts (FR-OP-5) and the provider-suspension fan-out

**Goal:** Per backend-design §7:
- **Nightly:** queue `returns-sync`, `parcel-states-sync`, `payouts-sync` and `tracking` for in-transit parcels, and mark stale shipments.
- **Health (every 15 min):** raise and clear store alerts, re-enqueue unprocessed webhooks, and push provider-wide suspension changes to every store (Sprint 3 Deferred).

**Files**
- Create: `backend/src/jobs/courierNightly.job.js`
- Create: `backend/src/jobs/courierHealth.job.js`
- Modify: `backend/src/models/courierIntegrationState.model.js` (`alerts: [{ code: String, at: Date }]`, `_id: false`)
- Modify: `backend/src/service/couriers/courierIntegrationState.service.js` (`setAlert`, `clearAlert`, `toHealth` adds `alerts`; `recordSuccess` clears `NO_SUCCESS_2H`)
- Modify: `backend/src/service/couriers/bulkBooking.service.js` (`finishIfDone` → set or clear `BULK_FAILURE_RATE`)
- Modify: `backend/src/jobs/courierProviderProbe.job.js` (on `cleared` → `fanOutHealth()`)
- Modify: `backend/index.js` (`scheduleCourierNightly()`, `scheduleCourierHealth()`)
- Create: `backend/tests/integration/courierNightlyHealth.test.js`

**Interfaces**
```js
// courierIntegrationState.service.js
const ALERT_CODES = ["NO_SUCCESS_2H", "BULK_FAILURE_RATE", "WEBHOOK_UNSIGNED", "WEBHOOK_SILENT"];
setAlert(provider, code, { now }) → Promise<boolean changed>   // adds once; publishHealth on change
clearAlert(provider, code) → Promise<boolean changed>
toHealth(state, opts) → { ...today, alerts: state.alerts?.map(a => ({ code: a.code, at: iso(a.at) })) ?? [] }

// courierNightly.job.js
const LOCK_KEY = "p:courier:cron:nightly"; const LOCK_SECONDS = 3000;
runCourierNightly({ now = new Date(), redis, enqueue = { tenantSync: enqueueTenantSync, payouts: enqueuePayoutsSync, tracking: enqueueTracking } } = {})
  → { result: "locked" | "done", tenants, stale }
  // pollEligibleTenants() (Task 4); per tenant (runForTenant): skip when calls are not allowed (Task 4's rule)
  //   enqueue returns-sync, parcel-states-sync, payouts-sync (date slot); tracking for status in_transit/on_hold (limit 500)
  //   Shipment.updateMany({ active: true, status: { $nin: FINAL }, createdAt: { $lt: now - 45 d }, "sync.stale": { $ne: true } },
  //     { $set: { "sync.stale": true, "sync.nextPollAt": null } }) → stale += modified
scheduleCourierNightly() → COURIER_NIGHTLY_CRON || "30 2 * * *"; "off" disables

// courierHealth.job.js
const LOCK_KEY = "p:courier:cron:health"; const LOCK_SECONDS = 600;
runCourierHealth({ now = new Date(), redis } = {}) → { result, tenants, raised, cleared, reenqueued }
  // per v2 tenant:
  //   active shipments exist (booked/in_transit/on_hold/awaiting_approval) and (lastSuccessAt null or < now - 2 h) → setAlert NO_SUCCESS_2H, else clear
  //   CourierWebhookEvent count { authOk: true, signatureOk: false } in 24 h — also { result: "unauthorized", signatureOk: false } → WEBHOOK_UNSIGNED set/clear
  //   webhookToken set && (!lastSignedWebhookAt || < now - 24 h) && a status event (source "poll", type "status") in the last 24 h → WEBHOOK_SILENT set/clear
  //   reenqueueUnprocessed({ now }) (Task 6)
fanOutHealth() → for every enabled tenant: runForTenant → publishHealth("steadfast")   // best effort, fixed warn per tenant
scheduleCourierHealth() → COURIER_HEALTH_CRON || "*/15 * * * *"
// bulkBooking.finishIfDone: on finish, failed / total > 0.2 → setAlert BULK_FAILURE_RATE, else clearAlert
```

**Test cases** (`useIntegrationApp`; injected `redis`; enqueue spies; fixed `now`)
1. Nightly: two v2 stores → for each, one `returns-sync`, one `parcel-states-sync` and one `payouts-sync` (date-slot ids), and one `tracking` per in-transit shipment. A flag-off store gets nothing. A second run the same day → no new jobs (ids collide). The lock → `locked`.
2. Nightly stale marking: a 46-day-old `in_transit` shipment → `sync.stale true` and `nextPollAt null`. A 46-day-old `delivered` one is untouched. The shipment shows in H18 `reason=stale` (existing arm).
3. A store with `authStatus "failed"` is skipped by the nightly job with no enqueue (Review Focus).
4. Health:
   - a store with an in-transit shipment and `lastSuccessAt` 3 h ago → `NO_SUCCESS_2H` set and one `courier:integration-status` publish whose payload has `alerts`. A second run publishes nothing new.
   - A `recordSuccess` clears it and publishes.
5. Health: two signature failures in 24 h → `WEBHOOK_UNSIGNED`. A token set with no signed webhook for 25 h while a poll status event happened → `WEBHOOK_SILENT`. A signed webhook (`recordWebhook`) then the next run → both cleared.
6. Health re-enqueues one unprocessed 3-min-old event (spy on `enqueueWebhook`).
7. Bulk alert: a batch finishing 3 failed of 10 → `BULK_FAILURE_RATE` set. The next batch with 0 failed → cleared.
8. Probe clears a suspension → `fanOutHealth` publishes to each enabled store with `providerSuspended null` (spy on `courierEvents.publish`, one per tenant).
9. `toHealth` with no alerts gives `alerts: []`. The S1 answer includes `alerts`.
10. `schedule*` with `off` registers nothing.

**TDD steps:**
1. Write the test, then `npx jest tests/integration/courierNightlyHealth.test.js` (fails).
2. Implement and run again (green).
3. `npx jest tests/integration/courierCron.test.js tests/integration/courierIntegrationState.test.js tests/worker/bulkChunk.test.js tests/integration/courierSettings.test.js` (green).

**Acceptance:**
- All cases pass.
- Every cron takes its lock.
- Alerts are raised and cleared without duplicates.
- Failed stores are never called.

**Commit:** `feat(courier): nightly return, payout and tracking syncs, stale marking, health alerts and suspension fan-out`

## Task 11: H19 overview, per-reason attention counts, and `GET /shipments/health`

**Goal:**
- FR-OP-6: analytics from our own data.
- The Sprint 4 carry-ins: per-reason attention counts (M6: no "+" on every group) and health readable by booking staff (T11).

**Files**
- Modify: `backend/src/service/couriers/shipmentQuery.service.js` (`overview`, `attentionCounts`; `countShipments` adds `attentionByReason`)
- Modify: `backend/src/validation/shipment.validation.js` (`overviewQuerySchema`)
- Modify: `backend/src/routes/api/shipment.api.js` (`GET /overview`, `GET /health`, both before `/:id`)
- Modify: `backend/src/controller/shipment.controller.js` (`overview`, `health`)
- Create: `backend/tests/integration/shipmentOverview.test.js`

**Interfaces**
```js
const overviewQuerySchema = joi.object({ from: joi.date().iso().required(), to: joi.date().iso().required() })   // to − from ≤ 366 days (custom)
overview({ from, to, now }) → {
  counts: { booked, inTransit, awaitingApproval, delivered, partiallyDelivered, cancelled, exception, failed },   // by current status, createdAt in range
  successRate,          // (delivered + partiallyDelivered) / (delivered + partiallyDelivered + cancelled) × 100, 1 decimal; null when the denominator is 0
  avgHoursToDeliver,    // mean(sync.finalAt − bookedAt) over delivered with both set, 1 decimal; null when none
  cod: codSummary({ from, to }) (Task 9) mapped to { booked, awaitingApproval, delivered, paidOut, outstanding, deliveryCharges },
  daily: [{ date: "YYYY-MM-DD", booked, delivered, cancelled }],   // Asia/Dhaka days; booked by bookedAt, delivered / cancelled by sync.finalAt; every day in range present (zeros)
  attention: <attentionMatch count>,
  recentDelivered: [{ id, invoice, recipientName, codAmount, finalAt }] (5, newest finalAt) }
attentionCounts(now) → { failed, stalled, unknown, exception, "provider-cancel-request", stale }   // one countDocuments per REASON_MATCH arm, each
  //   excluding the earlier arms (the first-match rule of attentionReasonOf), so the sum equals the H18 total
countShipments adds attentionByReason: attentionCounts(now)
// GET /shipments/overview  courier-delivery:view → overview
// GET /shipments/health    courier-delivery:view → { health: toHealth(getState("steadfast"), { providerSuspended }) }   (no HTTP to Steadfast)
```

**Test cases** (`useIntegrationApp`; shipments written directly across statuses and days in Dhaka time; a payout on two delivered ones)
1. `counts` per status in range. Out-of-range shipments are excluded.
2. `successRate` (e.g. 3 delivered, 1 partial, 1 cancelled → 80.0), and `null` with no finals. `avgHoursToDeliver` from fixed `bookedAt` / `finalAt` → 31.0.
3. `cod` equals Task 9's `codSummary` for the same range (call both). Approval-pending COD is apart from delivered.
4. `daily` has one row per Dhaka day from `from` to `to`, zeros filled. A shipment booked at 23:30 Dhaka time lands on that Dhaka date, not the UTC one.
5. `recentDelivered` has 5 rows, newest first, with no phone or address.
6. `attentionByReason` in H8: a shipment that is both `failed`-arm and `stale`-arm counts once under `failed`, and the sum equals `attention`.
7. Joi: a missing `from` → 400, and a range over 366 days → 400.
8. `/shipments/health` for a `courier-delivery:["view"]` user without `courier-merchant` → 200 with `authStatus`, `pausedUntil`, `providerSuspended` and `alerts`, and no Steadfast call. No courier-delivery → 403. Flag off → 404.
9. Route order: `/overview`, `/health` and `/returns` are not captured by `/:id`.
10. Tenant isolation: B's shipments never count in A.

**TDD steps:**
1. Write the test, then `npx jest tests/integration/shipmentOverview.test.js` (fails).
2. Implement and run again (green).
3. `npx jest tests/integration/shipmentList.test.js tests/integration/courierFinance.test.js tests/contract/routeMatrix.test.js` (green).

**Acceptance:**
- All cases pass.
- No Steadfast call from either route.
- Per-reason counts sum to the attention total.

**Commit:** `feat(courier): shipments overview analytics, per-reason attention counts and a health read for booking staff`

## Task 12: S5 integration logs, and the P1 / P2 platform courier health and logs

**Goal:** FR-OP-1/2/4 on screens:
- The seller's owner (and anyone with `courier-merchant:view`) reads redacted API calls and webhook deliveries.
- The platform operator sees each store's courier health and logs.

**Files**
- Create: `backend/src/service/couriers/courierLogs.service.js`
- Modify: `backend/src/controller/courierSettings.controller.js` (`listLogs`)
- Modify: `backend/src/routes/api/courier.api.js` (`GET /courier/settings/:courier/logs`)
- Create: `backend/src/controller/platform/tenantCourier.controller.js`
- Modify: `backend/src/routes/platform/tenant.api.js` (`GET /:tenantId/courier/health`, `GET /:tenantId/courier/logs`)
- Create: `backend/src/validation/courierLogs.validation.js`
- Create: `backend/tests/integration/courierLogs.test.js`

**Interfaces**
```js
const logsQuerySchema = joi.object({ type: joi.string().valid("api","webhook").default("api"), ok: joi.boolean(),
  from: joi.date().iso(), to: joi.date().iso(), shipmentId: objectId, cursor: objectId,
  limit: joi.number().integer().min(1).max(100).default(50) });
const MASK = /phone|address|name|email/i;
maskBody(body) → deep copy; keys matching MASK and every value under `values` → "<redacted>"   // pure
listLogs({ type, ok, from, to, shipmentId, cursor, limit }, { canSeeBody }) → { items, nextCursor }
  // api: CourierApiLog keyset _id desc; item { id, operation, method, path, httpStatus, ok, durationMs, errorCode: publicErrorCode(errorCode),
  //   shipmentId, invoice (populated from Shipment), createdAt, request, response }   (already redacted at write)
  // webhook: CourierWebhookEvent keyset; ok → authOk === ok; item { id, receivedAt, authOk, signatureOk, result,
  //   parsed: { notificationType, consignmentId, invoice, status, updatedAt }, shipmentId, body: canSeeBody ? maskBody(body) : null }
// S5 controller: canSeeBody = req.user.roles?.some(r => (r.slug ?? r) === "owner")
// P1 → runForTenant(tenantId): { health: toHealth(...), webhook: { lastWebhookAt, lastSignedWebhookAt, rejected24h },
//   counts: { active, attention, unknownBooking }, lastPollAt: max(sync.lastPolledAt), courierV2, enabled }
// P2 → listLogs(query, { canSeeBody: true }) inside runForTenant; unknown tenant → 404
```

**Test cases** (`useIntegrationApp` + `platform` helpers; API log rows written by a nock'd booking; webhook rows written as Task 5 stores them)
1. S5 `type=api` lists newest first with the contract fields. `ok=false` filters. `shipmentId` filters. Paging has no overlap. No row carries an `Api-Key` / `Secret-Key` value (grep the JSON).
2. S5 `type=webhook` as the owner gets a masked body: the address in a `consignment_update` `values` and any `phone` key show `<redacted>`. A non-owner with `courier-merchant:view` gets `body: null`. A `courier-delivery`-only user → 403.
3. `FINALIZE_FAILED` / `COURIER_NOT_FOUND` error codes show as `COURIER_UNAVAILABLE`.
4. Flag off → 404. Another store's rows never appear.
5. P1 for a tenant → the health shape, `rejected24h` counting `unauthorized` rows, and `counts`. Unknown tenant → 404. No platform token → 401.
6. P2 returns the same item shape as S5 with the body masked (operators always see the masked body).
7. Joi: `type=x` → 400, `limit=101` → 400.

**TDD steps:**
1. Write the test, then `npx jest tests/integration/courierLogs.test.js` (fails).
2. Implement and run again (green).
3. `npx jest tests/integration/platformSettingsApi.test.js tests/integration/courierApiLog.test.js tests/contract/routeMatrix.test.js` (green).

**Acceptance:**
- All cases pass.
- No secret or unmasked personal data leaves the server through the logs.

**Commit:** `feat(courier): integration logs for sellers and courier health and logs for platform operators`

## Task 13: Migrations 022 (legacy backfill) and 023 (permission grants), R16 delete block, R7 key check

**Goal:**
- FR-MG-1 and migration-strategy stage S2: one `source: "legacy"` Shipment per legacy Steadfast order, idempotent and reversible.
- Fix D9 grants.
- Close R16 and R7 (Sprint 4 Deferred rows).

**Files**
- Create: `backend/src/migrations/022-backfill-steadfast-shipments.js`
- Create: `backend/src/migrations/023-courier-permission-grants.js`
- Modify: `backend/src/migrations/runner.js` (append both)
- Modify: `backend/src/controller/order.controller.js` (`deleteOrder` R16 block)
- Modify: `backend/src/controller/shipment.controller.js` (H9 `orderDeleted`)
- Modify: `backend/src/settings/definitions.js` (`keyHash: { type: "string" }`, platform-only)
- Modify: `backend/src/controller/courierSettings.controller.js` (R7 check on key change; stamp `keyHash` on save and on a successful test)
- Create: `backend/tests/integration/migration022.test.js`, `backend/tests/integration/migration023.test.js`
- Modify: `backend/tests/integration/courierSettings.test.js` (R7 cases), `backend/tests/integration/shipments.test.js` (R16 / `orderDeleted` cases)

**Interfaces**
```js
// 022
module.exports = { name: "022-backfill-steadfast-shipments", up: async ({ tenant }) => runForTenant(tenant._id, backfill) }
backfill({ now = new Date() } = {}) → { orders, created, skipped: { exists, noInvoice, duplicateInvoice, noRecipient }, down: "<text>" }
  // Order.find({ "courier.name": /^steadfast$/i, "courier.trackingId": { $type: "string", $ne: "" }, "courier.shipmentId": null }) (cursor, batches of 500)
  // skip when an active Shipment exists for the order (exists) or invoiceId is empty (noInvoice)
  // raw = order.courier.rawResponse?.consignment ?? {}; mapped = mapStatus(order.courier.status ?? raw.status ?? "in_review")
  // Shipment.create({ order, provider: "steadfast", invoice: order.invoiceId, attempt: 1, status: mapped.status,
  //   active: Shipment.isActiveStatus(mapped.status), providerStatus: mapped.providerStatus, consignmentId: raw.consignment_id != null ? String(...) : null,
  //   trackingCode: order.courier.trackingId, trackingLink: raw.tracking_link ?? null,
  //   recipient: { name, phone, address } from shippingInfo (any missing → skipped.noRecipient), codAmount: Number(raw.cod_amount ?? order due) clamped 0–1e6,
  //   deliveryType: "home", source: "legacy", bookedAt: raw.created_at ? new Date(raw.created_at) : order.updatedAt,
  //   sync: { nextPollAt: now }, createdBy: null })  — E11000 on { provider, invoice } → skipped.duplicateInvoice
  // Order.updateOne courier.shipmentId, courier.consignmentId; ShipmentEvent "note" source "system" "Imported from the old courier screen"
  // down: "Delete Shipments with source legacy created by this run and $unset order.courier.shipmentId / consignmentId on those orders"
// 023
module.exports = { name: "023-courier-permission-grants", up: async ({ tenant }) => ... }
  // GRANTS = [["courier-delivery", "edit", "add"], ["courier-return", "edit", "add"]]  — holder of edit gains add (roles and per-user grants)
  // → { roles: [{ id, slug, added: [...] }], users: [{ id, added }], down: "<text>" }
// order.controller.deleteOrder: Shipment.exists({ order: id, active: true }) → throw shipmentExists-style 409
//   new customError("This order has a live Steadfast shipment. Cancel or finish it with Steadfast first.", 409, "SHIPMENT_EXISTS")
// H9 getOne: orderDeleted = !(await Order.exists({ _id: s.order })) → toShipmentDto(..., { orderDeleted })
// courierSettings save: when apiKey changes → h = keyFingerprint(apiKey);
//   runAsPlatform(TenantSettings.exists({ "data.steadfast.keyHash": h, tenantId: { $ne: current } })) → 409 COURIER_KEY_IN_USE
//   "These Steadfast keys are already connected to another store."; else updateSection(..., { keyHash: h }) (platform field, written by code)
```

**Test cases**
- `migration022.test.js` (`connectTestDb`; tenant fixture; orders written raw):
  1. Three legacy orders:
     - one with `rawResponse.consignment` (`consignment_id 1424107`, `status "in_review"`, `cod_amount 1060`);
     - one with `courier.status "delivered"` and no raw;
     - one Pathao order.
     - Result: 2 Shipments with `source "legacy"`, statuses `booked` and `delivered` (`active` true, and `delivered` is active as today's rule says), `consignmentId "1424107"` on the first, `trackingCode` equal to `trackingId`, and `nextPollAt` set. Orders carry `courier.shipmentId`. The Pathao order is untouched.
  2. Re-run (`force`) → `created 0`, with the two counted under `exists`, and no duplicate.
  3. An order whose invoice is already used by a v2 Shipment → `duplicateInvoice` and no throw. Missing phone → `noRecipient`.
  4. Tenant isolation: running for tenant A creates nothing in B. The result carries `down` text.
  5. After the backfill, `GET /shipments/ready` (v2 on) does not list those orders (the active lock), and the scheduler (Task 4) picks them once the flag is on.
- `migration023.test.js`:
  6. A role with `courier-delivery: [view, edit]` gains `add`, and one with `courier-return: [view, edit]` gains `add`. A role with only `view` is unchanged. A per-user grant is handled the same way. The result lists every addition. A re-run adds nothing.
- R16 / `orderDeleted` (`shipments.test.js`):
  7. `DELETE /order/:id` with an active (booked) Shipment → 409 `SHIPMENT_EXISTS`, and the order and its stock are untouched. With a `failed` / `cancelled` shipment only → deletion proceeds as before.
  8. A shipment whose order was removed directly (simulated orphan) → H9 `orderDeleted true`. Normally it is `false`.
- R7 (`courierSettings.test.js`):
  9. Store A saves key K → `keyHash` stored (not in the masked view, not editable). Store B saving K → 409 `COURIER_KEY_IN_USE`, and B's settings are unchanged. B saving K2 → 200. A re-saving K → 200 (its own hash). The audit entry holds field names only. No log line contains K.

**TDD steps:**
1. Write the tests, then `npx jest tests/integration/migration022.test.js tests/integration/migration023.test.js` (fails), and the added cases in `courierSettings.test.js` / `shipments.test.js` (fail).
2. Implement and run again (green).
3. `npx jest tests/integration/migrations.test.js tests/integration/migration021.test.js tests/integration/rbac.test.js tests/integration/supplierAndOrders.routes.test.js` (green).

**Acceptance:**
- All cases pass.
- Both migrations are idempotent and record `down` notes.
- No order with a live shipment can be deleted.
- No key is shared across stores silently.

**Commit:** `feat(courier): backfill legacy Steadfast shipments, grant missing courier add actions, block deleting shipped orders, one key per store`

## Task 14: Dashboard client, health banner, sidebar entries and badge, OrderTable courier status

**Goal:**
- One typed client and set of cache keys for every Sprint 5 screen.
- The health banner reaches booking staff, with no repeated title (T11 carry-in).
- The Courier sidebar group gets its new entries and the live Needs Attention badge (Sprint 4 Deferred).
- OrderTable shows the courier status (Sprint 4 Deferred).

**Files**
- Modify: `dashbaord/src/components/courier/api.ts`, `queryKeys.ts`, `types.ts`, `hooks/useCourierSocket.tsx`, `courierClient.test.tsx`
- Modify: `dashbaord/src/components/courier/CourierAuthBanner.tsx` and `CourierAuthBanner.test.tsx`
- Modify: `dashbaord/src/layout/sidebarNav.tsx`, `dashbaord/src/layout/AppSidebar.tsx` (one `badgeCount` slot) and `sidebarNav.test.tsx`
- Modify: `dashbaord/src/components/tables/CourierTable/NeedsAttentionTable.tsx` (group counts from `attentionByReason`, no "+", M6)
- Modify: `dashbaord/src/components/tables/OrderTable/OrderTable.tsx` and `OrderTable.test.tsx`

**Public interface**
```ts
// types.ts (additions)
export type HealthAlert = { code: "NO_SUCCESS_2H" | "BULK_FAILURE_RATE" | "WEBHOOK_UNSIGNED" | "WEBHOOK_SILENT"; at: string };
// CourierHealth gains alerts: HealthAlert[]; CourierSettingsView gains webhookUrl: string; webhookToken: { isSet: boolean; last4: string | null }
// Shipment gains returnReceivedAt: string | null; orderDeleted?: boolean; actions.canReceive (already typed) now meaningful
export type ShipmentCounts = { all; byStatus; attention; attentionByReason: Record<AttentionReason, number> };
export type CancelResult = { shipment: Shipment; instructions: { portalUrl: string; phone: string } };
export type RecallResult = { shipment: Shipment; outcome: "requested" | "unconfirmed" };
export type ReturnsTab = "recalls" | "coming-back" | "to-receive" | "received";
export type ReturnItem = Shipment & { type: "recall" | "cancelled" | "partial"; stage: string | null };
export type ReturnsView = Paged<ReturnItem> & { counts: Record<ReturnsTab, number> };
export type ReceiveLine = { productId: string; variantId: string | null; quantity: number };
export type Overview = { counts: {...}; successRate: number | null; avgHoursToDeliver: number | null;
  cod: { booked; awaitingApproval; delivered; paidOut; outstanding; deliveryCharges }; daily: { date: string; booked: number; delivered: number; cancelled: number }[];
  attention: number; recentDelivered: { id: string; invoice: string; recipientName: string | null; codAmount: number; finalAt: string }[] };
export type Payout = { paymentId; amount; charges; total; method; statusLabel; status: "ready" | "paid"; readyAt; paidAt; matchedShipments };
export type PayoutDetail = { payout: Payout; parcels: { invoice: string | null; consignmentId: string | null; codAmount: number | null; charge: number | null; shipment: Shipment | null }[] };
export type CodReport = { summary: {...}; items: CodRow[]; nextCursor: string | null };
export type ApiLog = {...contract S5 api item}; export type WebhookLog = {...contract S5 webhook item};
export type LogsQuery = { type: "api" | "webhook"; ok?: boolean; from?: string; to?: string; shipmentId?: string; cursor?: string; limit?: number };

// api.ts (additions)
health: () => Promise<CourierHealth>                                // GET /shipments/health → data.health
cancelRequest: (id, reason) => Promise<CancelResult>                // POST /shipments/:id/cancel-request
recall: (id, reason) => Promise<RecallResult>                       // POST /shipments/:id/return-request
returns: (q: { tab: ReturnsTab; from?; to?; cursor?; limit? }) => Promise<ReturnsView>
receive: (id, lines: ReceiveLine[], note?) => Promise<{ shipment: Shipment; received: ReceiveLine[] }>
overview: (q: { from: string; to: string }) => Promise<Overview>
balance: () => Promise<{ balance: number; cachedAt: string }>       // /courier-finance/steadfast/balance
payouts: (q) => Promise<Paged<Payout> & { lastSyncedAt: string | null }>; payout: (paymentId) => Promise<PayoutDetail>
codReport: (q) => Promise<CodReport>; codReportCsv: (q) => Promise<Blob>   // responseType "blob", format=csv
logs: (q: LogsQuery) => Promise<Paged<ApiLog | WebhookLog>>        // GET /courier/settings/steadfast/logs
rotateWebhookToken: () => Promise<{ token: string; previousValidUntil: string | null }>

// queryKeys.ts: health, returns(q)/returnsAll, overview(q)/overviewAll, balance, payouts(q)/payoutsAll, payout(id), codReport(q)/codReportAll, logs(q)/logsAll
// useCourierSocket: "courier:integration-status" → patch ck.health() as well as ck.settings();
//   "courier:shipment-updated" → inside the existing 1 s debounce also invalidate returnsAll, overviewAll, codReportAll
```
**Banner:** it reads `useQuery({ queryKey: ck.health(), queryFn: courierApi.health, staleTime: 60000 })`, enabled for `courier-delivery:view`. It renders one sentence (wireframe §2 copy) with no separate bold title. An `alerts` entry with no blocking state shows a warning: `NO_SUCCESS_2H` → "No answer from Steadfast for 2 hours. Tracking may be out of date." `BULK_FAILURE_RATE` → "Many orders in the last bulk booking failed. Check Needs Attention." The webhook alerts show only on the Settings page (Task 17). "Go to settings" needs `courier-merchant:view`.
**Sidebar:** `courierV2Item.subItems` becomes Overview (`/courier/overview`, view), Ready to Ship, Shipments, Needs Attention (edit, `badgeCount` from `ck.counts({})` → `attention`, shown when > 0, `aria-label="<n> need attention"`), Returns (`/courier/returns`, `COURIER_RETURN`, replacing "Courier Return List"), Payouts & COD (`/courier/payouts`, view), Integration Logs (`/courier/logs`, `COURIER_MERCHANT`), Courier Settings. The badge query runs only with `courierV2` + `courier-delivery:edit` (staleTime 60 s, socket-invalidated).
**OrderTable:** with `courierV2` and `order.courier.shipmentId`, a "Courier" column (desktop) / card row (mobile) shows the `shipmentStatusMeta` pill of `order.courier.status`. Otherwise it shows the legacy text (`courier.name` / `trackingId`) as today.

**Test cases**
1. `courierClient.test.tsx`: each new method's verb, path, body / params, and unwrap. `codReportCsv` requests `responseType: "blob"` with `format: "csv"`. Key prefixes hold.
2. Socket: `integration-status` patches both `ck.health()` and `ck.settings()`. Three `shipment-updated` within 1 s → one invalidation each of `returnsAll`, `overviewAll` and `codReportAll`.
3. Banner: each state renders its single sentence with the right role. The text does not repeat (no title + body duplication). `NO_SUCCESS_2H` renders the warning.
4. Banner for a booking user **without** `courier-merchant:view` → `courierApi.health` is called and the banner shows, with no "Go to settings" link and no `courierApi.settings` call (Review Focus).
5. Sidebar: with `courierV2` + edit, the badge shows "4" with its accessible name when `counts.attention` is 4, and is hidden at 0. The new entries appear per permission, "Courier Return List" is gone from the v2 group, and the legacy group is unchanged with the flag off.
6. NeedsAttentionTable: group headings use `attentionByReason` ("Booking failed (3)") with no "+", even when another group has more pages.
7. OrderTable: a v2 order with `courier.status "in_transit"` shows the pill "In transit". A legacy order shows its old text. The column has a header. Mobile shows the same pill.

**TDD steps:**
1. Write the cases, then `npx vitest run src/components/courier/courierClient.test.tsx src/components/courier/CourierAuthBanner.test.tsx src/layout src/components/tables/OrderTable/OrderTable.test.tsx src/components/tables/CourierTable/NeedsAttentionTable.test.tsx` (fails).
2. Implement and run again (green).
3. `npx tsc -b` and `npx vitest run src/components/courier src/components/tables src/layout src/pages/Courier` (green).
4. Use the `unslop` skill on the banner, the badge and the column.

**Acceptance:**
- All cases pass.
- Booking staff see health.
- No component calls axios directly for these endpoints.
- `tsc` is clean.

**Commit:** `feat(dashboard): courier client for sync, returns and finance; health banner for booking staff; sidebar badge; order courier status`

## Task 15: Cancel, recall and receive modals in the shipment detail, and the Returns page

**Goal:** Dashboard screens 6 (actions) and 10, F6 / F7, wireframes §9, §9b and §11:
- Staff record a cancel request, recall a parcel, and receive returned items.
- The Returns page shows the four tabs.
- The detail shows delivery charge, return progress, the Steadfast cancel request and "Order deleted".

**Files**
- Create: `dashbaord/src/components/courier/returns/CancelRequestModal.tsx`
- Create: `dashbaord/src/components/courier/returns/RecallModal.tsx`
- Create: `dashbaord/src/components/courier/returns/ReceiveReturnModal.tsx`
- Create: `dashbaord/src/components/courier/returns/returnsModals.test.tsx`
- Modify: `dashbaord/src/components/courier/ShipmentDetailModal.tsx` (actions in the `OptionsMenu`, flags, return progress line, `orderDeleted`) and `ShipmentDetailModal.test.tsx`
- Create: `dashbaord/src/components/tables/CourierTable/ReturnsTable.tsx` and `ReturnsTable.test.tsx`
- Create: `dashbaord/src/pages/Courier/Returns.tsx`
- Modify: `dashbaord/src/routes/courierV2Routes.tsx` (`/courier/returns`: `ProtectedRoute module="courier-return" action="view"` + `FeatureGate`)

**Behaviour**
- `CancelRequestModal({ shipment, onClose, onDone })` (wireframe §9, dashboard-requirements §4 copy):
  - The two steps: "Cancel <invoice> in your Steadfast portal" with a portal link (`rel="noopener noreferrer"`), the phone as a `tel:` link, and "We'll mark it cancelled when Steadfast confirms."
  - A labelled Reason input (≤ 250, live count).
  - **Keep shipment** and **I've asked to cancel**. The confirm button is disabled while sending, so a double click makes one call. A 422 shows its message in `role="alert"`.
  - On success: `setQueryData(ck.shipment(id))`, invalidate lists, announce "Cancel request recorded".
- `RecallModal` (wireframe §9b):
  - Copy "Ask Steadfast to bring this parcel back before it's delivered." Reason (≤ 500, live "31/500").
  - A 422 `RECALL_NOT_ALLOWED` shows "Steadfast can't recall this parcel: <data.reason>" inline in `role="alert"`, and the modal stays open.
  - `outcome "unconfirmed"` announces "Recall sent. Steadfast hasn't confirmed yet; we'll check tonight."
  - **Keep delivering** / **Recall parcel**, with the same double-click guard.
- `ReceiveReturnModal({ shipment, onClose })` (wireframe §11):
  - Loads the order's lines with the existing order query used by OrderView. If that needs a new hook, add it to this file only.
  - Each line shows "<name> (<variant>) · sent <n>" and a labelled number input (0–n, default n for cancelled and 0 for partial).
  - A labelled Note (≤ 250), **Cancel** / **Add to stock**.
  - Client check: a quantity over sent shows the error under that field and blocks submit. A server 422 maps the reason to the line. A 409 `ALREADY_RECEIVED` shows "Already received" and closes after the announcement.
  - Success announces "<n> items added to stock".
- `ShipmentDetailModal` additions:
  - Actions per `actions` flags: **Cancel shipment** (`canCancelRequest`), **Recall parcel** (`canRecall`), **Receive return** (`canReceive`).
  - A delivered parcel shows the help text "Delivered parcels can't be recalled…" (dashboard-requirements §4) instead of Recall.
  - Info grid: "Delivery charge" (`taka` rounded, or "— (reported on delivery)"), a "Return" line with the stage label from `flags.returnProgress` / `flags.returnStatus`.
  - The Steadfast cancel request box: reason, note and "Answer in Steadfast portal" (link).
  - "Order deleted" text in place of the order link when `orderDeleted`.
- `ReturnsTable` and the Returns page:
  - Tabs Recalls · Coming back · To receive · Received with counts from `returns().counts` (`role="tablist"`, roving `tabIndex`, `?tab=`, default `to-receive`), plus an `OrderDateFilter`.
  - Columns: Invoice (mono) · Customer · Type ("Recall" / "Cancelled parcel" / "Partly delivered") · Status (stage pill, text) · Updated (stacked date and time) · Action (**Receive** when `canReceive`, **Open** → `?shipment=`).
  - Mobile cards. Empty per tab ("Nothing on its way back", …). Error + Try again. Load more.
  - `CourierAuthBanner` on the page. **action-buttons**, **date-time-columns** and **responsive-layout-builder** skills.

**Test cases**
- `returnsModals.test.tsx`:
  1. Cancel: the portal link has `rel`, and the phone is a `tel:` link. Typing a reason and confirming calls `cancelRequest(id, reason)` once on a double click. Success announces, and a 422 shows the alert.
  2. Recall: the counter shows "31/500". A 422 with `data.reason "It is already coming back"` shows the inline sentence with the reason and keeps the modal open. `unconfirmed` announces the "hasn't confirmed" copy. A double click makes one call.
  3. Receive: inputs are labelled per line and default to sent for cancelled. A value over sent shows the field error and blocks submit. Success calls `receive` with the lines and announces. A 409 shows "Already received". A server 422 `QUANTITY_EXCEEDS_SHIPPED` marks the field.
  4. Escape closes each modal, and focus starts inside.
- `ShipmentDetailModal.test.tsx` (added):
  5. A booked shipment with `canCancelRequest` shows **Cancel shipment**, which opens the modal. An in-transit one with `canRecall` shows **Recall parcel**. A delivered one shows the help text and no Recall. `canReceive` shows **Receive return**.
  6. The delivery charge shows "৳100", or "— (reported on delivery)" when null. Return progress shows "Coming back". A provider cancel request shows its reason and the portal link. `orderDeleted` shows "Order deleted" and no order link.
- `ReturnsTable.test.tsx`:
  7. The tabs show counts and default to "To receive". Arrow keys move, and selecting writes `?tab=`. Each tab calls `returns` with its `tab`.
  8. **Receive** opens `ReceiveReturnModal` (mocked) for that shipment. **Open** sets `?shipment=`.
  9. The empty, error and load-more states. Mobile cards with the same action names.
  10. Routes: `/courier/returns` with `courier-return:view` → heading "Returns". Without → 403 view. Flag off → FeatureGate.

**TDD steps:**
1. Write the tests, then `npx vitest run src/components/courier/returns src/components/tables/CourierTable/ReturnsTable.test.tsx src/components/courier/ShipmentDetailModal.test.tsx` (fails).
2. Implement and run again (green).
3. `npx tsc -b` and `npx vitest run src/components/courier src/components/tables/CourierTable src/routes src/pages/Courier` (green).
4. Use the `unslop`, **`action-buttons`**, **`date-time-columns`** and **`responsive-layout-builder`** skills.

**Acceptance:**
- All cases pass.
- One click sends one request in every modal.
- Steadfast's refusal reason is shown verbatim.
- No receive is possible over the shipped quantity from the UI.

**Commit:** `feat(dashboard): cancel request, recall and receive-return flows, and the Returns page`

## Task 16: Courier Overview page and Payouts & COD page

**Goal:** Dashboard screens 3, 11 and 12, wireframes §3 and §12, FR-MN-1..4, FR-OP-6.

**Files**
- Create: `dashbaord/src/pages/Courier/Overview.tsx`
- Create: `dashbaord/src/components/courier/overview/CourierOverview.tsx` and `CourierOverview.test.tsx`
- Create: `dashbaord/src/pages/Courier/Payouts.tsx`
- Create: `dashbaord/src/components/courier/finance/PayoutsAndCod.tsx`, `PayoutDetailModal.tsx` and `PayoutsAndCod.test.tsx`
- Modify: `dashbaord/src/routes/courierV2Routes.tsx` (`/courier/overview`, `/courier/payouts`: `courier-delivery:view` + `FeatureGate`)

**Behaviour**
- **Overview** (`CourierAuthBanner` on top):
  - `OrderDateFilter` (default this month) → `courierApi.overview({from, to})` (`ck.overview(q)`, staleTime 60 s).
  - Stat cards: Booked, In transit, Delivered, Cancelled, Attention (a link to `/courier/attention` when the user has edit), Balance (`courierApi.balance`, red when negative, hidden on a 502 with "Balance unavailable").
  - A line of text: "Success rate 94.6% · Avg. time to deliver 31 h · COD outstanding ৳1,24,300" (`—` for nulls).
  - Daily bar chart (`react-apexcharts`, three series) with a visually hidden `<table>` of the same data and `aria-describedby` on the chart wrapper.
  - Two lists: "Needs attention" (first 5 from `courierApi.attention({limit: 5})`, only with edit) and "Recently delivered" (`recentDelivered`, COD rounded, relative time with the full time in a `title`).
  - Empty range: "No shipments in this range". Skeleton cards while loading. Mobile: cards 2 per row, the chart scrolls horizontally.
- **Payouts & COD:**
  - Summary cards: Balance · COD booked · Delivered · Awaiting confirmation (apart, with the help text "Not counted as delivered until Steadfast confirms") · Paid out · Outstanding. They come from `codReport({from, to}).summary`, rounded.
  - **Export CSV** calls `codReportCsv` and downloads `steadfast-cod-<from>-<to>.csv` through an object URL (revoked after). The button is disabled while downloading, and an error shows in `role="alert"`.
  - Payouts table: Payment (mono) · Method · Amount · Charges · Status (pill "Paid" / "Ready", text) · Paid at (stacked date and time, or "—") · Action (**Open** → `PayoutDetailModal`). Filter: a labelled status select (All / Ready / Paid) plus the date filter. Load more.
  - The footer line: "Synced nightly at 02:30 and when Steadfast sends a payment webhook. Last sync <date time>."
  - `PayoutDetailModal`: payout totals and a parcel table (Invoice, COD, Charge, Shipment status pill, or "Not matched").
  - COD report table below (Invoice, Status, COD, Collected, Delivery charge, Payment), with "—" where the charge is not reported (FR-MN-4).
  - Empty: "No payouts synced yet (synced nightly)".

**Test cases**
- `CourierOverview.test.tsx`:
  1. Cards render the counts. Success rate and average hours render, and `null` renders "—". The balance is negative → red text with the minus sign. A balance 502 → "Balance unavailable", and the other cards still render.
  2. Changing the date filter refetches `overview` with `from` / `to`.
  3. The chart wrapper has an accessible description, and the hidden table has one row per day.
  4. The attention list is hidden without edit. With edit, the "Attention" card links to `/courier/attention`.
  5. Empty range copy. Loading skeleton `aria-busy`.
- `PayoutsAndCod.test.tsx`:
  6. Summary cards are rounded (`1060.75 → ৳1,061`). "Awaiting confirmation" is shown apart with its help text.
  7. **Export CSV** calls `codReportCsv` once on a double click and triggers a download (spy on `URL.createObjectURL` / anchor click). An error shows the alert.
  8. The status filter sends `status: "paid"`. Load more appends.
  9. **Open** shows the detail with matched shipment pills and "Not matched".
  10. Empty state copy. Mobile renders cards.
  11. Routes: both pages behind `courier-delivery:view` and `FeatureGate` (403 / FeatureGate cases).

**TDD steps:**
1. Write the tests, then `npx vitest run src/components/courier/overview src/components/courier/finance` (fails).
2. Implement and run again (green).
3. `npx tsc -b` and `npx vitest run src/components/courier src/routes src/pages/Courier` (green).
4. Use the `unslop` and **`responsive-layout-builder`** skills (one accent, plain cards, no gradients), the **`date-time-columns`** skill for Paid at, and the `dataviz` skill for the chart.

**Acceptance:**
- All cases pass.
- Approval-pending COD is never shown as delivered.
- Money is shown rounded.
- The chart has a text alternative.

**Commit:** `feat(dashboard): courier overview with analytics, and payouts and COD with CSV export`

## Task 17: Integration Logs page, Webhook panel with token rotation, auto-status toggle, platform courier health card

**Goal:**
- Dashboard screens 1 (webhook panel, FR-CM-5) and 13 (logs, FR-OP-4).
- The seller-facing auto-status switch (FR-TR-5, Q3).
- The Platform Console courier health card and logs (P1 / P2, frontend-design §7).

**Files**
- Create: `dashbaord/src/components/courier/logs/IntegrationLogs.tsx` and `IntegrationLogs.test.tsx`
- Create: `dashbaord/src/pages/Courier/IntegrationLogs.tsx`
- Create: `dashbaord/src/components/courier/WebhookPanel.tsx` and `WebhookPanel.test.tsx`
- Modify: `dashbaord/src/components/courier/SteadfastSettings.tsx` (render `WebhookPanel`; health alerts list) and `BookingDefaultsCard.tsx` (the `autoUpdateOrderStatus` switch with its mapping) plus their tests
- Modify: `dashbaord/src/pages/PlatformConsole/SellerDetailPage.tsx` (`CourierHealthCard` and a logs table in the Integrations tab) and `SellerDetailPage.test.tsx`
- Modify: `dashbaord/src/routes/courierV2Routes.tsx` (`/courier/logs`: `courier-merchant:view` + `FeatureGate`)

**Behaviour**
- **Integration Logs** (wireframe §13):
  - Tabs "API calls" / "Webhooks" (`?type=`), a "Failed only" labelled checkbox (`ok=false`), the date filter, and a labelled "Shipment id" input (debounced).
  - The table: API → Time (stacked, seconds) · Operation · Status · ms · Shipment (invoice); Webhooks → Received · Event · Auth (Signed / Rejected) · Result · Shipment.
  - **View** opens a modal with a read-only `<pre>` of the redacted request/response or masked body, and a **Copy** button (`useCopyCode`, announced). A webhook row with `body: null` shows "Only the store owner can see webhook bodies."
  - Load more (50). Empty "No calls yet". Mobile cards, with the JSON in a bottom sheet.
- **WebhookPanel** (FR-CM-5, dashboard-requirements screen 1):
  - The callback URL (mono) with **Copy**.
  - Token status "Set (…Qx8P)" or "Not set".
  - **Generate token** (`courier-merchant:edit`), which opens a confirm that warns "The old token keeps working for 48 hours. Paste the new one into Steadfast now." Generating shows the token **once** in a read-only field with **Copy**, and the text "You won't see this token again." It leaves the query cache without the token on close (the token is kept in component state only, never in `ck.settings()`).
  - "Last signed webhook: <date time>" or "None yet".
  - The setup steps, which say Steadfast keeps **one callback URL per account**, so saving ours replaces any URL already there (R19).
  - Webhook alerts from `health.alerts` (`WEBHOOK_UNSIGNED` → "Steadfast's last webhooks failed the signature check. Generate a new token and paste it into Steadfast."; `WEBHOOK_SILENT` → "No signed webhooks for 24 hours. Polling keeps statuses current.").
- **Auto-status switch** in `BookingDefaultsCard`:
  - A labelled switch "Update order status from Steadfast" (default off), with the mapping list underneath: "Booked → With Courier · In transit → Shipped · Delivered / partly delivered → Delivered. Never cancels an order or changes one your staff changed."
  - It saves through `saveSettings({autoUpdateOrderStatus})`. It is disabled without `courier-merchant:edit`.
- **Platform `CourierHealthCard`** (Integrations tab, any operator):
  - The P1 health: auth status, paused until, provider suspended, alerts, last poll, last webhook / last signed, rejected in 24 h, active and attention counts, and the `courierV2` / enabled flags.
  - Below it, a compact logs table (P2) with the same View modal (masked body).
  - Loading, error and Try again states.

**Test cases**
- `IntegrationLogs.test.tsx`:
  1. API tab rows render with seconds. "Failed only" sends `ok=false`. Switching to Webhooks sends `type=webhook` and writes `?type=`.
  2. **View** shows the `<pre>` JSON, and **Copy** writes and announces. A `body: null` webhook row shows the owner-only copy.
  3. The shipment id filter is debounced (one call). Load more. Empty and error states. Mobile cards.
  4. Route: `/courier/logs` needs `courier-merchant:view` (403 otherwise). Flag off → FeatureGate.
- `WebhookPanel.test.tsx`:
  5. The URL and Copy. "Not set" vs "Set (…Qx8P)". "None yet" vs the stacked time.
  6. **Generate token** → confirm → `rotateWebhookToken` called once on a double click. The token appears once with Copy and the warning. After close the token is no longer in the DOM, and `queryClient.getQueryData(ck.settings())` never contains it.
  7. Without edit there is no Generate button. The steps mention one callback URL per account.
  8. Alerts render their copy.
- Settings and auto-status (`SteadfastSettings.test.tsx` / `BookingDefaultsCard` test):
  9. The switch is labelled and off by default, and toggling calls `saveSettings({autoUpdateOrderStatus: true})`. The mapping text is present. It is disabled without edit.
- Platform (`SellerDetailPage.test.tsx`):
  10. The Integrations tab renders the health card from the mocked P1 (auth status text, alerts, counts) and the logs table from P2. An error shows Try again.

**TDD steps:**
1. Write the tests, then `npx vitest run src/components/courier/logs src/components/courier/WebhookPanel.test.tsx src/components/courier/SteadfastSettings.test.tsx src/pages/PlatformConsole/SellerDetailPage.test.tsx` (fails).
2. Implement and run again (green).
3. `npx tsc -b` and `npx vitest run src/components/courier src/pages src/routes` (green).
4. Use the `unslop`, **`date-time-columns`** and **`responsive-layout-builder`** skills.

**Acceptance:**
- All cases pass.
- The webhook token is shown exactly once and never cached.
- Logs are reachable only with `courier-merchant:view`.
- The auto-status switch defaults off.

**Commit:** `feat(dashboard): integration logs, webhook panel with token rotation, auto-status switch and platform courier health`

## Task 18: OpenAPI, env sample, coverage gates and the Sprint 5 gate

**Goal:** Document the new routes, record the new env vars, lock coverage on the new code, and prove the sprint is green against the baselines. Code fixes for failures go back into the task that owns them.

**Files**
- Modify: `backend/tests/scripts/generateInventory.js` (OVERRIDES below)
- Regenerate: `backend/docs/openapi.yaml`, `backend/tests/TEST_INVENTORY.md` (`npm run test:inventory`)
- Modify: `backend/.env.sample` (append to the `# Courier (Steadfast)` block)
- Modify: `backend/jest.config.js` (per-file `coverageThreshold` entries)

**OVERRIDES to add**

| Key | summary | body / query | successResponses | extraResponses |
|---|---|---|---|---|
| `POST /hooks/steadfast/{webhookKey}` | Steadfast webhook (Bearer and X-Signature HMAC over the raw body; 2xx within 5 s) | body `{ type: object }` (raw JSON) | — | `401`, `404`, `413`, `429`, `503` |
| `POST /courier/settings/{courier}/webhook-token` | Generate or rotate the webhook token (shown once; the old one works 48 h) | — | — | `403`, `404` |
| `GET /courier/settings/{courier}/logs` | API calls and webhook deliveries (redacted) | query `type`, `ok`, `from`, `to`, `shipmentId`, `cursor`, `limit` | — | — |
| `POST /shipments/{id}/cancel-request` | Record a cancel request (Steadfast has no cancel API) | body `{ reason ≤ 250 }` | — | `422` |
| `POST /shipments/{id}/return-request` | Recall an undelivered parcel | body `{ reason ≤ 500 }` | — | `422`, `502`, `503` |
| `GET /shipments/returns` | Returns by tab | query `tab` (enum), `from`, `to`, `cursor`, `limit` | — | — |
| `POST /shipments/{id}/receive` | Confirm returned items and add them to stock | body `{ lines[], note }` | — | `409`, `422` |
| `GET /shipments/overview` | Courier analytics for a date range | query `from`, `to` (required) | — | — |
| `GET /shipments/health` | Steadfast health for this store | — | — | — |
| `GET /courier-finance/steadfast/balance` | Steadfast balance (cached 5 min) | — | — | `502`, `503` |
| `GET /courier-finance/steadfast/payouts` | Synced payouts | query `status`, `from`, `to`, `cursor`, `limit` | — | — |
| `GET /courier-finance/steadfast/payouts/{paymentId}` | One payout with its parcels matched by invoice | — | — | `404` |
| `GET /courier-finance/cod-report` | COD reconciliation; `format=csv` downloads | query `from`, `to`, `cursor`, `limit`, `format` | `200` (json and `text/csv`) | — |
| `GET /platform/tenants/{tenantId}/courier/health` | A store's courier health (platform) | — | — | `404` |
| `GET /platform/tenants/{tenantId}/courier/logs` | A store's courier logs (platform) | as S5 | — | `404` |

**`.env.sample` lines** (commented, defaults):
- `COURIER_POLL_CRON=*/5 * * * *` ("off" disables polling).
- `COURIER_POLL_BATCH=200`.
- `COURIER_NIGHTLY_CRON=30 2 * * *`.
- `COURIER_HEALTH_CRON=*/15 * * * *`.
- `COURIER_WEBHOOK_RATE_PER_MIN=120`.
- `COURIER_BALANCE_CACHE_SEC=300`.

**Coverage thresholds** (under `// Courier (Sprint 5): sync, webhooks, returns, finance`)
```js
"./src/service/couriers/shipmentSync.service.js": { lines: 95, branches: 85 },
"./src/service/couriers/providers/steadfast/steadfastWebhook.js": { lines: 100, branches: 95 },
"./src/service/couriers/courierWebhook.service.js": { lines: 95, branches: 85 },
"./src/controller/courierHook.controller.js": { lines: 95, branches: 90 },
"./src/service/couriers/courierOrderStatus.js": { lines: 100, branches: 95 },
"./src/service/couriers/courierReturn.service.js": { lines: 95, branches: 85 },
"./src/service/couriers/courierPayout.service.js": { lines: 95, branches: 85 },
"./src/service/couriers/courierLogs.service.js": { lines: 95, branches: 85 },
"./src/jobs/courierPollScheduler.job.js": { lines: 95, branches: 85 },
"./src/jobs/courierNightly.job.js": { lines: 90, branches: 80 },
"./src/jobs/courierHealth.job.js": { lines: 90, branches: 80 },
"./src/migrations/022-backfill-steadfast-shipments.js": { lines: 95, branches: 85 },
// raise to the measured value if higher; never lower the Sprint 2–4 entries
```

**Steps**
1. Edit the generator, then run `npm run test:inventory` (from `backend/`).
   - Run `npx jest tests/contract`: `openapi.test.js`, `routeMatrix.test.js`, `envelope.test.js` and `steadfastProvider.contract.test.js` are green.
   - Spot-check `docs/openapi.yaml`: the webhook route has no bearer security scheme of staff, the CSV `200` has `text/csv`, and the new paths are present.
2. `git status`: only this sprint's files are changed, plus untracked `plan/`, `courier-api-report.md` and the storefront WIP (unstaged, untouched). `git log --oneline -20` shows Tasks 1–17 on `developement`.
3. Backend: `npx jest --maxWorkers=2`.
   - Compare with `.superpowers/sdd/sprint-05-tasks/baseline-backend.txt`.
   - **Gate:** no failing suite that is not in the baseline. `courier.test.js` keeps passing (legacy webhook and proxies).
   - Any other failure is proven pre-existing by re-running it at `961ccb9` (read-only `git worktree`) and listed separately.
   - Note hanging suites with `--detectOpenHandles`. If a new worker or cron test leaves a queue open, fix it in that task's `afterAll`.
4. `npm run test:coverage`: the global thresholds and the Sprint 1–5 courier thresholds pass. If a file is under, add tests in its own test file (no `istanbul ignore`, no lowering).
5. Scans:
   - `grep -n "applyProviderStatus\|\"status\": \|status: mapped" backend/src/service/couriers/courierWebhook.service.js` is empty (a webhook never sets a status).
   - `grep -rn "orderStatus" backend/src/service/couriers --include=*.js` → only `courierOrderStatus.js`.
   - `grep -rn "authorization\|x-signature" backend/src/controller/courierHook.controller.js` appears only in the verify call and the allowlist comment, never in a stored object or log line.
   - `grep -rn "jobId: \`\(sync\|tracking\|webhook\|payouts\|returns\|parcel\)" backend/src` shows no `:` in any id.
   - `grep -rln "models/" backend/src/service/couriers/providers` is empty.
   - `grep -rn "console\.\(log\|warn\|error\)(.*err" backend/src/service/couriers backend/src/jobs/courier* backend/src/controller/courierHook.controller.js` is empty (fixed strings only).
   - `grep -rn "express.raw" backend/src` → only the one `app.js` line for `/hooks/steadfast`.
6. Dashboard (from `dashbaord/`): `npx tsc -b` (clean) and `npm test`. Compare with `.superpowers/sdd/sprint-05-tasks/baseline-dashboard.txt`: no new failing file, and every new or changed test file in Tasks 14–17 passes.
7. Smoke (no Steadfast call): `npm run worker:courier` once against local Mongo and Redis shows `✅ Courier Worker ready`. Then `node -e` requiring `courierPollScheduler.job.js`, `courierNightly.job.js` and `courierHealth.job.js` loads without throwing. Stop it.
8. Migration dry run on an in-memory copy (not UAT): `migration022.test.js` / `migration023.test.js` green, with the result shapes recorded in the hand-off (the UAT rehearsal is a Non-code item).
9. Hand-off report:
   - A table of suite → passed, failed, skipped, duration (backend and dashboard).
   - New tests per file, and coverage per Sprint 5 file.
   - The acceptance mapping:
     - FR-TR-1 → Task 5 cases 1–9, Task 1 cases 1–4.
     - FR-TR-2 → Task 2 cases 1–3, Task 4 cases 1, 6.
     - FR-TR-5 → Task 3.
     - FR-TR-7 → Task 2 case 13, Task 7 case 11.
     - FR-TR-10 → Task 6.
     - FR-RT-1/2 → Task 7 case 1, Task 15 cases 1, 5.
     - FR-RT-3 → Task 7 cases 2–6, Task 15 case 2.
     - FR-RT-4 → Task 7 case 9.
     - FR-RT-5 → Task 8, Task 15 case 3.
     - FR-RT-7 → Task 6 case 5, Task 7 case 10.
     - FR-MN-1..4 → Task 9, Task 16.
     - FR-OP-1/2/4 → Task 12, Task 17.
     - FR-OP-3 → audit cases in Tasks 3, 7, 8, 5 (S4).
     - FR-OP-5 → Task 10.
     - FR-OP-6 → Task 11, Task 16.
     - FR-MG-1 → Task 13 cases 1–5.
     - FR-CM-5 → Task 5 case 13, Task 17.
     - R7 → Task 13 case 9. R16 → Task 13 cases 7–8. T6 → Task 2 case 4. T11 → Task 11 case 8, Task 14 case 4. M6 → Task 11 case 6, Task 14 case 6.

**Acceptance:**
- All suites are green apart from proven pre-existing failures.
- The OpenAPI documents the fifteen new routes.
- The coverage gates are met.
- `tsc` is clean.

**Commit:** `docs(openapi): webhook, cancel, recall, returns, receive, overview, health, finance, logs and platform courier routes; Sprint 5 env sample and coverage gates`

## Deferred

| Item | Why deferred | Target |
|---|---|---|
| Email to the owner for FR-OP-5 alerts | "proposal" in FR-OP-5; there is no notification model, and the banner covers every courier page (Rulings) | Sprint 6 hardening |
| Webhook routing by consignment lookup for a shared platform Steadfast account | Q2 settled on one account per store; the `webhookKey` routes the call | Only if Q2 changes |
| Pickup requests (`/create_pickup_request`, `pickup_request` webhook actions) | Not in v1 scope; the webhook is stored as `ignored` | Post-v1 |
| `return_list_accepted` / `user_update` actions | Stored only in v1 (FR-TR-10) | Post-v1, after real payloads (R2) |
| Steadfast `/stats` cross-check on the Overview | Overview is from our data (FR-OP-6); `/stats` counts by booking day and excludes in-review | Post-v1 |
| Batch sweeper for chunks lost with Redis (Sprint 4 I1 / F25, M10) | Hardening; the reconcile sweeper covers shipments | Sprint 6 hardening |
| Sprint 4 minors M1 (reconcile scheduled inside the chunk lease), M2 (stale batch-progress patch), M3 (progress bar name), M4 (hard-coded "groups of 100"), M5 (H4 502 wording), M7 (failed item for a booked parcel), M8 (stalled re-run race) and the T1 / T5 / T6 (slot after provider failure) / T9 / T10 / T13 / T15 triage rows | Low impact; tabled in `final-review.md` | Sprint 6 hardening |
| Sprint 3 minors (rate-limiter `NaN` guard, unscoped `courier-events` channel, repeated health re-publish, …; full list in the Sprint 4 Deferred table) | Low impact | Sprint 6 hardening |
| Cancel a running batch (`cancelled` status) | Chunks of 100 finish in seconds | Sprint 6 hardening |
| Legacy bulk proxy switch / removal, legacy `/courier/steadfast-*` routes, the legacy Steadfast webhook handler, Merchant CRUD, the broken `/courier-return` controller | Retirement stage S5 | Sprint 6 (legacy removal) |
| Migration 024 (purge Merchant secrets) | Only after sign-off; irreversible | Sprint 6 |
| Load and security tests (webhook flood, 30 000 active parcels polling) | Testing strategy §4 | Sprint 6 |
| Cron lock for non-courier crons | Outside courier scope | Separate hardening ticket (Sprint 6) |
| `keyHash` backfill for stores that never re-save | Pilot has one booking store; they get it on the next save or test (Rulings) | Sprint 6 rollout checklist |

## Non-code items (owner / ops follow-ups; manual steps, not dev tasks)

| Item | Owner |
|---|---|
| **UAT: capture real webhook payloads** for the 6 events S4 shows no JSON for (`return_list_accepted`, `payment_request`, `cancel_request`, `return_request`, `pickup_request`, `user_update`), **with the account owner's written consent**, on a controlled real parcel after KYC approval (R18). Redact personal data, commit them as fixtures in a follow-up commit (replacing the `inferred` ones), re-run Tasks 1 and 6, and update [webhooks/README.md](../04-api-guide/webhooks/README.md). Confirm the HMAC encoding (hex) on a real request | Owner + BE |
| **UAT: rehearse migrations 022 and 023 on a copy of UAT data** before production (migration-strategy §3 rule). Compare the 022 counts with `order.courier.name = "steadfast"` counts per tenant (§5 check). Record the result and the `down` notes. Q14 (which account the live keys belong to) must be answered first | DevOps + BE |
| **Q13 / R19:** confirm who runs `cyclone-mern2403.onrender.com`. For each pilot store, generate a token (S4) and set the Steadfast portal callback to the WebhookPanel URL. This replaces the old one (one URL per account) | Owner |
| **First real payout:** save the redacted `/payments/{id}` and `/get_return_requests` bodies as fixtures (they are `assumed` now) and re-run Tasks 1, 7 and 9 | Owner / BE |
| Deploy order: the API release with Tasks 4–10 together with `worker:courier` (sync, webhook, return and payout jobs run there). Cron jobs run in the API process with locks. Set `COURIER_POLL_CRON=off` to stop polling in an emergency (rollback S2) | DevOps |
| Watch after enabling: sync jobs per minute and `sync.failures`, `NO_SUCCESS_2H` alerts, webhook `unauthorized` / `unrecognised` counts (DoD: none left unexplained), 429 lock-outs, payout match rate, `regression` notes | DevOps |
| **UAT script** (DoD): polling observed moving a real parcel (booked → in transit → delivered). A signed webhook received and processed. Cancel request recorded. A recall on an undelivered parcel. Receive a cancelled parcel and check stock once. Payouts page after the nightly sync. Overview numbers vs Shipments counts. Integration Logs show the calls. Auto-status left off, then tried on one order | QA + PO |
| Sign off Q3 mapping text on the settings card (FR-TR-5) before any seller turns auto-status on | PO |

### Critical Files for Implementation
- /home/desktop/Desktop/velor/backend/src/service/couriers/shipmentSync.service.js (`applyProviderStatus`, `nextPollAt`, `syncShipment`, `refreshTracking`)
- /home/desktop/Desktop/velor/backend/src/service/couriers/providers/steadfast/steadfastWebhook.js and steadfastProvider.js (verify, parse, recall, return / cancel / payout reads)
- /home/desktop/Desktop/velor/backend/src/controller/courierHook.controller.js, /home/desktop/Desktop/velor/backend/src/app.js (raw body), /home/desktop/Desktop/velor/backend/src/routes/api/hooks.api.js
- /home/desktop/Desktop/velor/backend/src/service/couriers/courierWebhook.service.js, courierOrderStatus.js, courierReturn.service.js, courierPayout.service.js, courierLogs.service.js
- /home/desktop/Desktop/velor/backend/src/queues/courier.queue.js, /home/desktop/Desktop/velor/backend/src/workers/courier.worker.js, /home/desktop/Desktop/velor/backend/src/jobs/courierPollScheduler.job.js, courierNightly.job.js, courierHealth.job.js
- /home/desktop/Desktop/velor/backend/src/service/orderStatus.service.js and /home/desktop/Desktop/velor/backend/src/controller/order.controller.js (no double restock, R16)
- /home/desktop/Desktop/velor/backend/src/migrations/022-backfill-steadfast-shipments.js, 023-courier-permission-grants.js, runner.js
- /home/desktop/Desktop/velor/dashbaord/src/components/courier/ (api.ts, types.ts, queryKeys.ts, hooks/useCourierSocket.tsx, CourierAuthBanner.tsx, ShipmentDetailModal.tsx, WebhookPanel.tsx, returns/*, overview/*, finance/*, logs/*)
- /home/desktop/Desktop/velor/dashbaord/src/routes/courierV2Routes.tsx, /home/desktop/Desktop/velor/dashbaord/src/layout/sidebarNav.tsx, /home/desktop/Desktop/velor/dashbaord/src/pages/PlatformConsole/SellerDetailPage.tsx
