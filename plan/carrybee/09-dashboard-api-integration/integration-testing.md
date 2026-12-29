# Integration Testing (CarryBee)

> Phase 4 · Shared layers and UAT approach: [Steadfast integration-testing](../../steadfast/09-dashboard-api-integration/integration-testing.md). Unlike Steadfast, CarryBee has a **sandbox**, so UAT runs without real parcels.

## Fixture set

See [response-shapes](../04-api-guide/request-response/response-shapes.md#sample-fixtures-to-create-in-sprint-1).

## Mapping-row checks

| Screen action | Assert |
|---|---|
| Book (H3) | E8 body has integer `item_weight`, `collectable_amount`, ids; `merchant_order_id` = invoice; headers present only on the CarryBee host |
| Bulk (H4) | E9 body is a bare array ≤ 50; positions stored before the call |
| Cancel (H14) | E11 body `cancellation_reason`; shipment status unchanged after 202 |
| Return pickup (H20) | E13 path uses the parent consignment ID; body only changed fields + `merchant_order_id` |
| Exchange (H22) | E14 path; new shipment `kind: exchange` |
| Webhook | handshake answered with the exact header; unverified event → one E10 job |

## UAT script (sandbox, per release)

1. Connect sandbox credentials; test.
2. Create a store; approve (or ask CarryBee); set default.
3. Generate secret, paste header, add the sandbox webhook in CarryBee; check passes.
4. Book one order with a resolvable address; one with an unresolvable address (pick location manually).
5. Bulk book 20 orders including one with a CarryBee-invalid area id.
6. Cancel one booked order.
7. If the sandbox can deliver: return pickup on one, exchange on another.
8. Check the timeline, fees and the Needs Attention list; check logs contain no credential.
9. Switch to live on the pilot tenant only, with owner present.
