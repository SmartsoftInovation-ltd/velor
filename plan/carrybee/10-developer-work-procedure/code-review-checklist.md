# Code Review Checklist

> Start with the [Steadfast checklist](../../steadfast/10-developer-work-procedure/code-review-checklist.md) (security, tenancy, correctness, conventions, tests, compatibility).

## CarryBee-specific

- [ ] No `Client-ID`, `Client-Secret`, `Client-Context`, webhook secret, integration header or signature value in logs, errors, responses, fixtures or audit diffs.
- [ ] Base URL comes from `environment`; no request-supplied host.
- [ ] Integers sent where CarryBee wants integers; weight in grams; COD whole taka.
- [ ] Limits refused, not clamped.
- [ ] `merchant_order_id` always sent; E10 lookup before any write retry.
- [ ] No bulk chunk re-send; positions stored before the call; one chunk in flight per account.
- [ ] Unverified webhooks only enqueue a re-read.
- [ ] Webhook lookups scoped to the resolved tenant and `store_id`.
- [ ] Status changes only via `carrybeeStatus.mapStatus`; unknown → `exception`.
- [ ] `capabilities()` used instead of provider-name checks.
- [ ] Cancel does not set `cancelled` on 202.
- [ ] Sandbox shipments excluded from analytics/money.
