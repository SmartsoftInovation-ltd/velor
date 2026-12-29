# Assumptions (RedX)

> Phase 6 · Each assumption is checked at the listed point; if it proves false, the linked item changes.

| Id | Assumption | Checked when | If false |
|---|---|---|---|
| RA1 | Both base URLs use `https://` | First sandbox call | Platform base-URL setting changes; no code change |
| RA2 | The sandbox accepts the same request shapes as live | Sandbox gate | Second fixture set |
| RA3 | Sellers will own their RedX accounts (RQ2) | Sprint 00 | Platform account: webhook routing by tracking id, not tenant key |
| RA4 | A JWT token does not change unless the seller regenerates it | Pilot | Add a re-entry reminder |
| RA5 | RedX sends the webhook to the exact URL saved, query string included | First real webhook | Move the token into a path segment (`/hooks/redx/:webhookKey/:token`) |
| RA6 | A `429` on create means nothing was created | ASK (RU9) | Treat 429 on create as `unknown` |
| RA7 | Cancelling an already-cancelled parcel is harmless | Sandbox | Disable the button after one accepted request |
| RA8 | `paid` only follows `delivered`/`partial-delivery` | Pilot | Attention events already cover it |
| RA9 | Area ids are stable over time | Monthly area-cache diff in pilot | Re-validate stored ids before booking |
| RA10 | The shared Shipment model, worker and sync from Steadfast sprints 2–5 land as designed | Each Steadfast sprint review | RedX sprints 02–04 slip with them |
| RA11 | `Order.productWeight` is in grams (`order.model.js:69` comment) and product/variant `weight` is also grams (undocumented) | Sprint 01 (ask owner) | Mapper takes the order weight only |
