# PRD — Steadfast Courier Integration (v1)

> Phase 3. Status: **Draft for sign-off**. Owner: product/tech lead. Date: 2026-12-22.
> Inputs: [discovery](../01-project-discovery/existing-system-analysis.md), [courier audit](../01-project-discovery/existing-courier-analysis.md), [API guide](../04-api-guide/README.md).
> Details: [functional](functional-requirements.md) · [non-functional](non-functional-requirements.md) · [user stories](user-stories.md) · [workflows](business-workflows.md)

## 1. Problem

Sellers on the platform ship web and POS orders with Steadfast. Today:

- Booking from the dashboard **fails after Steadfast has already accepted the parcel** (BUG-073), so the tracking code is lost and a retry books a second parcel.
- Sellers cannot connect their own Steadfast account; only a platform operator can, in the Platform Console. The seller-side "Courier Merchant" screens write to a store that booking ignores, and they display API secrets in plain text.
- There is no bulk booking (button has no handler), no status sync except an unindexed webhook that never moves the order, no tracking timeline, no returns that work, and no view of COD money coming back.

## 2. Objectives

| # | Objective | Measure |
|---|---|---|
| O1 | Book Steadfast parcels reliably from orders | 0 lost bookings; 0 duplicate parcels caused by our app |
| O2 | Let a seller connect and test their own Steadfast account | Connected without platform-operator help |
| O3 | Bulk-book a day's orders in one action | 500 orders booked in < 2 min wall time |
| O4 | Keep shipment and order status current without staff checking the portal | 95 % of shipments reflect Steadfast status within 2 h |
| O5 | See COD collected and paid out per parcel | Reconciliation view matches Steadfast payments |
| O6 | Replace the legacy courier code safely | Pathao and storefront tracking keep working |

## 3. Scope

### In scope (v1)

- Steadfast account connection per tenant (API key, secret key, webhook token), test, enable/disable, booking defaults.
- Create a shipment from an order: single and bulk (≤ 500 per action).
- Shipment list, detail, tracking timeline, consignment info, printable sticker with tracking code.
- Status sync: webhook (when configured) + polling (always).
- Optional automatic `orderStatus` updates (tenant setting, off by default).
- Failed/needs-attention shipments queue with retry.
- Cancellation guidance (no API) and local cancel record; list of Steadfast cancel requests waiting for the merchant.
- Recall of undelivered parcels (Steadfast "return request": create, view, sync), tracking of parcels coming back, and staff-confirmed stock-in.
- Balance and payouts (read-only), COD reconciliation report.
- Courier overview analytics from our own data.
- Integration logs (API calls, webhooks) with secrets redacted.
- Audit log entries for every courier action.
- Storefront tracking keeps working and shows the Steadfast tracking code.
- Retire legacy Merchant CRUD and the old booking screen.

### Out of scope (v1)

- Pathao migration onto the new module (design allows it; separate project).
- RedX, CarryBee, Paperfly, eCourier, self-courier (contact PDF lists RedX and CarryBee; no backend exists).
- Pickup requests, police-station lookup.
- Fraud score lookups.
- Automatic accounting postings from courier payouts.
- Booking `Sales` (retail/wholesale ledger) records — only `Order` documents ship.
- Courier selection by price/coverage.

## 4. Users and roles

| Role | Who | Needs |
|---|---|---|
| Store owner | Seller account owner (`owner` role) | Connect Steadfast, everything else |
| Order manager | Staff with `courier-delivery` add/edit | Book, bulk book, retry, cancel request, returns |
| Viewer | Staff with `courier-delivery` view | See shipments and tracking |
| Accounts | Staff with `courier-delivery` view (+ reports) | COD reconciliation, payouts |
| Platform operator | `PlatformUser` superadmin | Support: view/override a seller's courier settings (existing console) |
| Customer | Storefront shopper | Track parcel with tracking code |

Permission slugs: reuse `courier-delivery` (shipments) and `courier-merchant` (relabelled "Courier Settings") and `courier-return`. See [security-design.md](../05-architecture/security-design.md#rbac).

## 5. Key requirements (summary)

| Area | Requirement IDs |
|---|---|
| Courier management | FR-CM-1 … FR-CM-7 |
| Shipment creation | FR-SH-1 … FR-SH-10 |
| Tracking & sync | FR-TR-1 … FR-TR-8 |
| Cancellation & returns | FR-RT-1 … FR-RT-6 |
| Money | FR-MN-1 … FR-MN-4 |
| Monitoring & audit | FR-OP-1 … FR-OP-6 |
| Migration | FR-MG-1 … FR-MG-4 |

Full text and acceptance criteria: [functional-requirements.md](functional-requirements.md).

## 6. Constraints

- Steadfast has **no cancel API and no sandbox** (confirmed in the merchant-portal API guide, 2026-12-22). Webhooks are documented there (Bearer token + HMAC signature, 9 event types, 3 attempts), but polling stays the source of truth ([API overview](../04-api-guide/01-api-overview.md), ADR-005, ADR-017).
- A Steadfast "return request" recalls an **undelivered** parcel; Steadfast refuses it once delivered (ADR-015).
- Steadfast silently truncates over-long fields, so we validate limits ourselves.
- The live Steadfast account must have KYC approved before any real booking (R18).
- `invoice` uniqueness per Steadfast account is our idempotency key.
- Multi-tenant strict mode: every record tenant-scoped; one Steadfast account per tenant.
- No new runtime dependencies (axios, BullMQ, Joi, node-cron, react-query already present).
- Must not break Pathao, storefront tracking, reports listed in [dependency-analysis.md](../01-project-discovery/dependency-analysis.md).

## 7. Success criteria (release gate)

1. All acceptance criteria in [functional-requirements.md](functional-requirements.md) pass in UAT.
2. BUG-073 `test.failing` is flipped to a passing test.
3. Zero secrets in logs (log scan in [testing-strategy.md](../07-implementation-plan/testing-strategy.md)).
4. Tenant-isolation tests pass for every new model and route.
5. Rollback rehearsed ([migration-strategy.md](../07-implementation-plan/migration-strategy.md)).

## 8. Decisions needed before development

See [open-questions.md](../11-risk-and-decisions/open-questions.md): Q1 test account, Q2 seller-editable credentials (and one webhook URL per Steadfast account), Q3 automatic order status, Q4 return stock-in, Q8 COD rounding, Q13 who owns the webhook host now configured in Steadfast, Q14 which Steadfast account the live keys belong to.
