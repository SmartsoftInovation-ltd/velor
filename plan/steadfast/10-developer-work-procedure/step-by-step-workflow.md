# Step-by-Step Developer Workflow

> Phase 5 · From picking a task to release, plus the operations runbook.

## 1. Before you start (once)

1. Read, in order: [README](../README.md) → [existing-courier-analysis](../01-project-discovery/existing-courier-analysis.md) → [API guide README](../04-api-guide/README.md) → [proposed-architecture](../05-architecture/proposed-architecture.md) → your sprint file.
2. Backend: `cd backend && npm ci && npm test` must be green before you change anything.
3. Dashboard: `cd dashbaord && npm ci && npx vitest run`.
4. Never put real Steadfast keys in `.env`, the local DB, fixtures, screenshots or PR text.

## 2. Per task

1. Branch from `developement` (repo's integration branch; never commit to `main`): `feat/courier-<short-name>`.
2. Find the FR/NFR ids for the task (sprint file) and the contract (internal-api-contracts / database-design).
3. **Write the test first** (TDD): nock fixture + failing integration test, or pure unit test.
4. Implement following [coding-guidelines.md](../07-implementation-plan/coding-guidelines.md).
5. Update `backend/docs/openapi.yaml` for any route change; contract tests must pass.
6. Run: `npm test` (backend) / `npx vitest run` (dashboard) / `npm run lint` where present.
7. Self-review with [code-review-checklist.md](code-review-checklist.md).
8. Open PR to `developement` with: FR ids, screenshots (desktop + mobile) for UI, migration notes, rollback notes.
9. One approving review from the other track lead; QA checks the acceptance criteria on UAT after merge.

## 3. Local Steadfast

- Default: nock in tests.
- Manual: run the stub server (`node backend/scripts/steadfastStub.js`, Sprint 4 deliverable), set the dev tenant's Steadfast base URL to `http://localhost:4010/api/v1` through the platform settings API, use any fake keys.
- Webhooks locally: the stub's `/__advance/:cid/:status` posts to `http://localhost:<PORT>/api/v1/hooks/steadfast/<webhookKey>`.

## 4. Migrations

1. Create `src/migrations/NNN-name.js` (`{name, up}`), append to `runner.js`.
2. Test in `tests/integration/migrations.test.js` style.
3. Rehearse on a UAT copy: `npm run migrate -- --tenant <slug>`.
4. Document rollback in the PR.

## Operations runbook <a id="operations-runbook"></a>

| Alert / symptom | Check | Action |
|---|---|---|
| Tenant auth failed | Integration logs: 401 on which operation | Contact seller to re-enter keys; never retry for them |
| Many `unknown_booking` | API logs for 5xx/timeouts; `/ping` | If SF outage: wait; reconcile jobs recover. If persistent > 1 h: set `bookingEnabled=false` for affected tenants |
| Queue depth growing | Worker running? Redis ok? | Scale `worker:courier`; check rate-limit waits |
| No webhooks for a tenant | Settings → webhook status; logs for 401 | Seller re-saves URL/token in portal |
| Duplicate parcel reported | Shipment events + API logs for both consignments | Cancel one in SF portal; file a bug with ids — this is a P1 |
| Global incident | — | `COURIER_STEADFAST_ENABLED=false`, restart API + worker |
