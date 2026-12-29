# Configuration UI — Steadfast Settings

> Phase 4 · Wireframe in [wireframes.md §1](../06-ui-ux/wireframes.md#1-courier-settings--steadfast). API S1–S4 in [internal-api-contracts.md](internal-api-contracts.md).

## Sections

1. **Connection** — reuse `IntegrationForm` with the `steadfast` section schema: API key, Secret key (masked `•••• last4`, Replace / Remove), Enabled switch, Test connection. Base URL is shown read-only to sellers (editable only in the Platform Console).
2. **Health** — badge (Connected · Auth failed · Restricted (KYC) · Locked out until … · Steadfast suspended · Not configured · Disabled · Paused until …), last successful call, last signed webhook.
3. **Webhook** — read-only URL + Copy; "Generate token" (confirm modal; shows token once with Copy; warns that the old one stays valid 48 h and that it is also the signing key); numbered steps to paste into the Steadfast portal (Tools → Webhook: Callback URL + Auth token). Warning: "Steadfast keeps one callback URL per account. Saving ours replaces any other app's URL." Status turns Active only after a webhook whose Bearer token and `X-Signature` both verify.
4. **Booking defaults** — default note (textarea, 200), delivery type (segmented Home / Hub pick-up), earliest status that can be booked (select), auto-update order status (switch + explanation of the mapping table).
5. **Danger zone** — Disable integration (confirm: "New bookings and syncing stop; history stays").

## Behaviour

| Event | UI |
|---|---|
| Save with no changes | Button disabled (draft diff like `IntegrationForm`) |
| Enable with missing keys | Server 400 → inline error "Add API key and secret first" |
| Test ok | Green inline result "Connected · Balance ৳4,820" |
| Test 401 | Red "Steadfast rejected these keys. Re-copy them from the portal. Repeated failures can lock the key for an hour." |
| Test 403 | Amber "Steadfast has restricted this account (inactive or KYC needed). Finish KYC in the Steadfast portal." |
| Test while locked out (429) | Test button disabled with "Locked by Steadfast until hh:mm" — testing would extend the lock-out |
| No signed webhook for 24 h while shipments are active | Amber note "No webhooks from Steadfast — check the callback URL in the portal. Tracking still updates by polling." |
| Test limit | "Too many tests. Try again in N minutes." |
| User lacks edit | All inputs read-only; actions hidden |

## Who sees what

| Element | owner | `courier-merchant:edit` | `courier-merchant:view` |
|---|---|---|---|
| Masked keys | ✓ | ✓ | ✓ |
| Replace keys / generate token / test / toggle | ✓ | ✓ (if Q2 yes) | ✗ |
| Booking defaults edit | ✓ | ✓ | ✗ |
| Logs link | ✓ | ✓ | ✓ |
