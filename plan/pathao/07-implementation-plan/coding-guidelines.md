# Coding Guidelines (Pathao delta)

> Back to [README](../README.md). All rules in [../../steadfast/07-implementation-plan/coding-guidelines.md](../../steadfast/07-implementation-plan/coding-guidelines.md) apply.

## Must

1. Only `pathaoClient.js` imports axios; only `pathaoTokenManager.js` calls issue-token.
2. Every console argument is a string produced by `courierLog.logCall` / `formatCallLine`.
3. Omit `recipient_city`, `recipient_zone`, `recipient_area` when unknown — never `null`, never `0`.
4. Send `amount_to_collect` and all ids as integers; `item_weight` as a number.
5. Treat any write that may have reached Pathao without a clear answer as `uncertain`.
6. Use `timestamp` (UTC) for event ordering.
7. Compare secrets only with `secretEquals`.
8. Key every Redis token entry by tenant **and** credential hash.

## Must not

1. Retry `create_order` or `orders/bulk` automatically after an uncertain answer.
2. Accept a base URL from a request or a seller.
3. Log or return tokens, client secret, password, webhook secrets, request bodies, or axios objects.
4. Branch on `provider === "pathao"` outside `providers/pathao/` — use capabilities.
5. Hard-code the rate table or Pathao status names outside `pathaoStatus.js`.
6. Put sandbox credentials in source, fixtures or seeds.
