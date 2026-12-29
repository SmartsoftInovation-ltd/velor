# Frontend ↔ API Mapping (RedX)

> Phase 4 · Shared mapping: Steadfast [frontend-api-mapping](../../steadfast/09-dashboard-api-integration/frontend-api-mapping.md).

| Screen / action | Internal API | RedX call |
|---|---|---|
| RedX card load | RS1 | — |
| Save | RS2 | — |
| Test connection | RS3 | `GET /pickup/stores` |
| Generate / rotate webhook URL | RS4 | — |
| Default pickup store select | RL2 | `GET /pickup/stores` |
| Add pickup store | RL3 (+ RL1 for its area) | `POST /pickup/store` |
| Book modal open | RL5, RL2 | `GET /areas?post_code=` |
| Area search | RL1 | `GET /areas` |
| Estimate | RL4 | `GET /charge/charge_calculator` |
| Book | H3 | `POST /parcel`, then `GET /parcel/info` (job) |
| Bulk | H4, H5 | `POST /parcel` × n (jobs) |
| Refresh | H12 | `GET /parcel/info`, `GET /parcel/track` |
| Cancel | H14 | `PATCH /parcels` |
| Resolve unknown booking | H20 | `GET /parcel/info` (attach) |
| Timeline | H10 | `GET /parcel/track` (if stale > 5 min) |

Every RedX call in the [api-matrix](../04-api-guide/api-matrix.md) (X1–X9, W1) has a row above or in the polling design.
