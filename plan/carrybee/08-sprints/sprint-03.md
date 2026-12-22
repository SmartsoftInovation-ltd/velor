# Sprint CB-3 — Webhooks, sync and bulk

> Depends on CB-2 and the shared courier queue/worker (Steadfast Sprint 3; built here if missing).

## Tasks by area

| Area | Task | Ref |
|---|---|---|
| BE | Raw-body hooks route `/hooks/carrybee/:webhookKey` mounted before `express.json` (`app.js:85`); rate limit; handshake answer | backend-design §8 |
| BE | `CourierWebhookEvent` store + dedupe + verification result + sandbox probe | signature-verification |
| BE | Webhook processing job: match within tenant + `store_id`; verified → apply; unverified → `carrybee:reread` | CRB-008 |
| BE | `carrybee:reread` (debounced E10) and polling intervals by webhook health | polling |
| BE | `CourierIntegrationState.carrybee.webhook` health; capability `bulk` depends on it | proposed-architecture §6 |
| BE | Async bulk: chunks of 50, account lock, positions, `order.created` / `create-failed` completion, deadline reconcile, crash recovery; fallback `one_by_one` | CRB-007 |
| FE | `CarryBeeWebhook` panel (URL, secret reveal, header, health) | wireframes §1 |
| FE | Bulk progress with "waiting for CarryBee" and fallback note | wireframes §7 |
| BE/QA | Sandbox: save a webhook, pass the check, capture events; run signature candidates; send a 100-item bulk with one bad item | CU1, CU6, CU16, CU17, CU18, CU25, CU28, CU29, CU31 |
| Platform | Console: CarryBee health card + "Promote signature mode" (superadmin) | US-CB-12 |

## Acceptance

- T7-T15 and T20 pass.
- In the sandbox, a 100-order bulk resolves every item (by webhook or deadline) and creates exactly 100 or fewer orders, never more.
- The signature method is either proven (mode promoted for the pilot tenant) or recorded as unknown with trigger-only mode accepted by the owner (CQ5).

## Risks

Webhooks not sent by the sandbox (CU18) → bulk falls back to one by one; record it and test async mode in the live pilot with a small batch.
