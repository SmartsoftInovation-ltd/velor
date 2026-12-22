# Frontend ↔ API Mapping

> Phase 4 · Every major UI action → internal endpoint → external Steadfast operation. Endpoint ids from [internal-api-contracts.md](internal-api-contracts.md); screens from [wireframes.md](../06-ui-ux/wireframes.md).

| Dashboard screen | Frontend action | Internal API | External Steadfast API |
|---|---|---|---|
| Courier Settings | Load page | S1 `GET /courier-settings/steadfast` | — |
| Courier Settings | Save keys / defaults / enable | S2 `PATCH /courier-settings/steadfast` | — |
| Courier Settings | Test connection | S3 `POST …/test` | `GET /get_balance` |
| Courier Settings | Generate webhook token | S4 `POST …/webhook-token` | — (seller pastes URL + token into SF portal → Tools → Webhook; one URL per account) |
| Courier Overview | Load stats for range | H19 `GET /shipments/overview` | — |
| Courier Overview | Balance card | F1 `GET /courier-finance/steadfast/balance` | `GET /get_balance` (cached 5 min) |
| Ready to Ship | List eligible orders | H1 `GET /shipments/ready` | — |
| Ready to Ship | Open "Book" modal (preview) | H2 `POST /shipments/preview` | — |
| Ready to Ship | Confirm booking | H3 `POST /shipments` | `POST /create_order` |
| Ready to Ship | Bulk book selected | H4 `POST /shipments/bulk` | `POST /create_order/bulk-order/extended` (worker, chunks of 100) |
| Bulk progress modal | Poll / live progress | H5 `GET /shipments/batches/:id` + socket `courier:batch-progress` | — |
| Bulk progress modal | Retry failed | H6 `POST …/retry-failed` | `POST /create_order/bulk-order/extended` |
| Shipments | List / tabs / search | H7 `GET /shipments`, H8 `GET /shipments/counts` | — |
| Shipments | Live row update | socket `courier:shipment-updated` | (webhook `delivery_status` → immediate `status_by_cid`; or scheduled poll) |
| Shipment detail | Load | H9 `GET /shipments/:id` | — |
| Shipment detail | Timeline | H10 `GET /shipments/:id/events` | `GET /trackings_by_invoice/{invoice}` when stale |
| Shipment detail | Refresh now | H12 `POST /shipments/:id/refresh` | `GET /status_by_cid/{id}` (or `/status_with_return_status_by_cid/{id}`) + `GET /trackings_by_invoice/{invoice}` |
| Shipment detail | Retry failed booking | H13 `POST /shipments/:id/retry` | `POST /create_order` (same invoice) |
| Shipment detail | Cancel shipment | H14 `POST /shipments/:id/cancel-request` | **none (not supported)** — UI shows portal link + phone |
| Shipment detail | Recall parcel (undelivered) | H15 `POST /shipments/:id/return-request` | `POST /create_return_request` |
| Shipment detail | Open in Steadfast | (client) `trackingUrl` from H9 | — (SF `tracking_link`) |
| Shipment detail / Returns | Confirm received → stock in | H16 `POST /shipments/:id/receive` | — |
| Shipment detail | Print sticker | (client) uses H9 data | — |
| Needs Attention | List (incl. SF cancel requests) | H18 `GET /shipments/attention` | (nightly) `GET /parcel_states/return_requests`; webhook `cancel_request` |
| Needs Attention | Retry / refresh | H13 / H12 | as above |
| Returns | List (recalls, coming back, to receive, received) | H17 `GET /shipments/returns` | (nightly) `GET /get_return_requests`; (polling) `GET /status_with_return_status_by_cid/{id}`; webhook `return_request` |
| Payouts & COD | Payout list | F2 `GET /courier-finance/steadfast/payouts` | (nightly + webhook `payment_request`) `GET /payments` |
| Payouts & COD | Payout detail | F3 `GET …/payouts/:paymentId` | (nightly) `GET /payments/{id}` |
| Payouts & COD | COD report / CSV | F4 `GET /courier-finance/cod-report` | — |
| Integration Logs | API / webhook logs | S5 `GET /courier-settings/logs` | — |
| Order detail (OrderView) | Shipment panel | H11 `GET /shipments/by-order/:orderId` | — |
| Order detail / Order list | "Book with Steadfast" | H2 → H3 | `POST /create_order` |
| Storefront track page | Track order | existing `POST /shop/track` (unchanged response fields) | — |
| Platform Console seller page | Health / logs | P1, P2 | — |

## Coverage check

- Every internal endpoint in the contracts appears in this table at least once ✓ (W1 is Steadfast → us).
- Every Steadfast endpoint used in v1 ([api-matrix.md](../04-api-guide/api-matrix.md) "Used in v1 = Yes") maps to at least one internal flow: create_order (H3/H13), bulk-order/extended (H4/H6), status_by_cid (H12, polling), status_with_return_status_by_cid (H12, return polling → H17), status_by_invoice (reconcile job — no UI), trackings_by_invoice (H10/H12), parcel_states/return_requests (nightly → H18), get_balance (S3/F1), return endpoints (H15, nightly), payments + payments/{id} (nightly → F2/F3), ping (health + suspension probe) ✓.
- Every Steadfast webhook event maps to a worker action ([backend-design §8](../05-architecture/backend-design.md#8-webhook-handler)) ✓. `stats`, `fraud_check/score` and `create_pickup_request` are not used in v1.
