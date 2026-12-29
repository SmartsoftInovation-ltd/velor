# Unverified Information

> [API guide](README.md) · Everything a RedX integration needs that S4 does not settle. Each item has a safe default (what we build) and a way to close it. "SBX" = closed by the Sprint 01 sandbox verification ([testing-strategy §4](../07-implementation-plan/testing-strategy.md#4-sandbox-verification-gate)); "ASK" = question to RedX support (owner, [RQ11](../11-risk-and-decisions/open-questions.md)).

| Id | Unknown | Safe default in the plan | Close by | Blocks |
|---|---|---|---|---|
| RU1 | **Weight unit on `POST /parcel`** (`parcel_weight`, string) | Integer grams; platform switch `COURIER_REDX_WEIGHT_UNIT`; live booking blocked until `COURIER_REDX_WEIGHT_VERIFIED=true` | SBX: create 500/1500, read back + compare charge | Live go-live |
| RU2 | Field types on create (`value`, `parcel_weight`, `cash_collection_amount` as string vs number) | Strings, as the field table says | SBX: both forms | Sprint 01 fixtures |
| RU3 | Is `merchant_invoice_id` unique per account? What happens on a duplicate? | Assume not unique; never auto-resend ([RDX-006](../11-risk-and-decisions/architecture-decisions.md)) | SBX: create twice with the same id; ASK | — |
| RU4 | Any way to find a parcel by invoice or list parcels | None; manual resolution | ASK | — |
| RU5 | Statuses in which cancel works | Offer only at `pickup-pending`/`booked` | SBX: cancel at `pickup-pending`; ASK | — |
| RU6 | `delivery_address` update: property name and value format | Not used in v1 | ASK | — |
| RU7 | Reverse `type` values and behaviour | Not used in v1 | ASK | — |
| RU8 | Error body format and codes | Tolerant normaliser ([errors](request-response/errors.md)) | SBX: capture 8 error cases | — |
| RU9 | Rate limits; lock-out on failures | 30 req/min per token; no retry on 401/403/429 | ASK; watch 429s in pilot | Bulk size |
| RU10 | Token expiry | Read JWT `exp` if present; alert on 401 | SBX: decode the sandbox token on save | — |
| RU11 | Webhook retry policy, timeout, expected response, source IPs | Answer 200 fast; poll is truth | ASK; observe in pilot | — |
| RU12 | Webhook `timestamp` format | Accept ISO and epoch; else receipt time | first real webhook | — |
| RU13 | Full status list (cancel status value, pickup stages, lost/damaged) | Unknown → `exception` ("Needs attention") | SBX cancel; pilot logs of unrecognised values; ASK | — |
| RU14 | Field limits (name, address, phone format, COD max) | Our limits ([field-validation](business-rules/field-validation.md)) | SBX boundary cases | — |
| RU15 | Is `delivery_area_id` effectively required? Does `delivery_area` name matter? | Require the id; send the name too | SBX: create without id | — |
| RU16 | Charge calculator: merchant-specific? VAT? `charge` = delivery only or + COD? | Display-only estimate | SBX compare quote vs info `charge` | — |
| RU17 | Does the incomplete profile (1/3, Parcels greyed) block API use? | Show 403 as "finish the profile" | Owner completes the profile; SBX/live test | Live go-live |
| RU18 | Live token request process and lead time | Owner presses "Request token" in Sprint 00 | Owner | Live go-live |
| RU19 | `https://` on both base URLs | Assumed | first SBX call | — |
| RU20 | `paid` meaning; how payouts map to parcels | Flag only, no ledger | ASK | — |
| RU21 | Pickup store edit/delete, duplicates, approval | Create + list only | SBX: create one store | — |
| RU22 | `/areas` unfiltered size; combined filters; district spelling | Cache 24 h; one filter at a time | SBX | — |
| RU23 | Does the sandbox move statuses or send webhooks? | Status flow tested with fixtures | SBX: watch a sandbox parcel 48 h | — |
| RU24 | Two of "11 documented calls" are not itemised in S4; does "Request Accepted" (PATCH) mean queued? | Use only the 9 known calls; treat PATCH as queued | Re-read the portal page (owner, 10 min) | — |
