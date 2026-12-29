# Coding Guidelines (RedX)

> Phase 5 · All Steadfast [coding-guidelines](../../steadfast/07-implementation-plan/coding-guidelines.md) apply (Must #1–#n: no axios outside the client, no Mongo in providers, string-only log arguments, refuse don't truncate, TDD). RedX additions:

| # | Must |
|---|---|
| RX-1 | The header is built in one place (`redxClient`): `"API-ACCESS-TOKEN": "Bearer " + token`. No other file mentions the header name except `courierLog.js` |
| RX-2 | `courierLog.SECRET_KEY` gains `api[-_]?access[-_]?token`; `PHONE_KEYS` gains `customer_phone`. Unit tests prove both |
| RX-3 | Every function that calls RedX takes an `environment` through `ctx`; no function reads the settings mode itself |
| RX-4 | Writes (`create_parcel`, `update_parcel`, `create_pickup_store`) are never retried by any layer after an uncertain answer |
| RX-5 | Weight conversion happens only in `redxMapper.toCreateParcelPayload` and is driven by the `weightUnit` argument (from `COURIER_REDX_WEIGHT_UNIT`) |
| RX-6 | `redxStatus` never throws and has a require-time guard against statuses/buckets outside the contract |
| RX-7 | Webhook token compare uses `crypto.timingSafeEqual` on equal-length buffers; length mismatch returns false without comparing |
| RX-8 | No query string from `/hooks/*` is logged, stored or echoed |
| RX-9 | Fixtures use fictional names/phones (`01700000000` style) and S4 shapes only; sandbox captures are scrubbed before commit |
