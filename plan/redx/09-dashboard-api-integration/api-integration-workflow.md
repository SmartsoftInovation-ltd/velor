# API Integration Workflow (RedX)

> Phase 4 · Shared workflow (types from OpenAPI, react-query keys, error toasts): Steadfast [api-integration-workflow](../../steadfast/09-dashboard-api-integration/api-integration-workflow.md).

RedX specifics:

1. Every RedX query key includes the environment: `["redx", env, …]`. A mode switch invalidates `["redx"]` and `["courier-settings", "redx"]`.
2. RL4 (estimate) is debounced 500 ms and `retry: false`; failures render "Estimate unavailable".
3. H3 202 opens the resolver panel instead of an error toast.
4. Error code → message map adds `REDX_AREA_REQUIRED`, `REDX_PICKUP_STORE_REQUIRED`, `REDX_WEIGHT_UNVERIFIED`, `CANCEL_NOT_ALLOWED`.
5. RS4's URL is kept only in component state for the dialog; never in react-query cache, localStorage or the `useFormDraft` session draft.
