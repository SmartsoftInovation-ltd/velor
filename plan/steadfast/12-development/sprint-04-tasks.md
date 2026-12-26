# Sprint 04 — Shipment management UI and bulk booking: bulk worker, refresh, shipments list, attention queue, timeline, bulk modals (implementation tasks)

> Spec: [../08-sprints/sprint-04.md](../08-sprints/sprint-04.md), [../08-sprints/sprint-overview.md](../08-sprints/sprint-overview.md), [../05-architecture/backend-design.md](../05-architecture/backend-design.md) (§3 `startBulk`, `processBulkChunk`, `refreshTracking`; §5 `bulkSchema`, `listQuerySchema`; §6 `bulk-chunk` job), [../05-architecture/data-flow.md](../05-architecture/data-flow.md) (§2 bulk booking, §5 retry), [../05-architecture/database-design.md](../05-architecture/database-design.md) (§4.3 CourierBatch), [../05-architecture/frontend-design.md](../05-architecture/frontend-design.md) (§3 data fetching, §4 realtime), [../06-ui-ux/wireframes.md](../06-ui-ux/wireframes.md) (§2 banners, §4 Ready to Ship with selection, §6 bulk progress, §7 Shipments list, §8 detail + timeline, §10 Needs Attention), [../06-ui-ux/dashboard-requirements.md](../06-ui-ux/dashboard-requirements.md) (screens 2, 4–9, 14; §3 status presentation), [../06-ui-ux/interaction-flows.md](../06-ui-ux/interaction-flows.md) (F3, F4, F5, F8, keyboard), [../06-ui-ux/component-design.md](../06-ui-ux/component-design.md), [../09-dashboard-api-integration/internal-api-contracts.md](../09-dashboard-api-integration/internal-api-contracts.md) (H4–H8, H10, H12, H18, §3 `courier:batch-progress`), [../09-dashboard-api-integration/frontend-api-mapping.md](../09-dashboard-api-integration/frontend-api-mapping.md), [../02-requirements/functional-requirements.md](../02-requirements/functional-requirements.md) (FR-SH-5, FR-SH-6, FR-TR-3, FR-TR-4, FR-TR-8), [../02-requirements/non-functional-requirements.md](../02-requirements/non-functional-requirements.md) (NFR-3), [../07-implementation-plan/testing-strategy.md](../07-implementation-plan/testing-strategy.md), [../11-risk-and-decisions/architecture-decisions.md](../11-risk-and-decisions/architecture-decisions.md) (ADR-003, 008, 010, 011, 012, 014, 016), [sprint-03-tasks.md](sprint-03-tasks.md) (the modules this sprint builds on, and its Deferred table) and the Sprint 3 ledger `.superpowers/sdd/sprint-03-tasks/progress.md` (Rulings, `minor (deferred)` items, deploy notes). Owner decisions taken on 2026-12-22 (unchanged):
> - Q2: sellers enter their own keys. This shipped in Sprint 0.
> - Q12: keys are stored as plain text.
> - Webhooks are deferred.
> - Q3: automatic order status is off.
> - Q4: stock-in needs a manual confirm.
> - Q8: COD is sent as-is with 2 decimals and shown rounded.
>
> Rulings made for this sprint (open points closed here so work is not blocked):
> - **Ruling: bulk booking calls the Steadfast bulk endpoint (`provider.bookMany` → `POST /create_order/bulk-order/extended`, body `{"data":[…]}`) in chunks of 100. It does not fan out one `bookOne` per order.**
>   - Chunk size comes from `COURIER_BULK_CHUNK_SIZE` (default 100, clamped to 1–500; ADR-014 allows 500 per request).
>   - Why, on each point the owner asked about:
>     - **Rate limits.** 500 orders cost 5 client calls (5 tokens from the per-key bucket) instead of 500. A fan-out spends 500 tokens, which is where R4's 60-minute lock-out comes from, and that lock-out stops every booking in the store.
>     - **Per-item results.** The extended answer has one item per order (`invoice`, `status success|error`, `error[]`, `consignment_id`, `tracking_code`). `bookMany` already reads every item and matches by `invoice`, never by position.
>     - **Invoice uniqueness.** The invoice is the same one `bookOne` would send. An item refused with `THIS_INVOICE_ALREADY_EXISTS` becomes `unknown`, and reconcile adopts it by invoice (data-flow §2).
>     - **Reconcile.** A whole-chunk timeout or 5xx makes every shipment in the chunk `unknown_booking`, each with its own reconcile job. The chunk is never re-sent blindly.
>     - **Throughput.** NFR-3 (500 orders in under 2 minutes) holds even with Steadfast's latency, because the time is 5 calls, not 500.
>   - Cost if wrong: a bulk chunk is one request. If Steadfast misbehaves for one item, the chunk still settles every other item, and only that one item goes to reconcile.
> - **Ruling: there is one booking path. `bookOne`, `retry` and `processBulkChunk` share `prepareBooking`, a lock step, the settle step and the lease.**
>   - Task 2 extracts three helpers out of today's `bookOne` / `retry` / `sendAndSettle`, with no change in behaviour:
>     - `lockNew` (insert the `booking` Shipment under the unique active-order index, with the lease);
>     - `lockRetry` (flip `failed` → `booking` on the same document, with the lease);
>     - `settleResult` (booked → `finalizeBooked`; rejected → `markFailed`; unknown → `markUnknown`).
>   - The bulk worker calls these same helpers. A chunk's lease uses the bulk timeout: `leaseMs("bulk") = 2 × read + COURIER_HTTP_BULK_TIMEOUT_MS + 60 s`.
>   - Why: the owner's rule (no second booking path). The double-booking guard (the index), the exclusive reconcile lease and the settle rules then stay in one place.
> - **Ruling: a bulk order is locked when its chunk runs in the worker, not when H4 is called.**
>   - H4 only pre-checks the orders, creates the CourierBatch and enqueues the chunks.
>   - Why: a Shipment locked at H4 would sit in `booking` while its chunk waits in the queue. The sweeper would treat it as lost after 2 minutes, and reconcile could re-send it singly. The lease would also have to cover an unbounded queue wait.
>   - Cost: an order booked singly between H4 and its chunk is reported `skipped` (`SHIPMENT_EXISTS`). Nothing is booked twice.
> - **Ruling: bulk item states are `pending → sending → booked | failed | skipped | checking`.**
>   - `checking` means the shipment is `unknown_booking` and reconcile owns it.
>   - `counts` are `{booked, failed, skipped, pending, checking}`. `pending` covers both `pending` and `sending`.
>   - The batch becomes `completed` or `completed_with_errors` (`counts.failed > 0`) once `counts.pending` reaches 0. `checking` items do not hold the batch open.
>   - When a bulk shipment's reconcile settles it later, the worker moves the item from `checking` to `booked` or `failed`, updates the counts (a finished batch can turn into `completed_with_errors`) and publishes progress.
>   - Why: per-item truth with no polling of shipments. A stalled reconcile never keeps a batch "running" forever.
> - **Ruling: an account-level stop never leaves a parcel half-booked.**
>   - Before the send (store paused, booking disabled, provider suspended): `assertCanBook` throws before any lock. The chunk's items become `failed` with that code and no Shipment. Every later chunk re-checks and fails fast with no HTTP.
>   - During the send, a coded courier error (401, 403, 429 lock-out, suspension, `RATE_LIMITED_LOCAL`): Steadfast took nothing. Every locked shipment of the chunk is marked failed with the code, exactly as `sendAndSettle`'s known-error branch does.
>   - Any other throw: the request may have left. Every locked shipment becomes `markUnknown` with a reconcile job.
>   - Why: the same rules as single booking. **Retry failed** (H6) recovers once the stop clears.
> - **Ruling: an order whose latest shipment failed is accepted by H4 as a retry item (`retryOf`).**
>   - Its chunk uses `lockRetry`: the same document and the same stored invoice (ADR-003).
>   - **H6 "Retry failed"** re-queues the batch's `failed` items as a new `round`:
>     - an item that has a failed Shipment → `lockRetry`;
>     - an item that never got one → `lockNew`.
>   - H6 is allowed only on a finished batch. A batch still queued or running answers 422 `SHIPMENT_NOT_ELIGIBLE` with reason `BATCH_RUNNING`.
>   - Why: Ready to Ship shows Retry rows, and selecting them must not create a second invoice.
> - **Ruling: H4 pre-checks in a few batched queries, not with 500 `prepareBooking` calls.** It runs:
>   - `assertCanBook` (a paused or disabled store answers its error code with no batch);
>   - `Order.find({_id:{$in}})`, the active shipments and the latest failed shipment per order;
>   - then, per order, the pure `eligibilityReasons` and the mapper.
>   - Ineligible orders come back in `skipped: [{orderId, reason}]` (reason = the first code; a mapper failure is `INVALID_FIELDS`).
>   - If nothing is accepted, the answer is 422 `SHIPMENT_NOT_ELIGIBLE` with `data: {reasons: [], skipped}` and no batch is created.
>   - Why: H4 must answer quickly (202 at once, FR-SH-5). The worker re-checks each order anyway.
> - **Ruling: if the chunk enqueue fails at H4, the answer is 502 `COURIER_UNAVAILABLE` ("Could not queue the booking. Try again.") and the batch is saved as `failed`, with every item `failed`.** Why: nothing was locked or sent, so pressing Book again is safe. A 202 for a batch that will never run would leave the modal spinning.
> - **Ruling: one new error code, `REFRESH_TOO_SOON` (429, `data.retryAt` ISO).** H12 refresh and the Needs Attention "Check again" route answer it within 60 s of the last call for the same shipment.
>   - Every other answer reuses Sprint 2–3 codes. New reason codes inside `data.reasons`: `BATCH_RUNNING`, `NO_FAILED_ITEMS`, `NOT_REFRESHABLE`, `NOT_CHECKABLE`.
>   - Why: FR-TR-4 needs a distinct, retry-time answer. `RATE_LIMITED_LOCAL` means "our Steadfast bucket is full", which is a different thing.
> - **Ruling: the 60 s refresh limit is a Redis `SET key 1 PX 60000 NX` on the `cache` client.**
>   - Keys: `p:courier:refresh:<tenantId>:<shipmentId>` and `p:courier:check:<tenantId>:<shipmentId>`.
>   - On a refusal the answer carries `retryAt = now + PTTL`.
>   - It fails **open**, with the fixed line `[Courier:refresh] redis unavailable`.
>   - Why: the same rule as the Sprint 3 token bucket (Redis trouble never blocks staff). The token bucket still caps calls per key, and Steadfast caches status for 60 s anyway.
> - **Ruling: H12 refresh runs synchronously in the API process.**
>   - It reads `status_by_cid` for the consignment and `trackings_by_invoice` for the invoice.
>   - It applies the result through a new `shipmentSync.service.js` holding the first slice of Sprint 5's `applyProviderStatus`: map → no regression from a final status → conditional update → status event → `Order.courier.status` → notify.
>   - It never writes `orderStatus` (Q3).
>   - Only active, booked shipments can be refreshed (the same rule as `actions.canRefresh`). Return progress (`status_with_return_status_by_cid`) is Sprint 5.
>   - Why: staff wait for the answer (FR-TR-4), and Sprint 5's poller extends the same file instead of copying it.
> - **Ruling: H10 (`/:id/events`) still makes no Steadfast call.** Tracking history is fetched only by H12 and stored as `tracking` events. `trackingFetchedAt` comes from the new `Shipment.sync.trackingFetchedAt`. Why: opening a detail must not cost a Steadfast call or a token. The contract's "cached fetch if stale > 5 min" moves to Sprint 5's tracking job.
> - **Ruling: tracking rows are upserted by `externalId = sha1(created_at + "|" + text)` (first 24 hex), with `dedupeKey: "tracking:<externalId>"`, `type "tracking"` and `source "tracking"`.** Status changes from a refresh are `type "status"`, `source "poll"`, with the acting staff member as `actor`. Why: Steadfast sends no tracking id, and a refresh must never duplicate rows (the `{shipment, dedupeKey}` unique index).
> - **Ruling: H7 `status` filters on our shipment statuses only (comma list).** Filtering by bucket (`returning`, `returned`) is Sprint 5 (Returns tabs). The date filter is on `createdAt` (contract). Why: the tabs are statuses, and buckets need the return progress that sync fills in Sprint 5.
> - **Ruling: H8 answers `{all, byStatus: {<status>: n}, attention}`.**
>   - It honours `from`, `to` and `batch`, not `q`.
>   - It uses one `$group` on `status` plus the attention count (built with the same `attentionMatch` as H18).
>   - Why: the tab badges stay cheap, and the attention count matches the Needs Attention list exactly.
> - **Ruling: Needs Attention (H18, `courier-delivery:edit`) lists these shipments, each with one `reason`, the first that matches in this order:**
>   1. `failed` — booking failed;
>   2. `stalled` — `reconcile.lastResult "stalled"`;
>   3. `unknown` — `unknown_booking` for more than 30 minutes;
>   4. `exception` — status `exception`;
>   5. `provider-cancel-request` — `providerCancelRequest.externalId` set and `verifyStatus` not `approved` or `rejected`;
>   6. `stale` — active, not final, created more than 45 days ago.
>   - Filter `reason=<one of those>`; keyset `_id` descending.
>   - "Auth problems" is not a row: it is the `CourierAuthBanner` on the page.
>   - "Fix" links to the order page (`/orderdetails/:id`, the existing edit flow).
>   - "Check again" (`POST /shipments/:id/check`, `courier-delivery:edit`) runs `reconcile(id, {force: true})` for `booking` / `unknown_booking` shipments. That is the Sprint 3 stop-rule hook for stalled shipments.
>   - Why: FR-TR-8 plus the Sprint 3 stalled carry-over. One edit flow for shipping info, not a second modal.
> - **Ruling: shipment detail is a side-panel `Modal` (`ShipmentDetailModal`) opened by the `?shipment=<id>` search param** from the Shipments and Needs Attention lists. Back and Escape close it.
>   - `ShipmentPanel` (OrderView) gains a **View timeline** button that opens the same modal. It does not embed a second timeline.
>   - Why: one detail component, deep-linkable, and a full-screen sheet on mobile (`Modal` already handles that).
> - **Ruling: the Needs Attention sidebar badge is deferred.** Shipments' "Attention" tab shows the count instead. Why: `AppSidebar` only renders the static `new` / `pro` badges. A live count would add a query to every page of the app.
> - **Ruling: the sidebar's `ItemAction` widens to `"view" | "add" | "edit"`** so the Needs Attention entry is shown only with `courier-delivery:edit`. Why: H18 needs edit, and a link to a 403 page is worse than no link.
> - **Ruling: the legacy `/courier/steadfast-bulk-create-orders` proxy stays a sequential `bookOne` (courierV2 stores, at most 100) and is not switched to H4.** Why: its contract is a synchronous array answer, and H4 is a 202 with a batch, so switching would change the answer for any external caller. It is removed in Sprint 6 (Sprint 3 Deferred row closed here).
> - **Ruling: `courier:batch-progress` `{batchId, status, counts}` goes through the `courier-events` channel like the Sprint 3 events.** `counts` is rebuilt field by field (`booked, failed, skipped, pending, checking`). It is published once per chunk, once on finish and once per item settled later by reconcile, never once per item inside a chunk. Why: ADR-011, and 500 messages per batch would flood every staff socket.
> - **Ruling: the bulk progress modal follows the batch with `useQuery(ck.batch(id))` polling every 2 s while it is `queued` or `running`, plus the socket event as an accelerator** (F3: "socket + 2 s polling"). Why: a missed socket message must never freeze the progress bar.
> - **Ruling: the failures CSV is built in the browser** (no new dependency, ADR-008). Columns: Invoice, Order id, Code, Message. Every cell is quoted, and a cell starting with `= + - @` gets a leading `'`. Why: CSV injection guard, and the data is already in the H5 answer.
> - **Ruling: no new npm dependency** (ADR-008). BullMQ, ioredis, Joi, nock, @tanstack/react-query, react-hot-toast and Node `crypto` are already there.

