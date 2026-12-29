# Non-Functional Requirements

> Phase 3 · Back to [PRD](courier-prd.md)

| ID | Category | Requirement | How verified |
|---|---|---|---|
| NFR-1 | Correctness | Zero duplicate SF parcels caused by our app under retries, double clicks, concurrent users, worker crashes | Idempotency tests ([testing-strategy.md](../07-implementation-plan/testing-strategy.md)) |
| NFR-2 | Performance | Single booking API p95 < 3 s (excluding SF latency > 2 s); shipment list p95 < 500 ms for 50 k shipments/tenant | perf seed + explain plans (Phase 2 perf tooling in `backend/perf`) |
| NFR-3 | Throughput | Bulk 500 orders complete < 2 min; polling sustains 30 k active parcels platform-wide | Load test with mocked SF |
| NFR-4 | Availability | A Steadfast outage never blocks order creation or other dashboard features; booking returns a clear "courier unavailable" | Fault-injection test |
| NFR-5 | Freshness | 95 % of status changes reflected within 2 h (polling only), within 2 min when webhooks work; never poll one shipment more often than every 60 s (SF caches status for 60 s) | Sync metrics |
| NFR-6 | Security | Secrets never returned by any API, never logged, never in audit diffs; webhook Bearer token and HMAC-SHA256 `X-Signature` checked in constant time over the raw body; RBAC on every route | Security tests + log scan |
| NFR-7 | Tenant isolation | Every new model uses `tenantPlugin`; workers use `tenantJob`; cross-tenant read/write impossible | `tenancyRegistry.test.js`, new isolation tests |
| NFR-8 | Rate limits | ≤ 800 req/min per SF key (SF: 1,000/min, 6,000/min for booking); zero retries of a 401, so we never reach SF's lock-out (10 failures in 5 min → 429 for 60 min) | Token bucket unit tests; lock-out simulation |
| NFR-9 | Observability | Every SF call and webhook traceable by shipment id; error rate visible per tenant | Integration logs screen |
| NFR-10 | Data retention | API/webhook logs 30 days (TTL); shipments and events kept with the order (no TTL) | Index definitions |
| NFR-11 | Privacy | Logs mask recipient phone (`017****5678`) and address in UI; raw bodies only for owner/operator | UI test |
| NFR-12 | Compatibility | Pathao flow, storefront tracking, reports in [dependency-analysis.md](../01-project-discovery/dependency-analysis.md) unchanged | Existing test suites green |
| NFR-13 | Maintainability | Provider interface allows adding Pathao/RedX/CarryBee without touching shipment service; differences are declared as capability flags ([other-couriers-comparison.md](../04-api-guide/other-couriers-comparison.md)) | Code review checklist |
| NFR-14 | Accessibility / UX | Follows dashboard design rules (accent green, status pills, mobile card lists < 768 px, keyboard-usable modals) | UI review |
| NFR-15 | Recoverability | Redis loss loses no shipment state; queues rebuildable from Mongo | Chaos test: flush Redis, run scheduler |
| NFR-16 | Deployability | Feature flag per tenant + global kill switch; zero-downtime deploy; reversible migrations | Rollback rehearsal |
| NFR-17 | Webhook responsiveness | Webhook route answers 2xx within 1 s p99 (SF timeout 5 s); work happens in the worker | Load test on the hook route |
