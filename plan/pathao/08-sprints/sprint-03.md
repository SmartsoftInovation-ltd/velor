# Pathao Sprint 3 — Booking and bulk

> [Overview](sprint-overview.md) · Needs Steadfast Sprints 3–4 merged (worker, Ready to Ship, Book modal, bulk UI).

## Tasks

| Area | Task |
|---|---|
| Backend | ShipmentService: Pathao inputs via capabilities; `unknown_booking` → `awaitWebhook` job when `findByInvoice` unsupported; `POST /shipments/:id/resolve`; `POST /shipments/quote` |
| Backend | Bulk job: `bulk:"queued"` + `bulkMode:"single"` loop with concurrency 2 and the rate limiter |
| Backend | Legacy `/courier/pathao-*` routes proxy to the new handlers with `Deprecation: true` |
| Frontend | Book modal Pathao section (`LocationPicker`, `ChargeQuote`, `WeightInput`); `ResolveBookingDialog`; bulk defaults |
| QA | Sandbox: book 10 parcels, one with each validation error; timeout simulation → resolve |

## Acceptance

PFR-SH1–SH7; zero duplicate parcels in the uncertain tests; bulk of 200 finishes with correct counts.
