# Phase Progress

| Phase | Status | Deliverables |
|---|---|---|
| 1 Discovery & audit | ✅ Done 2026-12-22 | `01-project-discovery/*` (5 files) |
| 2 Steadfast API research | ✅ Done 2026-12-22 | `04-api-guide/*` (21 files) |
| 3 Architecture & PRD | ✅ Done 2026-12-22 | `02-requirements/*`, `03-credentials/*`, `05-architecture/*` |
| 4 UI/UX & API mapping | ✅ Done 2026-12-22 | `06-ui-ux/*`, `09-dashboard-api-integration/*` |
| 5 Implementation planning | ✅ Done 2026-12-22 | `07-implementation-plan/*`, `08-sprints/*`, `10-developer-work-procedure/*` |
| 6 Review | ✅ Done 2026-12-22 | `11-risk-and-decisions/*`, readiness report |
| Post-review update: portal verification (S4) | ✅ Done 2026-12-22 | API guide, architecture, decisions, sprints updated |

Phase 1 notes:
- Courier contact PDF (`~/Downloads/couriercontactinfo.pdf`) contains **plaintext portal passwords** for four couriers. None are copied into this plan. See `03-credentials/credential-inventory.md` (Phase 3).
- Claims checked by hand: BUG-073 (`SteadFastCourier.js:66` + `order.model.js:145-159`) and the header leak (`SteadFastCourier.js:47`).
- Claim D5 (webhook payload field names) must be verified in Phase 2.

Phase 2 notes:
- Chrome extension was not connected; official pages fetched with curl, plus unauthenticated read-only probes of the live API. No merchant login, no shipment created.
- Official sources: Steadfast Google Doc (S1) and Postman collection (S2). Webhooks, sandbox, cancel: not in official docs.
- D5 updated to reference the secondary source.

Phase 6 notes:
- Readiness report: IMPLEMENTATION-READINESS.md. Link check: 0 broken.
- Fixed: permission rename wording (ADR-012), D5 source, API-guide back-link.

## Post-review update 2026-12-22: portal verification (S4)

- The user logged in to the courier merchant portals themselves and ran the [research prompt](04-api-guide/portal-research-prompt.md) in Claude in Chrome. Read-only: no API call, nothing created, edited or regenerated. Secrets appear only as lengths. Report copied to [04-api-guide/sources/courier-api-report-2026-12-22.md](04-api-guide/sources/courier-api-report-2026-12-22.md).
- S4 (the portal's own API guide and webhook page) is now the primary source; it outranks S1/S2/S3.
- Resolved: U1 (no cancel API), U2 (no sandbox), U3 (webhooks official: Bearer + HMAC `X-Signature`, `Idempotency-Key`, 5 s timeout, 3 attempts, 9 events), U5 (bulk `{"data":[…]}`, use `/extended`), U6 (error codes), U9 (12 statuses + 6 return statuses), U14 (phone), U16 (KYC → 403). Changed: U10 (return request = recall of an undelivered parcel). Partly: U4, U7, U11, U12. Still open: U8, U13, U15.
- New decisions: ADR-014 (bulk `/extended`), ADR-015 (return recall), ADR-016 (`_approval_pending` not final), ADR-017 (webhook verification). ADR-005 amended.
- New risks found in the account itself: R18 KYC not submitted (booking on hold), R19 callback URL points to a non-Velor host, R20 the only API key is "Never used". Owner actions O1–O4 added before Sprint 1; questions Q13–Q14.
- Other couriers (Pathao, CarryBee, RedX) recorded for the provider interface only: [other-couriers-comparison.md](04-api-guide/other-couriers-comparison.md). Still no application code changed.
