# Open Questions (RedX)

> Phase 6 · For the owner unless noted. Each has a safe default that the plan builds if no answer arrives by the "needed by" sprint. Shared questions (Steadfast Q1–Q14) are in the [Steadfast list](../../steadfast/11-risk-and-decisions/open-questions.md); answered ones (Q2 sellers' own keys, Q3 auto status off, Q4 manual stock-in, Q8 COD 2 decimals, Q12 plaintext) apply to RedX too.

| Id | Question | Default if unanswered | Needed by |
|---|---|---|---|
| RQ1 | Who completes the RedX profile (1/3 complete, Parcels and Payment Info greyed out) and presses **"Request token"** for the live token? | Owner, in Sprint 00; live go-live waits for it | Sprint 00 (start), Sprint 04 (must be done) |
| RQ2 | Do sellers connect **their own** RedX accounts (like Steadfast Q2), or does Velor book on one platform account? | Own accounts (matches the shipped Steadfast slice and the per-tenant webhook) | Sprint 00 |
| RQ3 | What is the declared **`value`** (used for RedX compensation)? | Product subtotal, excluding delivery charge | Sprint 01 |
| RQ4 | Default for **`is_closed_box`** (customer cannot open before paying)? | `false`, changeable per booking | Sprint 01 |
| RQ5 | Should Velor ever send **`paid_return_charge`**? | Never sent | Sprint 01 |
| RQ6 | Default parcel weight when the order weight is 0 | 500 g, seller-editable | Sprint 00 |
| RQ7 | In which shipment states may staff press **Cancel**? | Only `booked` (RedX `pickup-pending`) | Sprint 03 |
| RQ8 | May sellers **create RedX pickup stores** from Velor, or only choose existing ones? | Both; create needs `courier-merchant:edit` | Sprint 02 |
| RQ9 | Must every booking carry a **`delivery_area_id`**? | Yes | Sprint 01 |
| RQ10 | Are reverse/exchange parcels needed in the first release? | No | Sprint 04 review |
| RQ11 | Who asks **RedX support** RU3, RU4, RU5, RU9, RU11, RU13 (invoice uniqueness, lookup, cancel states, rate limits, webhook retries, full status list)? | Owner sends one email in Sprint 00 | Sprint 02 |
| RQ12 | What should staff see on **`agent-area-change`**? | "On hold: RedX is changing the delivery area" + Needs-attention entry | Sprint 03 |
| RQ13 | Is the RedX rollout gated by the same per-tenant `courierV2` flag (Steadfast ADR-009) or its own? | Same flag, plus `redx.enabled` | Sprint 02 |
