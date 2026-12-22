# Integration Testing (RedX)

> Phase 4 · Shared approach: Steadfast [integration-testing](../../steadfast/09-dashboard-api-integration/integration-testing.md). Detailed cases: [testing-strategy §2](../07-implementation-plan/testing-strategy.md#2-integration-jest--in-memory-mongoredis--nock).

| Contract | Test file | Key assertions |
|---|---|---|
| RS1–RS4 | `tests/integration/redxSettings.test.js` | masking, `Bearer ` strip, mode rules, URL returned once, audit without values |
| RL1–RL5 | `tests/integration/redxLookup.test.js` | cache keys (`p:` areas, `t:` stores/quotes), permissions, env separation |
| H3/H4/H14/H20 for RedX | `tests/integration/shipmentsRedx.test.js` | 201/202/422; no resend after 202; bulk queued singles; cancel; resolve |
| RW1 | `tests/integration/redxHooks.test.js` | 401/200; dedupe; one sync job; grace window; no token in logs |
| Dashboard ↔ API | vitest with `vi.mock("../../hooks/useAxiosSecure")`, as `SteadfastSettings.test.tsx` does | each component state |

End-to-end on the sandbox: the gate in [testing-strategy §4](../07-implementation-plan/testing-strategy.md#4-sandbox-verification-gate), repeated before pilot.
