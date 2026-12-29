# Configuration UI (RedX)

> Phase 4 · Shared: Steadfast [configuration-ui](../../steadfast/09-dashboard-api-integration/configuration-ui.md). Wireframe: [W-RX-1](../06-ui-ux/wireframes.md#w-rx-1-redx-settings-card-desktop).

| Field | Type | Seller edits | Validation | Help text |
|---|---|---|---|---|
| Enabled | switch | yes | — | "Book RedX parcels from Velor" |
| Mode | segmented | yes | live needs live token | "Sandbox parcels are tests and never reach customers" |
| Sandbox token | secret | yes | non-empty; `Bearer ` stripped | "RedX > Developer APIs > Sandbox token" |
| Live token | secret | yes | same | "RedX issues it after 'Request token'" |
| Default pickup store | select (RL2) | yes | digits | "Where RedX collects parcels" |
| Default weight (g) | integer | yes | 1–30,000 | "Used when an order has no weight" |
| Closed box by default | switch | yes | — | "Customer cannot open the parcel before paying" |
| Webhook URL | panel | generate/rotate | — | see wireframe |
| Base URLs | — | **no** (platform console) | uri | — |

Platform console (superadmin, existing `/platform/tenants/:id/settings/couriers/…` pattern): sees the `redx` section incl. base URLs, masked tokens, webhook status; can disable RedX for a tenant.
