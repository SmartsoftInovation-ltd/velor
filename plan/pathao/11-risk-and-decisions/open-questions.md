# Open Questions (Pathao)

> Back to [README](../README.md). Each has a safe default so work can start. Steadfast questions Q1–Q14 ([../../steadfast/11-risk-and-decisions/open-questions.md](../../steadfast/11-risk-and-decisions/open-questions.md)) already answered by the owner (Q2 yes, Q3 off, Q4 manual confirm, Q8, Q12 plain text) are **reused for Pathao** unless a row below overrides them.

## For the owner

| # | Question | Default if unanswered | Needed by |
|---|---|---|---|
| PQ1 | Can sellers connect their own Pathao account from Courier Settings (as with Steadfast Q2)? | **Yes** (fields `ownerEditable`) | Pathao Sprint 2 |
| PQ2 | Keep the seller's Pathao login password at rest (needed for the password grant), or keep only the refresh token and ask the seller to log in again when it fails? | Keep it (secret, plain text per Q12) — PTH-015 | Pathao Sprint 2 |
| PQ3 | COD must be an integer. Round half up, or always round up? | `Math.round` (half up) | Pathao Sprint 1 |
| PQ4 | What unit is `product.weight` / `variant.weight` (default 0)? Should weight be summed from products? | Not used; per-parcel default 0.5 kg, staff editable | Pathao Sprint 3 |
| PQ5 | Offer "On demand" (`delivery_type 12`) and "Document" (`item_type 1`) to sellers? | Both offered, defaults Normal (48) and Parcel (2) | Pathao Sprint 3 |
| PQ6 | Add a city/zone/area picker to the storefront checkout? | No in v1 (staff pick at booking) | After GA |
| PQ7 | Allow Pathao's queued `/orders/bulk` once proven in sandbox? | Off (`bulkMode: "single"`) | Pathao Sprint 3 |
| PQ8 | Create Pathao pickup stores from Velor, or pick existing ones only? | Pick only in v1; create in v1.1 | Pathao Sprint 2 |
| PQ9 | Who runs `zcommerce-h4ja.onrender.com`, the current Pathao callback host? | Treat as unknown: replace and rotate the Secret (owner action PO2) | Now |
| PQ10 | Which tenant does the live Pathao client id belong to? | Platform Console values stay with that tenant only | Pathao Sprint 1 |

## For Pathao support (send in Sprint 1)

From [unverified-information.md](../04-api-guide/unverified-information.md): full `order_status` / slug list (U1); lookup by `merchant_order_id` (U2); refresh-token lifetime (U3); rate limits (U5); error format (U6); `merchant_order_id` uniqueness (U7); bulk maximum and per-item results (U8); webhook retry policy, source IPs and expected status code (U10, U11); sandbox webhooks (U12); COD limits (U13); reattempt time limit (U16); meaning of `collected_amount` on paid-return and exchange (U19).
