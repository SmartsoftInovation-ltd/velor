# API Integration Workflow (Pathao)

> Back to [README](../README.md). Shared workflow (react-query keys, error toasts, optimistic rules): [../../steadfast/09-dashboard-api-integration/api-integration-workflow.md](../../steadfast/09-dashboard-api-integration/api-integration-workflow.md).

| Query / mutation | Key | Stale time | Invalidates |
|---|---|---|---|
| Pathao settings | `["courier-settings","pathao"]` | 30 s | — |
| Save settings | mutation | — | settings, stores |
| Stores | `["courier-stores","pathao"]` | 5 min | — |
| Locations | `["courier-loc","pathao",level,parentId]` | 24 h | — |
| Quote | `["courier-quote","pathao",inputHash]` | 10 min | — |
| Book / resolve | mutation | — | shipment lists, counts, order |

Order of work for each screen: OpenAPI entry → backend route with tests → `types.ts` → hook → component → integration test ([integration-testing](integration-testing.md)).
