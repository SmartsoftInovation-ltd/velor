# Sprint 01 — Steadfast provider foundation: pure modules, fixtures, client, types (implementation tasks)

> Spec: [../08-sprints/sprint-01.md](../08-sprints/sprint-01.md), [../08-sprints/sprint-overview.md](../08-sprints/sprint-overview.md), [../05-architecture/backend-design.md](../05-architecture/backend-design.md) (§1 provider, §2 client, §9 errors), [../05-architecture/proposed-architecture.md](../05-architecture/proposed-architecture.md) (§4 state machine, §9 capabilities), [../05-architecture/database-design.md](../05-architecture/database-design.md) (interfaces only), [../07-implementation-plan/folder-structure-proposal.md](../07-implementation-plan/folder-structure-proposal.md), [../07-implementation-plan/coding-guidelines.md](../07-implementation-plan/coding-guidelines.md), [../07-implementation-plan/testing-strategy.md](../07-implementation-plan/testing-strategy.md), [../04-api-guide/endpoints/create-order.md](../04-api-guide/endpoints/create-order.md), [../04-api-guide/business-rules/field-validation.md](../04-api-guide/business-rules/field-validation.md), [../04-api-guide/business-rules/status-lifecycle.md](../04-api-guide/business-rules/status-lifecycle.md), [../04-api-guide/request-response/errors.md](../04-api-guide/request-response/errors.md), [../04-api-guide/sources/courier-api-report-2026-12-22.md](../04-api-guide/sources/courier-api-report-2026-12-22.md), [../11-risk-and-decisions/architecture-decisions.md](../11-risk-and-decisions/architecture-decisions.md) (ADR-002, 003, 008, 014, 016). Owner decisions taken on 2026-12-22:
> - Q2: sellers enter their own keys. This shipped in Sprint 0.
> - Q12: keys are stored as plain text.
> - Webhooks are deferred.
> - Q3: automatic order status is off.
> - Q4: stock-in needs a manual confirm.
> - Q8: COD is sent as-is with 2 decimals and shown rounded.

## Global Constraints

