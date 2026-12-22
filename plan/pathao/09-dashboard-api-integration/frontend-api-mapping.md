# Frontend ↔ API Mapping (Pathao)

> Back to [README](../README.md). Shared mapping: [../../steadfast/09-dashboard-api-integration/frontend-api-mapping.md](../../steadfast/09-dashboard-api-integration/frontend-api-mapping.md).

| Screen / action | Internal API | Pathao call (server side) |
|---|---|---|
| Pathao card load | PS1 | — |
| Save | PS2 | — |
| Test connection | PS3 | issue-token, GET stores |
| Store picker open | PS4 | GET stores |
| Book modal: city select | PL1 | city-list (cache) |
| Book modal: zone select | PL2 | zone-list (cache) |
| Book modal: area select | PL3 | area-list (cache) |
| Book modal: quote | PH1 | price-plan |
| Book | H3 | POST orders |
| Bulk book | H4 → socket progress | POST orders × N |
| Refresh | H12 | order info |
| Resolve unconfirmed | PH2 | order info |
| Timeline | H10 | — (webhook events only) |
| Cancel | H14 (instructions) | — |

Every Pathao call in the [API matrix](../04-api-guide/api-matrix.md) marked "Used in v1" appears above or in a background job (webhook worker, polling, deadline job).