## Global Constraints

- **Branch `developement`.** Never push, and never touch `main`. Commit only your own task's files. Never commit `plan/` or `courier-api-report.md`. **Never stage the storefront work in progress** that was modified before the sprint started (`frontend/src/**`, `plan/steadfast/08-sprints/sprint-06.md`, `frontend/src/proxy.ts`). Stage files by explicit path, never `git add -A` / `git add .`.
- **Precondition.**
  - Sprint 3 is committed: `git log --oneline` shows `a31aa9c fix(dashboard): order row hides Book while the order holds a live shipment` or later.
  - `git status` shows nothing beyond `plan/`, `courier-api-report.md` and the storefront files above. Otherwise stop and report.
  - Before Task 8 (the first dashboard task), run `npx vitest run` and `npx tsc -b` in `dashbaord/` and save both outputs to `.superpowers/sdd/sprint-04-tasks/baseline-dashboard.txt`.
- **Nothing changes for stores without `courierV2`.**
  - Every new `/shipments/*` route answers 404 for them (`requireCourierV2`, last in the chain).
  - The dashboard shows none of the new screens, and the legacy routes behave as in Sprint 3.
- **One booking path (Rulings).**
  - No code outside `shipment.service.js` creates a `booking` Shipment or flips `failed → booking`. Bulk calls `lockNew` / `lockRetry` / `settleResult`.
  - The unique active-order index is the lock, and `reconcile.leaseUntil` is the exclusive hold while Steadfast is being asked.
- **Multi-tenancy.**
  - Jobs carry `tenantId` (`tenantAwareQueue` stamps it), and the processor runs in `tenantJob`.
  - `CourierBatch` and `Shipment` reads go through the tenant plugin, so another store's batch or shipment id is a 404.
  - Socket events go only to the publishing tenant.
  - Redis limiter keys include the tenant id.
- **Secrets.** All Sprint 1–3 rules stay. In addition:
  - Job data is `{batchId, chunk, round}` or `{shipmentId}`: ids only, never order data, phone or keys.
  - The batch event payload is allowlisted.
  - The failures list and CSV carry Steadfast's item sentences and our codes only, never a key.
  - Every new log line is fixed text plus ids.
- **Idempotency (ADR-003).**
  - A chunk job processes only items still `pending` for its `{chunk, round}`. A re-run (a stalled BullMQ job) never re-sends an item that already has a Shipment.
  - Bulk chunk job ids are `bulk-<batchId>-<round>-<chunk>` (no `:`, Sprint 3 Ruling).
  - Enqueueing and publishing are best effort, except the H4 enqueue (Ruling).
  - The sweeper stays the backstop for lost reconcile jobs. Bulk shipments carry `reconcile.nextAt = lease` exactly as `bookOne`'s do.
- **Error codes.**
  - Reused: every Sprint 2–3 code. The only new code is `REFRESH_TOO_SOON` (429, `data.retryAt`).
  - New reason codes: `BATCH_RUNNING`, `NO_FAILED_ITEMS`, `NOT_REFRESHABLE`, `NOT_CHECKABLE`.
  - Joi errors stay 400. A missing batch or shipment is a plain 404 (`"Batch not found"`, `"Shipment not found"`).
- **Permissions (ADR-012, existing slugs):**
  - `courier-delivery:view` for H5, H7, H8, H9, H10.
  - `courier-delivery:add` for H4 and H6.
  - `courier-delivery:edit` for H12, H18 and `POST /:id/check`.
  - Dashboard checks use `usePermission` / `<ProtectedRoute module action>` for convenience only; the API enforces.
- **Env (all optional, defaults in code; added to `.env.sample` in Task 15):**
  - `COURIER_BULK_CHUNK_SIZE` (100, clamped 1–500).
  - Existing: `COURIER_HTTP_BULK_TIMEOUT_MS` (60000, now also sizes the bulk lease), `COURIER_WORKER_CONCURRENCY` (5).
- **No real Steadfast calls.** Same nock rules as Sprint 3:
  - Use `TEST_BASE_URL` and `loadFixture`.
  - Call `nock.disableNetConnect(); nock.enableNetConnect(/127\.0\.0\.1|localhost/)` in `beforeAll`, `nock.cleanAll()` in `afterEach` and `nock.enableNetConnect()` in `afterAll`.
  - Bulk replies that echo invoices are built with a nock reply function from the request body, never inlined copies of fixture bodies.
- **TDD is required in every task.** Write the failing test, run it and see it fail for the expected reason, implement, then run it green. Then run the other suites the task names.
- **Backend test commands** (from `backend/`):
  - `npx jest <file>` runs one file. `npx jest --maxWorkers=2` runs everything (the in-memory replica set starves at higher parallelism).
  - Integration tests use `useIntegrationApp()`, `api(ctx.server, {token, tenant})`, `createUserIn` / `tokenFor`, `tenantFactory`, `settings.updateSection(...)` + `settings.clearSettingsCache()` and the Sprint 2 "fixture order".
  - Worker tests use `useWorkerEnv()`, `waitForJob` / `eventually` (`tests/helpers/wait.js`) and close `courierQueue` in `afterAll`.
  - Redis assertions use `testRedis()`.
  - Known hang: `courierCron.test.js` / `platformSettingsApi.test.js` can keep a handle open after passing (Sprint 3 ledger). Do not "fix" it with `--forceExit` inside a task; Task 15 records it.
- **Dashboard test commands** (from `dashbaord/`):
  - `npx vitest run <file>`, `npm test` (whole suite) and `npx tsc -b`.
  - Mock `../../hooks/useAxiosSecure` (or `courierApi`), `usePermission`, `useAuth` and `useIsMobile` as the Sprint 3 courier tests do.
  - Render in `QueryClientProvider` with `retry: false`, and query by role and label only.
- **Dashboard UI rules.**
  - Use the existing kit: `Modal` (`ariaLabelledBy`), `Button`, `ComponentCard`, `PageBreadcrumb`, `PageMeta`, `ListEmptyState`, `MobileCardList` / `MobileCardRow`, `OptionsMenu`, `Alert`, `Tooltip`, `PILL` / `TONE_CLASSES` / `shipmentStatusMeta` / `providerStatusLabel` / `courierErrorText` from `shipmentMeta.ts`, `taka()` from `orderMeta.ts`, `useIsMobile`, `useDebounce`, `OrderDateFilter` + `dateRangeParams`, and `react-hot-toast`.
  - Follow `dashbaord/.claude/rules/ui-redesign.md` and the house-style skills:
    - **`action-buttons`** for every row action (white or soft-tone `size-10 !rounded`, 4 px radius);
    - **`date-time-columns`** for every date column (date over time, time with seconds and AM/PM);
    - **`responsive-layout-builder`** for the table → `MobileCardList` switch below 768 px and bottom sheets.
  - Accessibility, in every UI task:
    - Every input and checkbox has a visible `<label htmlFor>` or an `aria-label` (row checkboxes: `Select order <invoice>`).
    - Icon-only buttons have `aria-label`, and focus is visible.
    - Everything works from the keyboard (tabs: arrow keys with roving `tabIndex`; Enter / Space; Escape closes modals).
    - Async results (loading, progress, refreshed, errors) are announced in `aria-live="polite"`, with `role="alert"` for errors.
    - The progress bar is `role="progressbar"` with `aria-valuenow`, `aria-valuemin`, `aria-valuemax` and `aria-valuetext`.
    - Pills carry text, not colour only.
  - Run the **`unslop` skill** on each UI task's screens before committing.
- **Code style.**
  - Backend: CommonJS, 2-space indent, double quotes, `asynchandeler` + `apiResponse.sendSuccess`, `statusCodes.X`. Comments explain *why*.
  - Dashboard: TypeScript function components, the existing import style.
- **Commits.** Every commit message ends with the Co-Authored-By line given in your dispatch.

## Task 1: CourierBatch items and the `courier:batch-progress` event

**Goal:** Give a batch per-item results (FR-SH-5 "each order gets its own shipment result") and a progress event the dashboard can follow (contract §3). No booking logic yet.

**Files**
- Modify: `backend/src/models/courierBatch.model.js`
- Modify: `backend/src/service/couriers/courierEvents.js`
- Create: `backend/tests/integration/courierBatch.test.js`
- Modify: `backend/tests/integration/courierEvents.test.js`

**Public interface**
```js
// courierBatch.model.js (additive; existing fields unchanged)
const ITEM_STATUSES = ["pending", "sending", "booked", "failed", "skipped", "checking"];
const COUNT_OF = Object.freeze({ pending: "pending", sending: "pending", booked: "booked", failed: "failed", skipped: "skipped", checking: "checking" });
itemSchema = { order: ObjectId ref Order required, shipment: ObjectId ref Shipment default null,
  retryOf: ObjectId ref Shipment default null,       // set when the order's latest shipment had failed (Rulings)
  invoice: String default null, chunk: Number required, round: Number default 0,
  status: enum ITEM_STATUSES default "pending", code: String default null, message: String maxlength 500 default null } (_id: false)
items: { type: [itemSchema], validate: ≤ MAX_ORDERS }
counts gains checking: { type: Number, default: 0 }
round: { type: Number, default: 0 }
chunks: { type: Number, default: 0 }
module.exports adds: ITEM_STATUSES, COUNT_OF, MAX_ORDERS

// courierEvents.js
EVENTS.BATCH_PROGRESS = "courier:batch-progress"
PAYLOAD_FIELDS["courier:batch-progress"] = ["batchId", "status", "counts"]
batchProgressPayload(batch) → { batchId: String(batch._id), status: batch.status,
  counts: { booked, failed, skipped, pending, checking } }   // each Number(batch.counts?.x) || 0, nothing else
publishBatchProgress(batch, opts) → publish(getTenantId() ?? batch.tenantId, EVENTS.BATCH_PROGRESS, batchProgressPayload(batch), opts)  // never throws
module.exports adds: batchProgressPayload, publishBatchProgress
```
The bridge forwards any event in `EVENTS`, so `startCourierEventsBridge` needs no change beyond the allowlist.

**Test cases**
- `courierBatch.test.js` (`connectTestDb`, `runForTenant`):
  1. A batch with 2 items saves. Each item defaults to `status "pending"`, `round 0`, `shipment null`, `code null`, and `counts.checking` is 0.
  2. 501 items fail validation ("At most 500 orders per batch"). An item `status "sent"` fails the enum.
  3. Tenant isolation: a batch saved in tenant A is not found by `findById` inside tenant B.
  4. `COUNT_OF.sending === "pending"`, and every `ITEM_STATUSES` value has a `COUNT_OF` entry.
  5. A positional update `updateOne({_id, items: {$elemMatch: {order, status: "pending"}}}, {$set: {"items.$.status": "sending"}})` changes exactly that item. A second identical update matches 0 (the guard the worker relies on).
- `courierEvents.test.js` (added):
  6. `publish(A, "courier:batch-progress", {batchId, status, counts, extra})` makes `emit` receive exactly `{batchId, status, counts}`.
  7. `batchProgressPayload` of a lean batch with `counts: {booked: 2, failed: "x", secret: 1}` gives `counts: {booked: 2, failed: 0, skipped: 0, pending: 0, checking: 0}`.
  8. Tenant isolation: a batch event for A never reaches B's socket (the Sprint 3 socket end-to-end pattern).

**TDD steps:**
1. Write the tests, then `npx jest tests/integration/courierBatch.test.js tests/integration/courierEvents.test.js` (fails).
2. Implement and run again (green).
3. `npx jest tests/integration/courierSupportModels.test.js tests/integration/courierModelFields.test.js tests/integration/tenancyRegistry.test.js` (green).

**Acceptance:**
- All cases pass.
- The batch payload is allowlisted down to the counts' keys.
- Existing CourierBatch fields are unchanged.

**Commit:** `feat(courier): batch items with per-order results and a batch-progress event`

## Task 2: One booking path — extract `lockNew`, `lockRetry` and `settleResult`

**Goal:** Make the lock, lease and settle steps reusable by the bulk worker (Rulings) with **no behaviour change** for `bookOne`, `retry` and `reconcile`.

**Files**
- Modify: `backend/src/service/couriers/shipment.service.js`
- Create: `backend/tests/integration/shipmentLockSettle.test.js`

**Public interface (`shipment.service.js`, new exports)**
```js
leaseMs(kind = "single") → 2 * READ + (kind === "bulk" ? (Number(process.env.COURIER_HTTP_BULK_TIMEOUT_MS) || 60000) : WRITE) + 60000
providerCtx(ctx, shipmentId = null, { batchId = null } = {})   // onCall: createCallRecorder({ shipmentId, batchId })

// Inserts the booking Shipment for a prepared, eligible, mapped order. The unique active-order index is the lock.
lockNew(p, { overrides = {}, actor = null, source = "dashboard", batch = null, now = () => new Date(), leaseKind = "single" } = {})
  → Promise<{ shipment, lease }>
  // Shipment.create({... exactly bookOne's fields ..., source, batch, reconcile: { leaseUntil: lease, nextAt: lease } })
  // E11000 → throw await conflictingShipment(p.order._id, p.input.invoice)
  // then the booking events (requested + cod_override), source as given

// Flips a failed shipment back to booking on the same document and invoice (retry's conditional update)
lockRetry(shipment, { input, mapped, codOriginal }, { overrides = {}, actor = null, source = "dashboard", now, leaseKind = "single" } = {})
  → Promise<{ shipment: flipped, lease }>
  // same $set as retry() today; E11000 → conflictingShipment; not flipped → throw shipmentExists(id, latest?.status)
  // then the "Booking retried" note event and notify(flipped)

// Settles one provider result for a locked shipment. Never throws for a provider outcome.
settleResult(shipment, result, { actor = null, source = "dashboard", now } = {})
  → Promise<{ shipment, outcome: "booked" | "failed" | "unknown", error?: result.error }>
  // booked   → recordSuccessSafely(); finalizeBooked (a throw → markUnknown FINALIZE_FAILED, outcome "unknown")
  // rejected → markFailed(result.error), outcome "failed"
  // unknown  → markUnknown(result.error), outcome "unknown"
module.exports adds: leaseMs, lockNew, lockRetry, settleResult, releaseLease, scheduleSafely, assertCanBook
```
`bookOne` becomes `lockNew` → `sendAndSettle` → release → `scheduleSafely` on unknown. `retry` becomes `lockRetry` → `sendAndSettle` → release. `sendAndSettle` keeps its known-error branch and its throws (`validationFailed` / `unavailableAfterRefusal` for an outcome `"failed"`) and delegates the three outcomes to `settleResult`. Every existing answer, event, `dedupeKey` and audit stays byte-for-byte the same.

