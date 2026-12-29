# Developer Responsibilities

> Phase 5 · Shared roles: Steadfast [developer-responsibilities](../../steadfast/10-developer-work-procedure/developer-responsibilities.md).

| Role | RedX responsibility |
|---|---|
| Backend | Provider modules, interface extensions, settings section, lookup routes, webhook route, morgan redaction, sandbox script |
| Frontend | RedX card, area picker, store select/create, estimate, resolver, cancel dialog, Test pill, legacy cleanup |
| QA | Sandbox gate G1–G12, pilot monitoring checklist |
| DevOps | Proxy log query-string masking for `/api/v1/hooks/`; set `COURIER_REDX_*` env; set `COURIER_REDX_WEIGHT_VERIFIED` only on owner approval |
| Owner | O1–O5, RQ answers, live-gate approval |
