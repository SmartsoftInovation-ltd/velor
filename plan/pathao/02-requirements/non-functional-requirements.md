# Non-functional Requirements (Pathao)

> Back to [README](../README.md). Shared NFRs: [../../steadfast/02-requirements/non-functional-requirements.md](../../steadfast/02-requirements/non-functional-requirements.md).

| Id | Requirement | Target |
|---|---|---|
| PNFR-1 | Webhook acknowledgement | p99 < 1 s, hard limit 10 s (Pathao's) |
| PNFR-2 | Token calls | ≤ 1 per credential hash per 10 s (single-flight); ≤ 1 per 4 days in steady state |
| PNFR-3 | Outbound rate | ≤ 60 req/min per credential hash by default |
| PNFR-4 | Location lookups | Served from cache ≥ 99 % after warm-up |
| PNFR-5 | Secrets | Zero secret, password, token or full phone in logs (test-enforced) |
| PNFR-6 | Isolation | Every Pathao query tenant-scoped; tenancy registry test passes with the new fields |
| PNFR-7 | Coverage | Pure Pathao modules ≥ 95 % lines (same gate as Steadfast, `backend/jest.config.js`) |
| PNFR-8 | No new dependencies | ADR-008 |
