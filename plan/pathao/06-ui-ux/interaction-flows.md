# Interaction Flows (Pathao)

> Back to [README](../README.md). Shared flows: [../../steadfast/06-ui-ux/interaction-flows.md](../../steadfast/06-ui-ux/interaction-flows.md).

| Flow | Steps | Feedback |
|---|---|---|
| Connect | Fill → Save → Test | Success toast with store name; failure inline under the field group with the [error text](../04-api-guide/request-response/errors.md#user-facing-messages) |
| Switch environment | Change select → Save | Confirm dialog: "Switching to Live drops sandbox tokens and the store choice" |
| Book | Open modal → defaults filled → pick zone → quote → Book | Button spinner; result: Booked (consignment id) / field errors / "Checking with Pathao" (amber) |
| Bulk | Select orders → Book with Pathao → confirm defaults | Progress modal (booked / failed / checking counts), live via socket |
| Resolve | Needs attention → dialog → Found it / Not in Pathao | "Found it" verifies via order info and shows a mismatch error if `merchant_order_id` differs |
| Auth failed | Banner on courier pages | "Pathao refused the login — update your Pathao details" → link to settings |
| Webhook unhealthy | Banner | "No Pathao updates for 24 h — check the webhook settings" |
