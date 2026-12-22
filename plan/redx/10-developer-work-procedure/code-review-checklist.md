# Code Review Checklist

> Phase 5 · Use the Steadfast [code-review-checklist](../../steadfast/10-developer-work-procedure/code-review-checklist.md) first. RedX additions:

- [ ] No `API-ACCESS-TOKEN`, token, JWT (`eyJ…`) or callback URL with `token=` in logs, errors, fixtures, responses, audit or stored webhook events.
- [ ] Every RedX call goes through `redxClient` and takes the environment from `ctx`, not from current settings.
- [ ] No path resends `POST /parcel` after an uncertain answer (search for callers of `book` in retries/reconcile).
- [ ] Weight conversion only in `redxMapper`, driven by `COURIER_REDX_WEIGHT_UNIT`.
- [ ] Sandbox shipments excluded from order changes, stock, reports, analytics.
- [ ] `redxStatus` table guard present; unknown values tested.
- [ ] Webhook: tenant from key first, constant-time compare, body size limit, response before processing.
- [ ] Steadfast suites green; `CourierProvider` changes are additive.
- [ ] Platform (`p:`) vs tenant (`t:`) cache keys correct.
