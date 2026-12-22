# Sources

> [API guide](README.md)

| Id | Source | Date | Trust | What it gave |
|---|---|---|---|---|
| **S4** | Pathao merchant portal, Developer's API page (`https://merchant.pathao.com/courier/developer-api`) incl. Webhook Integration tab; plus `/courier/orders/list`, `/courier/requests/return`, `/courier/plan`, `/courier/invoices/list`, `/courier/dashboard`. Read-only, logged in by the owner, no API call. Report: [sources/courier-api-report-2026-12-22-pathao.md](sources/courier-api-report-2026-12-22-pathao.md) | 2026-12-22 | **Primary** | Every endpoint, field, limit, example, webhook event and charge in this guide |
| C1 | Legacy code in this repo (`backend/src/service/couriers/PathaoCourier.js`, `PathaoAuth.js`, `courierCityZone.js`) | 2026-12-22 | Evidence of past behaviour only, never of API facts | Paths in use (match S4), constants `delivery_type 48`, `item_type 2` (match S4) |
| C2 | `backend/tests/unit/pathaoAuth.test.js`, `pathaoWebhook.test.js` | 2026-12-22 | Our own mocks | Nothing about Pathao itself |

Nothing in this plan comes from third-party SDKs, blog posts or memory. Where S4 is silent, the fact is listed in [unverified-information.md](unverified-information.md) and the design uses a safe default.

Not checked in S4 (report §2.5): Stores, Operators, Coverage Area, Payment Info, Help Centers and InstaPay portal pages.
