# Base URLs and Environments

> [API guide](README.md) · Source: [S4](sources/courier-api-report-2026-12-22-redx.md) header of §4.

| Environment | Base URL | Token |
|---|---|---|
| Live | `https://openapi.redx.com.bd/v1.0.0-beta` | Live token (not issued yet) |
| Sandbox | `https://sandbox.redx.com.bd/v1.0.0-beta` | Sandbox token (present) |
| Portal | `https://redx.com.bd` (docs at `/developer-api/`) | — |

The portal shows the hosts without a scheme; `https://` is assumed (RU19). The first sandbox call in Sprint 01's verification confirms it.

## How Velor uses them

- Both base URLs are **platform** settings fields with these defaults (`liveBaseUrl`, `sandboxBaseUrl`), not editable by sellers. A RedX version change (`v1.0.0-beta` → something else) is a platform config change, not a code change.
- The seller picks the **mode** (`sandbox` or `live`) in Courier Settings. New bookings use the selected mode. Each Shipment stores its `environment`; polling, tracking and cancel always use that shipment's environment and token, even after the seller switches mode.
- Sandbox shipments are labelled "Test" in every list and **never change an order's status or stock** ([RDX-004](../11-risk-and-decisions/architecture-decisions.md)).
- Whether the sandbox moves parcels through statuses or sends webhooks is unknown (RU23). The sandbox is used for create, info, track, cancel, areas, stores and charge shape tests; status progress is tested with fixtures.
