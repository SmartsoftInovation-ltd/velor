# Frontend ↔ API Mapping (CarryBee)

> Phase 4 · Shared rows: [Steadfast frontend-api-mapping](../../steadfast/09-dashboard-api-integration/frontend-api-mapping.md).

| Screen / action | Internal endpoint | CarryBee call |
|---|---|---|
| Settings open | CS1, CB1 | - / E7 cached |
| Save credentials / defaults / environment | CS2 | - |
| Test connection | CS3 | E7 |
| Generate webhook secret | CS4 | - |
| Store list refresh | CB1 `?refresh=1` | E7 |
| Create store | CB2 | E7, E6, E7 |
| Pick default store | CB3 | E7 |
| Location picker (city / zone / area) | CB4, CB5, CB6 | E1, E2, E3 (cached) |
| Location search | CB7 | E4 |
| Book modal open | H2 | E5 / E4 when not cached |
| Book | H3 | E8 |
| Bulk book | H4, H5 | E9 or E8 per item |
| Refresh shipment | H12 | E10 |
| Cancel | H14 | E11 |
| Return pickup | H20 / H21 | E13 / E12 |
| Exchange | H22 | E14 |
| Receive returned items | H16 (shared) | - |
| Platform health / promote mode | P3 / P4 | - |

## Coverage check

All 14 CarryBee endpoints (E1-E14) are reachable from at least one screen action; the webhook (W2) is covered by the settings webhook panel and the shipment timeline.
