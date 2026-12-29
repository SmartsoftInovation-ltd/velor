# Sprint 05 — Status sync, returns and finance

> [Overview](sprint-overview.md)

## Objective

Keep shipments current without staff effort; handle cancellations, returns and money.

## Scope

Webhook handler rewrite, polling scheduler, sync service, auto order status, cancel request, returns + stock-in, payouts/COD, overview analytics, integration logs, platform health, migration 022 backfill.

## Tasks

| Area | Task |
|---|---|
| Backend | `ShipmentSyncService.applyProviderStatus` (stale/regression guards, dedupe, nextPollAt; `_approval_pending` not final — ADR-016; cancelled/partial keep polling `status_with_return_status_by_cid` until `*_return_received`; relaxed interval for webhook-healthy tenants — ADR-005 amendment) |
| Backend | Webhook event handlers: `delivery_status` → immediate poll + `deliveryCharge`; `tracking_update` → ShipmentEvent; `consignment_update` → refresh; `cancel_request` → flag + notification; `return_request`/`payment_request` → link + payouts sync; others store only |
| Backend | `courierHook.controller.js` (ADR-017): `express.raw`; Bearer (current + previous token) **and** `X-Signature` HMAC-SHA256 constant-time verify; dedupe by `Idempotency-Key`; raw store; enqueue; answer 2xx within 5 s (bad auth → 401, never 5xx); route body limit + rate limit |
| Backend | `courierPollScheduler.job.js`, `courierNightly.job.js`, `courierHealth.job.js` with cron locks |
| Backend | Auto order status via `orderStatus.service` (tenant flag) |
| Backend | H14 cancel request (local + portal instruction; hub cancel requests listed read-only from `/parcel_states/return_requests`); H15/H17 return **recall** of undelivered parcels only (ADR-015: refused for delivered, returning or open-request parcels); H16 receive → CourierReturn + stock (transaction) |
| Backend | Payout sync + F1–F4 (CSV); per-shipment COD match from `/payments/{id}` parcel lines (by `invoice`) |
| Backend | H19 overview aggregation; S5 logs; P1/P2 platform endpoints |
| Database | Migration `022-backfill-steadfast-shipments` (rehearse on UAT copy) |
| Frontend | Returns page + modals; Payouts & COD page; Overview page; Integration Logs page; cancel modal; auth banner; platform health card |
| Testing | Webhook suite (Bearer, HMAC valid/invalid/raw-body, `Idempotency-Key` dedupe across the 3 retries, 5 s ack, stale, unknown type, isolation), polling suite (approval-pending, return statuses), return recall rules, stock-in idempotency, payouts matching, backfill test |
| UAT | Capture real payloads for the 6 events S4 shows no JSON for (with account owner consent), redact, add fixtures; update [webhooks/README.md](../04-api-guide/webhooks/README.md) |

## Dependencies

Sprint 3 infrastructure; Q3 and Q4 decisions.

## Deliverables

Feature-complete v1 on UAT.

## Acceptance criteria

FR-TR-1, FR-TR-2, FR-TR-5, FR-TR-7, FR-RT-1..5, FR-MN-1..4, FR-OP-1..6, FR-MG-1.

## Risks

R2 real webhook payloads differ from S4 examples — parser stores raw and polling covers; R19 callback URL still points elsewhere — Settings shows the expected URL, health job flags no signed deliveries; R6 auto-status surprises — default off.

## Definition of Done

UAT script complete; polling observed moving a real parcel; no `unrecognised` webhooks left unexplained.
