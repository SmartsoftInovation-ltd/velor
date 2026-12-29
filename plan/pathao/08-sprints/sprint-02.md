# Pathao Sprint 2 — Settings, stores, locations

> [Overview](sprint-overview.md) · Needs Steadfast Sprint 2 merged.

## Objective

Sellers connect Pathao themselves; staff-facing location and store data is available from cached APIs.

## Tasks

| Area | Task |
|---|---|
| Backend | `definitions.js` pathao section v2 ([database-design §2](../05-architecture/database-design.md#2-tenantsettings-pathao-section)); `COURIERS += "pathao"`; `testConnection`; stores route; credential-hash uniqueness check; `tokenManager.forget` on save |
| Backend | Migration `0NN-pathao-settings-v2` + tests for each `baseUrl` case |
| Backend | `/courier-locations/pathao/*` routes; Joi validation of ids |
| Backend | `Shipment.provider` enum + Pathao fields + indexes (schema only, migration for indexes) |
| Frontend | `PathaoSettings`, `StorePicker`, `WebhookPanel`, `GoLiveChecklist`; Platform Console form update |
| QA | Sandbox connection test by hand; tenancy test for the new routes |

## Acceptance

PFR-CM1–CM6; Platform Console still edits everything; no secret in responses (test); location calls served from cache on second call.

## Risks

R-P07 (token keys) and R-P10 (base URL) are closed here.
