# Documentation Sources

> [API guide](README.md)

| ID | Source | Date read | Access | Status |
|---|---|---|---|---|
| S4 | CarryBee merchant portal `https://merchant.carrybee.com`: account menu > API Integration (`/webhook/documentation`, API v2.0), `/webhook/credentials`, `/webhook/integration`, `/webhook/events`, `/businesses/{id}/stores`, `/businesses/{id}/invoices`, `/businesses/{id}/dashboard`, Business Profile | 2026-12-22 | Logged-in, read-only session run by the owner (Claude in Chrome). No API call, nothing created or edited | **Primary.** Copy: [sources/courier-api-report-carrybee-2026-12-22.md](sources/courier-api-report-carrybee-2026-12-22.md) |
| S5 | CarryBee sandbox `https://sandbox.carrybee.com` | not yet | Sandbox credentials (exist, S4) | To be used in [Sprint 1](../08-sprints/sprint-01.md) contract tests |
| S6 | CarryBee support answers | not yet | Email/ticket by the owner | Questions in [unverified-information](unverified-information.md#questions-to-send-to-carrybee) |

Not checked in S4 (report §3.4): FAQ answers (only questions read), Calculator, Operators, Payment Settings, Pickup Requests, Analytics.

No public CarryBee API document, Postman collection or SDK was used. Nothing in this plan comes from blogs or third-party wrappers.

Precedence: sandbox evidence (S5) > CarryBee written answer (S6) > portal docs (S4). When S5 contradicts S4, update the endpoint page, mark the row "sandbox-confirmed" in [api-matrix](api-matrix.md), and note it in [PROGRESS](../PROGRESS.md).
