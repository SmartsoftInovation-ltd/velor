# Sprint 02 — Booking backend

> Waits for Steadfast Sprint 02 (Shipment, ShipmentEvent, CourierIntegrationState, ShipmentService, `/shipments` H1–H13). FRs: FR-RX-07, 08, 10–18, 30, 34, 36.

## Backend

- Shipment additions ([database-design §2](../05-architecture/database-design.md)); `provider` enum `redx`; list filters `environment`.
- `getCourierContext("redx", environment)`; weight gate (`REDX_WEIGHT_UNVERIFIED`).
- Shared ShipmentService rules: `reconcileByInvoice: false` path; `flagOnly`; environment from shipment.
- `redxLookup.controller.js`: `GET /courier/redx/areas`, `GET|POST /courier/redx/pickup-stores`, `GET /courier/redx/charge-quote`, with caches.
- `POST /shipments/:id/resolve` (attach / not booked) for providers without reconcile.
- Immediate status read after booking; tracking fetch on detail.
- `shipmentMeta.ts` label "Checking with the courier".

## Acceptance

Integration tests: booking 201/422/202; 202 never resent (assert one nock call); resolver; sandbox shipment never changes order; caches tenant/platform keyed correctly; isolation tests.
