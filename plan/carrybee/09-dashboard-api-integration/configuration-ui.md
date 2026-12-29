# Configuration UI (CarryBee)

> Phase 4 · Wireframe: [wireframes §1](../06-ui-ux/wireframes.md#1-courier-settings--carrybee-card). Shared behaviour: [Steadfast configuration-ui](../../steadfast/09-dashboard-api-integration/configuration-ui.md).

## Sections

1. **Checklist**: credentials tested, store approved, webhook check passed, test booking + cancel done. "Switch to Live" (soft gate).
2. **Connection**: environment, three secret fields, Save, Test.
3. **Stores**: list, default radio, Create, Refresh.
4. **Webhook**: URL (copy), secret (generate / rotate, shown once), integration header (paste), health line.
5. **Booking defaults**: delivery speed, product type, default weight, closed box, note, automatic order status (off).

## Behaviour

| Event | Behaviour |
|---|---|
| Environment change | Confirm dialog listing what is cleared; then the connection section is empty and the checklist resets |
| Save credentials | Saved masked; Test button enabled |
| Test OK | "Connected (sandbox) · N stores, M approved" |
| Test 401/403 | "CarryBee rejected the credentials. Check they are the {Sandbox/Live} set." No retry button for 60 s |
| No approved store | Booking actions disabled across the app with a link here |
| Generate secret | Reveal box with Copy; closes on navigation; "Paste this into CarryBee's Add Webhook form" |
| Header missing | Webhook health line: "Paste CarryBee's integration header before saving the webhook in CarryBee" |

## Who sees what

Owner and roles with `courier-merchant:edit` edit; `courier-merchant:view` sees values masked and health. Base URLs and signature mode are never shown to sellers (signature mode appears only as "verified / not verified").
