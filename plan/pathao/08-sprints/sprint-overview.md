# Sprint Overview (Pathao)

> Phase 5 · Back to [README](../README.md). Sized for the **delta** only: the shared Shipment module is built by the [Steadfast sprints](../../steadfast/08-sprints/sprint-overview.md). Assumed 2-week sprints, for sizing only. Pathao sprints run **one sprint behind** the matching Steadfast sprint.

| Sprint | Theme | Main outcome | Depends on |
|---|---|---|---|
| [00 (pre)](sprint-01.md#pre-sprint-hotfix) | Hotfix | Token and body logs gone; sandbox literals removed ([tasks](../12-development/sprint-00-tasks.md)) | — |
| [00 (owner)](sprint-01.md#owner-actions-before-pathao-sprint-1) | Account readiness | Callback host confirmed, return events ticked, live account mapped | — |
| [P1](sprint-01.md) | Pure provider + interface | Interface extension, client, token manager, mapper, status, webhook parser, fixtures ([tasks](../12-development/sprint-01-tasks.md)) | Steadfast S1 (done) |
| [P2](sprint-02.md) | Settings, stores, locations | Seller Pathao card, connection test, store picker, cached locations, settings migration | P1, Steadfast S2 |
| [P3](sprint-03.md) | Booking and bulk | Book modal for Pathao (quote, locations, weight), uncertain resolution, bulk single mode | P2, Steadfast S3–S4 |
| [P4](sprint-04.md) | Webhook, sync, returns, money | New webhook handler, event table, safety-net polling, return flow, fees and payments | P3, Steadfast S5 |
| [P5](sprint-05.md) | Hardening, pilot, retirement | Sandbox contract tests, pilot, GA, legacy removal, backfill | P4, Steadfast S6 |

```mermaid
gantt
  dateFormat X
  axisFormat %s
  section Shared (Steadfast plan)
  SF S2 models/booking API  :s2, 1, 2
  SF S3 worker/settings UI  :s3, 2, 3
  SF S4 lists/bulk          :s4, 3, 4
  SF S5 sync/returns        :s5, 4, 5
  SF S6 hardening           :s6, 5, 6
  section Pathao
  P0 hotfix + owner         :p0, 0, 1
  P1 pure provider          :p1, 0, 2
  P2 settings/locations     :p2, 2, 3
  P3 booking/bulk           :p3, 4, 5
  P4 webhook/sync/returns   :p4, 5, 6
  P5 pilot/retire           :p5, 6, 7
```

## Critical path

Owner ticks the 3 return events and fixes the callback host → P1 token manager → P2 connection test against the sandbox → P3 booking against the sandbox → P4 webhook verified with the live TEST buttons → pilot.

## Parallel

P1: mapper ‖ status/webhook parser ‖ token manager ‖ fixtures. P2: settings card ‖ locations API. P4: webhook handler ‖ polling ‖ returns UI.

## Team assumption

1 backend (+ the Steadfast backend devs for shared reviews), 1 frontend part-time, QA part-time.
