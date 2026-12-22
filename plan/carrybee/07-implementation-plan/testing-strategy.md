# Testing Strategy (CarryBee)

> Shared pyramid, isolation, load and failure tests: [Steadfast testing-strategy](../../steadfast/07-implementation-plan/testing-strategy.md).

## 1. Layers

| Layer | Tool | CarryBee scope |
|---|---|---|
| Unit | Jest | mapper limits, status table (all 25 events + normalise + unknown), response normaliser (string/number money, `error:true` on 2xx), webhook parse / dedupe / handshake / three verification modes, location resolution order, redaction |
| Integration | Jest + nock + Mongo memory server | settings save/test/env switch, store create→list→match, booking + reconcile, bulk async with webhook results, webhook route (raw body, handshake, rejected signature, unverified → reread only), tenant isolation |
| Contract | Jest against `https://sandbox.carrybee.com` | one test per E1-E14 and a webhook capture; run nightly and before release; skipped without `CARRYBEE_SANDBOX_*` |
| UI | vitest | components in [component-design](../06-ui-ux/component-design.md#tests-vitest) |
| E2E manual | sandbox | UAT script in [integration-testing](../09-dashboard-api-integration/integration-testing.md) |

## 2. Required scenarios

| # | Scenario | Expected |
|---|---|---|
| T1 | Weight 25,001 g | refused locally, no HTTP |
| T2 | COD 1,234.50 | sent 1,235 (or per CQ3), `codOverride` stored |
| T3 | `merchant_order_id` 50 chars | refused locally |
| T4 | Create times out, E10 finds it | `booked`, one parcel |
| T5 | Create times out, E10 404 | retried with the same invoice |
| T6 | Create times out, E10 cannot look up by invoice (CU13 false) | Needs Attention, no retry |
| T7 | Bulk 120 items, webhook verified | 3 chunks, one at a time, all items resolved by events |
| T8 | Bulk, `create-failed` by position only | item at that position in the in-flight chunk fails |
| T9 | Bulk, no events | deadline reconcile marks booked / failed / unknown |
| T10 | Bulk, webhook unhealthy | mode `one_by_one`, no E9 call |
| T11 | Unverified `order.delivered` with forged amounts | no change until E10; E10 values stored |
| T12 | Verified mode, bad signature | 401, stored rejected, no processing |
| T13 | Handshake with header configured / not configured | 202 + exact header / 404 |
| T14 | Event for a consignment of another tenant | orphan, no change |
| T15 | Event with older `timestamptz` | timeline only |
| T16 | Cancel 202 | flag only; `cancelled` after E10 |
| T17 | Exchange on `partially_delivered` | refused locally |
| T18 | Environment switch | credentials, store, header cleared; next call uses sandbox host |
| T19 | Logged request/response | no client id/secret/context, signature or header value; phones masked |
| T20 | Unknown `transfer_status` | `exception`, logged once, stored in `unknownStatuses` |

## 3. Mocked courier responses

Fixtures from the S4 examples (fictional values) in `backend/tests/fixtures/carrybee/`, replaced by redacted sandbox captures in Sprint 1. A small nock helper `mockCarrybee()` builds the base URL per environment.

## 4. Coverage gates

Pure modules (`carrybeeMapper`, `carrybeeStatus`, `carrybeeResponse`, `carrybeeWebhook`): 95 % lines, 90 % branches, as for the Steadfast pure modules (commit `ba14495`).
