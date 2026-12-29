# Sprint Overview

> Phase 5 · Six sprints. No calendar dates — length is set by the team (assumed 2 weeks each for sizing only). Strategy: [development-strategy.md](../07-implementation-plan/development-strategy.md).

| Sprint | Theme | Main outcome | Depends on |
|---|---|---|---|
| [00 (pre)](sprint-01.md#pre-sprint-hotfix) | Hotfix | Stop API-key logging (D2) | — |
| [00 (owner)](sprint-01.md#owner-actions-before-sprint-1) | Account readiness | KYC submitted, portal password changed, callback URL fixed, live account confirmed (R18–R20, Q13–Q14) | — |
| [01](sprint-01.md) | Discovery close-out & foundation | Decisions Q1–Q3/Q13–Q14 taken, fixtures from the portal guide (S4), client + mapper + status table (pure code) | Plan approval |
| [02](sprint-02.md) | Database & backend core | Models, indexes, settings fields, single booking API with reconcile, settings API | 01 |
| [03](sprint-03.md) | Steadfast integration & first UI | Worker/queue, socket bridge, Settings page, Ready to Ship, Book modal, OrderView panel | 02 |
| [04](sprint-04.md) | Shipment management UI & bulk | Shipments list/detail/timeline, bulk booking end to end, attention queue | 03 |
| [05](sprint-05.md) | Sync, returns, finance | Webhook rewrite (Bearer + HMAC, ADR-017), polling, auto status, return recall + stock-in, payouts/COD, overview, logs | 03 (sync), 04 (UI shell) |
| [06](sprint-06.md) | Hardening, rollout, retirement | Load/security tests, pilot → GA, legacy removal, migration 024 | 05 |

```mermaid
gantt
  dateFormat  X
  axisFormat %s
  section Backend
  Client/mapper/status        :b1, 0, 1
  Models + booking API        :b2, 1, 2
  Queue/worker/socket         :b3, 2, 3
  Bulk                        :b4, 3, 4
  Sync/webhook/returns/finance:b5, 4, 5
  Hardening + retirement      :b6, 5, 6
  section Frontend
  API types vs OpenAPI        :f1, 1, 2
  Settings + Ready + Book     :f2, 2, 3
  Shipments + bulk UI         :f3, 3, 4
  Returns/payouts/overview/logs:f4, 4, 5
  Legacy removal              :f5, 5, 6
  section QA/DevOps
  Fixtures + test account     :q1, 0, 2
  Worker service in Dokploy   :q2, 2, 3
  Load + security tests       :q3, 4, 6
```

(Units are sprint numbers, not dates.)

## Parallelisable

- Sprint 1: mapper/status/webhook parser (pure) ‖ fixture capture ‖ test-account request.
- Sprint 3: worker/socket bridge ‖ Settings page ‖ Ready to Ship page.
- Sprint 5: returns ‖ finance ‖ sync — separate services, separate devs.

## Critical path

KYC approval (R18) → Q1 test account → real `create_order` verification → bulk sprint. The bulk body shape is now known (ADR-014), so a slip in Q1 only delays the real-parcel check; bulk is built against the stub server and confirmed in pilot (risk R3, now low). No sandbox exists (S4).

## Team assumption (for sizing only)

2 backend, 1–2 frontend, 1 QA (part-time), DevOps support for the worker service.
