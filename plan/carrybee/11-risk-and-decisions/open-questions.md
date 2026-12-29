# Open Questions (CarryBee)

> Phase 6 · For the owner / product. Each has a default so work can continue. CarryBee API questions are separate: [unverified-information](../04-api-guide/unverified-information.md) (CU1-CU31).

| ID | Question | For | Needed by | Default if unanswered |
|---|---|---|---|---|
| CQ1 | Do sellers connect **their own** CarryBee business (like Steadfast Q2 = yes), or does the platform use one CarryBee business for all tenants? | Owner | CB-2 | Own business per seller; a shared business would need webhook routing by `store_id` and per-tenant stores |
| CQ2 | Which CarryBee business do the credentials seen in the portal (S4) belong to, and who owns it? | Owner | CB-1 | Treat as a test business; no live booking until confirmed |
| CQ3 | COD with paisa: round to nearest taka, round up, or refuse? | Owner / accounts | CB-1 | `Math.round`, shown in the preview (CRB-012) |
| CQ4 | What unit are `Product.weight` and `Variant.weight` in (grams, kg)? Can we make it explicit? | Product | CB-2 | Not used; order weight or tenant default |
| CQ5 | If CarryBee never documents the signature, is trigger-only webhook mode acceptable for GA? | Owner | CB-3 | Yes (safe, one extra read per event) |
| CQ6 | Offer cancel after pickup if the sandbox shows CarryBee accepts it? | Product | CB-4 | No in v1 |
| CQ7 | Default parcel weight when nothing is known: 500 g? | Product | CB-2 | 500 g, per-tenant setting |
| CQ8 | May staff see the rider's full phone number? | Owner | CB-4 | Masked except last 4 |
| CQ9 | Should CarryBee follow the same stock and order-status rules as Steadfast (auto status off, manual stock-in)? | Owner | CB-4 | Yes |
| CQ10 | Order of work: CarryBee in parallel with Steadfast Sprints 2-4, or after Steadfast GA? | Owner | Plan approval | Parallel; CB-1 starts now; CB-3 builds the shared webhook infra |
| CQ11 | Exchange where the customer gets money back (negative difference): in scope? | Product | CB-4 | Out of scope; staff record the refund on the order |
| CQ12 | Allow booking when the location could not be resolved (ids omitted)? | Product | CB-2 | Allowed with a warning and a "Location not confirmed" flag |
