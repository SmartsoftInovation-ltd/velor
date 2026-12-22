# PRD — RedX Courier

> Phase 3 · Shared PRD (goals, personas, out-of-scope for the courier module): Steadfast [courier-prd](../../steadfast/02-requirements/courier-prd.md).

## Problem

Sellers who ship with RedX book parcels by hand in the RedX portal and copy tracking ids back. The dashboard offers "RedX" in a dropdown that fails with 404 ([audit](../01-project-discovery/existing-courier-analysis.md)).

## Goal

A seller connects their own RedX account and books, tracks and cancels RedX parcels from Velor with the same screens as Steadfast, safely testing in the RedX sandbox first.

## In scope (v1)

| # | Feature | Notes |
|---|---|---|
| 1 | Connect RedX: sandbox + live tokens, mode, test, default pickup store, default weight | FR-RX-01…06 |
| 2 | Pickup stores: list, choose default, create | FR-RX-07…08 |
| 3 | Single booking with area picker, pickup store, weight, closed box, charge estimate | FR-RX-10…16 |
| 4 | Bulk booking as queued singles | FR-RX-20…22 |
| 5 | Status sync by polling; webhook as trigger | FR-RX-30…35 |
| 6 | Tracking timeline (EN/BN) | FR-RX-36 |
| 7 | Cancel via API | FR-RX-40…42 |
| 8 | Uncertain booking resolution | FR-RX-17 |
| 9 | Webhook URL generate / rotate | FR-RX-50…53 |
| 10 | Remove legacy RedX options | FR-RX-60 |

## Out of scope (v1)

Reverse and exchange parcels (`type`), address change via PATCH, payouts/COD reconciliation (no API), RedX for the storefront checkout charge, Pathao migration, a platform-owned RedX account.

## Success measures

- 0 duplicate RedX parcels caused by Velor (pilot, 4 weeks).
- ≥ 95 % of RedX shipments reach a final status in Velor within 1 h of RedX (poll + webhook).
- Booking a RedX parcel takes ≤ 30 s of staff time when the area is prefilled.
- No token appears in any log, API response or audit entry (automated tests).

## Go-live gates

Live token issued (O2) · profile complete (O1) · weight unit verified (RDX-005) · sandbox verification checklist passed ([testing-strategy §4](../07-implementation-plan/testing-strategy.md#4-sandbox-verification-gate)) · morgan redaction deployed · callback URL saved in RedX for pilot tenants.
