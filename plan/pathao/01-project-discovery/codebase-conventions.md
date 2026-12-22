# Codebase Conventions (Pathao delta)

> Back to [README](../README.md). All conventions in [../../steadfast/01-project-discovery/codebase-conventions.md](../../steadfast/01-project-discovery/codebase-conventions.md) apply unchanged (`asynchandeler`, `customError`, `apiResponse`, Joi, tenantPlugin, migrations for indexes, `axiosSecure` + react-query, no new dependencies).

## Conventions already set by the Steadfast provider code (follow exactly)

| Convention | Where it is defined | Pathao equivalent |
|---|---|---|
| Provider folder has no Mongo, no models, no axios outside the client | `providers/CourierProvider.js:1-2`, `steadfastProvider.js:1-2` | `providers/pathao/pathaoClient.js` is the only axios user |
| One log line per call: `[Courier:<provider>] <operation> <status\|ERR> <ms>ms shipment=<id>` | `courierLog.js:8-13` | `provider: "pathao"`; operations `issue_token`, `refresh_token`, `create_order`, `bulk_order`, `order_info`, `stores`, `create_store`, `city_list`, `zone_list`, `area_list`, `price_plan` |
| Redaction by key name | `courierLog.js:4` (`authorization`, `password`, `token`, `secret` …) | Add `client_secret`, `access_token`, `refresh_token`, `x-pathao-signature`, `recipient_secondary_phone`, `contact_number`, `secondary_contact`, `otp_number` to the patterns ([security-design](../05-architecture/security-design.md)) |
| Platform Redis keys `p:courier:<provider>:…`, key pauses by hash | `courierPauseStore.js:55-68` | `p:courier:pathao:pause:<credHash>`, `p:courier:pathao:loc:<env>:…` |
| A new client per call; credentials never held between calls | `steadfastProvider.js:86-94` | Same; the **token** is fetched per call from the token manager |
| Status table validated against the contract at require time | `steadfastStatus.js:267-272` | `pathaoStatus.js` does the same |
| Errors as `customError(message, httpStatus, CODE)` with the shared codes | `CourierProvider.js:51-53`; `steadfastClient.js:19,49` | Same codes; no Pathao-specific code is needed except `COURIER_TOKEN_FAILED` (see [errors](../04-api-guide/request-response/errors.md)) |
| Fixtures under `tests/fixtures/<provider>/`, built only from documented examples | `backend/tests/fixtures/steadfast/index.js` | `tests/fixtures/pathao/` from S4 §2.2–2.3 |
