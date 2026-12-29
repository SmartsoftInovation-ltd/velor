# Non-Functional Requirements (RedX)

> Phase 3 · Shared NFRs: Steadfast [non-functional-requirements](../../steadfast/02-requirements/non-functional-requirements.md).

| Id | Requirement | Measure |
|---|---|---|
| NFR-RX-01 | No token in logs, responses, audit, fixtures, webhook events, access logs | Automated tests incl. a morgan log test |
| NFR-RX-02 | No duplicate parcel caused by a Velor retry | No code path resends after `unknown`; test |
| NFR-RX-03 | Outbound rate ≤ `COURIER_REDX_RPM_PER_TOKEN` per token | Limiter unit test; pilot 429 count = 0 |
| NFR-RX-04 | Webhook answered in ≤ 1 s p95 (store + enqueue only) | Integration test timing |
| NFR-RX-05 | Booking API p95 ≤ RedX latency + 300 ms | Pilot metrics |
| NFR-RX-06 | Area picker opens in ≤ 300 ms with a warm cache | Cache hit |
| NFR-RX-07 | Tenant isolation: tenant A never reads B's tokens, stores, quotes or shipments | Isolation tests (shared registry test) |
| NFR-RX-08 | Unknown RedX values never throw | Status/response fuzz tests |
| NFR-RX-09 | Sandbox/live separation | Tests: sandbox shipment uses sandbox URL+token after mode switch |
| NFR-RX-10 | No new npm dependency | Review |
