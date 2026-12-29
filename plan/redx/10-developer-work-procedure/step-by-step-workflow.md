# Step-by-Step Workflow

> Phase 5 · The workflow is identical to Steadfast's: [step-by-step-workflow](../../steadfast/10-developer-work-procedure/step-by-step-workflow.md) (branch `developement`, never `main`; TDD; one task per commit; full suites before commit). RedX-specific steps:

1. Before touching `CourierProvider.js`, run all `tests/unit/steadfast*.test.js` and `courierProviderRegistry.test.js`; run them again after. They must stay green in the same commit.
2. Never use a real token in code, tests, fixtures, `.env` or chat. For a sandbox run, save a **test account's** sandbox token through the local dashboard and run `scripts/redx-sandbox-check.js`.
3. Before committing a sandbox capture as a fixture, replace names, phones, addresses and tracking ids with fictional values and grep the file for `eyJ` (JWT prefix): must be zero hits.
4. When a sandbox result answers an RU item, update [unverified-information](../04-api-guide/unverified-information.md) and the page that relied on the default, in the same PR as any code change.
5. Any change to a webhook route or request logging needs a test that greps captured log output for the token value.
