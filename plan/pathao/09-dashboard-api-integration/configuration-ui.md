# Configuration UI (Pathao)

> Back to [README](../README.md). Wireframe: [wireframes §1](../06-ui-ux/wireframes.md#1-courier-settings--pathao-card). Built Steadfast card for reference: `dashbaord/src/components/courier/SteadfastSettings.tsx`.

| Field | Control | Validation (client) | Help text |
|---|---|---|---|
| Enable Pathao | switch | — | — |
| Environment | radio Live / Sandbox | required | "Use Sandbox to try without real parcels." |
| Client ID | text | required | "Pathao → Developer's API" |
| Client secret | secret | required on first save | — |
| Login email | email | required | "The email you use to log in to Pathao." |
| Password | secret | required on first save | "If you change your Pathao password, update it here." |
| Pickup store | select (PS4) | required to enable | "New stores need about an hour of Pathao approval." |
| Webhook secret | secret | — | "Pathao → Webhook Integration → Secret" |
| Integration secret | secret | 36 characters if set | "The value Pathao asks you to send back." |
| Default weight | number 0.5–10 | range | kg |
| Default item type / speed | selects | — | — |

Platform Console (`integrationMeta.tsx:100-115`) shows the same fields plus `bulkMode`.