**Test cases** (`useIntegrationApp`; tenant `couriershop` with `courierV2:true`, keys, `baseUrl: TEST_BASE_URL`; the fixture order; nock)
1. `lockNew(await prepareBooking(id), {source: "bulk", batch: B, leaseKind: "bulk"})` creates a Shipment with `status "booking"`, `source "bulk"`, `batch B`, `active true` and `reconcile.leaseUntil === reconcile.nextAt`. With `COURIER_HTTP_BULK_TIMEOUT_MS=60000`, the lease is `now + 2×15000 + 60000 + 60000`.
2. A second `lockNew` for the same order throws 409 `SHIPMENT_EXISTS` with `data.shipmentId` of the first, and there is still one Shipment.
3. `lockRetry` on a `failed` shipment flips it to `booking`, keeps the invoice, resets `reconcile.tries` to 0 and writes one `retry:*` note event. A second `lockRetry` on the now-`booking` doc throws 409 `SHIPMENT_EXISTS`.
4. `settleResult` with a booked result gives `{outcome: "booked"}`: Order `courier.trackingId` is set and the integration state is `ok`. With a rejected result it gives `{outcome: "failed"}`, the status is `failed`, and nothing throws. With an unknown result it gives `{outcome: "unknown"}` and `unknown_booking`.
5. `settleResult` booked with `Order.updateOne` throwing once gives `{outcome: "unknown"}` with `error.code "FINALIZE_FAILED"` (the BUG-073 recovery is preserved).
6. Lease exclusivity: while a `lockNew` lease is live, `reconcile(id)` returns `{result: "skipped", leased: true}` and makes no HTTP call. After `releaseLease` it claims.
7. `providerCtx(ctx, null, {batchId: B})` records the API log row with `batch B` and `shipment null` (one nock `ping`-style call through the client's `onCall`).
8. No behaviour change: `shipmentBooking.test.js`, `shipments.test.js`, `shipmentNotify.test.js`, `shipmentReconcile.test.js`, `shipmentServiceBranches.test.js` and `courier.test.js` pass unchanged (run, do not edit).

**TDD steps:**
1. Write the test, then `npx jest tests/integration/shipmentLockSettle.test.js` (fails: not exported).
2. Refactor and run again (green).
3. `npx jest tests/integration/shipment* tests/integration/courier.test.js tests/worker/courier.worker.test.js tests/integration/courierCron.test.js` (green, unchanged).
4. `npx jest --coverage --collectCoverageFrom=src/service/couriers/shipment.service.js tests/integration/shipment*` keeps the Sprint 2 threshold.

**Acceptance:**
- All cases pass.
- Existing suites pass without edits.
- `Shipment.create(` and the `status: "failed"` → `"booking"` flip each appear once in `src/`.

**Commit:** `refactor(courier): share the booking lock, lease and settle steps so bulk reuses the single-booking path`

## Task 3: Lock the S4 bulk shape and add `getTracking` (provider contract)

**Goal:**
- Pin `bookMany`'s reading of the extended bulk answer with a contract test (sprint task "lock the S4 bulk shape"; R3).
- Add the tracking read H12 needs.

**Files**
- Modify: `backend/src/service/couriers/providers/steadfast/steadfastProvider.js`
- Create: `backend/tests/contract/steadfastProvider.contract.test.js`
- Create: `backend/tests/fixtures/steadfast/bulk_extended.duplicate.json` (`source "S4"`, `httpStatus 200`, one item `{invoice, status:"error", error:["THIS_INVOICE_ALREADY_EXISTS"], consignment_id:null}`)
- Create: `backend/tests/fixtures/steadfast/bulk_extended.success_without_id.json` (one `status:"success"` item with `consignment_id: null`)

**Changes**
```js
// bookMany: an item that says "success" but carries no consignment id is UNKNOWN (reconcile asks by invoice),
// never "rejected": Steadfast may hold the parcel. Today parseBulkItems gives ok:false + duplicate:false → rejected.
//   item.ok === false && item.errors.length === 0 && item.status === "success"  →  outcome "unknown", error.code "COURIER_UNAVAILABLE",
//   message "Steadfast accepted this parcel without a consignment id"
// (parseBulkItems also returns status: item.status so the provider can tell this case apart)

// getTracking(ctx, { invoice }) → Promise<Array<{ externalId, text, occurredAt, consignmentId }>>
//   env = client.trackingsByInvoice(invoice); !env.ok && code === "COURIER_NOT_FOUND" → []; !env.ok → throw unavailable("Steadfast tracking unavailable")
//   rows = env.data.tracking ?? []; each → { externalId: sha1(`${created_at}|${text}`).slice(0, 24), text: String(text ?? "").slice(0, 500),
//     occurredAt: new Date(created_at).toISOString() (invalid → null; such a row is dropped), consignmentId: String(consignment_id) | null }
//   crypto is Node's own; still no Mongo or axios in providers/**
```
If `steadfastResponse.parseBulkItems` must expose `status`, that file is the fifth file. Note it in the hand-off.

**Test cases** (`steadfastProvider.contract.test.js`; a real `SteadfastProvider` with the real client, nock on `TEST_BASE_URL`)
1. The request is exactly `POST /create_order/bulk-order/extended` with body `{ "data": [ …mapper payloads… ] }`, `Api-Key` / `Secret-Key` headers, and per-order `recipient_email`, `alternative_phone`, `item_description` and `total_lot` inside each item (ADR-014). Assert this with a nock body matcher.
2. `bulk_extended.mixed`: results are keyed by invoice. `SL-0001` is `booked` with `consignmentId "1424107"` and `trackingCode "15BAEB8A"`. `SL-0002` is `rejected` with `COURIER_VALIDATION_FAILED` and Steadfast's sentence as the message. The answer's order differs from the request's, and matching is by invoice.
3. `bulk_extended.duplicate`: `outcome "unknown"`, `error.code "COURIER_DUPLICATE_INVOICE"`.
4. `bulk_extended.success_without_id`: `outcome "unknown"`, never `rejected`.
5. An invoice missing from the answer is `outcome "unknown"` with `"Steadfast did not report this parcel in its answer"`.
6. An item whose `error` is a JSON-encoded string (legacy style `"[\"E1\",\"E2\"]"`) still gives two sentences joined by `"; "`.
7. Whole-chunk failure:
   - A timeout (`COURIER_HTTP_BULK_TIMEOUT_MS=100`, `.delay(500)`) makes every invoice `unknown`.
   - A 500 HTML gateway page makes every invoice `unknown`.
   - A 401 throws `COURIER_AUTH_FAILED` (account event recorded through `onAccountEvent`) and returns no results.
8. 501 valid inputs throw 422 `COURIER_VALIDATION_FAILED` with no HTTP call.
9. `getTracking` with the `trackings` fixture gives one row: `text "Consignment created by Sender(API)."`, `occurredAt "2026-09-20T07:05:31.000Z"` and a 24-hex `externalId`. The same row always gives the same id. A 404 gives `[]`. A 503 throws `COURIER_UNAVAILABLE`.
10. `steadfastFixtures.test.js` still passes with the two new fixtures (`source`, `httpStatus`, `body` keys).

**TDD steps:**
1. Write the test and fixtures, then `npx jest tests/contract/steadfastProvider.contract.test.js` (cases 4 and 9 fail).
2. Implement and run again (green).
3. `npx jest tests/unit/steadfastProvider.test.js tests/unit/steadfastResponse.test.js tests/unit/steadfastFixtures.test.js tests/unit/steadfastClient.test.js` (green).

**Acceptance:**
- All cases pass.
- No bulk item is ever `rejected` unless Steadfast sent an error sentence for it.
- `grep -rln "models/" backend/src/service/couriers/providers` is still empty.

**Commit:** `test(courier): lock the Steadfast extended bulk answer in a contract test; tracking read for refresh`

## Task 4: `processBulkChunk` and the worker's `bulk-chunk` job

**Goal:** Book one chunk through the shared lock and settle steps, record every item's result on the batch, and publish progress (data-flow §2). Reconcile outcomes of bulk shipments flow back into the batch.

**Files**
- Create: `backend/src/service/couriers/bulkBooking.service.js`
- Modify: `backend/src/queues/courier.queue.js` (`bulkChunkJobId`, `enqueueBulkChunks`)
- Modify: `backend/src/workers/courier.worker.js` (`bulk-chunk` job; reconcile → batch hook)
- Create: `backend/tests/worker/bulkChunk.test.js`

**Public interface**
```js
// courier.queue.js
bulkChunkJobId(batchId, round, chunk) → `bulk-${batchId}-${round}-${chunk}`
enqueueBulkChunks(batch, round) → Promise<void>   // THROWS on failure (H4 needs to know, Rulings); one job per distinct chunk of that round:
  // courierQueue.add("bulk-chunk", { batchId: String(batch._id), chunk, round }, { jobId: bulkChunkJobId(...) })

// bulkBooking.service.js
chunkSize() → Math.min(500, Math.max(1, Number(process.env.COURIER_BULK_CHUNK_SIZE) || 100))
recordItem(batchId, orderId, { from, to, shipment, invoice, code, message }) → Promise<boolean>
  // one updateOne guarded by items.$elemMatch {order, status: from} (from: string | string[]); $set items.$.*;
  // $inc counts[COUNT_OF[fromActual]]: -1, counts[COUNT_OF[to]]: +1 only when the buckets differ. false when the guard matched nothing.
finishIfDone(batchId, { now }) → Promise<batch|null>
  // findOneAndUpdate({_id, status: {$in: ["queued","running"]}, "counts.pending": 0},
  //   [{ $set: { status: { $cond: [{ $gt: ["$counts.failed", 0] }, "completed_with_errors", "completed"] }, finishedAt: now } }], {new: true})
processBulkChunk(batchId, { chunk, round = 0 }, { now = () => new Date() } = {}) → Promise<{ result, booked, failed, skipped, checking }>
recordReconciled(shipment) → Promise<void>   // best effort, never throws
module.exports = { chunkSize, recordItem, finishIfDone, processBulkChunk, recordReconciled };
```

**`processBulkChunk` steps** (all helpers from `shipment.service.js`; nothing re-implemented)
1. Load the batch. If it is missing or `cancelled` → `{result: "skipped"}`. Then `$set status "running", startedAt` when `status "queued"`.
2. `items` = the batch items with this `chunk` and `round` and `status "pending"`. None → finish and return `{result: "done"}` (a re-run).
3. `loadContext()` and `assertCanBook(ctx)`. A coded `customError` → every item: `recordItem(pending → failed, code, message)`. Then finish, publish, and return `{result: "blocked", code}`. No Shipment, no HTTP.
4. For each item, in order:
   - **retry item** (`retryOf` set): `s = Shipment.findById(retryOf)`.
     - `s` missing or not `failed` → `skipped` with the code `SHIPMENT_EXISTS`.
     - Otherwise `p = prepareBooking(order, {}, {attempt: s.attempt, ignoreFailed: true})`, the stored invoice wins (as `retry()`), and `lockRetry(s, …, {source: "bulk", leaseKind: "bulk", actor})`.
   - **new item**: `p = prepareBooking(order)`.
     - Not eligible → `skipped` with the first reason code.
     - `!p.mapped.ok` → `failed` with `COURIER_VALIDATION_FAILED` and the first field message.
     - Otherwise `lockNew(p, {source: "bulk", batch: batchId, leaseKind: "bulk", actor})`.
   - `Order not found` (404) → `skipped` `NOT_FOUND`. A 409 from the lock → `skipped` `SHIPMENT_EXISTS`.
   - When locked: `recordItem(pending → sending, shipment, invoice)`.
   - `actor` is `{id: batch.createdBy, name: null}`. `$set shipment.batch` on lock (retry items too).
5. When nothing is locked → finish, publish, return.
6. `results = await provider.bookMany(providerCtx(ctx, null, {batchId}), locked.map((l) => l.input))`:
   - A coded `customError`, not in `INTERNAL_ERROR_CODES` → `markFailed` for every locked shipment (`code`, `message`). Items → `failed`.
   - Any other throw → `markUnknown` for every locked shipment (`COURIER_UNAVAILABLE`, "Booking result unknown") and `scheduleSafely`. Items → `checking`.
7. Otherwise, per locked shipment: `r = results[invoice]`, falling back to the "not reported" unknown result. Then `settleResult(shipment, r, {source: "bulk", actor, now})`:
   - booked → item `booked`;
   - failed → item `failed` (`publicErrorCode(code)`, Steadfast's sentence);
   - unknown → `scheduleSafely` and item `checking` (a duplicate invoice lands here, so reconcile adopts).
8. `finally`: `releaseLease` for every locked shipment.
9. `finishIfDone`, then `publishBatchProgress(latest batch)`.

**Worker**
```js
// processCourierJob: "reconcile" → processReconcileJob; "bulk-chunk" → processBulkChunkJob; else reject "Unknown courier job <name>"
processBulkChunkJob(job, { process = bulkBooking.processBulkChunk } = {}) → process(job.data.batchId, { chunk: job.data.chunk, round: job.data.round })
// processReconcileJob: after a TERMINAL result, when shipment?.batch → await bulkBooking.recordReconciled(shipment)
// recordReconciled(s): to = s.status === "failed" ? "failed" : SETTLEABLE.includes(s.status) ? null : "booked"; null (stalled) → return;
//   recordItem(s.batch, s.order, { from: ["checking", "sending"], to, code: s.error ? publicErrorCode(s.error.code) : null, message: s.error?.message ?? null });
//   on true: re-evaluate a finished batch's status (completed ↔ completed_with_errors by counts.failed) and publishBatchProgress. Any throw → console.warn("[Courier:bulk] batch update failed batch=<id>")
```

**Test cases** (`useWorkerEnv()`; `couriershop` with `courierV2:true`, keys and `baseUrl: TEST_BASE_URL`; a helper `makeOrders(n)` inserting Confirmed fixture orders with invoices `SL-B0001…`; a helper `makeBatch(orderIds, {chunkSize})` that writes a CourierBatch exactly as H4 will, with items, chunks and counts; nock bulk reply functions built from the request body)
1. Happy chunk of 3: one bulk call. Each order has a `booked` Shipment with `source "bulk"`, `batch` set, and Order `courier.trackingId` set. Items are `booked` with invoice and shipment, `counts {booked:3, pending:0}`, batch `completed`, and one `courier:batch-progress` publish (spy) with those counts.
2. Mixed (reply built from the `bulk_extended.mixed` item shapes): one item `success`, one `error` with the sentence, one duplicate, and one left out of the answer.
   - Counts: `booked 1, failed 1, checking 2`.
   - The failed item carries Steadfast's sentence and code `COURIER_VALIDATION_FAILED`.
   - Two delayed `reconcile` jobs are queued, and the batch is `completed_with_errors`.
3. Chunk timeout (`COURIER_HTTP_BULK_TIMEOUT_MS=100`, `.delay(500)`): every shipment is `unknown_booking` with a reconcile job, items are `checking`, there is no second bulk call, and the batch is `completed` (`failed 0`).
4. Account stop before the send (`CourierIntegrationState authStatus "failed"`): no HTTP, no Shipment, every item `failed` with `COURIER_AUTH_FAILED`, and `{result: "blocked"}`.
5. Account stop during the send (bulk answers 401): every locked shipment is `failed` with `COURIER_AUTH_FAILED` (not unknown), and there are no reconcile jobs.
6. Skips at chunk time:
   - An order booked singly after the batch was made → `skipped` `SHIPMENT_EXISTS` (or `ALREADY_SHIPPED`).
   - An order moved to `Pending` → `skipped` `ORDER_STATUS`.
   - A phone made invalid → `failed` `COURIER_VALIDATION_FAILED`.
   - None of them reaches the bulk body (nock matcher).
7. Retry item: an order whose shipment failed (`retryOf`) is sent with the **same invoice**, and the same Shipment document becomes `booked` (one Shipment for the order).
8. **Concurrency with single booking:** `Promise.all([bookOne(orderX), processBulkChunk(batch with orderX)])` with nock delays gives exactly one Shipment for X and one Steadfast parcel for X (count the bulk-body and create_order invoices). The loser is `skipped` or answers 409.
9. **Lease:** during an in-flight chunk (nock `.delay(300)`), `reconcile(shipmentId)` returns `skipped, leased: true` and makes no `status_by_invoice` call.
10. Re-run safety: calling `processBulkChunk` twice for the same chunk sends one bulk request. The second call returns `{result: "done"}` with no HTTP.
11. Reconcile feeds the batch: a `checking` item whose reconcile job adopts it (nock `status_by_invoice` + `trackings`) becomes `booked`, counts move `checking → booked`, and a progress event is published. A reconcile that exhausts and fails turns a `completed` batch into `completed_with_errors`.
12. Tenant isolation: a `bulk-chunk` job carrying tenant B's id and A's `batchId` returns `{result: "skipped"}` and A's batch is untouched.
13. `bulkChunkJobId` contains no `:`. `enqueueBulkChunks` for a batch of 250 with `chunkSize 100` adds 3 jobs (`…-0-0`, `…-0-1`, `…-0-2`), each with data `{batchId, chunk, round, tenantId}` only.
14. `processCourierJob({name: "bogus"})` still rejects with `"Unknown courier job bogus"`.

**TDD steps:**
1. Write the test, then `npx jest tests/worker/bulkChunk.test.js` (fails: module not found).
2. Implement and run again (green).
3. `npx jest tests/worker/courier.worker.test.js tests/integration/shipmentLockSettle.test.js tests/integration/shipmentReconcile.test.js tests/integration/courierCron.test.js tests/contract/steadfastProvider.contract.test.js` (green).

**Acceptance:**
- All cases pass.
- Bulk books only through `lockNew` / `lockRetry` / `settleResult`.
- A chunk is never re-sent.
- Every item ends with a recorded result.

**Commit:** `feat(courier): bulk chunks book through the shared lock and settle steps and record each order's result`

## Task 5: H4 start bulk, H5 batch progress, H6 retry failed, and the 500-order run

**Goal:** FR-SH-5 / FR-SH-6 on the API: start a batch of up to 500 orders (202 at once), read its progress with the per-item failures, and re-queue only the failed items. NFR-3 is proven against the stub.

**Files**
- Modify: `backend/src/service/couriers/bulkBooking.service.js` (`startBulk`, `retryFailed`, `getBatch`)
- Modify: `backend/src/validation/shipment.validation.js` (`bulkSchema`, `batchIdParamSchema`)
- Modify: `backend/src/routes/api/shipment.api.js`
- Modify: `backend/src/controller/shipment.controller.js` (`startBulk`, `getBatch`, `retryFailed`, `toBatchDto`)
- Create: `backend/tests/integration/shipmentBulk.test.js`

**Routes** (chain as today: `authGuard, authorize, validate, requireCourierV2, controller`; static paths before `/:id`)
```js
POST /shipments/bulk                              authorize("courier-delivery","add")  validate(bulkSchema)                      → 202
GET  /shipments/batches/:batchId                  authorize("courier-delivery","view") validate(batchIdParamSchema,"params")    → 200
POST /shipments/batches/:batchId/retry-failed     authorize("courier-delivery","add")  validate(batchIdParamSchema,"params")    → 202
// validation
const bulkSchema = joi.object({ orderIds: joi.array().items(objectId).min(1).max(500).unique().required() });
const batchIdParamSchema = joi.object({ batchId: objectId.required() });
```

**Service**
```js
startBulk(orderIds, { actor, now }) → { batch, skipped: [{ orderId, reason }] }
  // loadContext + assertCanBook (paused/disabled → its coded error, no batch)
  // batched pre-check (Rulings): orders by $in; active Shipments by order $in; latest failed per order ($sort createdAt -1, $group first)
  // per order (request order kept): missing → NOT_FOUND; eligibilityReasons(order, {bookable, activeShipment, failedShipment: null});
  //   reasons → skipped reasons[0].code; else mapper on buildBookingInput(order, ctx.options, {}, {attempt}) → !ok → INVALID_FIELDS;
  //   else accepted { order, retryOf: failed?._id ?? null }
  // accepted empty → throw withData(new customError("None of these orders can be booked.", 422, "SHIPMENT_NOT_ELIGIBLE"), { reasons: [], skipped })
  // CourierBatch.create({ provider, status "queued", total: n, counts: { pending: n }, orderIds: accepted ids, chunkSize, chunks: ceil(n / size),
  //   items: accepted.map((a, i) => ({ order, retryOf, chunk: Math.floor(i / size), round: 0 })), createdBy: actor.id, round: 0 })
  // try enqueueBulkChunks(batch, 0) catch → batch status "failed", items failed COURIER_UNAVAILABLE, counts moved;
  //   throw new customError("Could not queue the booking. Try again.", 502, "COURIER_UNAVAILABLE")
retryFailed(batchId, { actor, now }) → { batch, accepted }
  // batch not found → 404 "Batch not found"; status queued|running → 422 notEligible([{ code: "BATCH_RUNNING", message: "This batch is still running." }]);
  // no failed items → 422 notEligible([{ code: "NO_FAILED_ITEMS", message: "Nothing failed in this batch." }])
  // round = batch.round + 1; one conditional findOneAndUpdate guarded by { status: batch.status, round: batch.round } (double click → the second gets 422 BATCH_RUNNING):
  //   failed items → status "pending", round, chunk (re-numbered from 0), retryOf = item.shipment ?? null, code/message null;
  //   counts.failed -= k, counts.pending += k; status "queued"; finishedAt null
  // enqueueBulkChunks(batch, round) (failure → same 502 handling as startBulk)
getBatch(batchId) → lean batch or 404
```

**Controller (`toBatchDto`, H5)**
```js
{ id, status, total, round, counts: { booked, failed, skipped, pending, checking },
  failed:   items.filter(failed).map(i => ({ orderId, invoice, shipmentId, code: publicErrorCode(i.code), message })),
  skipped:  items.filter(skipped).map(i => ({ orderId, code })),
  checking: items.filter(checking).map(i => ({ orderId, invoice, shipmentId })),
  startedAt, finishedAt, createdAt }               // ISO strings; nothing else of the batch leaves the server
// H4 / H6 answer 202: { batchId, total: requested (H4) | k (H6), accepted, skipped, round }
// audit: one logAudit CREATE entityType "courier-batch" (H4) / UPDATE (H6) with { total, accepted, round } only
```

**Test cases** (`useIntegrationApp` + `startCourierWorker()` where noted; `couriershop` with `courierV2:true`; `makeOrders`; nock reply functions)
1. H4 with 3 eligible orders → 202 `{batchId, total: 3, accepted: 3, skipped: []}`. One `bulk-chunk` job exists (job data ids only). The batch is `queued` with 3 `pending` items. No Steadfast call before the worker runs.
2. Skips: a Pending order (`ORDER_STATUS`), an already-booked order (`ALREADY_SHIPPED`), a phone `"12345"` (`INVALID_FIELDS`), an unknown id (`NOT_FOUND`) and one eligible order → `total 5, accepted 1`, with the four `skipped` in request order.
3. Nothing acceptable → 422 `SHIPMENT_NOT_ELIGIBLE` with `data.skipped`, and no CourierBatch.
4. A failed-last order is accepted as a retry item (`retryOf` = the failed shipment's id). After the worker runs, the same Shipment is `booked` with its original invoice.
5. Joi: `{}`, `{orderIds: []}`, 501 ids, duplicate ids and `"x"` each give 400.
6. Store paused (`authStatus "failed"`) → 502/503 with that store's code, as `bookOne` answers, and no batch.
7. Enqueue failure (`jest.spyOn(courierQueue, "add")` rejecting) → 502 `COURIER_UNAVAILABLE`. The batch is `failed` with every item `failed`, and no Shipment exists.
8. H5:
   - After the worker finishes a mixed chunk, H5 shows `counts`, the `failed` list (invoice, public code, Steadfast's sentence), `skipped` and `checking`, plus `startedAt` / `finishedAt`.
   - `FINALIZE_FAILED` / `COURIER_DUPLICATE_INVOICE` never appear (`publicErrorCode`).
   - Another store's batch id → 404. Unknown id → 404. `"x"` → 400.
9. H6:
   - After a batch with 2 failed items (fixed phones in between), H6 → 202 `{accepted: 2, round: 1}`.
   - Jobs `bulk-<id>-1-0` exist. After the worker: `booked` with the same invoices (retry items), `counts.failed 0`, status `completed`.
   - A second H6 → 422 `NO_FAILED_ITEMS`.
   - H6 on a running batch → 422 `BATCH_RUNNING`.
   - Two parallel H6 → one 202 and one 422.
10. **Double submit:** two parallel H4 for the same 3 orders → two 202s. After the worker: exactly 3 Shipments, each order sent to Steadfast once, and the second batch's items `skipped` (`SHIPMENT_EXISTS` / `ALREADY_SHIPPED`).
11. **250-order mixed run** (worker on, `COURIER_BULK_CHUNK_SIZE=100`):
    - Chunk 0 answers mixed (95 success, 3 error sentences, 1 duplicate, 1 omitted).
    - Chunk 1 times out (`COURIER_HTTP_BULK_TIMEOUT_MS=200`, `.delay(1000)` on the 2nd interceptor).
    - Chunk 2 (50) succeeds.
    - Final counts: `booked 145, failed 3, checking 102`, status `completed_with_errors`, 3 bulk calls, 102 delayed reconcile jobs and no `create_order` call.
12. **NFR-3, 500 orders:** H4 with 500 eligible orders, nock answering every chunk with success items echoing the invoices. The batch reaches `completed` in under 120 000 ms wall time. There are 5 bulk calls, 500 `booked` Shipments and 500 orders with `courier.trackingId`, and each order's Shipment count is 1. Use `jest.setTimeout(180000)` for this case only, and record the measured time in the hand-off.
13. Socket: a full run publishes `courier:batch-progress` at least once per chunk, and the last publish has `status "completed"` and the final counts. Spy on `courierEvents.publish`, never more than chunks + 2 calls for case 1.
14. Permission and flag:
    - A `courier-delivery:["view"]` user gets 403 on H4 / H6 and 200 on H5.
    - No `courier-delivery` → 403.
    - Flag off → 404 on all three.
15. Tenant isolation: `othershop` posting couriershop's order ids gets every id `skipped NOT_FOUND` → 422, and no batch in either store.

**TDD steps:**
1. Write the test, then `npx jest tests/integration/shipmentBulk.test.js` (fails).
2. Implement and run again (green).
3. `npx jest tests/worker/bulkChunk.test.js tests/integration/shipments.test.js tests/contract/routeMatrix.test.js tests/integration/rbac.test.js` (green; the route matrix gains the three routes).

**Acceptance:**
- All cases pass.
- H4 answers before any Steadfast call.
- 500 orders complete in under 2 min against the stub.
- Retry failed re-queues only failed items, with their original invoices.

**Commit:** `feat(courier): bulk booking API — start a batch, follow its progress, retry only the failed orders`

## Task 6: H12 refresh — status and tracking now, limited to once per 60 s

**Goal:** FR-TR-4 and FR-TR-3's tracking source. Staff pull a shipment's Steadfast status and tracking history on demand, at most once a minute per shipment, and the timeline stores the rows without duplicates.

**Files**
- Create: `backend/src/service/couriers/shipmentSync.service.js`
- Modify: `backend/src/models/shipment.model.js` (`sync.trackingFetchedAt: { type: Date, default: null }`)
- Modify: `backend/src/routes/api/shipment.api.js` (`POST /:id/refresh`)
- Modify: `backend/src/controller/shipment.controller.js` (`refresh`; `listEvents` returns `trackingFetchedAt`)
- Create: `backend/tests/integration/shipmentRefresh.test.js`

**Public interface (`shipmentSync.service.js`)**
```js
const REFRESH_WINDOW_MS = 60000;
const REFRESHABLE = (s) => Boolean(s.active && s.consignmentId && !["booking", "unknown_booking", "failed"].includes(s.status));
refreshKey(tenantId, shipmentId) → `p:courier:refresh:${tenantId}:${shipmentId}`
checkKey(tenantId, shipmentId)   → `p:courier:check:${tenantId}:${shipmentId}`
takeSlot(key, { redis = cache, now = () => Date.now() } = {}) → Promise<{ ok: true } | { ok: false, retryAt: Date }>
  // (await redis.set(key, "1", "PX", REFRESH_WINDOW_MS, "NX")) === "OK" → ok; else pttl → retryAt = now + max(pttl, 0)
  // a redis throw → console.warn("[Courier:refresh] redis unavailable"), { ok: true } (fail open, Rulings)
tooSoon(retryAt) → withData(new customError("Refreshed less than a minute ago. Try again shortly.", 429, "REFRESH_TOO_SOON"), { retryAt: retryAt.toISOString() })
applyProviderStatus(shipment, { providerStatus, source = "poll", actor = null, now = () => new Date() }) → Promise<{ shipment, changed }>
  // mapped = provider.mapStatus(providerStatus); current final && !mapped.final → no status change (no regression, backend-design §3.1)
  // same status and providerStatus → only sync timestamps
  // else findOneAndUpdate({ _id, providerStatus: shipment.providerStatus }, { $set: { status, active: isActiveStatus(status), providerStatus } })
  //   (null → someone else changed it: re-read, changed false); ShipmentEvent { type: "status", status, providerStatus, source, actor,
  //   text: `Steadfast status: ${providerStatus}`, dedupeKey: `status:${providerStatus}:${at.toISOString()}` };
  //   Order.updateOne({ _id: order }, { $set: { "courier.status": status, "courier.updatedAt": at } }); notify
  // never writes orderStatus (Q3); awaiting_approval is stored as is (ADR-016)
refreshShipment(id, { actor, now }) → Promise<{ shipment, changed, eventsAdded }>
  // Shipment.findById (404); !REFRESHABLE → throw notEligible([{ code: "NOT_REFRESHABLE", message: "Only a booked parcel can be refreshed." }])
  // slot = takeSlot(refreshKey(getTenantId(), id)); !ok → throw tooSoon(slot.retryAt)
  // { ctx, provider } = loadContext(); integrationState.assertCanCall("steadfast")
  // status = provider.getStatus(providerCtx(ctx, id), { consignmentId }); tracking = provider.getTracking(providerCtx(ctx, id), { invoice })
  // applyProviderStatus(..., { source: "poll", actor }); insert tracking rows (type "tracking", source "tracking", externalId,
  //   dedupeKey "tracking:<externalId>", occurredAt) with insertMany({ ordered: false }), E11000 ignored, eventsAdded = inserted count
  // $set sync.lastPolledAt = now, sync.trackingFetchedAt = now, sync.nextPollAt = max(existing, now + 60 s)
module.exports = { REFRESH_WINDOW_MS, refreshKey, checkKey, takeSlot, tooSoon, applyProviderStatus, refreshShipment };
```
**Route:** `POST /shipments/:id/refresh` uses `authGuard, authorize("courier-delivery","edit"), validate(idParamSchema,"params"), requireCourierV2, shipmentController.refresh`. It answers 200 `{ shipment: <DTO>, eventsAdded, trackingFetchedAt }`, message `"Shipment refreshed"`.

**Test cases** (`useIntegrationApp`; a booked shipment from a 201 booking; `testRedis()` `flushdb` in `beforeEach`; nock `status_by_cid/1424107` + `trackings_by_invoice/<invoice>`)
1. Refresh with `delivery_status "pending"`:
   - 200; the shipment is `in_transit` with `providerStatus "pending"`.
   - One `status` event (`source "poll"`, actor = the user).
   - Order `courier.status "in_transit"`, `orderStatus` unchanged.
   - One `tracking` event, `eventsAdded 1`, and `trackingFetchedAt` set.
   - One `courier:shipment-updated` publish.
2. A second refresh within 60 s → 429 `REFRESH_TOO_SOON` with `data.retryAt` about 60 s ahead, and no HTTP. After deleting the Redis key, a refresh with the same tracking answer adds **no** duplicate tracking row (`eventsAdded 0`).
3. Redis down (a redis whose `set` rejects, injected) → the refresh proceeds (fail open) with one fixed warning.
4. No regression: a `delivered` shipment answered `pending` keeps `delivered` (no status event), and the tracking rows are still stored.
5. `delivered_approval_pending` → `awaiting_approval`, and `orderStatus` unchanged (ADR-016, Q3).
6. Not refreshable (`booking`, `unknown_booking`, `failed`, no consignment id) → 422 `SHIPMENT_NOT_ELIGIBLE` with reason `NOT_REFRESHABLE`, and no HTTP.
7. Steadfast 503 on status → 502 `COURIER_UNAVAILABLE`, and the shipment is unchanged. Store paused → its coded error with no HTTP.
8. H10 `GET /shipments/:id/events` after a refresh returns the `tracking` row with `source "tracking"` and `trackingFetchedAt` equal to the stored value, oldest first. Still no HTTP on H10 (nock has no interceptor for it).
9. Permission and isolation:
   - A `courier-delivery:["view","add"]` user gets 403 (edit needed); an edit user gets 200.
   - Another store's shipment id → 404.
   - Flag off → 404.
   - Two stores refreshing the same shipment id format use different Redis keys (`refreshKey` contains the tenant id).
10. Concurrency: two parallel refreshes → one 200 and one 429, and Steadfast is called once.

**TDD steps:**
1. Write the test, then `npx jest tests/integration/shipmentRefresh.test.js` (fails).
2. Implement and run again (green).
3. `npx jest tests/integration/shipments.test.js tests/integration/shipmentModels.test.js tests/contract/steadfastProvider.contract.test.js tests/contract/routeMatrix.test.js` (green).

**Acceptance:**
- All cases pass.
- At most one Steadfast status read per shipment per minute.
- No duplicate tracking rows, no status regression and no `orderStatus` write.

**Commit:** `feat(courier): refresh a shipment's Steadfast status and tracking, once a minute at most`

## Task 7: H7 shipments list, H8 tab counts, H18 Needs Attention and "Check again"

**Goal:** The Shipments page and the Needs Attention queue get their data (FR-TR-8, contract H7/H8/H18). A stalled or stuck booking can be re-checked on demand (the Sprint 3 stop-rule hook).

**Files**
- Create: `backend/src/service/couriers/shipmentQuery.service.js`
- Modify: `backend/src/validation/shipment.validation.js` (`listQuerySchema`, `countsQuerySchema`, `attentionQuerySchema`)
- Modify: `backend/src/routes/api/shipment.api.js`
- Modify: `backend/src/controller/shipment.controller.js` (`list`, `counts`, `attention`, `check`)
- Create: `backend/tests/integration/shipmentList.test.js`

**Routes** (static before `/:id`)
```js
GET  /shipments            authorize("courier-delivery","view")  validate(listQuerySchema,"query")
GET  /shipments/counts     authorize("courier-delivery","view")  validate(countsQuerySchema,"query")
GET  /shipments/attention  authorize("courier-delivery","edit")  validate(attentionQuerySchema,"query")
POST /shipments/:id/check  authorize("courier-delivery","edit")  validate(idParamSchema,"params")
// validation
const statusList = joi.string().max(200).custom((v, h) => { const parts = v.split(",").map((s) => s.trim()).filter(Boolean);
  return parts.length && parts.every((s) => SHIPMENT_STATUSES.includes(s)) ? parts : h.error("any.invalid"); });
const listQuerySchema = joi.object({ status: statusList, q: joi.string().trim().max(100).allow(""), from: joi.date().iso(), to: joi.date().iso(),
  batch: objectId, cursor: objectId, limit: joi.number().integer().min(1).max(100).default(25) });
const countsQuerySchema = joi.object({ from: joi.date().iso(), to: joi.date().iso(), batch: objectId });
const ATTENTION_REASONS = ["failed", "stalled", "unknown", "exception", "provider-cancel-request", "stale"];
const attentionQuerySchema = joi.object({ reason: joi.string().valid(...ATTENTION_REASONS), cursor: objectId,
  limit: joi.number().integer().min(1).max(100).default(25) });
```

**Service (`shipmentQuery.service.js`)**
```js
const UNKNOWN_AFTER_MS = 30 * 60000;
const STALE_AFTER_MS = 45 * 24 * 3600000;
const FINAL = ["delivered", "partially_delivered", "cancelled"];
textMatch(q) → { $or: [ { invoice: rx }, { trackingCode: rx }, ...(/^\d+$/.test(q) ? [{ consignmentId: q }] : []),
  { "recipient.name": rx }, ...(digits.length >= 3 ? [{ "recipient.phone": digitsRx }] : []) ] }   // rx/digitsRx via escapeRegex from utils/searchWords.util.js
listShipments({ status, q, from, to, batch, cursor, limit }) → { items, nextCursor }      // $match + _id < cursor; sort _id -1; limit + 1; populate createdBy name
countShipments({ from, to, batch, now }) → { all, byStatus: { <each SHIPMENT_STATUS>: n (0 filled) }, attention }
attentionMatch(now) → { $or: [ { status: "failed" }, { "reconcile.lastResult": "stalled", status: { $in: SETTLEABLE } },
  { status: "unknown_booking", createdAt: { $lt: now - UNKNOWN_AFTER_MS } }, { status: "exception" },
  { "providerCancelRequest.externalId": { $type: "string" }, "providerCancelRequest.verifyStatus": { $nin: ["approved", "rejected"] } },
  { active: true, status: { $nin: FINAL }, createdAt: { $lt: now - STALE_AFTER_MS } } ] }
REASON_MATCH = { failed, stalled, unknown, exception, "provider-cancel-request", stale } → the single $or arm
attentionReasonOf(s, now) → the first matching reason in ATTENTION_REASONS order (pure)
listAttention({ reason, cursor, limit, now }) → { items: [{ shipment, reason, since: error?.at ?? createdAt, tries: reconcile.tries }], nextCursor }
module.exports = { listShipments, countShipments, listAttention, attentionMatch, attentionReasonOf, ATTENTION_REASONS };
```
**Controller:**
- `list` → `{ items: Shipment DTO[], nextCursor }`.
- `counts` → as the service.
- `attention` → `{ items: [{ ...DTO, reason, since (ISO), tries }], nextCursor }`.
- `check`:
  - `s = getShipment(id)`. If it is not `booking` / `unknown_booking` → 422 `notEligible([{code: "NOT_CHECKABLE", message: "Only a booking still waiting on Steadfast can be checked."}])`.
  - `takeSlot(checkKey(tenant, id))`. A refusal → 429 `REFRESH_TOO_SOON`.
  - `{result, shipment, leased} = await reconcile(id, {force: true})`. `leased` → 202 "Already being checked". Otherwise 200 `{ result, shipment: DTO }`.
  - It never enqueues a job (the worker owns follow-ups).

**Test cases** (`useIntegrationApp`; shipments written directly with `Shipment.create` in A for every status, distinct invoices, tracking codes, consignment ids, phones, names, `createdAt`, one batch id on two of them; B with one shipment)
1. H7 default: newest first, `limit` 25, DTO shape (the Sprint 2 keys). `limit=2` pages with `nextCursor` and has no overlap or gap over 5 rows.
2. `status=booked,in_transit` keeps only those. `status=bogus` → 400. `status=` (empty) → 400.
3. `q` matches:
   - by invoice (`SL-1A2B`, case-insensitive);
   - by tracking code (`15baeb8a`);
   - by consignment id `1424107` (exact; `14241` does not match by consignment);
   - by name (`rahim`);
   - by phone `01712` and `+880 1712`.
   - `q=.*` matches nothing.
4. `from` / `to` on `createdAt` and `batch=<id>` keep the right rows. `cursor=x` → 400. `limit=101` → 400.
5. H8: `byStatus` has every status key (zeros filled) and `all` equals their sum. `attention` equals H18's total over all reasons. `from` / `to` / `batch` narrow both.
6. H18 reasons:
   - a `failed` shipment → `failed`;
   - a stalled `unknown_booking` → `stalled` (even when only 5 minutes old);
   - an `unknown_booking` 31 minutes old → `unknown`, one 10 minutes old → absent;
   - `exception` → `exception`;
   - a `providerCancelRequest {externalId: "c1", verifyStatus: "pending"}` → `provider-cancel-request`, and `verifyStatus "approved"` → absent;
   - a `booked` shipment 46 days old → `stale`, a `delivered` one 46 days old → absent.
   - `reason=unknown` keeps only that group. Each row carries `since` and `tries`.
7. "Check again":
   - A stalled shipment with nock `status_by_invoice` + `trackings` (consignment present) → 200 `{result: "adopted"}`, status `booked`.
   - A second call within 60 s → 429 `REFRESH_TOO_SOON`.
   - A `booked` shipment → 422 `NOT_CHECKABLE`.
   - While a lease is held (a booking in flight) → 202 "Already being checked" with no HTTP.
   - No reconcile job is added (`courierQueue.getDelayed()` unchanged).
8. Permission:
   - A `courier-delivery:["view"]` user gets 200 on H7 / H8 and 403 on H18 and check.
   - An edit user gets 200 on H18.
   - Flag off → 404 on all four.
9. Tenant isolation: B's shipment never appears in A's H7 / H8 / H18, and A cannot check B's id (404).
10. Route order: `GET /shipments/counts`, `/attention`, `/ready` and `/batches/:id` are not captured by `/:id` (each returns its own shape, not "Shipment not found").

**TDD steps:**
1. Write the test, then `npx jest tests/integration/shipmentList.test.js` (fails).
2. Implement and run again (green).
3. `npx jest tests/integration/shipments.test.js tests/integration/shipmentReady.test.js tests/integration/shipmentBulk.test.js tests/contract/routeMatrix.test.js` (green).

**Acceptance:**
- All cases pass.
- No regex is built from raw input.
- H7 / H8 / H18 make no Steadfast call.
- The attention count in H8 equals the H18 list.

**Commit:** `feat(courier): shipments list, tab counts, needs-attention queue and a check-again for stuck bookings`

## Task 8: Dashboard courier client — bulk, batches, list, counts, attention, events, refresh, check, batch socket

**Goal:** One typed client and set of cache keys for every Sprint 4 screen. The socket keeps the new caches fresh, including `courier:batch-progress`. This task also closes the Sprint 3 client carry-overs.

**Files**
- Modify: `dashbaord/src/components/courier/api.ts`
- Modify: `dashbaord/src/components/courier/queryKeys.ts`
- Modify: `dashbaord/src/components/courier/types.ts`
- Modify: `dashbaord/src/components/courier/hooks/useCourierSocket.tsx`
- Modify: `dashbaord/src/components/courier/courierClient.test.tsx`

**Public interface**
```ts
// types.ts (additions; carry-overs: ReadyOrder.paymentStatus: string | null; BookOverrides gains address?: string; phone?: string)
export type BatchStatus = "queued" | "running" | "completed" | "completed_with_errors" | "failed" | "cancelled";
export type BatchCounts = { booked: number; failed: number; skipped: number; pending: number; checking: number };
export type BulkStart = { batchId: string; total: number; accepted: number; skipped: { orderId: string; reason: string }[]; round: number };
export type BatchFailure = { orderId: string; invoice: string | null; shipmentId: string | null; code: string | null; message: string | null };
export type BatchView = { id: string; status: BatchStatus; total: number; round: number; counts: BatchCounts; failed: BatchFailure[];
  skipped: { orderId: string; code: string | null }[]; checking: { orderId: string; invoice: string | null; shipmentId: string | null }[];
  startedAt: string | null; finishedAt: string | null; createdAt: string };
export type ShipmentQuery = { status?: string; q?: string; from?: string; to?: string; batch?: string; cursor?: string; limit?: number };
export type ShipmentCounts = { all: number; byStatus: Record<ShipmentStatus, number>; attention: number };
export type AttentionReason = "failed" | "stalled" | "unknown" | "exception" | "provider-cancel-request" | "stale";
export type AttentionItem = Shipment & { reason: AttentionReason; since: string; tries: number };
export type AttentionQuery = { reason?: AttentionReason; cursor?: string; limit?: number };
export type ShipmentEvent = { id: string; type: string; source: "dashboard" | "bulk" | "webhook" | "poll" | "tracking" | "system" | "staff";
  status: string | null; providerStatus: string | null; text: string | null; occurredAt: string; actor: { id: string | null; name: string | null } | null };
export type EventsView = { items: ShipmentEvent[]; trackingFetchedAt: string | null };
export type RefreshResult = { shipment: Shipment; eventsAdded: number; trackingFetchedAt: string | null };
export type CheckResult = { result: string; shipment?: Shipment; httpStatus: 200 | 202; message: string };
export type BatchProgressEvent = { batchId: string; status: BatchStatus; counts: BatchCounts };

// api.ts (additions to courierApi)
bulk: (orderIds: string[]) => Promise<BulkStart>                    // POST /shipments/bulk
batch: (id: string) => Promise<BatchView>                           // GET /shipments/batches/:id
retryFailed: (id: string) => Promise<BulkStart>                     // POST /shipments/batches/:id/retry-failed
shipments: (q: ShipmentQuery) => Promise<Paged<Shipment>>           // GET /shipments
counts: (q: Omit<ShipmentQuery, "status" | "q" | "cursor" | "limit">) => Promise<ShipmentCounts>
attention: (q: AttentionQuery) => Promise<Paged<AttentionItem>>     // GET /shipments/attention
events: (id: string) => Promise<EventsView>                         // GET /shipments/:id/events
refresh: (id: string) => Promise<RefreshResult>                     // POST /shipments/:id/refresh
check: (id: string) => Promise<CheckResult>                         // POST /shipments/:id/check (keeps 200 vs 202)
// courierErrorOf unchanged; REFRESH_TOO_SOON is read from data.retryAt by callers

// queryKeys.ts (additions, all under ["courier"])
shipments: (q = {}) => [...ck.all, "shipments", q], shipmentsAll: () => [...ck.all, "shipments"],
counts: (q = {}) => [...ck.all, "counts", q], countsAll: () => [...ck.all, "counts"],
attention: (q = {}) => [...ck.all, "attention", q], attentionAll: () => [...ck.all, "attention"],
events: (id) => [...ck.all, "events", id], batch: (id) => [...ck.all, "batch", id]

// useCourierSocket: on "courier:batch-progress" → setQueryData<BatchView>(ck.batch(e.batchId), old => old && { ...old, status, counts })
//   and invalidateQueries(ck.batch(e.batchId)) (the lists in H5 come from the refetch);
// on "courier:shipment-updated" additionally invalidate ck.events(e.shipmentId) at once, and inside the existing 1 s debounce
//   ck.shipmentsAll(), ck.countsAll(), ck.attentionAll(). Handlers removed by reference, as today.
```
Add `REFRESH_TOO_SOON` to `CourierErrorCode`, and to `COURIER_ERROR_TEXT` (`"Refreshed a moment ago. Try again in a minute."`) in `shipmentMeta.ts` only if the TS union forces it. In that case `shipmentMeta.ts` is the sixth file; say so in the hand-off.

**Test cases** (`courierClient.test.tsx`, added; axios mocked)
1. Each new method calls the right verb and path with the right body or params (`bulk` → `POST /shipments/bulk {orderIds}`; `shipments({status:"booked,in_transit", q:"x"})` → params as given; `refresh` → `POST /shipments/<id>/refresh`) and unwraps `data.data`.
2. `check` returns `httpStatus 202` and the message for a 202 answer, and 200 for a 200.
3. Key shapes: `ck.shipments({q:"a"})` starts with `["courier","shipments"]`, and invalidating `ck.shipmentsAll()` hits it.
4. Socket, batch: a `courier:batch-progress` emit with a cached `BatchView` patches its `status` and `counts` at once and marks it stale. Without a cache entry it adds nothing (no `undefined` entry).
5. Socket, shipment: one `shipment-updated` invalidates `ck.events(id)` at once. Three within 1 s give one invalidation each of `shipmentsAll`, `countsAll` and `attentionAll` (fake timers).
6. Socket cleanup: after unmount (or `enabled → false`) no handler is left (`socket.off` called with the same references), and the pending debounce timer is cleared (closes the Sprint 3 carry-over "no test for enabled flip / unmount timer clear").

**TDD steps:**
1. Write the cases, then `npx vitest run src/components/courier/courierClient.test.tsx` (fails).
2. Implement and run again (green).
3. `npx tsc -b` and `npx vitest run src/components/courier src/components/tables/CourierTable` (green).

**Acceptance:**
- All cases pass.
- No component calls axios directly for these endpoints.
- `tsc` is clean.

**Commit:** `feat(dashboard): courier client for bulk batches, shipment lists, attention, timeline, refresh and batch progress`

## Task 9: `TrackingTimeline` and `ShipmentDetailModal` (refresh, retry, check again)

**Goal:** Dashboard screens 6 and 7, FR-TR-3 / FR-TR-4. One shipment's detail in a side panel: info grid, the timeline (newest first, internal events behind a toggle), and the Refresh / Retry / Check again / Print sticker / Open order / Open in Steadfast actions. `ShipmentPanel` opens it.

**Files**
- Create: `dashbaord/src/components/courier/TrackingTimeline.tsx`
- Create: `dashbaord/src/components/courier/ShipmentDetailModal.tsx`
- Modify: `dashbaord/src/components/courier/ShipmentPanel.tsx` (a **View timeline** button when a shipment exists → opens `ShipmentDetailModal`)
- Create: `dashbaord/src/components/courier/TrackingTimeline.test.tsx`
- Create: `dashbaord/src/components/courier/ShipmentDetailModal.test.tsx`

**Behaviour**
- `TrackingTimeline({ shipmentId, limit = 20 })`:
  - Query: `useQuery({ queryKey: ck.events(id), queryFn: () => courierApi.events(id), staleTime: 15000 })`.
  - Rows are sorted newest first (the API gives oldest first).
  - Internal events are `source` `system`, `dashboard` or `bulk` with `type` `note`, `booking` or `cod_override`. They are hidden until the **Show internal events** checkbox (labelled) is ticked.
  - Each row:
    - a stacked date and time (`DD MMM YYYY` over `hh:mm:ss A`, **date-time-columns** skill);
    - the status label (`shipmentStatusMeta`) with `providerStatusLabel` secondary text;
    - the text;
    - a source chip ("booking", "bulk", "poll", "tracking", "staff", "system");
    - the actor name when set.
  - The list is a `<ol>` with `aria-label="Shipment timeline"`. It shows 20 rows, then **Show all (n)**.
  - Empty: "No updates from Steadfast yet". Loading: 3 skeleton rows with `aria-busy`. Error: the message plus **Try again**.
- `ShipmentDetailModal({ shipmentId, onClose })`:
  - `Modal` side panel (`lg:max-w-2xl`, full-screen sheet on mobile) with `ariaLabelledBy` on the title "Shipment <invoice>".
  - Query: `ck.shipment(id)` → `courierApi.shipment`.
  - Header: the status pill and provider status, **Refresh** (shown when `actions.canRefresh`) and an `OptionsMenu` for the remaining actions.
  - Tracking code with **Copy** (`aria-label="Copy tracking code"`), the consignment id, and **Open in Steadfast** (`trackingUrl`, `rel="noopener noreferrer"`).
  - Info grid:
    - Recipient, Phone, Address, Note (from the DTO's fields);
    - Order (a link to `/orderdetails/:orderId`);
    - COD (`taka`, rounded), Collected, Charge ("— (reported on delivery)" when null), Delivery type;
    - Booked by and created at (stacked date and time).
  - The error `Alert`, the service alert ("Steadfast says: …") and the flags pills.
  - Then `<TrackingTimeline>`.
  - **Refresh:**
    - It calls `courierApi.refresh`. On success it `setQueryData(ck.shipment)`, invalidates `ck.events`, and announces "Updated just now" (`aria-live`).
    - After a success, or on `REFRESH_TOO_SOON` (using `data.retryAt`), the button is disabled with a countdown label "Refresh in 42 s" until the time passes.
    - Other errors show `courierErrorText` in `role="alert"`.
  - **Retry** (when `actions.canRetry`) opens `BookOrderModal` with `retryShipmentId`.
  - **Check again** (status `booking` / `unknown_booking`, with `courier-delivery:edit`):
    - It calls `courierApi.check`. A 202 announces "Already being checked". A 200 announces the result ("Booked", "Still checking with Steadfast").
    - `REFRESH_TOO_SOON` shows the same countdown.
  - **Print sticker** (when `trackingCode` is set) opens `OrderStickerModal` for the order. It is fetched with the existing order query used by OrderView. If that needs a new hook, render the link to the order page instead.
  - Not found (404): "Shipment not found" plus **Close**.
- `ShipmentPanel`: when a shipment exists, a `size-10` **View timeline** button (labelled) opens `ShipmentDetailModal` for `latest.id`. Nothing else changes.

**Test cases**
- `TrackingTimeline.test.tsx`:
  1. Renders newest first, with date and time stacked and seconds shown (`03:12:09 PM`). The source chip text is present.
  2. Internal rows are hidden until the checkbox is ticked. The checkbox has an accessible name.
  3. 25 rows → 20 shown and **Show all (25)**, which reveals all.
  4. Empty, loading (`aria-busy`) and error (Try again refetches) states.
- `ShipmentDetailModal.test.tsx`:
  5. A booked shipment shows the title "Shipment SL-…", the pill, the tracking code with Copy (clipboard mock, announces "Copied"), the Steadfast link with `rel`, COD `৳1,060`, the order link `/orderdetails/<id>` and the timeline.
  6. Refresh success: `refresh` is called once, the pill updates from the result, "Updated just now" is in the live region, and the button reads "Refresh in 60 s", disabled, then enabled after `vi.advanceTimersByTime(60000)`.
  7. Refresh 429 `REFRESH_TOO_SOON` with `retryAt` 30 s ahead: disabled with "Refresh in 30 s" and no error alert. A 502 shows `role="alert"` with the courier copy.
  8. Without `actions.canRefresh` there is no Refresh button. A `failed` shipment with `canRetry` shows **Retry**, which opens `BookOrderModal` (mocked) with `retryShipmentId`.
  9. An `unknown_booking` shipment with edit permission shows **Check again**. A 202 announces "Already being checked". Without edit permission there is no button.
  10. Escape closes (`onClose` called). Focus starts inside the modal. 404 shows "Shipment not found".
  11. `ShipmentPanel` with a booked shipment shows **View timeline**, which opens the modal (`courierApi.shipment` called with the id). With no shipment there is no button.

**TDD steps:**
1. Write the tests, then `npx vitest run src/components/courier/TrackingTimeline.test.tsx src/components/courier/ShipmentDetailModal.test.tsx` (fails).
2. Implement and run again (green).
3. `npx tsc -b` and `npx vitest run src/components/courier src/pages/Order` (green; `ShipmentPanel.test.tsx` unchanged and green).
4. Use the `unslop` skill and the **`date-time-columns`** and **`action-buttons`** skills on the panel and timeline.

**Acceptance:**
- All cases pass.
- Refresh can never be clicked twice within 60 s from one screen.
- The timeline is readable with the keyboard and a screen reader.

**Commit:** `feat(dashboard): shipment detail panel with tracking timeline, refresh, retry and check again`

## Task 10: Shipments page — status tabs with counts, search, filters, Load more, mobile cards

**Goal:** Dashboard screen 5 at `/courier/shipments` (FR-TR-3 entry point). Tabs come from H8, the list from H7, and a row opens the detail panel.

**Files**
- Create: `dashbaord/src/components/tables/CourierTable/ShipmentsTable.tsx`
- Create: `dashbaord/src/pages/Courier/Shipments.tsx` (`PageMeta`, `PageBreadcrumb pageTitle="Shipments"`, `<ShipmentsTable />`)
- Create: `dashbaord/src/components/tables/CourierTable/ShipmentsTable.test.tsx`
- Modify: `dashbaord/src/routes/courierV2Routes.tsx` (`/courier/shipments`: `ProtectedRoute module="courier-delivery" action="view"` + `FeatureGate feature="courierV2"`, lazy)
- Modify: `dashbaord/src/layout/sidebarNav.tsx` (`courierV2Item.subItems`: "Shipments" `/courier/shipments`, `COURIER_DELIVERY`, after "Ready to Ship")

**Behaviour**
- **Tabs** (`role="tablist"`, arrow-key roving `tabIndex`, `aria-selected`):
  - All · Booking (`booking,unknown_booking`) · Booked · In transit (`in_transit,on_hold`) · Awaiting approval · Delivered (`delivered,partially_delivered`) · Cancelled · Exception · Failed · Attention.
  - Each label carries its count from `courierApi.counts({from, to, batch})` (`ck.counts(q)`, `staleTime 15000`). "Attention" links to `/courier/attention` (shown only with `courier-delivery:edit`).
  - The selected tab lives in the URL (`?tab=`).
- **Query:** `useInfiniteQuery({ queryKey: ck.shipments(q), queryFn: ({pageParam}) => courierApi.shipments({...q, cursor: pageParam, limit: 25}), getNextPageParam: p => p.nextCursor ?? undefined, staleTime: 15000 })`.
- **Toolbar:**
  - Search: labelled "Search invoice, tracking, consignment, phone or name", debounced 300 ms.
  - `OrderDateFilter` (created at).
  - A batch filter shown only when `?batch=` is set: a chip "Batch …<last 6>" with a clear button. Bulk progress links here.
  - Refresh: `aria-label="Refresh list"`.
- **Table** (≥ 768 px), with `colgroup`: Invoice (mono) · Tracking (mono, Copy icon button `aria-label="Copy tracking code <code>"`, consignment `#id` under it) · Customer (name over phone) · COD (`taka` rounded) · Status (pill and provider status text) · Updated (stacked date and time from `lastSyncedAt ?? createdAt`) · Actions.
  - Actions (**action-buttons** skill, white `size-10 !rounded`): View (eye, `aria-label="View shipment <invoice>"`) and an `OptionsMenu` (Open order, Print sticker when tracking is set, Open in Steadfast when `trackingUrl`).
  - View sets `?shipment=<id>`, and the page renders `ShipmentDetailModal` while that param is set. Closing removes it.
  - Enter on a focused row opens the detail.
- **Mobile** (< 768 px, **responsive-layout-builder** skill): the tabs become a labelled `<select>` "Status". Cards show invoice and pill, recipient and COD, tracking with Copy, and the stacked date. Tapping a card opens the detail.
- **States:**
  - Loading: 6 skeleton rows with `aria-busy`.
  - Empty, no filters: `ListEmptyState title="No shipments yet" hint="Book orders from Ready to Ship."` with a link.
  - Empty with filters: the clear action.
  - Error: the message plus **Try again**, keeping the rows already loaded.
  - Load more: "Loading…" while fetching; hidden when there is no next cursor.
- **Live updates:** through `useCourierSocket` (Task 8).

**Test cases** (`ShipmentsTable.test.tsx`; mock `courierApi`, `usePermission`, `useIsMobile`, `MemoryRouter`)
1. The first page renders rows and calls `shipments({limit: 25})`. **Load more** appends with `cursor`.
2. Tab counts render ("Booked 23"). Choosing "In transit" calls `shipments` with `status: "in_transit,on_hold"` and writes `?tab=in_transit`. Arrow keys move between tabs, and Enter / Space select.
3. Typing "15BAEB8A" calls `shipments` once with `q` after the debounce. The date filter refetches both list and counts with `from` / `to`.
4. `?batch=abc` shows the batch chip and sends `batch`. Clearing removes it from the URL.
5. View opens `ShipmentDetailModal` (mocked) with the id, through `?shipment=`. Escape (the modal's `onClose`) removes the param.
6. Copy writes the tracking code and announces "Copied".
7. The empty, filtered-empty and error (Try again) states.
8. Mobile renders cards and the Status select (labelled).
9. Accessibility: the table has column headers, the icon buttons have names, and the tablist has `aria-selected` on one tab.
10. Routes (`MemoryRouter` render of `courierV2Routes`):
    - `/courier/shipments` with `courierV2 false` → FeatureGate text.
    - `true` with view → heading "Shipments".
    - No permission → 403 view.
11. Sidebar: with `courierV2` and `courier-delivery:view` the Courier group lists "Shipments" (extend `sidebarNav.test.tsx` only if this file cannot reach `useSidebarSections`; then that test file is the sixth file).

**TDD steps:**
1. Write the test, then `npx vitest run src/components/tables/CourierTable/ShipmentsTable.test.tsx` (fails).
2. Implement and run again (green).
3. `npx tsc -b` and `npx vitest run src/components/tables/CourierTable src/layout src/routes` (green).
4. Use the `unslop`, **`action-buttons`**, **`date-time-columns`** and **`responsive-layout-builder`** skills on the page.

**Acceptance:**
- All cases pass.
- No route or sidebar entry appears without `courierV2` and its permission.

**Commit:** `feat(dashboard): Shipments page with status tabs, counts, search, filters and the detail panel`

## Task 11: `CourierAuthBanner` on the courier pages (F8)

**Goal:** Dashboard screen 2, interaction flow F8. Every new courier list page shows the store's Steadfast health as a banner with a "Go to settings" link: auth failed, restricted (KYC), locked out until hh:mm, or provider suspended. This closes the Sprint 3 Deferred row.

**Files**
- Create: `dashbaord/src/components/courier/CourierAuthBanner.tsx`
- Create: `dashbaord/src/components/courier/CourierAuthBanner.test.tsx`
- Modify: `dashbaord/src/pages/Courier/ReadyToShip.tsx` (render the banner above the table)
- Modify: `dashbaord/src/pages/Courier/Shipments.tsx` (same)

**Behaviour**
- Data: `useQuery({ queryKey: ck.settings(), queryFn: courierApi.settings, staleTime: 60000 })`. The socket (Task 8) already patches `health`.
  - The settings call needs `courier-merchant:view`. Without it the query is disabled, and only a 503 courier answer elsewhere shows the copy. The banner then renders nothing.
- Shows (first match):
  - `providerSuspended` → warning: "Steadfast has paused its service: <text>".
  - `authStatus "failed"` → danger: "Steadfast rejected the API keys. Bookings are paused."
  - `pauseReason "lockout"` with `pausedUntil` in the future → warning: "Steadfast locked bookings until hh:mm A after too many requests." The time comes from `pausedUntil`, and it hides itself when that time passes (a timer).
  - `authStatus "restricted"` → warning: "Steadfast has restricted this account (KYC). Finish verification in the Steadfast portal."
  - Otherwise nothing.
- "Go to settings" links to `/courier/settings` and shows only with `courier-merchant:view`.
- `role="status"` (warning) or `role="alert"` (danger). It wraps on mobile. Text, not colour only.

**Test cases**
1. Each health state renders its copy and the right role. `ok` renders nothing.
2. Lockout: "until 03:15 PM" is shown, and after `advanceTimersByTime` past `pausedUntil` the banner is gone.
3. A socket-style `setQueryData(ck.settings(), …authStatus "failed")` makes the banner appear without a refetch.
4. Without `courier-merchant:view`: no settings request (`courierApi.settings` not called) and nothing rendered.
5. The link goes to `/courier/settings`.
6. The Ready to Ship and Shipments pages render the banner (page render with the table mocked).

**TDD steps:**
1. Write the test, then `npx vitest run src/components/courier/CourierAuthBanner.test.tsx` (fails).
2. Implement and run again (green).
3. `npx tsc -b` and `npx vitest run src/components/courier src/pages/Courier` (green).
4. Use the `unslop` skill on the banner (existing `Alert` look, no icon-only meaning).

**Acceptance:**
- All cases pass.
- No settings call for users without `courier-merchant:view`.

**Commit:** `feat(dashboard): Steadfast health banner on the courier pages`

## Task 12: `BulkProgressModal` and the failures CSV

**Goal:** Dashboard screen 8 (second half), FR-SH-5 / FR-SH-6:
- Live progress of a batch: a bar, booked / failed / checking / pending counts, and the failures with Steadfast's sentence.
- **Retry failed**, **Download failures CSV** and "close, booking continues".

**Files**
- Create: `dashbaord/src/components/courier/bulk/BulkProgressModal.tsx`
- Create: `dashbaord/src/components/courier/bulk/bulkCsv.ts`
- Create: `dashbaord/src/components/courier/bulk/BulkProgressModal.test.tsx`
- Create: `dashbaord/src/components/courier/bulk/bulkCsv.test.ts`

**Public interface**
```ts
// bulkCsv.ts
export const csvCell = (v: unknown): string;   // String(v ?? ""); a leading = + - @ gets a "'" prefix; quoted, inner quotes doubled
export const failuresCsv = (failed: BatchFailure[]): string;   // header "Invoice,Order id,Code,Message" + one line per failure, "\r\n"
export const downloadCsv = (filename: string, csv: string): void;   // Blob text/csv;charset=utf-8 with BOM, object URL, click, revoke
// BulkProgressModal.tsx
export default function BulkProgressModal(props: { batchId: string; onClose: () => void }): JSX.Element
```

**Behaviour**
- Query: `useQuery({ queryKey: ck.batch(id), queryFn: () => courierApi.batch(id), refetchInterval: (q) => ["queued","running"].includes(q.state.data?.status ?? "queued") ? 2000 : false })`. The socket patches it (Task 8).
- Title: "Booking <total> orders with Steadfast" (`ariaLabelledBy`).
- Progress bar: `role="progressbar"`, `aria-valuemin 0`, `aria-valuemax total`, `aria-valuenow = booked + failed + skipped + checking`, `aria-valuetext "83 of 117 done"`, plus a visible "83 / 117".
- Count chips (text, not colour only): "80 booked · 3 failed · 2 checking · 34 pending", in an `aria-live="polite"` region that announces only on a status change or at the end. It must not announce every 2 s.
- **Failed list:** each row shows the invoice (mono), `courierErrorText(code, message)` with Steadfast's sentence shown as is, and a **Fix** link to `/orderdetails/:orderId`. **Checking** rows: "Checking with Steadfast". **Skipped** collapsed: "2 skipped (already booked or not ready)".
- When finished:
  - `completed`: "All <n> booked."
  - `completed_with_errors`: "<booked> booked, <failed> failed."
  - `failed`: "Could not start this batch."
  - **View shipments** links to `/courier/shipments?batch=<id>`.
- **Retry failed** (only when finished, `failed.length > 0` and `courier-delivery:add`) calls `courierApi.retryFailed`. On 202 it invalidates `ck.batch(id)` and polling restarts. `BATCH_RUNNING` / `NO_FAILED_ITEMS` show their message in `role="alert"`. The button is disabled while the request is in flight (double click → one call).
- **Download failures CSV** (when `failed.length > 0`): `downloadCsv("steadfast-failures-<batchId>.csv", failuresCsv(failed))`.
- **Close:** "You can close this; booking continues." On close while running: `toast("Booking <n> orders… View", {duration: Infinity})` with a View button that reopens the modal. The parent passes `onReopen` through state; keep it inside this component with a small store if simpler.
- Error loading: the message plus **Try again**. 404: "Batch not found".

**Test cases**
- `bulkCsv.test.ts`:
  1. `csvCell('=HYPERLINK("x")')` → `"'=HYPERLINK(""x"")"`. `csvCell("-5")` → `"'-5"`. `csvCell(null)` → `""`.
  2. `failuresCsv` produces the header and one quoted line per failure, with commas and newlines inside messages kept inside the quotes.
- `BulkProgressModal.test.tsx` (fake timers; mock `courierApi`):
  3. Running: the bar has `aria-valuenow 83` and `aria-valuemax 117`, and the chips show the counts. After 2 s `batch` is called again. A finished answer stops polling (no call after another 4 s).
  4. A socket-style `setQueryData(ck.batch(id), {…counts})` updates the bar without waiting for the poll.
  5. Finished with errors: the summary line, failed rows with Steadfast's sentence and a **Fix** link to `/orderdetails/<orderId>`, and the **View shipments** link with `?batch=`.
  6. **Retry failed** calls `retryFailed` once even on a double click. After that, polling resumes. A 422 `NO_FAILED_ITEMS` shows `role="alert"`. Without `courier-delivery:add` there is no button.
  7. **Download failures CSV** calls `downloadCsv` (spy) with the batch file name and the CSV text.
  8. Closing while running calls `onClose` and shows the persistent toast (mock `react-hot-toast`). Closing when finished shows no toast.
  9. The live region announces "Done: 114 booked, 3 failed" once at the end, and not on every poll.
  10. Escape closes, and focus is trapped (existing `Modal`). 404 shows "Batch not found".

**TDD steps:**
1. Write the tests, then `npx vitest run src/components/courier/bulk` (fails).
2. Implement and run again (green).
3. `npx tsc -b` and `npx vitest run src/components/courier` (green).
4. Use the `unslop` skill on the modal (one accent bar, plain count chips, no emoji, bottom sheet on mobile).

**Acceptance:**
- All cases pass.
- Progress never freezes on a missed socket message (polling).
- The CSV is injection-safe.

**Commit:** `feat(dashboard): bulk booking progress with live counts, failures, retry failed and CSV download`

## Task 13: Ready to Ship bulk selection — checkboxes, `BulkBookBar`, `BulkConfirmModal`

**Goal:** Dashboard screen 4 bulk part and F3, the Sprint 3 Deferred "bulk selection". Select up to 500 bookable rows (Book or Retry rows), confirm, start the batch, and open the progress modal.

**Files**
- Modify: `dashbaord/src/components/tables/CourierTable/ReadyToShipTable.tsx`
- Create: `dashbaord/src/components/courier/bulk/BulkBookBar.tsx`
- Create: `dashbaord/src/components/courier/bulk/BulkConfirmModal.tsx`
- Create: `dashbaord/src/components/tables/CourierTable/ReadyToShipBulk.test.tsx`

**Behaviour**
- Selection exists only with `courier-delivery:add`. Without it the table is unchanged from Sprint 3.
- **Checkbox column:**
  - Each row has a checkbox (`aria-label="Select order <invoice>"`).
  - It is enabled for `eligible` rows and `retryShipmentId` rows. Ineligible rows get a disabled checkbox with the reason as its description (`aria-describedby`).
  - Header checkbox: "Select all loaded" (`aria-label`, `indeterminate` when partial). It selects the eligible and retry rows loaded so far, capped at 500, with the toast "Only the first 500 can be booked at once".
  - Selection is kept across Load more and dropped for rows that disappear after a refetch. It clears on filter change.
  - The Sprint 3 carry-over: the payment radiogroup gets arrow-key roving `tabIndex`.
- **`BulkBookBar({ count, max: 500, onClear, onBook, busy })`:** sticky at the bottom (mobile: fixed bottom bar), "<n> selected (max 500)", **Clear** and **Book <n> with Steadfast**. It is `role="region"` with `aria-label="Bulk booking"` and is shown only when `n > 0`.
- **`BulkConfirmModal({ rows, onCancel, onStart, starting })`:**
  - Lists counts: "<a> new bookings · <r> retries of failed bookings". COD total shown with `taka(Math.round(sum))`.
  - The note: "Steadfast books them in groups of 100. You can close the progress window; booking continues."
  - **Start** is disabled while starting (double submit → one call).
- **Start:**
  - It calls `courierApi.bulk(orderIds)`.
  - On 202 it closes the confirm, clears the selection, opens `BulkProgressModal` with `batchId`, and invalidates `ck.readyAll()`.
  - If `skipped.length > 0`, the confirm toast says "<k> were skipped (already booked or not ready)".
  - 422 `SHIPMENT_NOT_ELIGIBLE` → `role="alert"` in the confirm: "None of these orders can be booked now." with the first reasons. Other courier errors use `courierErrorText`.
- Single-row Book / Retry and every Sprint 3 behaviour are unchanged.

**Test cases** (`ReadyToShipBulk.test.tsx`; mock `courierApi`, `usePermission`, `useIsMobile`; `BulkProgressModal` mocked)
1. With `add`, eligible and retry rows have enabled checkboxes with names, and an `INVALID_FIELDS` row's checkbox is disabled. Without `add` there are no checkboxes and no bar.
2. Selecting 2 rows shows the bar "2 selected (max 500)". **Clear** empties it.
3. "Select all loaded" selects only the selectable rows and is `indeterminate` after one is unticked. With 520 selectable rows loaded it stops at 500 and shows the toast.
4. **Book 2 with Steadfast** opens the confirm with "1 new booking · 1 retry of a failed booking" and the COD total. **Start** calls `bulk([id1, id2])` once, even on a double click.
5. On 202, `BulkProgressModal` is rendered with the `batchId`, the selection is cleared, and a `skipped` answer shows the skip toast.
6. A 422 shows the alert text in the confirm, and the selection is kept.
7. Selection survives **Load more** and clears on a filter change.
8. Keyboard: Space toggles a focused checkbox, Tab reaches the bar's buttons, Escape closes the confirm, and arrow keys move through the payment radiogroup.
9. Mobile: card checkboxes and the fixed bottom bar render with the same names.
10. Regression: Sprint 3's `ReadyToShipTable.test.tsx` and `ReadyToShipRetry.test.tsx` pass unchanged.

**TDD steps:**
1. Write the test, then `npx vitest run src/components/tables/CourierTable/ReadyToShipBulk.test.tsx` (fails).
2. Implement and run again (green).
3. `npx tsc -b` and `npx vitest run src/components/tables/CourierTable src/components/courier` (green).
4. Use the `unslop`, **`action-buttons`** and **`responsive-layout-builder`** skills (sticky bar, bottom sheet confirm on mobile).

**Acceptance:**
- All cases pass.
- At most 500 ids are ever sent.
- One click sends one request.
- Retry rows ride in the batch as retries.

**Commit:** `feat(dashboard): select orders on Ready to Ship and book them in bulk with Steadfast`

## Task 14: Needs Attention page

**Goal:** Dashboard screen 9, FR-TR-8, F5. One grouped list of what needs staff action: Failed (Fix / Retry), Stalled and Checking (Check again / Open), Exception (Refresh / Open), Customer or hub asked to cancel (Open Steadfast portal), Not updated for 45+ days. Each group has its count, and there is a reason filter and an "All clear" empty state.

**Files**
- Create: `dashbaord/src/components/tables/CourierTable/NeedsAttentionTable.tsx`
- Create: `dashbaord/src/pages/Courier/NeedsAttention.tsx` (`PageMeta`, `PageBreadcrumb pageTitle="Needs Attention"`, `CourierAuthBanner`, `<NeedsAttentionTable />`)
- Create: `dashbaord/src/components/tables/CourierTable/NeedsAttentionTable.test.tsx`
- Modify: `dashbaord/src/routes/courierV2Routes.tsx` (`/courier/attention`: `ProtectedRoute module="courier-delivery" action="edit"` + `FeatureGate`)
- Modify: `dashbaord/src/layout/sidebarNav.tsx` (`ItemAction` widened to `"view" | "add" | "edit"`; `courierV2Item` gets "Needs Attention" `/courier/attention`, `COURIER_DELIVERY`, `action: "edit"`)

**Behaviour**
- Query: `useInfiniteQuery({ queryKey: ck.attention(q), queryFn: ({pageParam}) => courierApi.attention({...q, cursor: pageParam, limit: 50}) })`. The group counts come from a single first page grouped client-side. When `nextCursor` is set, the heading count shows "50+".
- Reason filter: a labelled select "Reason" (All, Booking failed, Stalled, Checking with Steadfast, Exception, Customer/hub asked to cancel, Not updated for 45+ days) → `reason`.
- Groups, in the H18 order, each an `<section aria-labelledby>` with heading "<label> (<n>)". Rows show invoice (mono), recipient name, the reason detail and the actions:
  - `failed`: `error.message`, plus **Fix** (`/orderdetails/:orderId`) and **Retry** (`BookOrderModal` with `retryShipmentId`, when `actions.canRetry`).
  - `stalled`: the stalled message plus **Check again** (`courierApi.check`; 202 → "Already being checked"; 429 → countdown) and **Open**.
  - `unknown`: "since <time> (<tries> tries)", plus **Check again** and **Open**.
  - `exception`: provider status label, plus **Refresh** (`courierApi.refresh`, when `actions.canRefresh`; same 60 s countdown as the detail) and **Open**.
  - `provider-cancel-request`: `"<reason>"` and the note, plus **Open Steadfast portal** (`https://steadfast.com.bd/login`, `target="_blank" rel="noopener noreferrer"`).
  - `stale`: "Last update <date>", plus **Refresh** and **Open**.
  - **Open** sets `?shipment=<id>` and renders `ShipmentDetailModal`.
  - Actions follow the **action-buttons** skill. Dates follow **date-time-columns**.
- After any action succeeds: invalidate `ck.attentionAll()` and `ck.countsAll()`, and announce the result in `aria-live`.
- **States:**
  - Loading: skeleton groups.
  - Empty: `ListEmptyState` with a check icon, "All clear — nothing needs your attention."
  - Error: the message plus **Try again**.
  - Load more.
- **Mobile:** cards with a reason chip, and the actions in the card footer.

**Test cases** (`NeedsAttentionTable.test.tsx`; mock `courierApi`, `usePermission`, `useIsMobile`, `MemoryRouter`; `BookOrderModal` and `ShipmentDetailModal` mocked)
1. Rows are grouped under headings with counts in H18 order, and each section is labelled by its heading.
2. Failed row: **Fix** links to `/orderdetails/<orderId>`, and **Retry** opens `BookOrderModal` with `retryShipmentId`. With `canRetry false` there is no Retry.
3. Stalled row: **Check again** calls `check` once (double click → once). A 200 `adopted` announces "Booked" and refetches the list. A 202 announces "Already being checked". A 429 disables it with a countdown.
4. Exception row: **Refresh** calls `refresh`. Without `canRefresh` there is no button.
5. Provider cancel request: the portal link has `rel="noopener noreferrer"`.
6. The reason filter sends `reason=unknown`. The select has an accessible name.
7. The empty state says "All clear". The error state's **Try again** refetches.
8. **Open** puts `?shipment=` and renders the detail modal.
9. Routes: `/courier/attention` with a view-only user → 403 view. With edit → heading "Needs Attention". `courierV2 false` → FeatureGate.
10. Sidebar: the "Needs Attention" entry shows with `courier-delivery:edit` and is hidden with view only. Existing `"add"` items still behave the same (`sidebarNav.test.tsx` green unchanged).
11. Mobile renders cards with the reason chip and the same action names.

**TDD steps:**
1. Write the test, then `npx vitest run src/components/tables/CourierTable/NeedsAttentionTable.test.tsx` (fails).
2. Implement and run again (green).
3. `npx tsc -b` and `npx vitest run src/components/tables/CourierTable src/layout src/routes src/components/courier` (green).
4. Use the `unslop`, **`action-buttons`**, **`date-time-columns`** and **`responsive-layout-builder`** skills.

**Acceptance:**
- All cases pass.
- The page and link are reachable only with `courierV2` + `courier-delivery:edit`.
- Every group offers its action.

**Commit:** `feat(dashboard): Needs Attention page with retry, check again, refresh and portal links`

## Task 15: OpenAPI, env sample, coverage gates and the Sprint 4 gate

**Goal:** Document the new routes, record the new env var, lock coverage on the new code, and prove the sprint is green end to end against the baselines. Code fixes for failures go back into the task that owns them.

**Files**
- Modify: `backend/tests/scripts/generateInventory.js` (OVERRIDES below)
- Regenerate: `backend/docs/openapi.yaml`, `backend/tests/TEST_INVENTORY.md` (`npm run test:inventory`)
- Modify: `backend/.env.sample` (append to the `# Courier (Steadfast)` block)
- Modify: `backend/jest.config.js` (per-file `coverageThreshold` entries)

**OVERRIDES to add**

| Key | summary | body / query | successResponses | extraResponses |
|---|---|---|---|---|
| `POST /shipments/bulk` | Start a bulk Steadfast booking of up to 500 orders (async, chunks of 100) | body `{ type: object, required: [orderIds], properties: { orderIds: { type: array, minItems: 1, maxItems: 500, uniqueItems: true, items: { type: string } } } }` | `202` | `422`, `502`, `503` |
| `GET /shipments/batches/{batchId}` | Progress of a bulk booking with each failed order's reason | — | — | `404` |
| `POST /shipments/batches/{batchId}/retry-failed` | Re-queue only the failed orders of a finished batch | — | `202` | `404`, `422`, `502` |
| `GET /shipments` | Shipments of this store (status, search, date, batch; cursor) | query `status` (comma list), `q` (≤ 100), `from`, `to` (date-time), `batch`, `cursor`, `limit` (1–100) | — | — |
| `GET /shipments/counts` | Shipment counts per status and the needs-attention count | query `from`, `to`, `batch` | — | — |
| `GET /shipments/attention` | Shipments that need staff action, with the reason | query `reason` (enum), `cursor`, `limit` | — | — |
| `POST /shipments/{id}/refresh` | Pull Steadfast status and tracking now (once per 60 s) | — | — | `422`, `429`, `502`, `503` |
| `POST /shipments/{id}/check` | Ask Steadfast again about a booking still waiting on it | — | `202` | `422`, `429` |

**`.env.sample` lines** (commented, defaults):
- `COURIER_BULK_CHUNK_SIZE=100` with the comment "orders per Steadfast bulk call (1–500)".
- Update the `COURIER_HTTP_BULK_TIMEOUT_MS` comment to "also sizes the hold on a bulk chunk's shipments".

**Coverage thresholds** (under `// Courier (Sprint 4): bulk, refresh, list`)
```js
"./src/service/couriers/bulkBooking.service.js": { lines: 95, branches: 85 },
"./src/service/couriers/shipmentSync.service.js": { lines: 95, branches: 85 },
"./src/service/couriers/shipmentQuery.service.js": { lines: 95, branches: 85 },
// raise to the measured value if higher; never lower the Sprint 2/3 entries
```

**Steps**
1. Edit the generator, then run `npm run test:inventory` (from `backend/`).
   - Run `npx jest tests/contract`: `openapi.test.js`, `routeMatrix.test.js`, `envelope.test.js` and `steadfastProvider.contract.test.js` are green.
   - Spot-check `docs/openapi.yaml`: a `"202"` on bulk / retry-failed / check, `429` on refresh, and the H7 query params.
2. `git status`: only this sprint's files are changed, plus untracked `plan/`, `courier-api-report.md` and the storefront WIP (unstaged, untouched). `git log --oneline -15` shows Tasks 1–14 on `developement`.
3. Backend: `npx jest --maxWorkers=2` (from `backend/`).
   - Compare failing suites with `.superpowers/sdd/sprint-03-tasks/baseline-backend.txt` (10 suites at Sprint 3 start; the Sprint 3 controller gate at 4f76556 left 3 suites / 4 tests failing, all baseline).
   - **Gate:** no failing suite that is not in the baseline. `courier.test.js` keeps passing.
   - Any other failure outside courier code is proven pre-existing by re-running it at `a31aa9c` (read-only `git worktree`) and listed separately.
   - Note any suite that passes but hangs on an open handle (Sprint 3: `courierCron.test.js`, `platformSettingsApi.test.js`) with `--detectOpenHandles` output. If `bulkChunk.test.js` / `shipmentBulk.test.js` leave a worker or queue open, fix it in that task's `afterAll`.
4. `npm run test:coverage`: the global thresholds and the Sprint 1–4 courier thresholds pass. If a file is under, add tests in its own test file (no `istanbul ignore`, no lowering).
5. Scans:
   - `grep -rn "Shipment.create(" backend/src` → only `shipment.service.js` (`lockNew`).
   - `grep -rn "bookMany(" backend/src/service/couriers --include=*.js | grep -v providers/` → only `bulkBooking.service.js`.
   - `grep -rn "jobId: \`bulk:" backend/src` is empty.
   - `grep -rn "emitToTenant" backend/src/workers/courier.worker.js backend/src/service/couriers/bulkBooking.service.js` is empty.
   - `grep -rln "models/" backend/src/service/couriers/providers` is empty.
   - `grep -rn "orderStatus" backend/src/service/couriers/shipmentSync.service.js` is empty (Q3).
6. Dashboard (from `dashbaord/`): `npx tsc -b` (clean) and `npm test`. Compare with `.superpowers/sdd/sprint-04-tasks/baseline-dashboard.txt`: no new failing file, and every new or changed test file in Tasks 8–14 passes.
7. Worker smoke (no Steadfast call): run `npm run worker:courier` once against local Mongo and Redis, confirm `✅ Courier Worker ready`, then stop it with Ctrl-C.
8. Hand-off report:
   - A table of suite → passed, failed, skipped, duration (backend and dashboard).
   - New tests per file, and coverage per Sprint 4 file.
   - The NFR-3 timing from Task 5 case 12.
   - The acceptance mapping:
     - FR-SH-5 → Task 4 cases 1–3, Task 5 cases 1–4 and 11–13, Task 13.
     - FR-SH-6 → Task 5 cases 8–9, Task 12.
     - FR-TR-3 → Task 6 cases 1 and 8, Task 9 cases 1–4.
     - FR-TR-4 → Task 6 cases 1–2 and 10, Task 9 cases 6–7.
     - FR-TR-8 → Task 7 cases 5–7, Task 14.
     - NFR-3 → Task 5 case 12.
     - R3 bulk shape → Task 3. R4 lock-out → Rulings (5 tokens per 500) plus Task 4 case 5.

**Acceptance:**
- All suites are green apart from proven pre-existing failures.
- The OpenAPI documents the eight new routes.
- The coverage gates are met.
- `tsc` is clean.

**Commit:** `docs(openapi): bulk, batch, list, counts, attention, refresh and check routes; bulk env sample and Sprint 4 coverage gates`

## Deferred

| Item | Why deferred | Target |
|---|---|---|
| Webhook panel, S4 token route, webhook processing | Owner decision 2026-12-22: webhooks deferred | Webhook sprint (Sprint 5) |
| Poll scheduler, `sync` / `tracking` jobs, H10 cached tracking fetch when stale > 5 min, return progress via `status_with_return_status_by_cid` | Sprint 4 refresh is manual only (Rulings); `shipmentSync.service.js` is the seam | Sprint 5 |
| H7 bucket filters (`returning`, `returned`), Returns tabs (H17), recall (H15), receive (H16), cancel request (H14) | Need return progress from sync | Sprint 5 |
| Needs Attention sidebar badge | `AppSidebar` has no live badges; the Shipments "Attention" tab shows the count (Rulings) | Sprint 5 (with Overview / H19) |
| Courier status column on OrderTable | Statuses beyond `booked` only appear once sync runs | Sprint 5 |
| Legacy bulk proxy switching to H4 | Synchronous array contract (Rulings) | Removed at legacy retirement (Sprint 6) |
| Block order delete while an active shipment exists (R16) | Touches the order controller; only the UAT tenant books on v2 during Sprint 4 | Sprint 5 (with `orderStatus.service` extraction, ADR-007) |
| Two tenants sharing one Steadfast key (R7 key-hash check at save) | Still no live tenants on v2; needs a cross-tenant settings read | Sprint 5 |
| Migration 022 (legacy shipments backfill), 023 (permission grants) | Q14 unanswered; GA plan | Sprint 5 |
| Cancel a running batch (`cancelled` status) | Chunks of 100 finish in seconds; no UI need in the pilot | Sprint 6 hardening |
| Sprint 3 minors: rate-limiter `NaN` guard (`Number.isFinite`, fail open); `courier-events` channel not scoped per environment; repeated 401 / lock-out re-publishing the same health; stalled-in-booking event text; worker-down duplicate sweep jobs; poison rows re-selected first; legacy bulk rows skip `publicErrorCode`; non-`customError` mid legacy bulk drops booked rows from the answer; null `current_balance` → 0; stale controller / jest comments; weak courierEvents test assertions; `TEST_INVENTORY.md` swapped audit flags for preview vs book; modal focus trap not pulling focus back from `body`; retry-row tooltip drops field messages; skeleton replaces the list on filter change; badge shows "Auth failed" during lock-out | Low impact. Each is logged in the Sprint 3 ledger; none blocks Sprint 4. The radiogroup roving `tabIndex`, `ReadyOrder.paymentStatus`, `BookOverrides` address / phone and the socket unmount test are fixed in Tasks 8 and 13 | Sprint 6 hardening ticket |
| Cron lock for non-courier crons | Outside courier scope | Separate hardening ticket (Sprint 6) |

## Non-code items (owner / ops follow-ups; not blocking)

| Item | Owner |
|---|---|
| Deploy `worker:courier` **with** the API release that contains Tasks 4–5 (bulk jobs sit in the queue until a worker takes them; H4 answers 202 regardless). Each environment keeps its own Redis DB (the `courier-events` channel is unscoped; Sprint 3 deploy note) | DevOps |
| `COURIER_BULK_CHUNK_SIZE` stays 100 in production. Raise it only after the test account confirms a 500-item request finishes inside `COURIER_HTTP_BULK_TIMEOUT_MS` | Owner / BE |
| **Real bulk check on the test account (R3)**, only after KYC approval (R18): one bulk call of 2 orders (one valid, one bad phone). Confirm the per-item `status` / `error[]` shape and the `THIS_INVOICE_ALREADY_EXISTS` sentence by re-sending one invoice. Save the redacted bodies as fixtures in a follow-up commit and re-run Task 3's contract test | Owner / BE |
| **UAT script step 4** (DoD): select 3+ orders on Ready to Ship → Book in bulk → watch progress → download the failures CSV → Retry failed → open Shipments, filter by the batch, open a shipment, Refresh (then try again within a minute and see the countdown) → open Needs Attention. Steps 1–3 as in Sprint 3 | QA + PO |
| Watch after enabling: batch durations, `checking` counts per batch, `courier:batch-progress` rate, `REFRESH_TOO_SOON` frequency, 429 lock-outs during bulk (R4) | DevOps |
| Q13 / Q14 (callback host, which account the live keys belong to) still gate real tests and the 022 backfill | Owner |

### Critical Files for Implementation
- /home/desktop/Desktop/velor/backend/src/service/couriers/shipment.service.js (`lockNew`, `lockRetry`, `settleResult`, `leaseMs("bulk")`)
- /home/desktop/Desktop/velor/backend/src/service/couriers/bulkBooking.service.js (new: `startBulk`, `processBulkChunk`, `retryFailed`, `recordItem`, `recordReconciled`)
- /home/desktop/Desktop/velor/backend/src/service/couriers/providers/steadfast/steadfastProvider.js (`bookMany`, new `getTracking`)
- /home/desktop/Desktop/velor/backend/src/queues/courier.queue.js and /home/desktop/Desktop/velor/backend/src/workers/courier.worker.js (`bulk-chunk` job, reconcile → batch hook)
- /home/desktop/Desktop/velor/backend/src/service/couriers/shipmentSync.service.js and shipmentQuery.service.js (new: refresh, list, counts, attention)
- /home/desktop/Desktop/velor/backend/src/models/courierBatch.model.js and /home/desktop/Desktop/velor/backend/src/service/couriers/courierEvents.js
- /home/desktop/Desktop/velor/dashbaord/src/components/courier/ (api.ts, queryKeys.ts, types.ts, hooks/useCourierSocket.tsx, TrackingTimeline.tsx, ShipmentDetailModal.tsx, CourierAuthBanner.tsx, bulk/*)
- /home/desktop/Desktop/velor/dashbaord/src/components/tables/CourierTable/ (ReadyToShipTable.tsx, ShipmentsTable.tsx, NeedsAttentionTable.tsx), /home/desktop/Desktop/velor/dashbaord/src/routes/courierV2Routes.tsx, /home/desktop/Desktop/velor/dashbaord/src/layout/sidebarNav.tsx
