# Pathao Courier PRD

> Phase 3 · Back to [README](../README.md). Product scope for Steadfast (shared screens, roles, rollout): [../../steadfast/02-requirements/courier-prd.md](../../steadfast/02-requirements/courier-prd.md). This PRD adds Pathao to the same module.

## Problem

Sellers who ship with Pathao today cannot connect their own account, lose the consignment id on every booking (D3), never see a status change (D2), and expose their Pathao token in server logs (D1). Pathao is also the only courier with a sandbox, a price quote and pickup stores — none of which Velor uses.

## Goals

1. A seller connects their own Pathao account (sandbox or live) and picks a pickup store.
2. Staff book one parcel or a batch from the same Ready to Ship page as Steadfast, with a delivery-charge quote.
3. Every Pathao event (24) updates the shipment within a minute; returns are followed to the merchant's door.
4. No double booking, no secret in logs, no token reused across accounts.

## Non-goals (v1)

Cancel or edit via API (none exists) · return / reattempt requests (portal only) · Pathao payouts screen (no API) · checkout zone/area picker (PQ6) · creating pickup stores from Velor (v1.1, PQ8) · Pathao fraud ratio.

## Users

Same roles as Steadfast: store owner (settings), staff with `courier-delivery` (booking), `courier-return` (receive returns), platform operator (health, logs).

## Success measures

| Measure | Target |
|---|---|
| Bookings with a consignment id stored | 100 % of Pathao 200 answers |
| Duplicate parcels caused by Velor | 0 |
| Webhook → shipment updated | p95 < 60 s |
| Shipments stuck `unknown_booking` > 24 h | < 0.5 % |
| Secrets/tokens found by the log-scan test | 0 |

## Release

Behind the shared per-tenant `courierV2` flag (Steadfast ADR-009), Pathao enabled per tenant after the go-live checklist ([operational-rules](../04-api-guide/business-rules/operational-rules.md#before-go-live-per-seller)).
