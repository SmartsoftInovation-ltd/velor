# Assumptions (CarryBee)

> Phase 6 · Each assumption has the evidence it rests on and what breaks if it is wrong. Steadfast assumptions: [Steadfast assumptions](../../steadfast/11-risk-and-decisions/assumptions.md).

| ID | Assumption | Basis | If wrong |
|---|---|---|---|
| CA1 | One CarryBee business per tenant | CQ1 default; Steadfast Q2 | Webhook routing by `store_id` across tenants; store ownership model |
| CA2 | E10 accepts our `merchant_order_id` as the "merchant tracking ID" | S4 wording | No automatic reconcile; timed-out writes go to Needs Attention (designed) |
| CA3 | `order.create-failed.position` is 0-based within the sent array | S4 `0.city_id` keys | Off-by-one; detected in CB-3 sandbox test before enabling async bulk |
| CA4 | Webhooks are POST with a JSON body | common practice; S4 shows JSON bodies | Route accepts raw bytes of any type; parser adjusted |
| CA5 | City/zone/area lists are the same for every merchant | S4 shows no merchant parameter | Cache per tenant instead of platform-wide |
| CA6 | The sandbox behaves like live for create, cancel, details and webhooks | S4 sandbox with own credentials | Some flows proven only in the live pilot (CB-4 risk) |
| CA7 | No KYC-style booking block on this account | S4 dashboard shows no block | Owner action before pilot |
| CA8 | `store_id` in events equals the store id from E7 | S4 field names | Matching falls back to consignment / invoice only |
| CA9 | A consignment ID is unique across a CarryBee business and never reused | normal courier practice | Unique index would reject; alert |
| CA10 | `timestamptz` is the time of the event at CarryBee | field name | Ordering rule uses receipt time |
| CA11 | Delivered is final at CarryBee (no approval step like Steadfast's `_approval_pending`) | no such event in S4 | Add an `awaiting_approval` row; ADR-016 rule applies |
