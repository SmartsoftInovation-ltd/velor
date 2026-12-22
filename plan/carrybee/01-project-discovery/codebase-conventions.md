# Codebase Conventions

> Identical to Steadfast: [steadfast codebase-conventions](../../steadfast/01-project-discovery/codebase-conventions.md). Read that page.

## CarryBee-specific additions

- Provider code lives in `backend/src/service/couriers/providers/carrybee/` and follows the Steadfast file split: `carrybeeClient.js` (the only file with axios), `carrybeeMapper.js`, `carrybeeResponse.js`, `carrybeeStatus.js`, `carrybeeLocation.js`, `carrybeeWebhook.js`, `carrybeeProvider.js`. No Mongo or models in that folder.
- Log prefix `[Courier:carrybee]`, one line per call via `logCall`.
- Error codes reuse the shared set; new ones are prefixed `CARRYBEE_` (`CARRYBEE_STORE_NOT_READY`, `CARRYBEE_STORE_NOT_FOUND`, `CARRYBEE_STORE_EXISTS`, `CARRYBEE_BULK_NO_RESULT`, `CARRYBEE_LOCATION_REQUIRED`).
- Fixtures in `backend/tests/fixtures/carrybee/`, unit tests `backend/tests/unit/carrybee*.test.js`.
- Dashboard components in `dashbaord/src/components/courier/carrybee/`. The folder name `dashbaord` is the repo's spelling; keep it.
