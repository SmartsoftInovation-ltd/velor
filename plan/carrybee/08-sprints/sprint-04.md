# Sprint CB-4 — Cancel, reverse pickup, exchange, money, rollout

> Depends on CB-3 and the shared shipment detail UI (Steadfast Sprint 4; minimum built here if missing).

## Tasks by area

| Area | Task | Ref |
|---|---|---|
| BE | `cancel` (E11) with flag states; confirmation from E10 / `pickup-cancelled` | CRB-010, FR-CB-RT-1 |
| BE | `createReversePickup` (E13 / E12) and `createExchange` (E14) as linked shipments | CRB-011, FR-CB-RT-2..4 |
| BE | Money fields from create / `order.updated` / E10; `order.paid` → `payout.invoiceId`; COD report columns | FR-CB-MN-1..3 |
| BE | Receive-returned-items for `returned-to-merchant` and completed reverse pickups (`CourierReturn.reason` new values) | FR-CB-RT-5 |
| FE | Cancel, Return pickup, Exchange modals; shipment detail fees, rider, attempts, linked shipments; provider filter and Sandbox toggle in lists | wireframes §4-6 |
| FE | Event labels (`carrybeeMeta.ts`), provider-aware texts in `shipmentMeta.ts` | frontend-design §5 |
| QA | T16, T17; sandbox: cancel at `created` and after `picked`; reverse pickup and exchange on a delivered sandbox order (if the sandbox can deliver, CU21) | |
| Ops | Pilot: internal tenant in sandbox 7 days → one seller live with a live store and webhook → GA checklist | migration-strategy §4 |

## Acceptance

- CW4, CW6, CW7 run end to end in the sandbox (or in live with a test parcel where the sandbox cannot simulate delivery).
- Pilot success criteria from the [PRD §7](../02-requirements/courier-prd.md#7-success-criteria-release-gate) met for 2 weeks.
- Release-level [Definition of Done](../10-developer-work-procedure/definition-of-done.md#release-level).

## Risks

Sandbox cannot move an order to delivered → reverse pickup and exchange are first proven on a live test parcel (cost: one real delivery). Cancel rules (CU5) differ from our assumption → button rule updated, not the flow.
