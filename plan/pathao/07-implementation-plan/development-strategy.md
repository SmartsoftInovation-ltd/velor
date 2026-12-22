# Development Strategy (Pathao)

> Back to [README](../README.md). Shared strategy: [../../steadfast/07-implementation-plan/development-strategy.md](../../steadfast/07-implementation-plan/development-strategy.md).

## 1. Approach

Build the Pathao provider as pure, test-first modules now (they need nothing that is missing), then plug it into each shared layer the week that layer lands for Steadfast. Pathao never adds a shared mechanism of its own; where it needs one (queued bulk, webhook-first sync, uncertain-without-lookup), it adds a **capability** and the shared service handles it generically.

## 2. Sequence and dependency on the shared plan

| Pathao sprint | Needs from the Steadfast plan | Can start |
|---|---|---|
| P0 hotfix + owner actions | nothing | now |
| P1 pure provider + interface extension | Steadfast Sprint 1 (done) | now |
| P2 settings, stores, locations, migration | Steadfast Sprint 2 (Shipment model, settings API patterns) | after SF S2 |
| P3 booking, bulk, Book modal, resolve flow | Steadfast Sprint 3–4 (worker, Ready to Ship, Book modal, bulk UI) | after SF S4 |
| P4 webhook, polling, returns, money | Steadfast Sprint 5 (webhook store, sync service, returns UI) | after SF S5 |
| P5 hardening, pilot, legacy removal | Steadfast Sprint 6 | with SF S6 |

## 3. External API order

issue-token → GET stores → city/zone/area → price-plan → create order (sandbox) → order info → webhook (TEST buttons, live) → bulk endpoint (sandbox, only if PQ7 = yes).

## 4. Day-one hotfix

`PathaoCourier.js:177` token log and `:212` body log removed; `:67`/`:193` guarded (`err.response?.data`); sandbox literals removed from `PathaoAuth.js:40-42`. One small PR ([sprint-00 tasks](../12-development/sprint-00-tasks.md)).

## 5. Release

Per-tenant flag; pilot with one Pathao seller in sandbox, then live; GA after 2 weeks without a stuck `unknown_booking` older than 24 h; legacy removal GA + 2 weeks ([migration-strategy](migration-strategy.md)).
