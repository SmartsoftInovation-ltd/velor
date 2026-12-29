# Sprint Overview (RedX)

> Phase 5 · Five sprints sized for the **delta** only (assumed 1 week each for sizing; 1 backend + 1 frontend, QA part-time). Shared work is in the Steadfast [sprint overview](../../steadfast/08-sprints/sprint-overview.md); the "Waits for" column names the Steadfast sprint that must be done first.

| Sprint | Theme | Main outcome | Waits for |
|---|---|---|---|
| [Owner](sprint-00.md#owner-actions) | Account readiness | Profile complete, live token requested, support questions sent (RQ1, RQ11) | — |
| [00](sprint-00.md) | Seller connects RedX | `redx` settings section, tester, RedX card, `courierLog` keys, legacy RedX options removed | — (can start now) |
| [01](sprint-01.md) | Pure provider + sandbox gate | Interface extensions, redx client/response/mapper/status/webhook/provider, fixtures, sandbox check script and results | 00 |
| [02](sprint-02.md) | Booking backend | Shipment fields, lookup routes (areas, stores, quote), RedX through shared `/shipments`, unknown-booking resolver, status reads | Steadfast 02 (models, ShipmentService) |
| [03](sprint-03.md) | Booking UI, bulk, cancel | Book modal RedX section, area picker, estimate, bulk as queued singles, cancel flow, Test pill | Steadfast 03–04 (worker, screens, bulk) |
| [04](sprint-04.md) | Webhook, polling, go-live | Morgan redaction, webhook route + token rotation, polling cadence, pilot on live | Steadfast 05 (sync, webhook pipeline) |

## Critical path

Owner O1/O2 (live token) ‖ Sprint 01 sandbox gate (weight unit) → Steadfast Sprint 2 → RedX 02 → RedX 03 → RedX 04 pilot. The live token is the longest unknown (RU18): every sprint before 04 runs on the sandbox.

## Parallel

- Sprint 00 and 01 run alongside Steadfast Sprint 2.
- In Sprint 03, area picker/estimate (FE) ‖ bulk + cancel (BE).
