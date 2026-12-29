# Credential Inventory (RedX)

> Phase 3 · No secret value appears in this plan. S4 recorded the sandbox token only as `<present, masked>`. Shared inventory: Steadfast [credential-inventory](../../steadfast/03-credentials/credential-inventory.md) (including R14: the courier contact PDF with portal passwords; rotate the RedX portal password too).

| Credential | Owner | Where it lives | Who can see it | Rotation |
|---|---|---|---|---|
| RedX portal login (merchant) | Seller / owner | Password manager | Seller | On staff change; after R14 |
| RedX **sandbox** access token (JWT) | Seller | RedX portal > Developer APIs; Velor `TenantSettings.redx.sandboxToken` | Nobody after save (masked) | When the seller regenerates it in RedX |
| RedX **live** access token (JWT) | Seller | Same; `redx.liveToken`. **Not issued yet** | Nobody after save | Same; expiry unknown (RU10) |
| Velor RedX webhook token | Velor (per tenant) | `redx.webhookToken` (+ `webhookTokenPrevious` for 7 days) and inside the callback URL saved in RedX | Shown once at generation | "Rotate URL" in Courier Settings; then update RedX |
| `Tenant.webhookKey` | Velor | Tenant record (immutable) | Platform | Not rotatable; identifies the tenant only |
| Base URLs | Platform | `redx.sandboxBaseUrl`, `redx.liveBaseUrl` defaults; env overrides optional | Public | When RedX changes version |

No platform-wide RedX secret exists: every token belongs to a seller (RQ2 default).
