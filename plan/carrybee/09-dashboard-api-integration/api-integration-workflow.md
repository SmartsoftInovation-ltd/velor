# API Integration Workflow (CarryBee)

> Phase 4 · Shared rules (service organisation, fetching, invalidation, loading/error states, permissions, realtime): [Steadfast api-integration-workflow](../../steadfast/09-dashboard-api-integration/api-integration-workflow.md).

## CarryBee additions

| Topic | Rule |
|---|---|
| Service file | `dashbaord/src/services/courier/carrybee.ts`: `getStores`, `createStore`, `setDefaultStore`, `getCities`, `getZones`, `getAreas`, `suggestAreas`, `resolveAddress`, `generateWebhookSecret` |
| Invalidation | create store / set default → `["carrybee","stores"]` + `["courier-settings","carrybee"]`; environment change → all `["carrybee", …]` keys and settings |
| Polling | after CS4 or CS2 with a header change, poll CS1 every 5 s for 2 min to show "Check passed" |
| Form validation | client mirrors the CarryBee limits (weight 1-25,000, COD ≤ 100,000, name/address lengths) and the Joi rules; server is the authority |
| Errors | `courierErrorText(code)` with provider-aware text; `CARRYBEE_*` codes added |
| Bulk | progress from `batch:progress`; "waiting for CarryBee" count = items `submitted` |
| Secrets | never put in react-query cache except the one-time CS4 response, held in component state and cleared on close |
