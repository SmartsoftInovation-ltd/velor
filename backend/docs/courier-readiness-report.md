# Steadfast courier readiness report

Fill this in before the general-availability decision. One row per requirement; evidence is a test file, a script report or a UAT note. Dates are the day the evidence was produced. Leave nothing blank: write "n/a" with a reason.

Release: ______________  Date: ______________  Prepared by: ______________

## Non-functional requirements

| NFR | Requirement | Evidence (test file, script report or UAT note) | Result | Date |
|---|---|---|---|---|
| NFR-1 | Zero duplicate parcels under retries, double clicks, concurrent users, worker crashes | | | |
| NFR-2 | Booking p95 under 3 s; shipment list p95 under 500 ms for 50 k shipments per store | | | |
| NFR-3 | Bulk 500 orders under 2 min; polling sustains 30 k active parcels | | | |
| NFR-4 | A Steadfast outage never blocks order creation; booking says "courier unavailable" | | | |
| NFR-5 | 95 % of status changes within 2 h by polling, within 2 min with webhooks; no shipment polled more than once per 60 s | | | |
| NFR-6 | Secrets never returned, logged or in audit diffs; webhook Bearer and HMAC checked in constant time; RBAC on every route | | | |
| NFR-7 | Tenant isolation: models use `tenantPlugin`, workers use `tenantJob` | | | |
| NFR-8 | At most 800 requests per minute per Steadfast key; a 401 is never retried | | | |
| NFR-9 | Every Steadfast call and webhook traceable by shipment id; error rate per store visible | | | |
| NFR-10 | API and webhook logs expire after 30 days; shipments and events kept | | | |
| NFR-11 | Logs mask recipient phone and address; raw bodies only for owner and operator | | | |
| NFR-12 | Pathao, storefront tracking and reports unchanged | | | |
| NFR-13 | A new provider needs no change to the shipment service | | | |
| NFR-14 | Dashboard design rules, accessibility, mobile card lists | | | |
| NFR-15 | Redis loss loses no shipment state; queues rebuild from Mongo | | | |
| NFR-16 | Flag per store and global kill switch; zero-downtime deploy; reversible migrations (rollback rehearsal) | | | |
| NFR-17 | Webhook route answers 2xx within 1 s at p99 | | | |

## Migration requirements

| FR | Requirement | Evidence | Result | Date |
|---|---|---|---|---|
| FR-MG-1 | One legacy shipment per Steadfast order; polling picks them up (`courier:check` `backfillMatches`) | | | |
| FR-MG-2 | Legacy routes keep working through the transition (proxy, `Deprecation` header, 410 gate). The code is removed at the legacy-removal merge; this holds only before it | | | |
| FR-MG-3 | Merchant CRUD returns 410 for one release, then is removed; secrets purged (024) | | | |
| FR-MG-4 | Pathao untouched; its tests pass unchanged | | | |

## Pilot

| Metric | Value |
|---|---|
| Pilot stores (count and slugs) | |
| Weeks in pilot | |
| Parcels booked through courierV2 | |
| Duplicate parcels (`ordersWithTwoLiveParcels`, must be 0) | |
| Cross-tenant incidents (must be 0) | |
| P1 bugs open | |
| P1 bugs closed during the pilot | |
| Last `courier:check -- --all` (date, all `ok`) | |

## Rollback rehearsal

| Item | Value |
|---|---|
| Date and database used | |
| Command | `npm run courier:rehearse` |
| Result line (`REHEARSAL PASSED` or `REHEARSAL FAILED at <step>`) | |
| Output attached (link or path) | |

## Load report

| Item | Value |
|---|---|
| Report (`backend/perf/courier/out/<time>.md`) link | |
| Run size (tenants, parcels, workers, minutes) | |
| All verdicts passed | |

## Sign-off

| Role | Name | Decision | Date |
|---|---|---|---|
| Product owner | | Ready / Not ready | |
| DevOps | | Ready / Not ready | |
| Tech lead | | Ready / Not ready | |

Open risks and conditions of the decision:

-