- **Branch `developement`.** Never push, and never touch `main`. Commit only your own task's files. Never commit `plan/` or `courier-api-report.md`.
- **Precondition.** Sprint 0 (the seller Steadfast settings slice) must be committed before Task 1. If `git status` still shows `src/controller/courierSettings.controller.js` or `dashbaord/src/components/courier/SteadfastSettings.tsx` as untracked or modified, stop and report.
- **Nothing user-visible in Sprint 1.** Do not add routes, models, migrations, jobs or workers. Do not wire anything into `index.js`, `routes/`, `settings/testers.js`, `controller/` or any React page. Write pure modules, fixtures and types only. Existing `SteadFastCourier.js`, `PathaoCourier.js` and `BaseCourier.js` stay unchanged.
- **Multi-tenancy.** Code under `src/service/couriers/providers/**` must not access Mongo and must not import models (coding-guidelines Must #4). Redis keys for data that is not a tenant's are platform-prefixed `p:courier:<provider>:…`. Pause keys are keyed by a hash of the API key, never by the raw key. Tenant data, when added in later sprints, goes through `cache.util` (`t:<tenantId>:`).
- **Secrets.** API keys and secret keys never appear in logs, thrown error messages, `error.data`, return values, fixtures with real values, or audit entries:
  - Never log an axios `response`, `config`, `request` or error object.
  - The only log format is `[Courier:steadfast] <operation> <httpStatus|ERR> <ms>ms shipment=<id|->`, with optional ` code=<CODE>` and ` attempt=<n>`.
  - Every console argument must be a string.
  - No direct axios use outside `steadfastClient.js`. Existing legacy files are exempt.
- **No new npm dependencies** in backend or dashboard (ADR-008). Use `axios`, `crypto`, `nock` and `jest` (all present), and `vitest` in the dashboard.
- **Steadfast limits, exact (S4).** The mapper **refuses** a value that breaks a limit instead of letting Steadfast truncate it:
  - `invoice`: `^[A-Za-z0-9_-]{1,100}$`, unique per Steadfast account. Retries use the same invoice. A rebook after a Steadfast-side cancel uses `<invoiceId>-R<n>`.
  - `recipient_phone` and `alternative_phone`: 11 digits starting `01`. First strip spaces, `-`, `(`, `)` and `.`, and turn a leading `+880`/`880` into `0`. Then the value must match `^01[3-9]\d{8}$`.
  - `recipient_name`: 1–100 characters.
  - `recipient_address`: 1–490 characters.
  - `note`: ≤ 480 characters.
  - `item_description`: ≤ 255 characters.
  - `cod_amount`: a finite number from 0 to 1,000,000 BDT, rounded with `Math.round(x * 100) / 100` (Q8 default: 2 decimals as-is).
  - `total_lot`: an integer ≥ 1.
  - `delivery_type`: `home` → `0`, `hub` → `1`.
  - Length means Unicode code points (`[...s].length`).
  - **`{ } ; < > $`:** Steadfast turns these into spaces in name, address and note. The mapper replaces each with a space itself, then collapses runs of whitespace to one space and trims, so the stored value equals the value Steadfast keeps.
- **HTTP rules (S4).**
  - Status `401` (bad keys) and `403` (inactive account or KYC) are **never retried**.
  - `429` is **never retried**. It sets a **60-minute pause on the API key** (Steadfast locks out for 60 min after 10 failures in 5 min, even with correct keys). Calls on a paused key fail fast without HTTP.
  - `SERVICE_TEMPORARILY_SUSPENDED` sets a provider-wide pause. No booking writes are sent until it is cleared; reads still go through.
  - `SERVICE_AVAILABILITY_UNAVAILABLE` (with `retryable: true`) is retryable. The caller resends the **same invoice**; the client does not retry writes itself.
  - A `service_alert` object on a success means the parcel **is** booked. It is passed through as `serviceAlert`.
  - `/payments` success is body `status: 1`, not `200`.
  - Read operations are retried on network error, 5xx and non-JSON: up to 3 attempts, delay `500 ms × 2^(n-1)` + jitter of 0–249 ms, `Retry-After` honoured, capped at 10 s.
  - Write operations are never retried by the client. A timeout, 5xx or non-JSON answer on a write returns `uncertain: true` (reconcile later).
  - Timeouts: read 15 s, write 30 s, bulk 60 s, from `COURIER_HTTP_READ_TIMEOUT_MS`, `COURIER_HTTP_WRITE_TIMEOUT_MS` and `COURIER_HTTP_BULK_TIMEOUT_MS`. The lock-out pause comes from `COURIER_STEADFAST_LOCKOUT_PAUSE_MIN` (default 60).
- **Status rules (S4, ADR-016).**
  - There are 12 delivery statuses: `in_review`, `pending`, `hold`, `delivered_approval_pending`, `partial_delivered_approval_pending`, `cancelled_approval_pending`, `unknown_approval_pending`, `delivered`, `partial_delivered`, `cancelled`, `exceptional`, `unknown`.
  - The 4 `_approval_pending` statuses are **never final**. They are never `confirmed`, never change the order, and never settle COD.
  - There are 6 return statuses, spelled exactly as Steadfast spells them: `partial_delivered_return_proccessing`, `partial_delivered_return_rider_assigned`, `partial_delivered_return_received`, `cancelled_return_proccessing`, `cancelled_return_rider_assigned`, `cancelled_return_received`. The correctly spelled `…_processing` is **unrecognised**.
  - Any unknown or unrecognised value (including `null`, a number, or an empty string) maps to status `exception` in bucket `exception`. It **never throws**.
- **Error codes** (`customError(message, statusCode, code)` from `src/lib/CustomError.js`): `COURIER_NOT_CONFIGURED` (422), `COURIER_VALIDATION_FAILED` (422), `COURIER_AUTH_FAILED` (502), `COURIER_ACCOUNT_RESTRICTED` (502), `COURIER_RATE_LIMITED` (503, `data.retryAt`), `COURIER_SUSPENDED` (503, `data.alert`), `COURIER_UNAVAILABLE` (502), `ACTION_NOT_SUPPORTED` (422), `COURIER_UNKNOWN_PROVIDER` (422), `RATE_LIMITED_LOCAL` (503). Two codes are internal and never sent to the dashboard: `COURIER_DUPLICATE_INVOICE` and `COURIER_NOT_FOUND`.
- **TDD is required in every task.** Write the failing test, run it and see it fail for the expected reason, implement, then run it green. Then run the other suites the task names.
- **Test commands.**
  - Backend (from `backend/`): `npx jest <test file>` for one file. `npm test` runs the full suite (Jest; `globalSetup` starts the in-memory replica set and the private test Redis).
  - Unit tests that need Redis use the in-memory stand-in `tests/mocks/redisCache.js`. Inject it, or add `jest.mock("../../src/config/redis.config", () => require("../mocks/redisCache"))`. Never open a real Redis connection from a unit test.
  - HTTP is mocked with `nock`: `nock.disableNetConnect()` in `beforeAll`, `nock.cleanAll()` in `afterEach`, `nock.enableNetConnect()` in `afterAll`.
  - Dashboard (from `dashbaord/`): `npx vitest run <file>`, `npm test`, `npx tsc -b`.
- **Code style.** CommonJS (`require` / `module.exports`), 2-space indent, double quotes, as in `src/service/couriers/*`. Comments explain *why*.
- **Commits.** Every commit message ends with the Co-Authored-By line given in your dispatch.

## Task 1: Steadfast fixtures from the portal guide (S4)

**Goal:** Create one canonical set of Steadfast request and response fixtures, plus a loader. Every later test uses these instead of inline bodies. Webhook fixtures are **not** in this task (deferred).

**Files to create**
- `backend/tests/fixtures/steadfast/index.js` (loader)
- `backend/tests/fixtures/steadfast/*.json` (list below)
- `backend/tests/fixtures/steadfast/html_gateway_error.html`
- Test: `backend/tests/unit/steadfastFixtures.test.js`

**Fixture file format.** Every JSON fixture is `{ "source": "S4" | "inferred", "httpStatus": <int>, "body": <any> }`. Request fixtures omit `httpStatus`. Use `"inferred"` when the portal guide shows no example and the body is built from its prose.

| File | source | httpStatus | body |
|---|---|---|---|
| `ping.json` | S4 | 200 | `{"status":200,"message":"pong","service":"steadfast-api","version":"v1","time":"2026-09-20T13:45:09+06:00"}` |
| `booking_input.sample.json` | inferred | — | BookingInput (below) |
| `create_order.request.json` | S4 | — | `{"invoice":"SL-1A2B3C4D","recipient_name":"Rahim Uddin","recipient_phone":"01712345678","recipient_address":"House 12, Road 5, Dhanmondi, Dhaka-1209","cod_amount":1060,"note":"Call before delivery","item_description":"2x T-Shirt (L)","total_lot":2,"delivery_type":0}` |
| `create_order.success.json` | S4 | 200 | `{"status":200,"message":"Consignment has been created successfully.","consignment":{"consignment_id":1424107,"invoice":"SL-1A2B3C4D","tracking_code":"15BAEB8A","tracking_link":"https://steadfast.com.bd/tl/a1b2c3d4","recipient_name":"Rahim Uddin","recipient_phone":"01712345678","recipient_address":"House 12, Road 5, Dhanmondi, Dhaka-1209","cod_amount":1060,"status":"in_review","note":"Call before delivery","created_at":"2026-12-22T07:05:31.000000Z","updated_at":"2026-12-22T07:05:31.000000Z"}}` |
| `create_order.service_alert.json` | inferred | 200 | same as success plus `"service_alert":{"code":"DELAYED_DELIVERY","message":"Deliveries may be delayed in your area."}` |
| `create_order.400_errors.json` | S4 | 400 | `{"status":400,"errors":{"recipient_phone":["The recipient phone format is invalid."]}}` |
| `create_order.401.json` | S4 | 401 | `{"status":401,"message":"Unauthorized Access (missing API credentials)"}` |
| `create_order.403_kyc.json` | inferred | 403 | `{"status":403,"message":"Your account is inactive or your KYC needs to be resubmitted."}` |
| `create_order.422.json` | inferred | 422 | `{"status":422,"message":"The given data was invalid.","errors":{"cod_amount":["The cod amount must be a number."]}}` |
| `create_order.429_lockout.json` | inferred | 429 | `{"status":429,"message":"Too Many Attempts."}` |
| `create_order.suspended.json` | inferred | 503 | `{"status":503,"code":"SERVICE_TEMPORARILY_SUSPENDED","message":"Parcel booking is temporarily suspended."}` |
| `create_order.unavailable_retryable.json` | inferred | 503 | `{"status":503,"code":"SERVICE_AVAILABILITY_UNAVAILABLE","retryable":true,"message":"Service is briefly unavailable, please retry."}` |
| `create_order.duplicate.json` | inferred | 400 | `{"status":400,"errors":{"invoice":["THIS_INVOICE_ALREADY_EXISTS"]}}` |
| `bulk_extended.mixed.json` | S4 | 200 | `{"status":200,"message":"Processed bulk order entries.","data":[{"invoice":"SL-0002","status":"error","error":["The recipient phone format is invalid."],"consignment_id":null,"tracking_code":null},{"invoice":"SL-0001","status":"success","consignment_id":1424107,"tracking_code":"15BAEB8A","tracking_link":"https://steadfast.com.bd/tl/a1b2c3d4"}]}` (out of order on purpose) |
| `bulk_legacy.mixed.json` | S4 | 200 | `{"status":200,"message":"We have a response for you.","data":[{"invoice":"SL-0001","consignment_id":1424107,"tracking_code":"15BAEB8A","status":"success","tracking_link":"https://steadfast.com.bd/tl/a1b2c3d4"},{"invoice":"SL-0002","consignment_id":null,"tracking_code":null,"status":null,"error":"[\"THIS_INVOICE_ALREADY_EXISTS\"]"}]}` |
| `status_by_invoice.json` | S4 | 200 | `{"status":200,"delivery_status":"pending"}` |
| `trackings.json` | S4 | 200 | `{"status":200,"tracking":[{"consignment_id":1424107,"tracking_type":1,"text":"Consignment created by Sender(API).","created_at":"2026-09-20T07:05:31.000000Z"}]}` |
| `parcel_states.return_requests.json` | inferred | 200 | `{"status":200,"state":"return_requests","data":[{"request_id":77,"reason_id":3,"reason":"Customer refused","note":null,"requested_at":"2026-12-21T10:00:00.000000Z","consignment":{"consignment_id":1424107,"invoice":"SL-1A2B3C4D"}}],"meta":{"total":1,"per_page":20,"current_page":1,"last_page":1,"sort":"desc"}}` |
| `balance.json` | S4 | 200 | `{"status":200,"current_balance":12450}` |
| `balance.negative.json` | inferred | 200 | `{"status":200,"current_balance":-150}` |
| `return.created.json` | S4 | 201 | `{"id":1,"user_id":12345,"consignment_id":1424107,"reason":"Customer changed their mind","status":"pending","created_at":"2026-09-20T23:11:45.000000Z","updated_at":"2026-09-20T23:11:45.000000Z"}` |
| `return.422.json` | inferred | 422 | `{"status":422,"message":"A return request is not allowed for a delivered parcel."}` |
| `payments.list.json` | S4 | 200 | `{"status":1,"alertClass":"success","message":"Fetched successfully!","payments":[{"payment_id":"SFC-88213","amount":12450,"method":"bKash","due_bills":0,"paid_bills":3200,"charges":124,"total":12450,"status_label":"Paid","created_at":"2026-09-18 11:04:22","ready_at":"2026-09-18 12:00:00","paid_at":"2026-09-19 10:31:07"}]}` |

`booking_input.sample.json` body: `{"invoice":"SL-1A2B3C4D","recipient":{"name":"Rahim Uddin","phone":"+880 1712-345678","altPhone":null,"email":null,"address":"House 12, Road 5, Dhanmondi, Dhaka-1209"},"codAmount":1060,"note":"Call before delivery","defaultNote":null,"itemDescription":"2x T-Shirt (L)","totalLot":2,"deliveryType":"home","exchange":false}`

`html_gateway_error.html`: `<html><head><title>502 Bad Gateway</title></head><body><h1>502 Bad Gateway</h1></body></html>`

**Loader interface** (`tests/fixtures/steadfast/index.js`)
```js
const TEST_BASE_URL = "https://steadfast.test.example/api/v1";
const TEST_KEYS = { apiKey: "sf-test-api-key-0123456789abcdefABCD", secretKey: "sf-test-secret-0123456789ab" };
const S4_STATUSES = [/* the 12, in the order of Global Constraints */];
const S4_RETURN_STATUSES = [/* the 6, "proccessing" spelling */];
loadFixture(name)        // name without ".json" → deep copy {source, httpStatus?, body}; unknown name → throws Error(`Unknown Steadfast fixture: ${name}`)
statusFixture(status)    // → {source:"S4", httpStatus:200, body:{status:200, delivery_status: status}}
htmlGatewayError()       // → the .html file as a string
fixtureNames()           // → sorted names of every .json in the folder (without extension)
module.exports = { TEST_BASE_URL, TEST_KEYS, S4_STATUSES, S4_RETURN_STATUSES, loadFixture, statusFixture, htmlGatewayError, fixtureNames };
```
Use `fs` and `path`, and deep-copy with `JSON.parse(JSON.stringify(...))` so tests cannot mutate shared fixtures. Jest does not treat `index.js` as a test file: the default `testMatch` needs `.test.js`.

**Test cases** (`tests/unit/steadfastFixtures.test.js`)
1. `fixtureNames()` contains every name in the table above (23 JSON files).
2. Every fixture has `source` ∈ {`S4`, `inferred`}. Every response fixture (all but `booking_input.sample` and `create_order.request`) has an integer `httpStatus`.
3. `loadFixture("create_order.success")` returns a copy: mutating `body.status` does not change a second `loadFixture` call.
4. `loadFixture("nope")` throws `/Unknown Steadfast fixture/`.
5. `statusFixture("hold").body` equals `{status:200, delivery_status:"hold"}`.
6. `S4_STATUSES` has length 12 with exactly 4 entries ending in `_approval_pending`. `S4_RETURN_STATUSES` has length 6 and every entry contains `proccessing`, `rider_assigned` or `received`.
7. `htmlGatewayError()` starts with `<html>`.
8. No fixture file contains `TEST_KEYS.apiKey`, `TEST_KEYS.secretKey`, `Api-Key` or `Secret-Key`.

**TDD steps:** write the test, then run `npx jest tests/unit/steadfastFixtures.test.js` (it fails: module not found). Create the loader and the files, then run it again (green).

**Acceptance:** all 8 cases pass. The fixtures hold no real credentials or real personal data.

**Commit:** `test(courier): add Steadfast fixtures from the portal guide (S4)`

## Task 2: CourierProvider interface and registry

**Goal:** Add a provider-neutral contract (ADR-002) and a registry, so later services ask `getProvider("steadfast")` and never branch on a provider name.

**Files to create**
- `backend/src/service/couriers/providers/CourierProvider.js`
- `backend/src/service/couriers/providers/index.js`
- Test: `backend/tests/unit/courierProviderRegistry.test.js`

**Public interface: `CourierProvider.js`**
```js
const SHIPMENT_STATUSES = ["booking","booked","unknown_booking","failed","in_transit","on_hold",
  "awaiting_approval","delivered","partially_delivered","cancelled","exception"];
const SHIPMENT_BUCKETS = ["booked","in_transit","awaiting_approval","final","returning","returned","exception"];
const DEFAULT_CAPABILITIES = Object.freeze({ cancel:false, sandbox:false, bulk:"none", bulkMax:0,
  returnRequest:"none", chargeQuote:false, balance:false, payouts:false, webhookAuth:"none", weightUnit:null });

class CourierProvider {
  get name()                              // throws Error("CourierProvider subclasses must define name")
  validate(input)                         // → {ok:true, fields:{}} by default
  async book(ctx, input)                  // all below: throw notSupported(this, "<method>")
  async bookMany(ctx, inputs)
  async getStatus(ctx, ref)
  async getTracking(ctx, ref)
  async findByInvoice(ctx, invoice)
  async getReturnProgress(ctx, ref)
  async requestReturn(ctx, ref, reason)
  async listCancelRequests(ctx, page)
  async listReturns(ctx, page)
  async listPayouts(ctx, page)
  async getPayout(ctx, id)
  async getBalance(ctx)
  verifyWebhook(headers, rawBody, secrets) // throws notSupported (webhooks deferred)
  parseWebhook(headers, body)              // throws notSupported
  mapStatus(providerStatus)                // → {status:"exception", bucket:"exception", final:false, confirmed:false, recognised:false}
  capabilities()                           // → {...DEFAULT_CAPABILITIES}
}
// notSupported(provider, method) → customError(`${method} is not supported by ${provider.name}`, 422, "ACTION_NOT_SUPPORTED")
module.exports = { CourierProvider, SHIPMENT_STATUSES, SHIPMENT_BUCKETS, DEFAULT_CAPABILITIES };
```
Copy the JSDoc typedefs for `BookingInput`, `BookingResult` and `ctx` from backend-design §1 into the file. Use them exactly as written there, with three additions to BookingInput: `defaultNote?: string|null`, `exchange?: boolean`, and `recipient.altPhone|email` may be `null`. `ctx` is `{tenantId, credentials:{apiKey, secretKey}, baseUrl, shipmentId?, batchId?}`.

Note on buckets: status-lifecycle.md calls the last bucket "needs_attention". Its code value is `exception` (UI label "Needs attention"). The pre-booking statuses `booking`, `unknown_booking` and `failed` have no provider bucket; the Sprint 2 DTO decides.

**Public interface: `providers/index.js`**
```js
registerProvider(provider)   // provider must be instanceof CourierProvider with a non-empty name; duplicate name → throws Error(`Courier provider already registered: ${name}`)
getProvider(name)            // case-insensitive; resolves registered first, then BUILT_IN lazy loaders; unknown →
                             // customError(`Unknown courier provider: ${name}`, 422, "COURIER_UNKNOWN_PROVIDER")
hasProvider(name)            // boolean
listProviders()              // sorted names (registered + BUILT_IN keys)
// const BUILT_IN = {};      // name → () => provider instance; Task 9 adds steadfast
module.exports = { registerProvider, getProvider, hasProvider, listProviders };
```

**Test cases** (wrap each in `jest.isolateModules` so the registry starts empty)
1. A subclass `class Fake extends CourierProvider { get name(){return "fake"} }`: `registerProvider(new Fake())`, then `getProvider("FAKE").name === "fake"`, `hasProvider("fake") === true`, and `listProviders()` includes `"fake"`.
2. Registering the same name twice throws `/already registered/`.
3. `registerProvider({name:"x"})` (not an instance) throws.
4. `getProvider("dhl")` rejects synchronously with `code === "COURIER_UNKNOWN_PROVIDER"` and `statusCode === 422`.
5. `await new Fake().book({}, {})` rejects with `code "ACTION_NOT_SUPPORTED"`, message `"book is not supported by fake"`. Repeat for `getTracking`, `listPayouts` and `getBalance`.
6. `new Fake().verifyWebhook({}, Buffer.from(""), {})` throws `ACTION_NOT_SUPPORTED`.
7. `new Fake().mapStatus("anything")` returns `{status:"exception", bucket:"exception", final:false, confirmed:false, recognised:false}`.
8. `new Fake().capabilities()` deep-equals `DEFAULT_CAPABILITIES` and is not the same object (mutation-safe).
9. `new CourierProvider().name` throws.
10. `SHIPMENT_STATUSES` has length 11 and `SHIPMENT_BUCKETS` has length 7. Assert both exact arrays.

**TDD steps:** write the test, then `npx jest tests/unit/courierProviderRegistry.test.js` (fails). Implement and run again (green).

**Acceptance:** all cases pass. Neither file requires a model, mongoose or axios.

**Commit:** `feat(courier): add CourierProvider interface and provider registry`

## Task 3: Steadfast status mapping (`steadfastStatus.js`)

**Goal:** Build one table that turns any Steadfast status string into our status and bucket. It never throws, and `_approval_pending` is never final (ADR-016).

**Files**
- Create: `backend/src/service/couriers/providers/steadfast/steadfastStatus.js`
- Test: `backend/tests/unit/steadfastStatus.test.js`

**Public interface**
```js
const STEADFAST_STATUSES          // the 12, frozen array
const STEADFAST_RETURN_STATUSES   // the 6, frozen array, "proccessing" spelling
const APPROVAL_PENDING_STATUSES   // the 4 "_approval_pending", frozen
mapStatus(providerStatus) → {
  providerStatus: string|null,   // normalised input (trimmed, lower-cased) or null when not a non-empty string
  status: one of SHIPMENT_STATUSES,
  bucket: one of SHIPMENT_BUCKETS,
  final: boolean,                // true only for delivered, partial_delivered, cancelled and the 6 return statuses
  confirmed: boolean,            // Steadfast confirmed the outcome; false for every _approval_pending, exceptional, unknown, unrecognised
  recognised: boolean,
  reportedOutcome?: "delivered"|"partially_delivered"|"cancelled",   // only on the 3 matching _approval_pending
  awaitsReturn?: true,                                                // partial_delivered, cancelled
  returnProgress?: { stage: "processing"|"rider_assigned"|"received", origin: "cancelled"|"partially_delivered" }  // return statuses only
}
isReturnStatus(s) → boolean
module.exports = { STEADFAST_STATUSES, STEADFAST_RETURN_STATUSES, APPROVAL_PENDING_STATUSES, mapStatus, isReturnStatus };
```
Import `SHIPMENT_STATUSES` and `SHIPMENT_BUCKETS` from `../CourierProvider` to validate the table at load time: every value in the table must be in them, otherwise throw at require time.

**Exact table**

| Steadfast | status | bucket | final | confirmed | extra |
|---|---|---|---|---|---|
| `in_review` | booked | booked | false | true | |
| `pending` | in_transit | in_transit | false | true | |
| `hold` | on_hold | in_transit | false | true | |
| `delivered_approval_pending` | awaiting_approval | awaiting_approval | false | false | reportedOutcome `delivered` |
| `partial_delivered_approval_pending` | awaiting_approval | awaiting_approval | false | false | reportedOutcome `partially_delivered` |
| `cancelled_approval_pending` | awaiting_approval | awaiting_approval | false | false | reportedOutcome `cancelled` |
| `unknown_approval_pending` | exception | exception | false | false | |
| `delivered` | delivered | final | true | true | |
| `partial_delivered` | partially_delivered | final | true | true | awaitsReturn |
| `cancelled` | cancelled | final | true | true | awaitsReturn |
| `exceptional` | exception | exception | false | false | |
| `unknown` | exception | exception | false | false | |
| `partial_delivered_return_proccessing` | partially_delivered | returning | true | true | returnProgress {processing, partially_delivered} |
| `partial_delivered_return_rider_assigned` | partially_delivered | returning | true | true | {rider_assigned, partially_delivered} |
| `partial_delivered_return_received` | partially_delivered | returned | true | true | {received, partially_delivered} |
| `cancelled_return_proccessing` | cancelled | returning | true | true | {processing, cancelled} |
| `cancelled_return_rider_assigned` | cancelled | returning | true | true | {rider_assigned, cancelled} |
| `cancelled_return_received` | cancelled | returned | true | true | {received, cancelled} |
| anything else | exception | exception | false | false | recognised false |

A return status keeps the final status (`cancelled` or `partially_delivered`) and only moves the bucket. A return is not a regression (backend-design §3).

**Test cases**
1. `it.each` over `S4_STATUSES` from the fixtures loader: `mapStatus(s).recognised === true` and `SHIPMENT_STATUSES` includes `status`.
2. `it.each` over `APPROVAL_PENDING_STATUSES`: `final === false`, `confirmed === false`, and `bucket` is not `final`.
3. Each row of the table above is asserted with `toEqual` on the full object, using the 18 rows as `it.each` rows.
4. `STEADFAST_STATUSES` deep-equals `S4_STATUSES`, and `STEADFAST_RETURN_STATUSES` deep-equals `S4_RETURN_STATUSES` (this catches drift against the fixtures).
5. Unknown values `"cancelled_return_processing"` (correct English spelling), `"shipped"`, `""`, `"   "`, `null`, `undefined` and `42` all give `status:"exception"`, `bucket:"exception"`, `recognised:false`, `final:false` and do not throw. `providerStatus` is `"cancelled_return_processing"` / `"shipped"` for the strings and `null` for the others.
6. `mapStatus("  Delivered ")` returns the `delivered` row with `providerStatus:"delivered"`.
7. `isReturnStatus("cancelled_return_received") === true` and `isReturnStatus("cancelled") === false`.
8. Mutating a returned object does not affect the next call. Return a fresh object each time.

**TDD steps:** write the test, then `npx jest tests/unit/steadfastStatus.test.js` (fails). Implement and run again (green).

**Acceptance:** every S4 status maps to a bucket. `_approval_pending` never maps to a final bucket. Unknown values map to `exception`. The file has no I/O.

**Commit:** `feat(courier): map Steadfast statuses to shipment statuses and buckets (ADR-016)`

## Task 4: Steadfast mapper (`steadfastMapper.js`)

**Goal:** Turn a BookingInput into the exact `create_order` payload. Validate every S4 limit and **refuse** instead of truncating. Strip `{ } ; < > $` ourselves. Also provide the pure helpers Sprint 2 uses to build BookingInput from an Order.

**Files**
- Create: `backend/src/service/couriers/providers/steadfast/steadfastMapper.js`
- Test: `backend/tests/unit/steadfastMapper.test.js`

**Public interface**
```js
LIMITS = { invoice:100, name:100, address:490, note:480, itemDescription:255, codMax:1000000 }
INVOICE_PATTERN = /^[A-Za-z0-9_-]{1,100}$/
BD_MOBILE = /^01[3-9]\d{8}$/
sanitizeText(value)        // String(value ?? ""), each of { } ; < > $ → " ", /\s+/g → " ", trim
normalizePhone(value)      // strip spaces - ( ) . ; leading "+880" or "880" → "0"; returns the digits string ("" when value empty)
isValidPhone(value)        // BD_MOBILE.test(normalizePhone(value))
roundMoney(x)              // Math.round(x * 100) / 100
buildInvoice(base, rebook = 0)   // rebook 0 → base; n ≥ 1 → `${base}-R${n}`; does not validate
composeNote(customerNote, defaultNote)
   // both sanitised; empty parts dropped; joined " | " as `${default} | ${customer}`.
   // If the joined text > 480 code points: shorten the DEFAULT note first (cut to fit, trimmed);
   // if no room remains, drop it. Customer note alone > 480 → returned unchanged (validate refuses it).
buildItemDescription(lines)      // lines [{name, quantity, variant?}] → "2x T-Shirt (L), 1x Cap"; quantity default 1;
                                 // variant appended " (<variant>)" when set; result > 255 → first 252 code points + "..."
buildAddress({address, city, postalCode})
                                 // sanitised address; append ", <city>" and ", <postalCode>" only when not already contained (case-insensitive)
computeCodAmount({paymentMethod, paymentStatus, finalAmount, paidAmount = 0})
   // "cod" → roundMoney(finalAmount - paidAmount); "sslcommerz" && paymentStatus === "success" → 0;
   // "sslcommerz" otherwise → {ok:false, reason:"UNPAID_ONLINE_ORDER"};
   // non-finite or result < 0 or > 1,000,000 → {ok:false, reason:"INVALID_AMOUNT"}; success → {ok:true, codAmount}
validate(input)            // → {ok, fields, warnings}  (same rules as toCreateOrderPayload, no payload)
toCreateOrderPayload(input)
   // → {ok:true, payload, warnings:string[]} | {ok:false, fields:{[path]: message}, warnings:string[]}
   // never throws; collects ALL field errors
module.exports = { LIMITS, INVOICE_PATTERN, BD_MOBILE, sanitizeText, normalizePhone, isValidPhone, roundMoney,
  buildInvoice, composeNote, buildItemDescription, buildAddress, computeCodAmount, validate, toCreateOrderPayload };
```

**Rules in `toCreateOrderPayload`.** Error keys are camelCase paths. The message strings are exact.

| Field path | Rule | Message on failure |
|---|---|---|
| `invoice` | String, matches `INVOICE_PATTERN` (no sanitising) | `Invoice must be 1-100 letters, digits, "-" or "_"` |
| `recipient.name` | `sanitizeText`; 1–100 code points | `Recipient name is required` / `Recipient name must be at most 100 characters` |
| `recipient.phone` | `normalizePhone`, then matches `BD_MOBILE` | `Recipient phone must be a Bangladeshi mobile number (11 digits starting 01)` |
| `recipient.altPhone` | Optional. Normalised; omitted when empty, equal to the primary phone, or invalid. Invalid adds a warning `alternative phone dropped: not a Bangladeshi mobile number` | — |
| `recipient.email` | Optional. Sent only when it matches `/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/`. Otherwise dropped with warning `email dropped: invalid address` | — |
| `recipient.address` | `sanitizeText`; 1–490 code points. Under 10 code points adds warning `address is shorter than 10 characters` | `Recipient address is required` / `Recipient address must be at most 490 characters (Steadfast would cut it)` |
| `note` | `composeNote(input.note, input.defaultNote)`; ≤ 480. Omitted when empty | `Note must be at most 480 characters` |
| `itemDescription` | Optional, trimmed, ≤ 255, **refused** if longer (only `buildItemDescription` cuts, because that text is ours). Omitted when empty | `Item description must be at most 255 characters` |
| `codAmount` | `typeof === "number"`, finite, 0 ≤ x ≤ 1,000,000; sent as `roundMoney(x)` | `COD amount must be a number from 0 to 1,000,000` |
| `totalLot` | Optional. Integer ≥ 1 when present. Omitted when null or undefined | `Total lot must be a whole number of at least 1` |
| `deliveryType` | `"home"` → 0, `"hub"` → 1. Undefined → 0 | `Delivery type must be home or hub` |
| `exchange` | `true` → `exchange: true`; otherwise the key is omitted | — |

Payload keys (snake_case only here): `invoice`, `recipient_name`, `recipient_phone`, `alternative_phone?`, `recipient_email?`, `recipient_address`, `cod_amount`, `note?`, `item_description?`, `total_lot?`, `delivery_type`, `exchange?`. Optional keys are **omitted** when absent, never sent as `null`.

**Test cases**
1. **Fixture match (sprint acceptance):** `toCreateOrderPayload(loadFixture("booking_input.sample").body)` returns `{ok:true, warnings:[]}`, and `payload` `toEqual`s `loadFixture("create_order.request").body`.
2. Phone normalisation: `"+8801712345678"`, `"8801712345678"`, `"017-1234 5678"` and `"(017) 1234.5678"` all give `"01712345678"`. `"01212345678"`, `"0171234567"` and `"1712345678"` are invalid.
3. Address of 490 `"a"` is accepted. Address of 491 is refused with key `recipient.address` and no payload. Address `"House 1 <b>; Road $2 {x}"` is sent as `"House 1 b Road 2 x"`.
4. Name `"<>"` is refused (`Recipient name is required`). Name of 101 code points is refused. A Bengali name of 100 code points is accepted.
5. Invoice `"SL#12"` and `"a".repeat(101)` are refused. `"SL-1A2B_3"` is accepted. `buildInvoice("SL-1A2B3C4D", 2) === "SL-1A2B3C4D-R2"`, and `buildInvoice("SL-1A2B3C4D") === "SL-1A2B3C4D"`.
6. Note: `composeNote("Call me", "Fragile")` gives `"Fragile | Call me"`. A default note of 300 chars with a customer note of 300 chars gives a result of length ≤ 480 that ends with the full customer note. A customer note of 481 chars makes `toCreateOrderPayload` refuse with `note`. `composeNote(null, null)` gives `""`, and the payload has no `note` key.
7. Item description: `buildItemDescription([{name:"T-Shirt", quantity:2, variant:"L"},{name:"Cap"}])` gives `"2x T-Shirt (L), 1x Cap"`. A long list gives exactly 255 code points ending in `"..."`. An input `itemDescription` of 256 chars is refused.
8. COD: `1060.456` is sent as `1060.46`. `0` is accepted. `-1`, `1000000.01`, `"1060"` (string) and `NaN` are refused with key `codAmount`. Exactly `1000000` is accepted.
9. `computeCodAmount`: `{cod, Pending, 1500, paidAmount:60}` gives `{ok:true, codAmount:1440}`. `{sslcommerz, success, 1500}` gives `{ok:true, codAmount:0}`. `{sslcommerz, Pending, 1500}` gives `{ok:false, reason:"UNPAID_ONLINE_ORDER"}`. `{cod, …, 100, paidAmount:200}` gives `INVALID_AMOUNT`.
10. `deliveryType:"hub"` gives `delivery_type:1`. `"express"` is refused. Missing gives `0`.
11. `altPhone` equal to the primary is omitted. An invalid `altPhone` is omitted with a warning. A valid different one is sent as `alternative_phone`.
12. Email `"rahim@example"` is dropped with a warning. `"rahim@example.com"` is sent as `recipient_email`.
13. `totalLot: 0` and `1.5` are refused. Absent `totalLot` means no `total_lot` key.
14. Several bad fields at once (phone, address and COD) give all three keys in `fields`.
15. `toCreateOrderPayload(undefined)` and `({})` return `ok:false` with `invoice`, `recipient.name`, `recipient.phone`, `recipient.address` and `codAmount` errors, and do not throw.
16. `buildAddress({address:"House 12, Road 5, Dhanmondi", city:"Dhaka", postalCode:"1209"})` gives `"House 12, Road 5, Dhanmondi, Dhaka, 1209"`. `buildAddress({address:"House 12, Dhaka-1209", city:"dhaka", postalCode:"1209"})` gives `"House 12, Dhaka-1209"`.
17. `validate(input)` returns the same `fields` and `warnings` as `toCreateOrderPayload`, with no payload.

**TDD steps:** write the test, then `npx jest tests/unit/steadfastMapper.test.js` (fails). Implement and run again (green).

**Acceptance:**
- All cases pass.
- The mapper produces exactly the create-order.md payload for the fixture order.
- No value Steadfast would truncate or alter is ever in a successful payload.
- The file has no I/O and no `require` of axios, models or redis.

**Commit:** `feat(courier): map bookings to Steadfast create_order payloads, refusing values Steadfast would truncate`

## Task 5: Courier log line and redaction helper (`courierLog.js`)

**Goal:** Provide one place that formats courier log lines and redacts objects, so no courier code ever prints a header or key. `steadfastClient.js` uses it in Task 8; `CourierApiLog` uses `redact` in Sprint 2.

**Files**
- Create: `backend/src/service/couriers/courierLog.js`
- Test: `backend/tests/unit/courierLog.test.js`

**Public interface**
```js
formatCallLine({ provider, operation, httpStatus, ms, shipmentId, errorCode, attempt })
  // → `[Courier:${provider}] ${operation} ${httpStatus ?? "ERR"} ${Math.round(ms)}ms shipment=${shipmentId || "-"}`
  //   + (errorCode ? ` code=${errorCode}` : "") + (attempt > 1 ? ` attempt=${attempt}` : "")
logCall(fields)       // console.log(formatCallLine(fields)) when !fields.errorCode, else console.warn(...); exactly ONE string argument
maskPhone(value)      // string of ≥ 5 chars → first 2 + "*" × (len − 4) + last 2  ("01712345678" → "01*******78"); otherwise unchanged
redact(value)         // deep copy; any key matching /^(api[-_]?key|secret[-_]?key|authorization|x-signature|password|token|webhook[-_]?token|secret)$/i
                      //   → "[redacted]"; keys recipient_phone, alternative_phone, phone, contact_number with string value → maskPhone;
                      //   arrays mapped; depth > 8 → "[depth]"; non-plain objects (Buffer, Error) → "[object]"
module.exports = { formatCallLine, logCall, maskPhone, redact };
```

**Test cases**
1. `formatCallLine({provider:"steadfast", operation:"create_order", httpStatus:200, ms:123.4, shipmentId:"abc"})` gives `"[Courier:steadfast] create_order 200 123ms shipment=abc"`.
2. With `httpStatus:null, errorCode:"COURIER_UNAVAILABLE", attempt:2` and no shipmentId, the line ends `"ERR 0ms shipment=- code=COURIER_UNAVAILABLE attempt=2"` (with `ms:0`).
3. `logCall` uses `console.log` on success and `console.warn` on error. Check with `jest.spyOn`; the spy is called once with one string argument.
4. `redact({ "Api-Key":"k", headers:{ "Secret-Key":"s", Authorization:"Bearer t" }, recipient_phone:"01712345678", nested:[{ token:"x", note:"ok" }] })` gives `{ "Api-Key":"[redacted]", headers:{ "Secret-Key":"[redacted]", Authorization:"[redacted]" }, recipient_phone:"01*******78", nested:[{ token:"[redacted]", note:"ok" }] }`. The input object is unchanged.
5. `redact(Buffer.from("a"))` gives `"[object]"`. A 10-deep nested object is cut at `"[depth]"`. `redact("plain")` gives `"plain"`. `redact(null)` gives `null`.
6. `maskPhone("123")` gives `"123"`.

**TDD steps:** write the test, then `npx jest tests/unit/courierLog.test.js` (fails). Implement and run again (green).

**Acceptance:** all cases pass. The module never logs anything except the formatted string.

**Commit:** `feat(courier): add redaction and one-line call logging for courier HTTP`

## Task 6: Key-pause store and rate-limiter stub

**Goal:** Use Redis to remember a 60-minute Steadfast key lock-out (429) and a provider-wide suspension (`SERVICE_TEMPORARILY_SUSPENDED`), following the existing `RedisTokenStore` pattern (lazy `require("../../config/redis.config").cache`). Also add the rate-limiter contract as a no-op stub; the real token bucket comes in a later sprint.

**Files**
- Create: `backend/src/service/couriers/courierPauseStore.js`
- Create: `backend/src/service/couriers/courierRateLimiter.js`
- Tests: `backend/tests/unit/courierPauseStore.test.js`, `backend/tests/unit/courierRateLimiter.test.js`

**Public interface: `courierPauseStore.js`**
```js
keyFingerprint(apiKey)   // crypto sha256(apiKey) hex .slice(0, 16); throws Error when apiKey is not a non-empty string
createPauseStore({ redis } = {})  // redis defaults to require("../../config/redis.config").cache, resolved lazily on first use
  → {
    getKeyPause(provider, keyHash)            // → {reason, until: Date} | null   (expired `until` ≤ Date.now() → null)
    setKeyPause(provider, keyHash, {reason, until})   // reason ∈ "lockout"; SET key JSON {reason, until: ISO} "EX" max(1, ceil((until − now)/1000))
    clearKeyPause(provider, keyHash)
    getProviderSuspension(provider)           // → {message, at: Date} | null
    setProviderSuspension(provider, {message, at})    // SET without TTL (cleared by the probe job — see Deferred)
    clearProviderSuspension(provider)
  }
// Keys: `p:courier:${provider}:pause:${keyHash}` and `p:courier:${provider}:suspended`
// Fail-open: any redis error in get* → console.warn("[Courier:pause] redis unavailable") and return null; in set*/clear* → same warn, resolve.
// The raw API key is never written to Redis or to logs.
module.exports = { keyFingerprint, createPauseStore };
```

**Public interface: `courierRateLimiter.js`**
```js
createRateLimiter({ rpm = Number(process.env.COURIER_STEADFAST_RPM_PER_KEY) || 800 } = {})
  → { rpm, acquire: async (keyHash) => undefined }
// Contract (documented in a comment): acquire resolves when a call may be made, or rejects with
// customError("Courier rate limit reached locally", 503, "RATE_LIMITED_LOCAL") after waiting at most 2 s.
// Sprint 1 stub: always resolves. Real Redis token bucket `courier:rl:<keyHash>` is deferred.
module.exports = { createRateLimiter };
```

**Test cases: pause store** (inject `redis: require("../mocks/redisCache").cache`; call `__reset()` in `beforeEach`; use `jest.useFakeTimers({ now: new Date("2026-12-22T10:00:00Z") })` and `jest.setSystemTime` to move the clock; restore real timers in `afterEach`)
1. `keyFingerprint("sf-test-api-key-0123456789abcdefABCD")` is 16 lowercase hex characters, the same for the same input and different for another key. `keyFingerprint("")` throws.
2. `setKeyPause("steadfast", h, {reason:"lockout", until: now+60min})`, then `getKeyPause` returns `{reason:"lockout", until: Date(now+60min)}`. The mock key `p:courier:steadfast:pause:<h>` exists with a TTL of 3600 (`cache.ttl`).
3. After `setSystemTime(now + 60min + 1s)`, `getKeyPause` returns `null`.
4. `clearKeyPause` removes it.
5. Setting a suspension, then `getProviderSuspension("steadfast")` returns `{message, at: Date}` and the key has TTL `-1` (no expiry). Clearing returns `null`.
6. Fail-open: a redis stub whose methods reject means `getKeyPause` resolves `null`, `setKeyPause` resolves, and `console.warn` was called with `"[Courier:pause] redis unavailable"` only.
7. No value stored in the mock contains the raw API key. Scan the mock map through `get` of each key you created.

**Test cases: rate limiter**
1. `createRateLimiter().rpm === 800` when the env var is unset. `createRateLimiter({rpm:5}).rpm === 5`.
2. `await expect(limiter.acquire("abc")).resolves.toBeUndefined()`.

**TDD steps:** write both tests, then `npx jest tests/unit/courierPauseStore.test.js tests/unit/courierRateLimiter.test.js` (fails). Implement and run again (green).

**Acceptance:**
- Both test files pass.
- Requiring either module opens no Redis connection; the redis client is resolved lazily.
- No raw key is stored.

**Commit:** `feat(courier): add Redis key-pause store and rate limiter stub for courier calls`

## Task 7: Steadfast response normaliser and bulk-result parser (`steadfastResponse.js`)

**Goal:** Turn every Steadfast answer (JSON, HTML, any HTTP status) into one envelope. Detect the service-disruption codes, duplicate invoices, `/payments` `status:1` and `service_alert`. Parse both bulk item formats. This is pure code that the client (Task 8) calls.

**Files**
- Create: `backend/src/service/couriers/providers/steadfast/steadfastResponse.js`
- Test: `backend/tests/unit/steadfastResponse.test.js`

**Public interface**
```js
/** Envelope:
 * { ok: boolean, httpStatus: number|null, data: object|null,
 *   error: null | { code, providerCode: string|null, message: string, fields: object|null, retryable: boolean },
 *   serviceAlert: null | { code: string|null, message: string },
 *   uncertain: boolean }   // true = Steadfast may have acted; a write must be reconciled, not resent blindly
 */
normalizeResponse({ operation, httpStatus, body }) → Envelope
networkFailure(errCode) → Envelope   // {ok:false, httpStatus:null, data:null, error:{code:"COURIER_UNAVAILABLE",
                                     //  providerCode: errCode || "NETWORK_ERROR", message:"Steadfast did not answer (timeout or network error)",
                                     //  fields:null, retryable:true}, serviceAlert:null, uncertain:true}
parseBulkItems(body) → [{ invoice, ok, consignmentId: string|null, trackingCode: string|null, trackingLink: string|null,
                          providerStatus: "in_review"|null, errors: string[], duplicate: boolean }]
module.exports = { normalizeResponse, networkFailure, parseBulkItems };
```

**`normalizeResponse` algorithm (apply in this order)**
1. `body` is not a plain object (a string such as HTML, `null`, `undefined`, an array, or `""`): `ok:false`, error `{code:"COURIER_UNAVAILABLE", providerCode:"NON_JSON", message:"Steadfast answered with a non-JSON body", fields:null, retryable:true}`, `uncertain:true`, `data:null`.
2. `text = JSON.stringify(body)` includes `"SERVICE_TEMPORARILY_SUSPENDED"`: error `{code:"COURIER_SUSPENDED", providerCode:"SERVICE_TEMPORARILY_SUSPENDED", message: body.message || "Steadfast has suspended this service", retryable:false}`, `uncertain:false`.
3. `text` includes `"SERVICE_AVAILABILITY_UNAVAILABLE"`: error `{code:"COURIER_UNAVAILABLE", providerCode:"SERVICE_AVAILABILITY_UNAVAILABLE", message: body.message || "Steadfast is briefly unavailable", retryable: body.retryable !== false}`, `uncertain:true`.
4. `effective = (typeof body.status === "number" && body.status >= 400) ? body.status : httpStatus`.
5. `effective === 401`: `COURIER_AUTH_FAILED`. `403`: `COURIER_ACCOUNT_RESTRICTED`. `429`: `COURIER_RATE_LIMITED`. All have `retryable:false`, `uncertain:false`, `providerCode: String(effective)`, and `message: body.message || "<fixed text>"`.
6. `effective >= 500`: `COURIER_UNAVAILABLE`, `retryable:true`, `uncertain:true`.
7. Success rules by `operation` (requires `httpStatus` 2xx):
   - `payments`: `body.status === 1`.
   - `payment`: `body.status === 1 || body.status === 200 || body.status === undefined`.
   - `create_return_request`: `body.id != null`.
   - `create_order`: `body.status === 200 && body.consignment?.consignment_id != null`.
   - `bulk_order_extended`: `body.status === 200 && Array.isArray(body.data)`.
   - default: `body.status === 200 || body.status === undefined`.
   
   On success the result is `{ok:true, httpStatus, data: body, error:null, serviceAlert, uncertain:false}`. `serviceAlert` is `{code: body.service_alert.code ?? null, message: body.service_alert.message ?? String(body.service_alert)}` when `body.service_alert` is present; otherwise `null`.
8. `effective` is 400, 404, 409 or 422 (4xx):
   - `fields = isPlainObject(body.errors) ? body.errors : null`.
   - If `text` includes `THIS_INVOICE_ALREADY_EXISTS`, or any `fields.invoice` message matches `/already (exists|been taken)/i`, the error is `{code:"COURIER_DUPLICATE_INVOICE", providerCode:"THIS_INVOICE_ALREADY_EXISTS", retryable:false}` with `uncertain:true`.
   - Otherwise, `404` gives `COURIER_NOT_FOUND`.
   - Otherwise the code is `COURIER_VALIDATION_FAILED`, with `message: body.message || first field message || "Steadfast rejected the request"`, `fields`, `retryable:false` and `uncertain:false`.
9. Anything else (2xx that fails the step 7 rule, e.g. a create_order 200 without consignment_id): `COURIER_UNAVAILABLE`, `providerCode:"UNEXPECTED_BODY"`, `retryable:true`, `uncertain:true`.

`message` is never built from request data, so a key cannot leak back into it.

**`parseBulkItems` rules:** `body.data` is not an array → `[]`. Per item:
- `ok = item.status === "success" && item.consignment_id != null`.
- `consignmentId = item.consignment_id != null ? String(item.consignment_id) : null`.
- `errors`: an array maps to strings. A string goes through `JSON.parse`; an array result maps to strings, and a parse failure gives `[raw]`. `null` or absent gives `[]`.
- `duplicate = errors.some(e => /THIS_INVOICE_ALREADY_EXISTS|already (exists|been taken)/i.test(e))`.
- `providerStatus = ok ? "in_review" : null`.

**Test cases** (bodies from the fixtures loader)
1. `create_order.success` (200) gives `ok:true`, `serviceAlert:null`, `uncertain:false`, and `data.consignment.consignment_id === 1424107`.
2. `create_order.service_alert` gives `ok:true` and `serviceAlert:{code:"DELAYED_DELIVERY", message:"Deliveries may be delayed in your area."}`.
3. `create_order.400_errors` gives `COURIER_VALIDATION_FAILED`, `fields.recipient_phone[0] === "The recipient phone format is invalid."`, `uncertain:false`, `retryable:false`.
4. `create_order.401` gives `COURIER_AUTH_FAILED`. `403_kyc` gives `COURIER_ACCOUNT_RESTRICTED`. `429_lockout` gives `COURIER_RATE_LIMITED`. All are `retryable:false`.
5. `create_order.suspended` (503) gives `COURIER_SUSPENDED`, `uncertain:false`. The same body with httpStatus 200 also gives `COURIER_SUSPENDED` (detection is body-based).
6. `create_order.unavailable_retryable` gives `COURIER_UNAVAILABLE`, `providerCode:"SERVICE_AVAILABILITY_UNAVAILABLE"`, `retryable:true`, `uncertain:true`. With `retryable:false` in the body, `retryable` is `false`.
7. `create_order.duplicate` gives `COURIER_DUPLICATE_INVOICE`, `uncertain:true`. A body `{status:400, errors:{invoice:["The invoice has already been taken."]}}` gives the same.
8. `create_order.422` gives `COURIER_VALIDATION_FAILED` with `fields.cod_amount`.
9. HTTP 200 with body `{status:400, errors:{x:["bad"]}}` gives `COURIER_VALIDATION_FAILED` (body status wins).
10. HTML string (`htmlGatewayError()`) with httpStatus 502 gives `providerCode:"NON_JSON"`, `retryable:true`, `uncertain:true`. `""` with 200 and `null` with 200 give the same.
11. `500` with `{message:"Server Error"}` gives `COURIER_UNAVAILABLE`, `uncertain:true`.
12. `payments.list` with operation `payments` gives `ok:true`. The same body with operation `get_balance` gives `ok:false` (status 1 ≠ 200, `UNEXPECTED_BODY`). `balance` with `get_balance` gives `ok:true`.
13. `return.created` (201) with `create_return_request` gives `ok:true`. `return.422` gives `COURIER_VALIDATION_FAILED` with message `"A return request is not allowed for a delivered parcel."`.
14. `{status:200, message:"ok"}` with `create_order` (no consignment) gives `UNEXPECTED_BODY`, `uncertain:true`.
15. 404 `{message:"Not found"}` with `status_by_invoice` gives `COURIER_NOT_FOUND`.
16. `networkFailure("ECONNABORTED")` deep-equals the documented shape with `providerCode:"ECONNABORTED"`.
17. `parseBulkItems(bulk_extended.mixed.body)` gives two items. Find `SL-0001`: `ok:true`, `consignmentId:"1424107"`, `trackingCode:"15BAEB8A"`, `trackingLink`, `providerStatus:"in_review"`, `errors:[]`. Find `SL-0002`: `ok:false`, `errors:["The recipient phone format is invalid."]`, `duplicate:false`.
18. `parseBulkItems(bulk_legacy.mixed.body)` gives `SL-0002` with `errors:["THIS_INVOICE_ALREADY_EXISTS"]` and `duplicate:true`. An item with `error:"not json"` gives `errors:["not json"]`. `parseBulkItems({})` gives `[]`.

**TDD steps:** write the test, then `npx jest tests/unit/steadfastResponse.test.js` (fails). Implement and run again (green).

**Acceptance:** all cases pass. The module is pure (no axios, redis or models).

**Commit:** `feat(courier): normalise Steadfast responses and bulk results into one envelope`

## Task 8: Steadfast HTTP client (`steadfastClient.js`)

**Goal:** Build the only module that calls Steadfast. It handles timeouts, normalisation (Task 7), redacted one-line logs (Task 5), read retries, the 401/403/429/suspension stops and the key pause (Task 6), and the rate-limiter hook. Tests use nock only.

**Files**
- Create: `backend/src/service/couriers/providers/steadfast/steadfastClient.js`
- Test: `backend/tests/unit/steadfastClient.test.js`

**Public interface**
```js
createSteadfastClient({
  baseUrl, apiKey, secretKey,          // required; missing → throws customError("Steadfast is not configured for this store", 422, "COURIER_NOT_CONFIGURED")
  shipmentId = null,                   // only for log lines
  pauseStore = createPauseStore(),     // Task 6
  rateLimiter = createRateLimiter(),   // Task 6
  onAccountEvent = null,               // optional (event) => void|Promise; event: {type:"auth_failed"|"restricted"|"lockout"|"suspended", until?: Date, message?: string}
                                       // never receives keys; errors thrown by it are caught and ignored
  timeouts = { read: env COURIER_HTTP_READ_TIMEOUT_MS || 15000, write: env COURIER_HTTP_WRITE_TIMEOUT_MS || 30000, bulk: env COURIER_HTTP_BULK_TIMEOUT_MS || 60000 },
  lockoutMinutes = Number(process.env.COURIER_STEADFAST_LOCKOUT_PAUSE_MIN) || 60,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  random = Math.random,
  now = () => Date.now(),
}) → {
  keyHash,                                         // keyFingerprint(apiKey)
  ping(),                                          // GET  /ping                                   read   op "ping"
  createOrder(payload),                            // POST /create_order                           write  op "create_order"
  createOrdersBulk(items),                         // POST /create_order/bulk-order/extended {data:items}  bulk  op "bulk_order_extended"
                                                   //   items not an array, empty, or > 500 → throws customError(..., 422, "COURIER_VALIDATION_FAILED") without HTTP
  statusByCid(cid),                                // GET /status_by_cid/{cid}                     read   op "status_by_cid"
  statusByInvoice(invoice),                        // GET /status_by_invoice/{invoice}             read
  statusByTrackingCode(code),                      // GET /status_by_trackingcode/{code}           read
  statusWithReturnByCid(cid),                      // GET /status_with_return_status_by_cid/{cid}  read
  trackingsByInvoice(invoice),                     // GET /trackings_by_invoice/{invoice}          read
  getBalance(),                                    // GET /get_balance                             read
  listPayments({ page = 1, sort = "desc" } = {}),  // GET /payments?page&sort                      read   op "payments"
  getPayment(paymentId),                           // GET /payments/{id}                           read   op "payment"
  createReturnRequest({ consignmentId, invoice, trackingCode, reason }),  // POST /create_return_request write; sends exactly one of consignment_id|invoice|tracking_code (+ reason ≤ 500, else 422 COURIER_VALIDATION_FAILED, no HTTP)
  getReturnRequests({ page = 1 } = {}),            // GET /get_return_requests?page                read
  getParcelStates(state, { sort = "desc", perPage = 20, page = 1 } = {}),  // GET /parcel_states/{state}?sort&per_page&page; state ∉ {in_review, delivery_processing, cod_processing, return_requests} → 422 without HTTP
}
// every method resolves an Envelope (Task 7) or throws customError for the account-level stops below.
module.exports = { createSteadfastClient };
```

**Implementation rules**
- `axios.create({ baseURL: baseUrl.replace(/\/+$/, ""), headers: { "Api-Key": apiKey, "Secret-Key": secretKey, "Content-Type": "application/json", Accept: "application/json" }, validateStatus: () => true })`, created once per client. Do **not** set `responseType`: the default silent JSON parsing returns HTML as a string. Set the per-request `timeout` by kind.
- Path parameters go through `encodeURIComponent`.
- **Per call, in order:**
  1. `pause = await pauseStore.getKeyPause("steadfast", keyHash)`. If `pause && pause.until.getTime() > now()`, throw `COURIER_RATE_LIMITED` (503) with `err.data = { retryAt: pause.until.toISOString() }`. No HTTP. Compare `until` yourself; do not rely on TTL alone.
  2. Write or bulk kinds only: if `await pauseStore.getProviderSuspension("steadfast")` is set, throw `COURIER_SUSPENDED` (503) with `err.data = { alert: suspension.message }`. No HTTP. Reads continue, because the probe needs `get_balance`.
  3. `await rateLimiter.acquire(keyHash)`. A rejection propagates and no HTTP is made.
  4. Attempt loop. `maxAttempts` is 3 for read and 1 for write or bulk. Time each attempt.
     - If the HTTP call resolves, `env = normalizeResponse({operation, httpStatus: res.status, body: res.data})`.
     - If it throws (no response), `env = networkFailure(err.code)`. Never read `err.config`, `err.request` or `err.response.config`.
     - `logCall({provider:"steadfast", operation, httpStatus: env.httpStatus, ms, shipmentId, errorCode: env.error?.code, attempt})`.
     - `COURIER_AUTH_FAILED`: call `onAccountEvent({type:"auth_failed"})`, then throw `customError("Steadfast rejected the API key or secret key. Check both in the Steadfast portal (Tools > API).", 502, "COURIER_AUTH_FAILED")`.
     - `COURIER_ACCOUNT_RESTRICTED`: call `onAccountEvent({type:"restricted"})`, then throw `customError("Steadfast says this account is inactive or its KYC needs to be submitted.", 502, "COURIER_ACCOUNT_RESTRICTED")`.
     - `COURIER_RATE_LIMITED`: `until = new Date(now() + lockoutMinutes*60000)`, then `pauseStore.setKeyPause("steadfast", keyHash, {reason:"lockout", until})`, then `onAccountEvent({type:"lockout", until})`. Throw `customError("Steadfast has paused this key after too many attempts. Wait 60 minutes.", 503, "COURIER_RATE_LIMITED")` with `data.retryAt = until.toISOString()`.
     - `COURIER_SUSPENDED` (any kind): `pauseStore.setProviderSuspension("steadfast", {message: env.error.message, at: new Date(now())})`, then `onAccountEvent({type:"suspended", message})`. Throw `customError("Steadfast has temporarily suspended this service.", 503, "COURIER_SUSPENDED")` with `data.alert = env.error.message`.
     - For a read where `env.error?.retryable` is true and `attempt < 3`:
       - `delay = retryAfterMs(res?.headers?.["retry-after"]) ?? 500 * 2 ** (attempt - 1) + Math.floor(random() * 250)`.
       - Cap the delay at 10000 ms, `await sleep(delay)`, and continue.
       - `retryAfterMs` parses integer seconds, or an HTTP date relative to `now()`. It returns `null` when absent or invalid.
     - Otherwise return `env`. For reads, force `uncertain:false`.
- Thrown errors carry fixed messages only and never include keys.

**Test setup:**
- `const BASE = TEST_BASE_URL`, with nock host `https://steadfast.test.example` and paths prefixed `/api/v1`.
- Build each client with `TEST_KEYS`, `pauseStore = createPauseStore({ redis: require("../mocks/redisCache").cache })` (call `__reset()` in `beforeEach`), `sleep = jest.fn(async () => {})`, `random = () => 0`, `now = () => T` (a mutable `T`), and `onAccountEvent = jest.fn()`.
- Add `jest.mock("../../src/config/redis.config", () => require("../mocks/redisCache"))` as a guard.
- Spy `console.log`, `console.warn`, `console.error`, `console.info` and `console.debug` with `mockImplementation(() => {})` and keep every call's args.

**Test cases**
1. Headers: nock with `reqheaders: {"Api-Key": TEST_KEYS.apiKey, "Secret-Key": TEST_KEYS.secretKey}` on GET `/api/v1/get_balance` replies with the `balance` fixture. The call resolves `ok:true` with `data.current_balance === 12450`. `client.keyHash` has 16 hex chars.
2. `createOrder(loadFixture("create_order.request").body)`: nock `.post("/api/v1/create_order", expectedBody)` replies with the success fixture. Resolves `ok:true`.
3. Write not retried on 5xx: POST create_order replies 500 `{message:"Server Error"}` with `.times(2)` registered. The call resolves `ok:false`, `uncertain:true`, `error.code === "COURIER_UNAVAILABLE"`. Exactly one interceptor was consumed (`nock.pendingMocks().length === 1`) and `sleep` was not called.
4. Write timeout: `timeouts:{read:50, write:50, bulk:50}`. POST create_order `.delay(200)` replies 200. The call resolves `uncertain:true` with `providerCode` in {`ECONNABORTED`, `ETIMEDOUT`}, and there was one request.
5. Read retries: GET `/api/v1/status_by_cid/1424107` replies 502 (HTML) twice, then 200 `statusFixture("pending").body`. The call resolves `ok:true`. `sleep` was called with `500`, then `1000`.
6. Read retries exhausted: GET status_by_cid replies 503 `{message:"down"}` `.times(3)`. The call resolves `ok:false`, `uncertain:false`, code `COURIER_UNAVAILABLE`. `nock.isDone()` is true and `sleep` was called twice.
7. Retry-After: the first reply is 503 with header `Retry-After: 2`, then 200. `sleep` is called with `2000`. A header of `Retry-After: 60` gives `sleep(10000)` (the cap).
8. 401 never retried: GET get_balance replies 401 with fixture `create_order.401` body, registered `.times(3)`. The call rejects with `code "COURIER_AUTH_FAILED"` and `statusCode 502`. Two interceptors are still pending (one request was made). `onAccountEvent` was called with `{type:"auth_failed"}`.
9. 403: rejects `COURIER_ACCOUNT_RESTRICTED` and makes one request.
10. 429 sets the 60-minute pause:
    - A GET reply 429 makes the call reject with `COURIER_RATE_LIMITED`, `err.data.retryAt === new Date(T + 3600000).toISOString()`.
    - `pauseStore.getKeyPause("steadfast", client.keyHash)` returns `reason:"lockout"`.
    - A second call (no interceptor registered, net connect disabled) rejects with `COURIER_RATE_LIMITED` (not a nock error) and no request.
    - After `T += 3600001`, a new call with a 200 interceptor succeeds.
11. Suspension:
    - `createOrder` with the `create_order.suspended` fixture rejects `COURIER_SUSPENDED` with `err.data.alert === "Parcel booking is temporarily suspended."`.
    - The next `createOrder` rejects `COURIER_SUSPENDED` with no request.
    - The next `getBalance` (read) still calls Steadfast (nock 200) and succeeds.
    - After `pauseStore.clearProviderSuspension("steadfast")`, `createOrder` calls Steadfast again.
12. `SERVICE_AVAILABILITY_UNAVAILABLE` on write: resolves (does not throw) `ok:false`, `uncertain:true`, `error.retryable:true`, `providerCode:"SERVICE_AVAILABILITY_UNAVAILABLE"`, with one request.
13. `service_alert`: resolves `ok:true` and `serviceAlert.code === "DELAYED_DELIVERY"`.
14. `/payments` `status:1`: `listPayments({page:2})` hits `/api/v1/payments?page=2&sort=desc` (nock `.query({page:"2", sort:"desc"})`) and resolves `ok:true`.
15. Bulk:
    - `createOrdersBulk([a, b])` posts `{data:[a, b]}` to `/api/v1/create_order/bulk-order/extended` and resolves `ok:true`.
    - `createOrdersBulk([])` and `createOrdersBulk(new Array(501).fill(a))` reject with `COURIER_VALIDATION_FAILED` and no request.
16. Path encoding: `statusByInvoice("SL-1/2")` requests `/api/v1/status_by_invoice/SL-1%2F2`.
17. `getParcelStates("bogus")` rejects with 422 and no request. `createReturnRequest({})` rejects with 422 (exactly one identifier is required). `createReturnRequest({consignmentId:1424107, reason:"x"})` posts `{consignment_id:1424107, reason:"x"}` and resolves `ok:true` on the `return.created` fixture (201).
18. Rate-limiter hook: with `rateLimiter = {acquire: jest.fn().mockRejectedValue(Object.assign(new Error("slow"), {code:"RATE_LIMITED_LOCAL"}))}`, the call rejects with code `RATE_LIMITED_LOCAL` and makes no request.
19. Missing config: `createSteadfastClient({baseUrl:BASE, apiKey:"", secretKey:"x"})` throws `COURIER_NOT_CONFIGURED`.
20. **No secrets in logs:**
    - Run the success, 401, 429, timeout, 5xx-read-retry and suspended scenarios in one test.
    - Every captured console argument across all five spies is a `string`.
    - The joined text contains neither `TEST_KEYS.apiKey` nor `TEST_KEYS.secretKey`, nor `"Api-Key"` or `"Secret-Key"`.
    - Every log line matches `/^\[Courier:steadfast\] [a-z_]+ (\d{3}|ERR) \d+ms shipment=/`.
    - For every thrown error, neither `err.message` nor `JSON.stringify(err.data)` contains either key.
21. `onAccountEvent` throwing does not change the outcome: on a 401 the call still rejects with `COURIER_AUTH_FAILED`.

**TDD steps:** write the test, then `npx jest tests/unit/steadfastClient.test.js` (fails). Implement and run again (green). Then run `npx jest tests/unit/steadfast tests/unit/courier` (all courier unit files green).

**Acceptance:**
- All cases pass.
- The client never retries 401, 403 or 429.
- A 429 pauses the key for 60 minutes, and calls fail fast during the pause.
- Tests assert no header values in captured logs.
- The client is the only new file that requires `axios`.

**Commit:** `feat(courier): add Steadfast HTTP client with timeouts, redaction, read retries and lock-out pause`

## Task 9: Steadfast provider (`steadfastProvider.js`) and registry entry

**Goal:** Implement the parts of `CourierProvider` that Sprint 2 booking and reconcile need, using the mapper, status table and client: `validate`, `mapStatus`, `capabilities`, `book`, `bookMany`, `getStatus`, `getReturnProgress`, `findByInvoice` and `getBalance`. Register it as `steadfast`. The remaining methods stay "not supported" until their sprint.

**Files**
- Create: `backend/src/service/couriers/providers/steadfast/steadfastProvider.js`
- Modify: `backend/src/service/couriers/providers/index.js` to add `BUILT_IN.steadfast = () => require("./steadfast/steadfastProvider").steadfastProvider`
- Test: `backend/tests/unit/steadfastProvider.test.js`

**Public interface**
```js
class SteadfastProvider extends CourierProvider {
  constructor({ clientFactory = createSteadfastClient } = {})
  get name()                     // "steadfast"
  validate(input)                // → steadfastMapper.validate(input) → {ok, fields, warnings}
  mapStatus(s)                   // → steadfastStatus.mapStatus(s)
  capabilities()                 // → { cancel:false, sandbox:false, bulk:"sync", bulkMax:500, returnRequest:"recall",
                                 //     chargeQuote:false, balance:true, payouts:true, webhookAuth:"hmac", weightUnit:null }
  async book(ctx, input)         // → BookingResult
  async bookMany(ctx, inputs)    // → { [invoice]: BookingResult }
  async getStatus(ctx, ref)      // ref {consignmentId}|{invoice} → { providerStatus, ...mapStatus(providerStatus) } | throws COURIER_UNAVAILABLE (502)
  async getReturnProgress(ctx, {consignmentId}) // statusWithReturnByCid → { providerStatus, ...mapStatus(providerStatus) }
  async findByInvoice(ctx, invoice)
     // statusByInvoice ok → trackingsByInvoice → {found:true, providerStatus, consignmentId: String(tracking[0].consignment_id) | null}
     // COURIER_NOT_FOUND → {found:false}; any other failure → {found:null, error}   (null = could not tell; reconcile later)
  async getBalance(ctx)          // ok → {balance: Number(data.current_balance)}; else throws customError("Steadfast balance unavailable", 502, "COURIER_UNAVAILABLE")
}
const steadfastProvider = new SteadfastProvider();
module.exports = { SteadfastProvider, steadfastProvider };
```
The client is created per call: `clientFactory({ baseUrl: ctx.baseUrl, apiKey: ctx.credentials?.apiKey, secretKey: ctx.credentials?.secretKey, shipmentId: ctx.shipmentId ?? null })`. Thrown client errors (401, 403, 429, suspended, not configured, local rate limit) **propagate unchanged**.

**`book` → BookingResult rules**
- `toCreateOrderPayload(input)` fails: `{outcome:"rejected", error:{code:"COURIER_VALIDATION_FAILED", message:"Booking details break Steadfast's limits", fields, httpStatus:null, retryable:false}}`. No HTTP.
- Envelope `ok`: `{outcome:"booked", consignmentId:String(c.consignment_id), trackingCode:c.tracking_code, trackingLink:c.tracking_link, providerStatus:c.status || "in_review", serviceAlert: env.serviceAlert}`.
- `env.uncertain` (timeout, 5xx, non-JSON, unavailable-retryable, duplicate invoice): `{outcome:"unknown", error:{code: env.error.code, message, fields: env.error.fields, httpStatus: env.httpStatus, retryable: env.error.retryable}}`.
- Otherwise: `{outcome:"rejected", error:{code: env.error.code, message, fields, httpStatus, retryable:false}}`.

**`bookMany` rules**
- Validate each input. Invalid inputs get a `rejected` result as in `book`, keyed by `input.invoice` (or `"#<index>"` when there is no invoice).
- Valid payloads go in **one** `createOrdersBulk` call. More than 500 valid inputs throws `customError("At most 500 parcels per bulk call", 422, "COURIER_VALIDATION_FAILED")` before any call.
- Envelope `ok`: match each item to its input **by invoice**, never by position.
  - `item.ok` gives booked.
  - `item.duplicate` gives `unknown` with `code:"COURIER_DUPLICATE_INVOICE"`.
  - Other errors give `rejected` with `code:"COURIER_VALIDATION_FAILED"` and `message: errors.join("; ")`.
  - A sent invoice missing from the response gives `unknown` with `code:"COURIER_UNAVAILABLE"` and `retryable:true`.
- Envelope not ok and `uncertain`: every sent invoice gets `unknown`. Not ok and not uncertain: every sent invoice gets `rejected` with the envelope error.

**Test cases** (nock against `TEST_BASE_URL`; `ctx = {tenantId:"t1", credentials: TEST_KEYS, baseUrl: TEST_BASE_URL, shipmentId:"s1"}`; inject `clientFactory = (o) => createSteadfastClient({...o, pauseStore: mockPauseStore, sleep: async () => {}, random: () => 0})`)
1. `book(ctx, loadFixture("booking_input.sample").body)`: nock `.post("/api/v1/create_order", loadFixture("create_order.request").body)` replies with the success fixture. The result equals `{outcome:"booked", consignmentId:"1424107", trackingCode:"15BAEB8A", trackingLink:"https://steadfast.com.bd/tl/a1b2c3d4", providerStatus:"in_review", serviceAlert:null}`.
2. Phone `"12345"` gives `rejected`, `error.fields["recipient.phone"]` defined, `httpStatus:null`, and no request (`nock.isDone()` with no interceptor; net connect disabled).
3. `create_order.400_errors` gives `rejected`, `httpStatus:400`, `fields.recipient_phone`.
4. `create_order.duplicate` gives `unknown` with `code:"COURIER_DUPLICATE_INVOICE"`.
5. `create_order.unavailable_retryable` gives `unknown` with `retryable:true`. A 500 gives `unknown`.
6. `create_order.service_alert` gives `booked` with `serviceAlert.code:"DELAYED_DELIVERY"`.
7. `create_order.401` rejects with `COURIER_AUTH_FAILED` (propagated).
8. `bookMany` with inputs SL-0001 (valid), SL-0002 (valid) and SL-0003 (address of 491 chars):
   - nock bulk extended replies with `bulk_extended.mixed` (out of order).
   - The result has keys `SL-0001`, `SL-0002`, `SL-0003`. SL-0001 is booked with `consignmentId "1424107"`. SL-0002 is rejected with message `"The recipient phone format is invalid."`. SL-0003 is rejected locally.
   - The nock request body `data` has exactly 2 items (assert with a body function).
9. `bookMany` where the response omits SL-0002 gives SL-0002 `unknown`. A bulk 500 gives all sent invoices `unknown`.
10. `findByInvoice(ctx, "SL-1A2B3C4D")`: `status_by_invoice` fixture then `trackings` fixture gives `{found:true, providerStatus:"pending", consignmentId:"1424107"}`. A 404 gives `{found:false}`. A 503 ×3 gives `found:null`.
11. `getStatus(ctx, {consignmentId:"1424107"})` with `statusFixture("delivered_approval_pending")` gives `status:"awaiting_approval"`, `final:false`, `providerStatus:"delivered_approval_pending"`. `{invoice:"SL-1"}` calls `/status_by_invoice/SL-1`.
12. `getReturnProgress` with `statusFixture("cancelled_return_received")` gives `bucket:"returned"`, `returnProgress.stage:"received"`.
13. `getBalance` with the `balance` fixture gives `{balance:12450}`. `balance.negative` gives `{balance:-150}`.
14. `capabilities()` deep-equals the object above. `validate` returns the mapper result.
15. Registry: in `jest.isolateModules`, `require("…/providers").getProvider("steadfast")` is the `steadfastProvider` instance and `listProviders()` includes `"steadfast"`.
16. Unimplemented methods still throw `ACTION_NOT_SUPPORTED`: `getTracking`, `requestReturn`, `listCancelRequests`, `listReturns`, `listPayouts`, `getPayout`, `verifyWebhook`, `parseWebhook`.

**TDD steps:** write the test, then `npx jest tests/unit/steadfastProvider.test.js` (fails). Implement, edit `providers/index.js`, run again (green). Then re-run `tests/unit/courierProviderRegistry.test.js` (still green).

**Acceptance:**
- All cases pass.
- The provider file has no Mongo access and no direct axios.
- Bulk results are matched by invoice.
- Account-level errors propagate unchanged.

**Commit:** `feat(courier): implement Steadfast provider for booking, bulk, status and reconcile lookups`

## Task 10: Coverage gates for the pure courier modules

**Goal:** Lock in sprint-01's "≥ 95% coverage" deliverable with per-file Jest thresholds.

**Files**
- Modify: `backend/jest.config.js`. Add these entries inside `coverageThreshold`, after the existing per-file ones, under a comment `// Courier (Sprint 1): money, idempotency and secret-handling code`:
```js
"./src/service/couriers/providers/steadfast/steadfastMapper.js": { lines: 95, branches: 90 },
"./src/service/couriers/providers/steadfast/steadfastStatus.js": { lines: 95, branches: 90 },
"./src/service/couriers/providers/steadfast/steadfastResponse.js": { lines: 95, branches: 90 },
"./src/service/couriers/providers/steadfast/steadfastClient.js": { lines: 95, branches: 85 },
"./src/service/couriers/providers/steadfast/steadfastProvider.js": { lines: 95, branches: 85 },
"./src/service/couriers/providers/CourierProvider.js": { lines: 95 },
"./src/service/couriers/providers/index.js": { lines: 95 },
"./src/service/couriers/courierLog.js": { lines: 95, branches: 90 },
"./src/service/couriers/courierPauseStore.js": { lines: 95, branches: 85 },
```

**Steps**
1. Run from `backend/`:
   `npx jest tests/unit/steadfast tests/unit/courier --coverage --collectCoverageFrom='src/service/couriers/providers/**/*.js' --collectCoverageFrom='src/service/couriers/courier{Log,PauseStore,RateLimiter}.js'`
2. If a file is under its threshold, add the missing test cases in that module's test file. Do not lower a threshold or add `istanbul ignore`.
3. Run `npm run test:coverage`. The global thresholds must still pass, as they did before this sprint.

**Acceptance:** step 1 exits 0 and every listed file is at or above its threshold. `npm run test:coverage` exits 0.

**Commit:** `test(courier): add coverage gates for Steadfast pure modules`

## Task 11: Dashboard courier types and `shipmentMeta.ts`

**Goal:** Add TypeScript types that mirror the planned Shipment API (internal-api-contracts §2), and one source of truth for status and bucket labels, tones, Steadfast status text, return-progress text and error-code text. **Nothing is imported by any page yet.**

**Files**
- Create: `dashbaord/src/components/courier/types.ts`
- Create: `dashbaord/src/components/courier/shipmentMeta.ts`
- Test: `dashbaord/src/components/courier/shipmentMeta.test.ts`

**`types.ts` (exact exports)**
```ts
export type ShipmentStatus = "booking" | "booked" | "unknown_booking" | "failed" | "in_transit" | "on_hold"
  | "awaiting_approval" | "delivered" | "partially_delivered" | "cancelled" | "exception";
export type ShipmentBucket = "booked" | "in_transit" | "awaiting_approval" | "final" | "returning" | "returned" | "exception";
export type SteadfastStatus = "in_review" | "pending" | "hold" | "delivered_approval_pending" | "partial_delivered_approval_pending"
  | "cancelled_approval_pending" | "unknown_approval_pending" | "delivered" | "partial_delivered" | "cancelled" | "exceptional" | "unknown";
export type SteadfastReturnStatus = "partial_delivered_return_proccessing" | "partial_delivered_return_rider_assigned"
  | "partial_delivered_return_received" | "cancelled_return_proccessing" | "cancelled_return_rider_assigned" | "cancelled_return_received";
export type DeliveryType = "home" | "hub";
export type CourierErrorCode = "SHIPMENT_EXISTS" | "SHIPMENT_NOT_ELIGIBLE" | "COURIER_VALIDATION_FAILED" | "COURIER_AUTH_FAILED"
  | "COURIER_ACCOUNT_RESTRICTED" | "COURIER_RATE_LIMITED" | "COURIER_SUSPENDED" | "COURIER_UNAVAILABLE" | "COURIER_DISABLED"
  | "COURIER_NOT_CONFIGURED" | "RECALL_NOT_ALLOWED" | "ACTION_NOT_SUPPORTED";
export type ServiceAlert = { code: string | null; message: string };
export type ShipmentActions = { canRefresh: boolean; canRetry: boolean; canCancelRequest: boolean; canRecall: boolean; canReceive: boolean };
export type ProviderCancelRequest = { reason: string | null; note: string | null; verifyStatus: string | null; requestedAt: string | null };
export type ShipmentFlags = { cancelRequested: boolean; providerCancelRequest: ProviderCancelRequest | null;
  returnStatus: "pending" | "approved" | "processing" | "completed" | "cancelled" | null;
  returnProgress: SteadfastReturnStatus | null; stale: boolean };
export type ShipmentError = { code: string; message: string; fields?: Record<string, string | string[]> | null };
export type Shipment = {
  id: string; orderId: string; invoice: string; provider: "steadfast"; status: ShipmentStatus; bucket: ShipmentBucket | null;
  providerStatus: string | null; consignmentId: string | null; trackingCode: string | null; trackingUrl: string | null;
  recipient: { name: string; phone: string; address: string }; codAmount: number; codCollected: number | null;
  deliveryCharge: number | null; deliveryType: DeliveryType; flags: ShipmentFlags; serviceAlert: ServiceAlert | null;
  error: ShipmentError | null; actions: ShipmentActions; lastSyncedAt: string | null; createdAt: string;
  createdBy: { id: string; name: string } | null;
};
export type CourierCapabilities = { cancel: boolean; sandbox: boolean; bulk: "sync" | "async" | "none"; bulkMax: number;
  returnRequest: "recall" | "none"; chargeQuote: boolean; balance: boolean; payouts: boolean;
  webhookAuth: "hmac" | "sharedSecret" | "urlToken" | "signatureUnknown" | "none"; weightUnit: "kg" | "g" | null };
export type CourierHealth = { authStatus: "unknown" | "ok" | "failed" | "restricted"; lastSuccessAt: string | null;
  lastWebhookAt: string | null; lastSignedWebhookAt: string | null; pausedUntil: string | null;
  pauseReason: "auth" | "restricted" | "lockout" | "manual" | null; providerSuspended: string | null };
```

**`shipmentMeta.ts` (exact exports and values)**
```ts
export type Tone = "neutral" | "info" | "brand" | "warning" | "success" | "danger" | "attention" | "purple";
export const TONE_CLASSES: Record<Tone, { pill: string; dot: string }>;   // copy class strings from orderMeta.ts STATUS_TONES:
  // neutral = Hold's, info = Confirmed's, brand = Courier's, warning = Pending's, success = Delivered's,
  // danger = Cancelled's, attention = CourierPending's (orange), purple = Packaging's
export { PILL } from "../tables/OrderTable/orderMeta";
export const SHIPMENT_STATUSES: ShipmentStatus[];        // order of the type above
export const SHIPMENT_STATUS_LABELS: Record<ShipmentStatus, string>;
export const SHIPMENT_STATUS_TONES: Record<ShipmentStatus, Tone>;
export const SHIPMENT_BUCKET_LABELS: Record<ShipmentBucket, string>;
export const SHIPMENT_BUCKET_TONES: Record<ShipmentBucket, Tone>;
export const PROVIDER_STATUS_LABELS: Record<SteadfastStatus, string>;
export const RETURN_PROGRESS_LABELS: Record<SteadfastReturnStatus, string>;
export const COURIER_ERROR_TEXT: Record<CourierErrorCode, string>;
export const shipmentStatusMeta: (status?: string | null) => { label: string; tone: Tone; pill: string; dot: string };   // unknown → exception's
export const bucketMeta: (bucket?: string | null) => { label: string; tone: Tone; pill: string; dot: string };          // unknown → exception's
export const providerStatusLabel: (s?: string | null) => string;    // unknown/empty → "Needs attention"
export const returnProgressLabel: (s?: string | null) => string | null;   // unknown → null
export const courierErrorText: (code?: string | null, fallback?: string) => string;   // unknown → fallback ?? "Something went wrong with the courier. Try again."
```

| Status | Label | Tone |
|---|---|---|
| booking | Booking… | neutral |
| booked | Booked | brand |
| unknown_booking | Checking with Steadfast | warning |
| failed | Booking failed | danger |
| in_transit | In transit | info |
| on_hold | On hold | neutral |
| awaiting_approval | Awaiting confirmation | warning |
| delivered | Delivered | success |
| partially_delivered | Partially delivered | purple |
| cancelled | Cancelled | danger |
| exception | Needs attention | attention |

Buckets: booked "Booked" (brand), in_transit "In transit" (info), awaiting_approval "Awaiting confirmation" (warning), final "Completed" (success), returning "Returning" (purple), returned "Returned" (neutral), exception "Needs attention" (attention).

Provider status labels:

| Steadfast status | Label |
|---|---|
| `in_review` | In review |
| `pending` | With Steadfast |
| `hold` | On hold |
| `delivered_approval_pending` | Delivered (awaiting confirmation) |
| `partial_delivered_approval_pending` | Partly delivered (awaiting confirmation) |
| `cancelled_approval_pending` | Cancelled (awaiting confirmation) |
| `unknown_approval_pending` | Unknown outcome (awaiting confirmation) |
| `delivered` | Delivered |
| `partial_delivered` | Partly delivered |
| `cancelled` | Cancelled |
| `exceptional` | Lost, damaged or exceptional |
| `unknown` | Unknown: ask Steadfast support |

Return progress labels:

| Steadfast return status | Label |
|---|---|
| `cancelled_return_proccessing` | Return processing |
| `cancelled_return_rider_assigned` | Return rider assigned |
| `cancelled_return_received` | Returned to you: confirm stock-in |
| `partial_delivered_return_proccessing` | Partial return processing |
| `partial_delivered_return_rider_assigned` | Partial return rider assigned |
| `partial_delivered_return_received` | Partial return received: confirm stock-in |

Stock-in is a manual confirmation (Q4).

Error text:

| Code | Text |
|---|---|
| `SHIPMENT_EXISTS` | This order already has an active shipment. |
| `SHIPMENT_NOT_ELIGIBLE` | This order can't be booked yet. |
| `COURIER_VALIDATION_FAILED` | Steadfast can't accept these details. Fix the highlighted fields. |
| `COURIER_AUTH_FAILED` | Steadfast rejected the API key or secret key. Check both in Courier Settings. |
| `COURIER_ACCOUNT_RESTRICTED` | Your Steadfast account is inactive or its KYC needs to be submitted. Finish it in the Steadfast portal. |
| `COURIER_RATE_LIMITED` | Steadfast has paused this key after too many attempts. Try again in 60 minutes. |
| `COURIER_SUSPENDED` | Steadfast has temporarily suspended bookings. We'll retry when it's back. |
| `COURIER_UNAVAILABLE` | Steadfast didn't answer. We'll check and retry automatically. |
| `COURIER_DISABLED` | Courier booking is switched off right now. |
| `COURIER_NOT_CONFIGURED` | Connect your Steadfast account in Courier Settings first. |
| `RECALL_NOT_ALLOWED` | Steadfast won't accept a return request for this parcel. |
| `ACTION_NOT_SUPPORTED` | Steadfast doesn't support this action. |

**Test cases** (`shipmentMeta.test.ts`, vitest)
1. Every entry in `SHIPMENT_STATUSES` (11) has a non-empty label and a tone that is a key of `TONE_CLASSES`.
2. `shipmentStatusMeta("awaiting_approval")` gives label `"Awaiting confirmation"`, tone `"warning"`, and `pill === TONE_CLASSES.warning.pill`.
3. `shipmentStatusMeta("teleported")`, `shipmentStatusMeta(undefined)` and `shipmentStatusMeta(null)` all give label `"Needs attention"` and tone `"attention"`.
4. All 7 buckets have labels. `bucketMeta("final").label === "Completed"`. An unknown bucket gives `"Needs attention"`.
5. `PROVIDER_STATUS_LABELS` has exactly 12 keys. The 4 `_approval_pending` labels all contain `"awaiting confirmation"`. `providerStatusLabel("weird")` gives `"Needs attention"`.
6. `RETURN_PROGRESS_LABELS` has exactly 6 keys, each containing `"proccessing"`, `"rider_assigned"` or `"received"`. `returnProgressLabel("cancelled_return_processing")` (correct spelling) gives `null`. `returnProgressLabel("cancelled_return_received")` contains `"stock-in"`.
7. `courierErrorText("COURIER_RATE_LIMITED")` contains `"60 minutes"`. `courierErrorText("NOPE", "Fallback")` gives `"Fallback"`. `courierErrorText(undefined)` gives the default sentence.

**TDD steps:** write the test, then `npx vitest run src/components/courier/shipmentMeta.test.ts` (fails: module missing). Create `types.ts` and `shipmentMeta.ts`, run again (green). Then run `npx tsc -b` (clean).

**Acceptance:**
- Tests pass and `tsc -b` is clean.
- No page, route or component imports these files yet (`grep -rn "shipmentMeta\|courier/types" dashbaord/src --include=*.tsx` shows nothing).
- Status values match the backend `SHIPMENT_STATUSES`, `SHIPMENT_BUCKETS`, `STEADFAST_STATUSES` and `STEADFAST_RETURN_STATUSES` exactly.

**Commit:** `feat(courier): add dashboard shipment types and status metadata`

## Task 11b: Document the courier settings routes in `backend/docs/openapi.yaml`

Carried from Sprint 0 review. `backend/docs/openapi.yaml` does not describe the three routes added in Sprint 0, so `tests/contract/openapi` (already failing on 19 other undocumented routes before Sprint 0) also fails on these.

Files: `backend/docs/openapi.yaml` only.

Add, following the file's existing style for neighbouring `/courier/*` paths (security, tags, envelope):
- `GET /courier/settings/{courier}`: path param `courier` (enum `[steadfast]`); 200 `data: { schema: {key, path, testable, fields[]}, values: { enabled: boolean, apiKey: {isSet, last4, updatedAt}, secretKey: {isSet, last4, updatedAt} }, connected: boolean }`; 403; 404.
- `PATCH /courier/settings/{courier}`: body `{ enabled?: boolean, apiKey?: string|null, secretKey?: string|null }`; 200 same shape as GET; 400 (missing keys when enabling, validation); 403 (no `courier-merchant:edit`, or a platform-only field such as `baseUrl`/`webhookToken`); 404.
- `POST /courier/settings/{courier}/test`: 200 `data: { ok: boolean, detail?: { current_balance: number }, error?: string }`; 403; 404; 429 (more than 5 tests in 10 minutes per store).

Test: `npx jest tests/contract` in `backend/`. The three courier-settings routes must no longer appear in the failure list; record the remaining (pre-existing) undocumented routes in the report. Do not document other routes in this task.

Commit: `docs(openapi): courier settings routes`

## Task 12: Sprint 1 gate

**Goal:** Prove the sprint is green end to end and record the results. No code changes; if something fails, fix it in the task that owns it and commit there.

**Steps**
1. `git status`: the tree is clean apart from `plan/` and `courier-api-report.md`. `git log --oneline -12` shows the Task 1–11 commits on `developement`.
2. Backend (from `backend/`): `npm test`. Record passed, failed and skipped counts. Every new file under `tests/unit/steadfast*` and `tests/unit/courier*` must pass. If a failure exists outside courier code, prove it pre-exists by re-running it on the commit before Task 1 (`git stash` is not needed because the tree is clean; use `git worktree` or check out the earlier commit read-only). List it separately.
3. Backend coverage: `npm run test:coverage`. Record the courier per-file figures; all must meet the Task 10 thresholds.
4. Secret scan: `grep -rnE "console\.(log|error|warn|info|debug)\(" backend/src/service/couriers/providers backend/src/service/couriers/courierLog.js backend/src/service/couriers/courierPauseStore.js` should show only `courierLog.js` (`logCall`) and the fixed `[Courier:pause]` warn. Also `grep -rn "require(\"axios\")" backend/src/service/couriers/providers` should show only `steadfastClient.js`.
5. No wiring check: `git diff <commit before Task 1>..HEAD --stat` touches only `backend/src/service/couriers/**`, `backend/tests/**`, `backend/jest.config.js` and `dashbaord/src/components/courier/{types,shipmentMeta,shipmentMeta.test}.ts`.
6. Dashboard (from `dashbaord/`): `npm test` and `npx tsc -b`. Record the counts. Both must pass, apart from failures you show were there before.
7. Report a table in your hand-off: suite → passed, failed, skipped, duration. Include the new-test count per file and the coverage per courier file.

**Acceptance:**
- All suites green, apart from proven pre-existing failures.
- Coverage gates met.
- Nothing user-visible changed.
- The mapper produces the create-order.md payload for the fixture order.
- Every S4 status maps to a bucket, `_approval_pending` is never final, and unknown values map to `exception`.
- The client never retries 401 or 403, a 429 pauses the key for 60 minutes, and tests assert that no header values appear in logs.

**Commit:** none.

## Deferred

| Item | Why deferred | Target |
|---|---|---|
| `steadfastWebhook.js`: Bearer + HMAC-SHA256 `X-Signature` verification over the raw body (ADR-017), parsers for the 9 `notification_type`s and the coarse webhook statuses (`pending`, `delivered`, `partial_delivered`, `cancelled`, `unknown`), unknown type → `unrecognised`; `verifyWebhook` / `parseWebhook` on the provider; webhook fixtures (`webhook.delivery_status`, `tracking_update`, `consignment_update`, inferred `cancel_request`, `return_request`, `payment_request`, `unknown_type`) and a signing helper | Owner decision 2026-12-22: webhooks deferred | Sync sprint (Sprint 5) or later |
| OpenAPI drafts for S1–S5, H1–H19, F1–F4 | `docs/openapi.yaml` is generated and `tests/contract/openapi.test.js` requires documented paths to equal live routes, so paths for routes that don't exist would fail the suite | With the routes (Sprint 2+) |
| Real Redis token-bucket rate limiter `courier:rl:<keyHash>` (≤ `COURIER_STEADFAST_RPM_PER_KEY`, wait ≤ 2 s, else `RATE_LIMITED_LOCAL`) | Sprint 1 ships the contract and a no-op stub | Sprint 2 (before first wiring) |
| Provider-probe job that clears `p:courier:steadfast:suspended` (`/ping` + one `get_balance`, every 10 min) | No job wiring in Sprint 1. **Must ship in the same sprint the client is first wired**, because the suspension key has no TTL | Sprint 2 |
| Persistent 401/403 handling (`CourierIntegrationState.authStatus`, tenant pause, owner notification) via `onAccountEvent` | Needs the Mongo model | Sprint 2 |
| `CourierApiLog` writes using `courierLog.redact` | Needs the model | Sprint 2 |
| Switching `settings/testers.js` Steadfast tester to `steadfastClient` | That is wiring | Sprint 2 |
| `getCourierConfig("steadfast")` returning native field names for `ctx` | That is wiring | Sprint 2 |
| Provider methods `getTracking`, `requestReturn`, `listCancelRequests`, `listReturns`, `listPayouts`, `getPayout` (client endpoints already exist) | Not needed until returns and finance | Sprints 4–5 |
| 60-second "do not re-read the same consignment" guard (Steadfast status cache) | Belongs to the sync service's `nextPollAt` | Sprint 5 |
| Local Steadfast stub server (`backend/scripts/steadfastStub.js`) | Dev tool for bulk and load work | Sprint 4 |
| Per-status fixture files (`status.<s>.json`) | Replaced by the `statusFixture(s)` generator | — |

## Non-code items (owner)

| Item | Owner |
|---|---|
| **Q1** test merchant account for UAT. Blocked until KYC is approved (R18) | PO |
| **Q13** who runs `cyclone-mern2403.onrender.com` (Steadfast callback) and `zcommerce-h4ja.onrender.com` (Pathao callback); if unknown, replace the callback URL and rotate the token (O1) | Owner |
| **Q14** which Steadfast account the live TenantSettings keys belong to (O4) | Owner / platform operator |
| O2: change the expired Steadfast portal password; move courier passwords out of the contact PDF into a password manager | Owner |
| O3: submit NID / KYC so "Parcel booking is on hold" is lifted (must finish before Sprint 3) | Owner |
| Send Steadfast the remaining questions: test account, full `tracking_type` list, meaning of the payment fields (`amount`, `total`, `charges`, `due_bills`, `paid_bills`), webhook source IPs, exact bodies for `SERVICE_TEMPORARILY_SUSPENDED`, `SERVICE_AVAILABILITY_UNAVAILABLE`, `service_alert` and the single-call duplicate invoice. Several fixtures are marked `inferred` until these answers arrive | PO |
| Record the decisions taken on 2026-12-22 (Q2 sellers' own keys, Q3 auto status off, Q4 manual stock-in, Q8 2 decimals, Q12 plain text, webhooks deferred) in `11-risk-and-decisions/` and sign off the Proposed ADRs | PO + team |
| Review the model drafts in `05-architecture/database-design.md` with the team | BE team |
| Plan the `worker:courier` Dokploy service; confirm Mongo encryption-at-rest and backup encryption (still relevant with plain-text keys, R9) | DevOps |

### Critical Files for Implementation
- /home/desktop/Desktop/velor/backend/src/service/couriers/providers/steadfast/steadfastClient.js (new; uses /home/desktop/Desktop/velor/backend/src/config/redis.config.js and /home/desktop/Desktop/velor/backend/src/lib/CustomError.js)
- /home/desktop/Desktop/velor/backend/src/service/couriers/providers/steadfast/steadfastMapper.js (new)
- /home/desktop/Desktop/velor/backend/src/service/couriers/providers/steadfast/steadfastStatus.js (new)
- /home/desktop/Desktop/velor/backend/tests/mocks/redisCache.js (existing in-memory Redis used by the pause-store and client tests) and /home/desktop/Desktop/velor/backend/jest.config.js (coverage gates)
- /home/desktop/Desktop/velor/dashbaord/src/components/tables/OrderTable/orderMeta.ts (tone and pill pattern reused by the new /home/desktop/Desktop/velor/dashbaord/src/components/courier/shipmentMeta.ts)
