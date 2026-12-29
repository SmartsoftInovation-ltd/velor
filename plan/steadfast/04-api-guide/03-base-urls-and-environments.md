# 03 · Base URLs and Environments

> Back to [API guide](README.md)

| Environment | Base URL | Status |
|---|---|---|
| Production | `https://portal.packzy.com/api/v1` | **VERIFIED** (S1 text "Base Url", S2 request URLs, S8 live `ping` → `{"status":200,"message":"pong","service":"steadfast-api","version":"v1"}`) |
| Sandbox / staging | — | **None (S4 confirms).** The portal guide warns that its own sample calls book a real parcel. Do not invent a URL |

Observed on every response (S8): `content-type: application/json`, `x-ratelimit-limit: 1000`, `x-ratelimit-remaining: <n>`. Official limits (S4): 1,000 requests a minute, 6,000 a minute for booking; status answers cached 60 seconds.

## How our environments map

| Our environment | Steadfast target | Rule |
|---|---|---|
| Local dev | **nock mock** or a local stub server (proposed: `backend/tests/fixtures/steadfast/*`) | Never real keys on a laptop |
| CI (Jest) | nock with `disableNetConnect()` | Real network forbidden |
| UAT (`uat.*.mysmartsoftinnovation.com`) | Production API with a **dedicated test merchant account** if Steadfast provides one; otherwise booking disabled (`steadfast.bookingEnabled=false`) and only read endpoints tested. Booking also needs the account's KYC approved (403 / "booking on hold" otherwise) | See [open-questions.md Q1](../11-risk-and-decisions/open-questions.md), R18 in [technical-risks.md](../11-risk-and-decisions/technical-risks.md) |
| Production | Production API with each seller's own keys | Per-tenant settings |

The base URL stays a per-tenant setting (`steadfast.baseUrl`, default above) so a future sandbox or version bump needs no deploy.

## Timeouts (proposed, application-side)

| Call kind | Connect | Total | Retry |
|---|---|---|---|
| Reads (status, tracking, balance, payments, returns list) | 5 s | 15 s | up to 3 on network error / 5xx / 429 (exponential, honour `Retry-After` if sent) |
| Writes (create order, bulk, return, pickup) | 5 s | 30 s (bulk 60 s) | **no blind retry**; on timeout/5xx → reconcile by `status_by_invoice` first ([operational-rules.md](business-rules/operational-rules.md#idempotency)). Exception: `SERVICE_AVAILABILITY_UNAVAILABLE` with `retryable: true` → resend the same invoice after a short backoff |
