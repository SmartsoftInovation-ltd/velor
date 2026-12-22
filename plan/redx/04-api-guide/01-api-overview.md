# RedX API Overview

> [API guide](README.md) · Source: [S4](sources/courier-api-report-2026-12-22-redx.md) §4.1–4.2. Version string in the base URL: `v1.0.0-beta`.

## Can do

| Capability | Endpoint | Used by Velor in v1 |
|---|---|---|
| Create a parcel | `POST /parcel` | Yes: single booking; bulk as queued singles |
| Cancel a parcel (and, per S4, change `delivery_address`) | `PATCH /parcels` | Cancel: yes. Address change: no (format unknown, RU6) |
| Track (text events EN/BN with time) | `GET /parcel/track/{tracking_id}` | Yes: shipment timeline |
| Parcel details incl. `status`, `charge`, `pickup_location` | `GET /parcel/info/{tracking_id}` | Yes: polling source of truth, delivery charge |
| List areas (optional filter `post_code` or `district_name`) | `GET /areas` | Yes: area picker |
| Create / list / read pickup stores | `POST /pickup/store`, `GET /pickup/stores`, `GET /pickup/store/info/{id}` | Yes: settings + booking |
| Quote the delivery and COD charge | `GET /charge/charge_calculator` | Yes: estimate in the booking modal |
| Status webhook (one URL) | inbound POST | Yes: trigger an immediate poll |

## Cannot do (not found in S4)

| Missing | Consequence for us |
|---|---|
| Bulk create | Bulk = shared bulk worker sending singles ([RDX-009](../11-risk-and-decisions/architecture-decisions.md)) |
| Lookup by `merchant_invoice_id`; parcel list | No automatic reconcile after an uncertain create ([RDX-006](../11-risk-and-decisions/architecture-decisions.md)) |
| Payment, balance, payout API | No finance screens for RedX; `paid` webhook status only marks the shipment |
| Return request API | No "recall" action. Returns happen at RedX (`agent-returning` → `returned`). Reverse parcels via `type` are out of v1 ([RDX-014](../11-risk-and-decisions/architecture-decisions.md)) |
| Error format, codes, rate limits, field limits | Tolerant normaliser; conservative local limits; sandbox tests |
| Webhook signature, retries, source IPs | Token in URL + poll-to-confirm ([RDX-007](../11-risk-and-decisions/architecture-decisions.md)) |
| Token expiry | Read `exp` from the JWT if present (display only); alert on 401 |

## Compared with Steadfast

See [S4 §5](sources/courier-api-report-2026-12-22-redx.md) and the Steadfast plan's [other-couriers-comparison](../../steadfast/04-api-guide/other-couriers-comparison.md). The differences that change code: bearer token (not two keys), sandbox, area id, pickup store id, weight, cancel API, charge API, no bulk, no invoice lookup, URL-token webhook.
