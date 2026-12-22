# Unverified Information

> [API guide](README.md) · Everything here is **not** in S4, or is ambiguous there. Each item has a safe default so work can continue; none is invented as fact. "How" says how we will settle it.

| ID | Unknown | Safe default in the plan | How to settle | Needed by |
|---|---|---|---|---|
| CU1 | How `X-Carrybee-Webhook-Signature` is computed | Trigger-only webhooks ([signature-verification](webhooks/signature-verification.md)) | Sandbox capture + candidate check; ask CarryBee | Sprint 3 (CB) |
| CU2 | Webhook retry policy, timeout length, source IPs, test button | Answer in < 1 s; poll as backup; no IP allow-list | Ask CarryBee; observe a 500 in sandbox | Sprint 3 |
| CU3 | `transfer_status` values in order details | Normalise and map like event names; unknown → `exception` and logged | Sandbox: read E10 after each event | Sprint 1-3 |
| CU4 | `payment_status` values | Stored raw; COD settled only from `order.paid` | Sandbox; ask CarryBee | Sprint 4 |
| CU5 | Statuses in which cancel works; the error when too late; event after a cancel | Cancel offered only before pickup; status changes only from E10 / webhook | Sandbox: cancel at `created` and after `picked` | Sprint 4 |
| CU6 | Bulk maximum | Chunks of 50 | Ask CarryBee; sandbox with 100 | Sprint 3 |
| CU7 | Is `merchant_order_id` unique? Is a duplicate refused? | Not relied on; lookup before retry | Sandbox: create twice with the same id | Sprint 1 |
| CU8 | `recipient_secendary_phone` vs `recipient_secondary_phone` on create | Secondary phone not sent | Sandbox: send each, read E10 | Sprint 1 |
| CU9 | Rate limits, lock-out, IP allow-list, key expiry | 120 req/min per key; never retry 401/403 | Ask CarryBee | Sprint 2 |
| CU10 | Status and body for bad credentials, 429, 5xx | Normaliser maps any status ([errors](request-response/errors.md)) | Sandbox with a wrong secret (once) | Sprint 1 |
| CU11 | Exact "valid phone" rule | `^01[3-9]\d{8}$` after normalisation | Sandbox 422 tests | Sprint 1 |
| CU12 | Does CarryBee infer city/zone/area from the address when ids are omitted? | Always try to resolve ids; mark "Location not confirmed" when not | Sandbox: create without ids, read E10 / portal | Sprint 2 |
| CU13 | Is E10's "merchant tracking ID" our `merchant_order_id`? | Assumed yes; if not, timed-out writes go to Needs Attention (no auto-retry) | Sandbox | **Sprint 1 (blocking for reconcile)** |
| CU14 | Type of `causes[].attribute` | Treated as opaque; not shown | Sandbox 422 | Sprint 1 |
| CU15 | Can an unapproved store book? How long does approval take? | We refuse before calling | Sandbox store; ask CarryBee | Sprint 2 |
| CU16 | `order.create-failed`: is `position` 0-based, and is `merchant_order_id` filled? | 0-based (as `0.city_id`); one chunk in flight per account | Sandbox bulk with one bad item that passes our validator (e.g. bad `area_id`) | Sprint 3 |
| CU17 | Does `order.created` fire for single creates too? | Tolerated either way (no-op when already booked) | Sandbox | Sprint 3 |
| CU18 | Does the sandbox send webhooks? Is the sandbox switch a separate webhook? | Separate webhooks per environment; same URL | Sandbox | Sprint 1 |
| CU19 | Does a decimal `collectable_amount` get refused or truncated? | We round to whole taka first | Sandbox | Sprint 1 |
| CU20 | Number vs string for money fields | Parse both | Sandbox | Sprint 1 |
| CU21 | Events emitted by reverse-pickup and exchange consignments; how `is_exchange`, E14 and `order.exchange` relate | Same mapping table; `is_exchange` unused | Sandbox; ask CarryBee | Sprint 4 |
| CU22 | Timezone always `+00:00`? | Parse any offset | Sandbox | Sprint 1 |
| CU23 | Charge plan, return fee, payout schedule | Not shown; link to portal | Ask CarryBee | post-v1 |
| CU24 | Meaning of `Client-Context` | Opaque secret | Ask CarryBee | - |
| CU25 | Are events ordered? Can they repeat? Is `timestamptz` event time? | Dedupe by hash; older events don't change status | Sandbox | Sprint 3 |
| CU26 | What triggers `order.updated` | Refresh fees; highlight COD changes | Ask CarryBee | Sprint 3 |
| CU27 | Are location lists the same for every merchant? No-match answer of E4/E5? | Cached platform-wide; empty list / 404 / 422 all mean "not found" | Compare two tenants' lists; sandbox | Sprint 2 |
| CU28 | Is the handshake signed, repeated, per environment? | Handshake answered without signature check | Sandbox | Sprint 1 |
| CU29 | Webhook HTTP method and content type | POST, JSON; raw body read for any type | Sandbox capture | Sprint 1 |
| CU30 | Public tracking URL for customers | No link built; consignment ID shown | Ask CarryBee | Sprint 4 |
| CU31 | Does one invalid bulk item reject the whole array? | Assume yes (422 with `N.field` keys) | Sandbox | Sprint 3 |

## Questions to send to CarryBee

1. How is `X-Carrybee-Webhook-Signature` computed (algorithm, key, encoding, what is signed)? (CU1)
2. Webhook retry schedule, timeout in seconds, and source IP ranges. (CU2)
3. Full list of `transfer_status` and `payment_status` values, and how they relate to webhook event names. (CU3, CU4)
4. In which statuses is cancel accepted, and which event confirms it? (CU5)
5. Maximum array size for `/orders-bulk`; is a bad item rejected alone or with the whole array? (CU6, CU31)
6. Is `merchant_order_id` unique per business, and can `/orders/{id}/details` be called with it? (CU7, CU13)
7. Rate limits and lock-out rules. (CU9)
8. Which spelling of the secondary phone field does create accept? (CU8)
9. Is there a public tracking page URL format? (CU30)
