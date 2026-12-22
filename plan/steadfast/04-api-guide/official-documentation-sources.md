# Official Documentation Sources

> Phase 2. Research date: **2026-12-22**. Researcher: Claude Code (planning session).
> Back to [API guide](README.md)

## How research was done

**Round 1 (Phase 2).** Chrome automation was requested, but **the Claude-in-Chrome extension was not connected** in this session. Pages were fetched with `curl` (static HTML/JSON) and web search instead. Nothing behind a login was accessed by the planning session. Read-only, unauthenticated probes were made against the production API to confirm base URL, rate-limit headers and error shape (S8). **No shipment, return or pickup was created.**

**Round 2 (post-review, same day).** The account owner signed in to the merchant portals themselves and ran Claude in Chrome with the read-only brief in [portal-research-prompt.md](portal-research-prompt.md). It read the portal's own API guide and webhook page and made **no API call**; nothing was created, edited or regenerated. The result is **S4**, copied to [sources/courier-api-report-2026-12-22.md](sources/courier-api-report-2026-12-22.md) (secrets appear only as `<present, N characters>`). S4 is the most authoritative source: where it conflicts with S1/S2 it wins, and S3 claims it repeats are now official.

## Source register

| ID | Source | URL | Kind | Trust | What it gave us |
|---|---|---|---|---|---|
| S1 | Steadfast "API Documentation V1" (Google Doc, "Steadfast Courier Limited") | https://docs.google.com/document/d/e/2PACX-1vTi0sTyR353xu1AK0nR8E_WKe5onCkUXGEf8ch8uoJy9qxGfgGnboSIkNosjQ0OOdXkJhgGuAsWxnIh/pub | Vendor document (auto-republished every 5 min) | **Official** — titled and branded by Steadfast; the link is the one integrators are given from the merchant portal (portal link itself not re-confirmed, login required) | Auth headers, base URL, create order field table, bulk order, 3 status lookups, status list, balance, return requests, payments, police stations |
| S2 | "SteadFast API Documentation" Postman collection (published id `2sAYJ1mhpk`, owner 26211192) | https://documenter.getpostman.com/view/26211192/2sAYJ1mhpk (JSON: `documenter.gw.postman.com/api/collections/26211192/2sAYJ1mhpk`) | Vendor Postman collection, Steadfast logo | **Official** — linked as "official SteadFast API documentation" by S3 | 13 requests with example bodies and responses, incl. pickup request, trackings by invoice, fraud check |
| S3 | `SteadFast-Courier-Laravel-Package` README by GitHub user **steadfast-it** ("Steadfast IT") | https://github.com/steadfast-it/SteadFast-Courier-Laravel-Package | Client library | **Secondary** — account name suggests Steadfast's IT team, but ownership is not independently confirmed | Webhook mechanism, rate limits, lock-out rule, timeouts, truncation rules, extra endpoints, return statuses, error codes |
| S8 | Live API probes (no credentials) | `GET https://portal.packzy.com/api/v1/ping`, `/get_balance`, `/status_by_cid/1` | Direct observation | **Verified** | Base URL is live; `x-ratelimit-limit: 1000`; 401 body `{"status":401,"message":"Unauthorized Access (missing API credentials)"}`; ping body |
| S5 | Steadfast public website | https://steadfast.com.bd/ (+ `/pricing`, `/coverage`, `/tracking`, `/contact`) | Marketing site | Official, but **contains no developer links** | Support phone/email only |
| S6 | Community packages (search results) | e.g. github.com/Sifat07/steadfast-merchant-sdk, thbappy7706/laravel-steadfast-courier | Third-party | **Unverified** | Claimed webhook `notification_type` values, `X-Signature` HMAC header — now confirmed by S4 |
| S7 | Existing code in this repo | `backend/src/service/couriers/steadFast/SteadFastCourier.js`, `backend/src/settings/testers.js` | Our own code | Historical | Confirms headers, `/create_order`, `/get_balance` were used successfully in the past |

Snapshot hash of S1 at research time: `sha256 852a33de…6fac` (HTML). S1 says it is updated automatically, so re-check before implementation.

## Conflicts between sources

| Topic | S1 (Google Doc) | S2 (Postman) | S3 (package) | Resolution |
|---|---|---|---|---|
| Bulk order body | `{"data": <JSON-encoded string of array>}` (PHP example `json_encode`) | Raw JSON **array** at the top level | Array of orders | **Resolved by S4:** `{"data": [ ... ]}`, `data` typed as an array, max 500. Use the `/extended` variant ([ADR-014](../11-risk-and-decisions/architecture-decisions.md)) |
| Bulk per-item failure | `status:"error"` | `status:null` + `error:"[\"THIS_INVOICE_ALREADY_EXISTS\"]"` | `status:"error"` + `error` | **S4:** legacy `/bulk-order` → `status:null` + JSON-string `error`; `/extended` → `status:"error"` + `error` array of sentences. Item failed when `consignment_id` is null **or** `status !== "success"` |
| `recipient_phone` | "Must be 11 digits" | Example `+8801309055966` (14 chars) accepted | Kept to 40 chars | **S4:** 11 digits starting `01`. Normalise to `01XXXXXXXXX` before sending |
| `recipient_address` length | 250 chars | — | 490 kept | **S4:** 490 (longer values are truncated, not refused). Enforce 490 ourselves |
| Status by invoice / tracking code | Listed | Not in collection | "Still served" | **S4: official.** `status_by_invoice` returns the latest consignment if an invoice was duplicated |
| Fraud check | Not listed | `/fraud_check/{phone}` | Retired 2026-09-27; replaced by `/fraud_check/score/{phone}` | **S4 confirms** retirement and the score endpoint. Out of scope for v1 |
| Return request | "Return a parcel" | Example on a `delivered` parcel | — | **S4:** refused (422) if delivered, already coming back, or a request is open. S4 wins; see [return-requests.md](endpoints/return-requests.md) |
| Webhooks | Not mentioned | Not mentioned | Bearer token | **S4: official**, with HMAC `X-Signature`; see [webhooks/README.md](webhooks/README.md) |
| `delivery_type`, `total_lot` | Listed (optional) | Not in example | — | Optional; send `delivery_type: 0` only when the seller enables hub pickup |

## Re-verification checklist (before Sprint 3)

1. ~~Sign in to the merchant portal and confirm the API docs.~~ Done 2026-12-22 (S4).
2. ~~Copy the Webhook settings screen into [webhooks/README.md](webhooks/README.md).~~ Done (S4).
3. Re-read S4 before Sprint 3: the portal guide changes without notice (the fraud-check retirement shows it does).
4. Ask Steadfast support (info@steadfast.com.bd, 09678045045) the questions still open in [unverified-information.md](unverified-information.md).

Other couriers read in the same session (Pathao, CarryBee, RedX): [other-couriers-comparison.md](other-couriers-comparison.md).
