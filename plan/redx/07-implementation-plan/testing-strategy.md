# Testing Strategy (RedX)

> Phase 5 · Shared strategy (layers, nock rules, isolation tests): Steadfast [testing-strategy](../../steadfast/07-implementation-plan/testing-strategy.md).

## 1. Unit (pure, no network)

| Module | Must cover |
|---|---|
| `redxStatus` | every row of the mapping incl. `delivery_type` composites; `paid` flagOnly; unknown/null/number/empty → exception; guard |
| `redxMapper` | every field rule; phone normalisation; weight g and kg modes; 0 weight → default; strings vs numbers; refusal messages; `parcel_details_json` limits |
| `redxResponse` | each operation's success test; 2xx without key; 400/401/403/404/422/429/5xx; non-JSON; uncertain only on writes; message extraction from `message`/`error`/`errors` |
| `redxClient` (nock) | header exact; no header in logs; read retries with backoff; writes never retried; 401 pause; 429 pause with/without `Retry-After`; host/environment assertion |
| `redxWebhook` | parse; dedupe key stable; timestamp ISO/epoch/garbage; token compare current/previous/expired grace/length mismatch |
| `redxProvider` | `book` booked/rejected/unknown; `getStatus` maps + charge; `cancel` accepted/refused; areas/stores/quote shapes; unsupported methods throw `ACTION_NOT_SUPPORTED` |
| `CourierProvider` | new defaults throw; Steadfast suites unchanged |
| `courierLog` | `API-ACCESS-TOKEN` redacted; `customer_phone` masked |

## 2. Integration (Jest + in-memory Mongo/Redis + nock)

Settings save/mask/test (incl. `Bearer ` strip, live without token refused, audit without values); lookup routes with cache; booking via shared `/shipments` for RedX (201, 422, 202 unknown never resent); resolver attach/not-booked; bulk queued singles with Needs area; cancel flow; webhook (bad token 401, good token 200 + one sync job, duplicate deduped, previous token in/after grace); sandbox shipment never changes an order; morgan log contains no token; tenant isolation for every new route.

## 3. Dashboard (vitest)

`RedxSettings` (masked values, mode switch, test messages, webhook dialog shows URL once), `AreaPicker` (suggestion order, none found), `ChargeEstimate` (hidden/unavailable), modal sections by capabilities, Test pill.

## 4. Sandbox verification gate

Run by the owner (or a developer with a **test** account's sandbox token set in a local tenant) with `node backend/scripts/redx-sandbox-check.js --tenant <slug>`; the script reads the token from settings, never prints it, writes scrubbed responses to `backend/tests/fixtures/redx/sandbox/`, and prints PASS/FAIL per item. Results go into [unverified-information](../04-api-guide/unverified-information.md).

| # | Check | Closes |
|---|---|---|
| G1 | `GET /pickup/stores`, `GET /areas?post_code=1207`, `GET /areas` (size) over `https://` | RU19, RU22 |
| G2 | Create a pickup store; read it back | RU21 |
| G3 | Charge quote for 500 g and 1500 g | RU16 |
| G4 | Create with `parcel_weight: "500"`; info shows 500 and `charge` = quote | **RU1** |
| G5 | Create with numbers instead of strings for `value`, `parcel_weight`, `cash_collection_amount` | RU2 |
| G6 | Create twice with the same `merchant_invoice_id` | RU3 |
| G7 | Create without `delivery_area_id` | RU15 |
| G8 | Eight error cases ([errors](../04-api-guide/request-response/errors.md#to-capture-in-the-sandbox-sprint-01-gate)) | RU8, RU14 |
| G9 | Cancel at `pickup-pending`; info after 1 and 10 min; cancel again | RU5, RU13, RU24, RA7 |
| G10 | Track a created parcel | shape |
| G11 | Decode the sandbox token's `exp` (display only) | RU10 |
| G12 | Watch one sandbox parcel 48 h for status changes / webhooks (a temporary tunnel URL with a throwaway token) | RU23 |

Exit: G1–G9 PASS and `COURIER_REDX_WEIGHT_UNIT` decided → owner sets `COURIER_REDX_WEIGHT_VERIFIED=true` in production.
