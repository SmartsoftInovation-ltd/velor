# Open Questions

> Phase 6 · Must be answered (or the default accepted) before the sprint named. Defaults let work continue.
> Updated 2026-12-22 after the portal verification (S4): Q1, Q2, Q7 revised; Q13–Q14 added.

| ID | Question | For | Needed by | Default if unanswered |
|---|---|---|---|---|
| Q1 | Will Steadfast provide a **test merchant account** for UAT? (A sandbox is **confirmed absent** in S4; the portal guide says its sample calls book a real parcel.) | Steadfast / PO | Sprint 3 | Internal test store on production API, `bookingEnabled` off except controlled tests. **Blocked until KYC is approved** (R18) |
| Q2 | Should **sellers** enter their own Steadfast keys (make fields `ownerEditable`), or keep it platform-operator only? Note (S4): Steadfast allows **one callback URL per account** and no event picker. If tenants share one platform-owned Steadfast account, webhooks cannot be routed by `webhookKey` and must be routed by consignment lookup; per-tenant accounts keep the current design | PO / platform owner | Sprint 2 | Sellers (owner + `courier-merchant:edit`) can edit keys/token/defaults; `baseUrl` stays platform-only; one Steadfast account per tenant (A1) |
| Q3 | Should courier status **automatically change `orderStatus`**? Which order statuses are bookable? | PO / sellers | Sprint 5 (mapping), Sprint 2 (bookable) | Auto **off**; bookable from `Confirmed` |
| Q4 | When a parcel comes back (cancelled / return completed), should stock be restored **automatically** or only on staff confirmation? | PO / warehouse | Sprint 5 | Staff confirmation only |
| Q5 | Do sellers rely on a standing Steadfast pickup, or do they need pickup requests in the app? | PO | Post-v1 | Standing pickup |
| Q6 | Should payouts create **accounting entries** (Account model) automatically? | Accounts | Post-v1 | View + CSV only |
| Q7 | ~~Exact **bulk** request body~~ **Answered (S4):** `{"data":[…]}` (array, max 500) on `/create_order/bulk-order/extended` (ADR-014) | Steadfast | Sprint 4 | Contract test on the first real call |
| Q8 | COD rounding: whole taka or 2 decimals? | PO / accounts | Sprint 2 | Send as-is (2 decimals), display rounded |
| Q9 | Is the tenant `webhookKey` allowed to be rotatable (today immutable)? | Platform owner | Post-v1 | Immutable; token rotation covers compromise |
| Q10 | Do we need RedX / CarryBee next (PDF lists them)? Affects priority of Pathao migration onto the provider interface | PO | After GA | Not planned |
| Q11 | What happens to existing seller `Merchant` documents' history — any reporting need? | PO | Sprint 6 | Purge secrets, keep docs 90 days, then drop collection |
| Q12 | Is MongoDB encryption-at-rest and backup encryption enabled in production? | DevOps | Sprint 1 | Treat as **no** → raise R9 priority |
| Q13 | Does the owner run **`cyclone-mern2403.onrender.com`** (Steadfast callback) and **`zcommerce-h4ja.onrender.com`** (Pathao callback)? (R19) | Owner | **Now**, before Sprint 1 | Treat as unknown: replace the callback URL with Velor's (or clear it) and rotate the token |
| Q14 | Which Steadfast account do the **live TenantSettings keys** belong to? The researched account's only key is "Never used" (R20) | Owner / platform operator | Sprint 1 | Assume a different account: list each tenant's account owner before backfill (migration 022) and any real test |
