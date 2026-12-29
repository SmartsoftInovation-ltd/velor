# Developer Responsibilities (Pathao)

> Back to [README](../README.md). Shared: [../../steadfast/10-developer-work-procedure/developer-responsibilities.md](../../steadfast/10-developer-work-procedure/developer-responsibilities.md).

| Role | Pathao-specific duty |
|---|---|
| Backend | Owns `providers/pathao/**`, the token manager's correctness under concurrency, and the "no blind retry" rule |
| Frontend | Location picker, quote, resolve dialog; capability-driven rendering (no provider-name checks) |
| QA | Fixtures from S4; sandbox contract suite; portal TEST-button session in the pilot |
| PO / owner | Owner actions PO1–PO7; answers PQ1–PQ10; sends support questions to Pathao |
| Steadfast maintainers | Review every change to shared files (`CourierProvider.js`, services, types) |
