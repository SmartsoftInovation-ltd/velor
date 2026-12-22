# Code Review Checklist (Pathao additions)

> Back to [README](../README.md). Use the shared list first: [../../steadfast/10-developer-work-procedure/code-review-checklist.md](../../steadfast/10-developer-work-procedure/code-review-checklist.md). Then check:

- [ ] No token, client secret, password, webhook secret, integration secret, request body or axios object in any log, error, `error.data`, response or audit entry.
- [ ] axios only in `pathaoClient.js`; issue-token only via `pathaoTokenManager.js`.
- [ ] Token cache key contains tenant **and** credential hash; settings save calls `forget`.
- [ ] No automatic retry of `create_order` / `orders/bulk` after an uncertain answer.
- [ ] `recipient_city/zone/area` omitted (not `null`) when unknown; integers where Pathao wants integers.
- [ ] Weight within 0.5–10 kg; COD integer; prepaid → 0.
- [ ] Event ordering uses `timestamp`; rank guard applied.
- [ ] Webhook: `secretEquals`; integration header only on success; stored before acknowledging; processed in the worker.
- [ ] No `provider === "pathao"` outside `providers/pathao/`.
- [ ] Steadfast tests still green; shared-file changes reviewed by a Steadfast maintainer.
- [ ] Any new assumption recorded in the plan.
