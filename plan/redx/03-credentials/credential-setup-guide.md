# Credential Setup Guide (RedX)

> Phase 3 · For the owner and sellers. Nothing here asks anyone to share a token with a developer.

## A. Owner actions now (Sprint 00, before any live use)

| # | Action | Where | Why |
|---|---|---|---|
| O1 | Finish the RedX merchant profile (it shows 1/3 complete; Parcels and Payment Info are greyed out) | RedX portal | May block parcels or the live token (RU17) |
| O2 | Press **"Request token"** for the live token and note the date and any message RedX shows | RedX portal > Developer APIs | Live token not issued (RU18) |
| O3 | Rotate the RedX portal password if it is in the circulating contact PDF | RedX portal | Shared risk R14 |
| O4 | Send RedX support the questions in [RQ11](../11-risk-and-decisions/open-questions.md) | Email/phone | Closes RU3, RU4, RU5, RU9, RU11, RU13 |
| O5 | Do **not** save a callback URL in RedX yet; wait for the Velor URL (Sprint 04) | — | An empty box is safer than a wrong host (compare Steadfast R19) |

## B. Seller: connect RedX (after Sprint 00 ships)

1. RedX portal > Developer APIs: copy the **sandbox** token.
2. Velor dashboard > Courier > RedX: turn on, keep mode **Sandbox**, paste the token (with or without `Bearer `), Save, **Test connection**. Expect "Connected: N pickup stores".
3. Choose a default pickup store, or "Add pickup store" (address and area).
4. When RedX has issued the live token: paste it into **Live token**, Save, switch mode to **Live**, Test again.
5. Webhook (after Sprint 04): Courier > RedX > Webhook URL > **Generate**, copy the URL shown once, paste it into RedX portal > Developer APIs > Webhook > Configuration, Save. Velor shows "Last webhook: …" after the first update.

## C. Developers

Use only a sandbox token of a **test** RedX account, set through the dashboard of a local tenant. Never put a token in `.env`, a fixture, a test, a commit or a chat. Platform variables: [environment-variables.example](environment-variables.example).
