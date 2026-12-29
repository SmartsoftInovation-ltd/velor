# Step-by-Step Workflow

> Identical to Steadfast for setup, per-task flow, migrations and operations: [Steadfast step-by-step-workflow](../../steadfast/10-developer-work-procedure/step-by-step-workflow.md). Branch `developement`; never push or merge to `main`.

## CarryBee-specific

### Local CarryBee

- Unit and integration tests use nock; no credentials needed.
- Contract tests need the **sandbox** set from the password manager, exported only in your shell or the CI secret store:
  `CARRYBEE_SANDBOX_CLIENT_ID`, `CARRYBEE_SANDBOX_CLIENT_SECRET`, `CARRYBEE_SANDBOX_CLIENT_CONTEXT`, `CARRYBEE_SANDBOX_STORE_ID`. Run `npx jest tests/contract/carrybee.sandbox.test.js` from `backend/`.
- Never put the **live** set on a developer machine.
- To receive sandbox webhooks locally, use the staging API's hook URL and read the stored `CourierWebhookEvent`; do not expose a laptop to the internet.

### Per task

1. Read the endpoint page in [04-api-guide/endpoints](../04-api-guide/endpoints/) and the matching row in [unverified-information](../04-api-guide/unverified-information.md).
2. If the task depends on an unverified fact, write the sandbox contract test first and record the answer.
3. Keep provider code pure where the file split says so; HTTP only in `carrybeeClient.js`.

### Operations runbook (CarryBee)

| Symptom | Check | Action |
|---|---|---|
| Bookings fail with auth errors | integration state `authStatus` | seller re-enters the set for the right environment |
| Bulk items stuck "waiting" | `CourierBatch.chunks[].deadlineAt`, Redis lock `p:courier:carrybee:bulk:*` | deadline job runs; if the lock outlived its TTL, delete it and run the deadline job |
| Statuses lag | webhook health, `failuresLast24h` | re-save the webhook in CarryBee; polling covers meanwhile |
| Many `exception` statuses | `CourierIntegrationState.carrybee.unknownStatuses` | add rows to `carrybeeStatus.js` |
| Signature failures after a rotation | `webhookSecretPrevious` window | seller pastes the new secret in CarryBee |
