# Base URLs and Environments

> [API guide](README.md)

| Environment | Base URL | Credentials | Source |
|---|---|---|---|
| Live | `https://developers.carrybee.com` | live set | S4 |
| Sandbox | `https://sandbox.carrybee.com` | sandbox set (same lengths) | S4 |
| Portal | `https://merchant.carrybee.com` | merchant login | S4 |

All paths start with `/api/v2/`. Docs live in the portal at account menu > API Integration (`/webhook/documentation`).

## How we use them [APP]

- The tenant setting `environment` (`sandbox` | `live`, default `sandbox`) picks the base URL. The two base URLs are platform-only fields (`liveBaseUrl`, `sandboxBaseUrl`) with the values above as defaults, so the seller cannot point the client at another host ([CRB-003](../11-risk-and-decisions/architecture-decisions.md)).
- New tenants start in **sandbox**. Moving to live is a deliberate step in the settings page, after the go-live checklist ([configuration-ui](../09-dashboard-api-integration/configuration-ui.md)).
- The webhook form has a **sandbox switch** [S4]. We assume a sandbox webhook and a live webhook are configured separately [UNVERIFIED, CU18]; our callback URL is the same for both, and the event is matched to the tenant's current environment by `store_id`.
- Every Shipment records the `environment` it was booked in. Sandbox shipments are excluded from analytics and money screens and shown with a "Sandbox" tag.
- Global kill switch `COURIER_CARRYBEE_ENABLED=false` stops all CarryBee calls ([environment-variables.example](../03-credentials/environment-variables.example)).

## Timezone

Dates are ISO 8601 with an offset; examples use `+00:00` [S4]. We parse with the offset and store UTC. Whether CarryBee ever sends `+06:00` is [UNVERIFIED] (CU22); the parser accepts both.
