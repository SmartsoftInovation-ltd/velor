# Unverified Information and Questions for Pathao

> [API guide](README.md) · Everything here is **not** in S4. The design never depends on these for correctness; each row has a safe default. Send rows marked "Ask" to Pathao merchant support (owner, Sprint 1).

| # | Topic | What we know | Safe default in the design | Ask? |
|---|---|---|---|---|
| U1 | Status list (`order_status`, `order_status_slug`) | Only `Pending` seen in examples; webhook event names exist | Unknown slugs from polling never change status; logged as `unrecognised` | Ask |
| U2 | Lookup by `merchant_order_id` | No call in S4 | No blind retry; `order.created` webhook or staff resolve ([PTH-004](../11-risk-and-decisions/architecture-decisions.md)) | Ask |
| U3 | Refresh-token lifetime | Not stated | Password grant fallback once | Ask |
| U4 | Refresh-token rotation | Example returns a refresh token | Always store the latest returned | — |
| U5 | Rate limits, lock-out, IP allow-list | Not found | 60 req/min per credential set, 5 bulk creates in flight max; back off on 429 with `Retry-After` | Ask |
| U6 | Error response format and codes | Not found | Normaliser accepts `{message, type, code, errors?}` and plain HTTP status; any 4xx on create = rejected, never retried; 5xx/timeout = uncertain ([errors.md](request-response/errors.md)) | Ask |
| U7 | `merchant_order_id` uniqueness | Not stated | Treat as **not** unique: Pathao may accept a duplicate | Ask |
| U8 | Bulk maximum and per-item result | Not found | Bulk endpoint off by default; chunks of 50 when on ([PTH-005](../11-risk-and-decisions/architecture-decisions.md)) | Ask |
| U9 | Is the signature "Secret" the same value as the 36-char integration secret? | Two values shown separately on the page | Two settings fields; each falls back to the other only if empty | Owner checks the portal |
| U10 | Webhook retry policy and source IPs | Not found | Treat missing events as possible → safety-net polling | Ask |
| U11 | Webhook response status code expected | Not stated (legacy answers 202) | Answer `200` with the header; verify with the portal TEST button | Owner tests |
| U12 | Does sandbox send webhooks? | Not stated | Stub server for tests | Ask |
| U13 | COD minimum / maximum | Not found | 0 – 100,000 BDT locally (configurable); Pathao's answer wins | Ask |
| U14 | Location ids stable over time / same across merchants | Not stated | Cache 7 days per environment; refresh on a 4xx mentioning location | — |
| U15 | `recipient_city/zone` auto-fill from address quality | "Filled from the address if left out" | Prefer sending ids when staff chose them | — |
| U16 | Reattempt time limit and return fee rules | "Time limit (length not stated)", "50% may apply" | Shown as information only | Ask |
| U17 | `updated_at` timezone | Inferred Dhaka (6 h ahead of `timestamp` `+00:00`) | Use `timestamp` (UTC) for ordering; `updated_at` parsed as Asia/Dhaka only if `timestamp` is missing | — |
| U18 | Whether `order.updated` changes COD or address | Only `delivery_fee` listed as extra | Trigger an info poll; record a note | — |
| U19 | Meaning of `paid-return` and `exchange` money (`collected_amount`) | Field present, meaning not explained | Stored raw as `codCollected`; no accounting postings | Ask |
| U20 | Store approval time and failure | "About an hour" | Store picker lists only `is_active: 1` | — |

## Cancellation

No API. A seller cancels in the Pathao portal; a `order.pickup-cancelled` webhook (before pickup) is the only signal we get. The shipment shows "Cancel in the Pathao portal" with a link to `https://merchant.pathao.com`.
