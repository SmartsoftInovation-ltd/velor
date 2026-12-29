# Bugs found by the Phase 1 test suite

Every entry has a test that reproduces it, kept in the suite and marked
`test.failing` with the bug id in its name. When a bug is fixed, its test starts
passing, Jest reports the `test.failing` as a failure, and the marker must be
removed (for matrix cases: delete the line in `tests/contract/knownFailures.js`).

Severity: **Critical** (data loss, cross-tenant access, money wrong at scale) ·
**High** (wrong money/stock figures, auth bypass inside a store) · **Medium**
(wrong status, broken feature, client-controlled data) · **Low** (cosmetic, wrong
error code on an edge case).

**74 bugs** — Critical 5, High 26, Medium 26, Low 17.

| Severity | Id      | Summary                                                                                          | Test                                     |
| -------- | ------- | ------------------------------------------------------------------------------------------------ | ---------------------------------------- |
| Critical | BUG-012 | ~~Admin password change stores the password in plain text~~ **Fixed**                            | `integration/auth.routes.test.js`        |
| Critical | BUG-018 | ~~A sales return can take back more units than were sold~~ **Fixed**                             | `integration/salesReturn.routes.test.js` |
| Critical | BUG-019 | ~~A product that is not on the sale is refunded at the client's price~~ **Fixed**                | `integration/salesReturn.routes.test.js` |
| Critical | BUG-046 | ~~Marking an order "Delivered" puts its stock back~~ **Fixed**                                   | `integration/commerce.routes.test.js`    |
| Critical | BUG-065 | ~~Prototype pollution through bracketed form-field names~~ **Fixed**                             | `unit/utils.test.js`                     |
| High     | BUG-008 | ~~Delete-user and the permission endpoints return the password hash~~ **Fixed**                  | `integration/auth.routes.test.js`        |
| High     | BUG-009 | ~~`POST /auth/add-user` lets a user manager grant any permission~~ **Fixed**                     | `integration/auth.routes.test.js`        |
| High     | BUG-010 | ~~Login by email fails when another account has no phone~~ **Fixed**                             | `integration/auth.routes.test.js`        |
| High     | BUG-011 | ~~Login accepts query operators in email/phone~~ **Fixed**                                       | `integration/auth.routes.test.js`        |
| High     | BUG-014 | ~~A sale overwrites the customer's due with the client's `balance`~~ **Fixed**                   | `integration/sales.routes.test.js`       |
| High     | BUG-020 | ~~A return against a pending/draft sale adds stock that never left~~ **Fixed**                   | `integration/salesReturn.routes.test.js` |
| High     | BUG-021 | ~~A sales-return refund never leaves the refund account~~ **Fixed**                              | `integration/salesReturn.routes.test.js` |
| High     | BUG-024 | ~~Editing a sales return always fails with 500~~ **Fixed**                                       | `integration/salesReturn.routes.test.js` |
| High     | BUG-025 | ~~Concurrent purchases / returns fail with 500 on write conflicts~~ **Fixed**                    | `integration/purchase.routes.test.js`    |
| High     | BUG-026 | ~~A purchase quantity sent as a string corrupts stock~~ **Fixed**                                | `integration/purchase.routes.test.js`    |
| High     | BUG-033 | ~~Parallel stock adjustments lose updates~~ **Fixed**                                            | `integration/stockAdjust.routes.test.js` |
| High     | BUG-035 | ~~Public product endpoints publish every product's cost price~~ **Fixed**                        | `integration/product.routes.test.js`     |
| High     | BUG-043 | ~~A checkout that sells out half-way loses stock~~ **Fixed**                                     | `integration/commerce.routes.test.js`    |
| High     | BUG-044 | ~~A coupon's usage limit is not enforced under concurrency~~ **Fixed**                           | `integration/commerce.routes.test.js`    |
| High     | BUG-045 | Staff "create order" always fails                                                                | `integration/commerce.routes.test.js`    |
| High     | BUG-047 | ~~Order status changes have no transition rules~~ **Fixed**                                      | `integration/commerce.routes.test.js`    |
| High     | BUG-048 | SSLCommerz IPN never checks the paid amount                                                      | `integration/commerce.routes.test.js`    |
| High     | BUG-052 | ~~Deleting a customer payment does not restore the due~~ **Fixed**                               | `integration/customer.routes.test.js`    |
| High     | BUG-058 | ~~A money transfer never moves money~~ **Fixed**                                                 | `integration/finance.routes.test.js`     |
| High     | BUG-067 | ~~A new sale may carry "return" lines that add stock~~ **Fixed**                                 | `integration/salesIntegrity.test.js`     |
| High     | BUG-068 | ~~Editing a sale after a return moves stock by twice the quantity~~ **Fixed**                    | `integration/salesIntegrity.test.js`     |
| High     | BUG-069 | ~~Sale edits are mass-assigned (`$set: req.body`)~~ **Fixed**                                    | `integration/salesIntegrity.test.js`     |
| High     | BUG-070 | ~~Changing the advance used on a sale is never applied, but deleting credits it back~~ **Fixed** | `integration/salesIntegrity.test.js`     |
| High     | BUG-071 | ~~A signed-in shopper sees cost prices on the catalogue~~ **Fixed**                              | `integration/salesIntegrity.test.js`     |
| High     | BUG-072 | ~~Supplier payments: not transactional, and delete keeps the due cut~~ **Fixed**                 | `integration/salesIntegrity.test.js`     |
| High     | BUG-073 | ~~Every Steadfast booking fails after Steadfast accepts it~~ **Fixed**                           | `integration/shipments.test.js`          |
| High     | BUG-076 | ~~Every Pathao booking fails after Pathao accepts it~~ **Fixed**                                 | `integration/pathaoBooking.test.js`      |
| High     | BUG-077 | ~~Legacy Pathao logs the bearer token and webhook bodies~~ **Fixed**                             | `unit/pathaoLogHotfix.test.js`           |
| High     | BUG-078 | Pathao webhooks never update an order (handler reads `order_status`, Pathao sends `event`)       | not tested yet                           |
| High     | BUG-079 | Pathao token cache is not tied to the credentials (stale account keeps being used)               | not tested yet                           |
| Medium   | BUG-001 | ~~Joi validation errors answer 500 instead of 400~~ **Fixed**                                    | `contract/routeMatrix.test.js`           |
| Medium   | BUG-002 | ~~Department/section create: `customError` arguments swapped~~ **Fixed**                         | `contract/routeMatrix.test.js`           |
| Medium   | BUG-004 | ~~Pathao city/zone/area lookups use hard-coded sandbox credentials~~ **Fixed**                   | `integration/courier.test.js`            |
| Medium   | BUG-006 | ~~Changing your password leaves existing sessions valid~~ **Fixed**                              | `integration/auth.routes.test.js`        |
| Medium   | BUG-007 | ~~User list and lookup expose reset and verification tokens~~ **Fixed**                          | `integration/auth.routes.test.js`        |
| Medium   | BUG-017 | ~~Sale-form product search cannot find a product by one word of its name~~ **Fixed**             | `integration/sales.routes.test.js`       |
| Medium   | BUG-022 | ~~Deleting a sales return can drive stock negative~~ **Fixed**                                   | `integration/salesReturn.routes.test.js` |
| Medium   | BUG-023 | ~~"One return per invoice" has no unique index behind it~~ **Fixed**                             | `integration/salesReturn.routes.test.js` |
| Medium   | BUG-027 | ~~The supplier's due grows by the client's `dueamount`~~ **Fixed**                               | `integration/purchase.routes.test.js`    |
| Medium   | BUG-030 | ~~Deleting or editing a purchase can drive stock negative~~ **Fixed**                            | `integration/purchase.routes.test.js`    |
| Medium   | BUG-031 | ~~A failed stock adjustment still leaves an adjustment record~~ **Fixed**                        | `integration/stockAdjust.routes.test.js` |
| Medium   | BUG-032 | ~~Stock adjustment quantities are not validated~~ **Fixed**                                      | `integration/stockAdjust.routes.test.js` |
| Medium   | BUG-036 | ~~Deactivated products stay in the storefront's main listing~~ **Fixed**                         | `integration/product.routes.test.js`     |
| Medium   | BUG-038 | ~~Deleting a product leaves its variants behind~~ **Fixed**                                      | `integration/product.routes.test.js`     |
| Medium   | BUG-041 | Cart quantities sent as strings are concatenated                                                 | `integration/commerce.routes.test.js`    |
| Medium   | BUG-042 | Shoppers cannot merge their cart or use the wishlist                                             | `integration/commerce.routes.test.js`    |
| Medium   | BUG-049 | Payment fail/cancel callbacks overwrite paid orders; statuses outside the enum                   | `integration/commerce.routes.test.js`    |
| Medium   | BUG-050 | Profit double-counts returned units when a product is on two lines                               | `integration/profitRules.test.js`        |
| Medium   | BUG-053 | ~~Editing a customer payment always edits that customer's first payment~~ **Fixed**              | `integration/customer.routes.test.js`    |
| Medium   | BUG-054 | ~~A sale only sees the customer's first advance payment~~ **Fixed**                              | `integration/customer.routes.test.js`    |
| Medium   | BUG-055 | ~~The customer's due limit is never enforced by the API~~ **Fixed**                              | `integration/customer.routes.test.js`    |
| Medium   | BUG-056 | ~~An account's balance can be edited directly~~ **Fixed**                                        | `integration/finance.routes.test.js`     |
| Medium   | BUG-057 | ~~Manual transactions move money before they are saved, and accept negative amounts~~ **Fixed**  | `integration/finance.routes.test.js`     |
| Medium   | BUG-061 | ~~A re-run SMS job texts recipients a second time~~ **Fixed**                                    | `worker/sms.worker.test.js`              |
| Medium   | BUG-062 | ~~Failed emails are never retried~~ **Fixed**                                                    | `worker/email.worker.test.js`            |
| Medium   | BUG-064 | ~~A deactivated permission still grants access~~ **Fixed**                                       | `middleware/permissions.test.js`         |
| Medium   | BUG-080 | ~~Hard-coded Pathao sandbox login in `PathaoAuth.js`~~ **Fixed**                                | `unit/pathaoAuth.test.js`                |
| Low      | BUG-003 | ~~Deleting an unknown merchant answers 500~~ **Fixed**                                           | `contract/routeMatrix.test.js`           |
| Low      | BUG-005 | ~~`validate()` calls `next()` twice on invalid input~~ **Fixed**                                 | `middleware/requestPipeline.test.js`     |
| Low      | BUG-013 | ~~Creating a sale with short stock answers 500~~ **Fixed**                                       | `integration/sales.routes.test.js`       |
| Low      | BUG-016 | ~~Product search for the sale form answers 500 for a bad `limit`~~ **Fixed**                     | `integration/sales.routes.test.js`       |
| Low      | BUG-028 | ~~Purchase search puts the raw query into `$regex`~~ **Fixed**                                   | `integration/purchase.routes.test.js`    |
| Low      | BUG-029 | ~~Editing a purchase without `allproduct` answers 500~~ **Fixed**                                | `integration/purchase.routes.test.js`    |
| Low      | BUG-034 | ~~Uploading a file that is not an image answers 500~~ **Fixed**                                  | `integration/product.routes.test.js`     |
| Low      | BUG-037 | ~~Unknown product, variant or product image answers 200~~ **Fixed**                              | `integration/product.routes.test.js`     |
| Low      | BUG-039 | ~~Variant create accepts sales counters from the client~~ **Fixed**                              | `integration/product.routes.test.js`     |
| Low      | BUG-040 | ~~Coupon create/update accept `usedCount` from the client~~ **Fixed**                            | `integration/commerce.routes.test.js`    |
| Low      | BUG-051 | ~~Customer search puts the raw query into `$regex`~~ **Fixed**                                   | `integration/customer.routes.test.js`    |
| Low      | BUG-059 | ~~The money-transfer date is dropped~~ **Fixed**                                                 | `integration/finance.routes.test.js`     |
| Low      | BUG-060 | ~~Audit jobs are not idempotent~~ **Fixed**                                                      | `worker/audit.worker.test.js`            |
| Low      | BUG-063 | ~~An unset NODE_ENV returns stack traces to clients~~ **Fixed**                                  | `middleware/errorHandler.test.js`        |
| Low      | BUG-066 | ~~Cache namespace version can move backwards~~ **Fixed**                                         | `unit/cacheAndCost.test.js`              |
| Low      | BUG-074 | The IPN success answer swaps message and data                                                    | `integration/commerce.routes.test.js`    |
| Low      | BUG-075 | ~~Internal errors answer in a different envelope~~ **Fixed**                                     | `contract/envelope.test.js`              |

## Details

### ~~BUG-001 — Joi validation errors answer 500 instead of 400 (Medium)~~

- **Where:** `src/validation/category.validation.js`, `brand.validation.js`,
  `product.validation.js` (create and update) call `schema.validateAsync()`
  without catching; `src/lib/GlobalErrorHandeler.js` only maps Mongoose
  `ValidationError` (it checks `error.errors`, which a Joi error does not have).
- **Steps:** as an owner, `POST /api/v1/categories` (or `/brand`,
  `/product/createproduct`, `PUT /product/updateproductinfo/:slug`) with `{}`.
- **Expected:** 400 with the Joi message ("Name is required.").
- **Actual:** 500 "Something went wrong , please try agin later !!".
- **Tests:** `tests/contract/routeMatrix.test.js` (empty body / malformed id cases, via `knownFailures.js`).
- **Fixed:** the global error handler maps a Joi `ValidationError`
  (`details`, not Mongoose's `errors`) to 400 with Joi's messages, which covers
  every validator calling `validateAsync()` without a catch. The
  `knownFailures.js` entries are removed.

### ~~BUG-002 — Department/section create: `customError` arguments swapped (Medium)~~

- **Where:** `src/controller/employee.controller.js` `createEmployeeDepartment`
  and `createEmployeeSection`: `new customError(statusCodes.BAD_REQUEST, "… is required")`.
- **Steps:** `POST /api/v1/employee/create-employee-department` with `{}`.
- **Expected:** 400 "Department name is required".
- **Actual:** 500 — the status code is the message string, `res.status()` throws.
- **Tests:** `tests/contract/routeMatrix.test.js` (empty body cases).
- **Fixed:** the arguments are in the right order; the 400 answers in the
  normal envelope, so both routes left `knownFailures.js` and
  `ENVELOPE_DEVIATIONS` (both lists are now empty).

### ~~BUG-003 — Deleting an unknown merchant answers 500 (Low)~~

- **Where:** `src/controller/marchant.controller.js` `deleteMerchantById`.
- **Steps:** `DELETE /api/v1/merchant/delete-merchant/<unknown ObjectId>`.
- **Expected:** 404. **Actual:** 500 "Failed to delete merchant".
- **Tests:** `tests/contract/routeMatrix.test.js`.
- **Fixed:** an unknown merchant answers 404 "Merchant not found"; the
  `knownFailures.js` entry is removed.

### ~~BUG-004 — Pathao city/zone/area lookups use hard-coded sandbox credentials (Medium)~~

- **Where:** `src/service/couriers/courierCityZone.js` (constructor), used by
  `GET /courier/cities`, `/courier/zone/:cityId`, `/courier/areas/:zoneId`.
- **Problem:** the base URL is Ptomathao's _sandbox_ and the client id/secret/user/
  password are literals in the source. The tenant's own Pathao settings are
  never read, so a live store gets sandbox cities/zones, and any upstream
  error (including a 4xx for an unknown city) is answered 500.
- **Expected:** the tenant's configured Pathao account (422 when not
  configured), upstream 4xx mapped to a client error.
- **Tests:** `tests/integration/courier.test.js`.
- **Fixed:** `CityZone` takes the store's Pathao config (`getCourierConfig`,
  422 `COURIER_NOT_CONFIGURED` when there is none) and its token store via
  `PathaoAuth`; the hard-coded sandbox credentials are gone. An upstream 4xx is
  passed on with its status, a failing or unreachable Pathao answers 502.

### ~~BUG-006 — Changing your password leaves existing sessions valid (Medium)~~

- **Where:** `src/controller/user.controller.js` `changePassword`.
- **Problem:** only the refresh token is cleared; `tokenVersion` is not bumped,
  so every access token issued before the change keeps working until it
  expires (the comment says "sessions opened with the old password are no
  longer valid"). `resetPassword` and the admin `updateUser` do bump it.
- **Steps:** sign in twice (tokens A and B); with A call
  `POST /auth/change-password`; call `GET /auth/getme` with A.
- **Expected:** 401. **Actual:** 200.
- **Tests:** `tests/integration/auth.routes.test.js` "ends sessions opened with the old password".
- **Fixed:** `changePassword` also bumps `tokenVersion`, so every access token
  issued before the change is refused. The dashboard already signs out after
  the change.

### ~~BUG-007 — User list and lookup expose reset and verification tokens (Medium)~~

- **Where:** `getAllUser`, `getUserbyEmailOrPhone`, `getUserAddedByAdmin` in
  `src/controller/user.controller.js` (the select excludes `password` and
  `refreshToken` but not `resetPasswordToken`, `resetPasswordExpires`,
  `emailVerificationToken`). `getUserAddedByAdmin` also caches them in Redis.
- **Expected:** no token of any kind in the response. **Actual:** the
  verification token is returned in clear; it can verify the address without
  access to the mailbox.
- **Tests:** `tests/integration/auth.routes.test.js` "never expose secrets".
- **Fixed:** the three endpoints exclude `SECRET_FIELDS_SELECT` (password,
  refresh token, reset and verification tokens and expiries, token version).
  `getUserAddedByAdmin` caches under a new key, so entries cached with the
  tokens are never served again.

### ~~BUG-008 — Delete-user and the permission endpoints return the password hash (High)~~

- **Where:** `deleteUser`, `addPermissionToUser`, `removePermissionFromUser`
  answer with the full Mongoose document (`User.findById` without a select).
- **Expected:** a projection without secrets. **Actual:** bcrypt hash,
  refresh token and reset token of the target account are in the response.
- **Tests:** `tests/integration/auth.routes.test.js` (two `[BUG-008]` cases).
- **Fixed:** the three endpoints answer with the user stripped of the
  password hash, refresh token, reset and email-verification state and token
  version (`withoutSecrets` in `user.controller.js`).

### ~~BUG-009 — `POST /auth/add-user` lets a user manager grant any permission (High)~~

- **Where:** `addUser` spreads the Joi result into `User.create`; the schema
  uses `allowUnknown: true`, so `permissions`, `isEmailVerified`,
  `tokenVersion`, `mustChangePassword`… pass straight through. Only `role` goes
  through `rbac.assertCanAssignRole`.
- **Steps:** as a staff member holding only `create-user` add/view, POST
  `/auth/add-user` with `permissions: [{ permission: <create-role id>, actions: [...] }]`.
- **Expected:** refused (403) or the field ignored. **Actual:** the new account
  holds `create-role` — privilege escalation inside the store, bypassing the
  grant rules `rbac.assertCanGrantPermissions` enforces everywhere else.
- **Tests:** `tests/integration/auth.routes.test.js` "cannot grant direct permissions".
- **Fixed:** `addUser` creates the account from the form's own fields only
  (`name`, `email`, `password`, `phone`, `discountLimit`, `isActive`); any other
  key in the body is ignored. Roles still go through `assertCanAssignRole`.

### ~~BUG-010 — Login by email fails when another account has no phone (High)~~

- **Where:** `login` (and `getUserbyEmailOrPhone`, `isSuperAdmin`,
  `registerUser`'s duplicate check): `User.findOne({ $or: [{ email }, { phone }] })`
  with one identifier `undefined`. The driver sends it as `null`, which matches
  every document missing that field.
- **Steps:** a store with an account that has no phone, created before
  another staff member; that staff member signs in by email.
- **Expected:** 200 for the account the email names. **Actual:** the phoneless
  account is picked, its password does not match, 400 "Invalid credentials".
- **Reverse effect:** an email that matches no account still matches the
  first phoneless account (often the provisioned owner) — sign-in then only
  needs that account's password, not its identifier.
- **Tests:** `tests/integration/auth.routes.test.js` "[BUG-010]".
- **Fixed:** sign-in and the lookups query exactly one field — the email if
  one is given, otherwise the phone (`signInIdentifier` in
  `src/utils/signInIdentifier.util.js`). The register duplicate check leaves
  out a missing phone.

### ~~BUG-011 — Login accepts query operators in email/phone (High)~~

- **Where:** `login` passes `req.body.email` / `req.body.phone` into the query
  without type checks; `loginLimiter`'s key falls back to "no-identifier" for
  an object.
- **Steps:** `POST /auth/login { workspace, phone: { "$ne": null }, password }`.
- **Expected:** 400. **Actual:** signs in as the first account with a phone
  whose password matches — the attacker never names the account. With
  `email: { "$gt": "" }` the handler crashes (500).
- **Tests:** `tests/integration/auth.routes.test.js` "[BUG-011]".
- **Fixed:** `signInIdentifier` refuses a non-string email or phone with 400
  before any query, and login refuses a missing identifier or a non-string
  password. Staff login, storefront login, `getUserbyEmailOrPhone` and
  `isSuperAdmin` all use it.

### ~~BUG-012 — Admin password change stores the password in plain text (Critical)~~

- **Where:** `updateUser` builds `{ name, email, phone, password, $inc: { tokenVersion: 1 } }`
  and calls `findByIdAndUpdate`; the hashing hook in `user.model.js`
  (`pre("findOneAndUpdate")`) does not hash a password in that update shape.
- **Steps:** `PUT /auth/user-update/:id` with `password`.
- **Expected:** bcrypt hash stored, user signs in with the new password.
- **Actual:** the password is stored verbatim; the user can no longer sign in
  (bcrypt compare fails), and anyone with database or backup access reads it.
- **Tests:** `tests/integration/auth.routes.test.js` "[BUG-012]".
- **Fixed:** the timestamps option adds `$set: { updatedAt }` to the update, so
  the hook only looked inside `$set` and skipped the top-level `password`. The
  hook now hashes a password in either place.

### ~~BUG-013 — Creating a sale with short stock answers 500 (Low)~~

- **Where:** `src/controller/sales.controller.js` `createSales` throws
  `customError("Stock not enough for some items", statusCodes.SERVER_ERROR)`;
  `updateSales` answers the same condition with 400.
- **Steps:** `POST /sales/create-sales` (invoiceStatus complete) for more units than in stock.
- **Expected:** 400 (or 409). **Actual:** 500; the transaction is correctly rolled back.
- **Tests:** `tests/integration/sales.routes.test.js` "[BUG-013]".
- **Fixed:** short stock on create answers 400, as on update.

### ~~BUG-014 — A sale overwrites the customer's due with the client's `balance` (High)~~

- **Where:** `createSales` / `updateSales`:
  `customerModel.findByIdAndUpdate(customerId, { openingDues: req.body.balance || 0 })`.
- **Problem:** the customer's running due (which "is never edited by hand",
  per `customer.model.js`) is set to whatever the client sends. A request with
  `balance: 0` wipes the customer's whole due; a missing `balance` does the same.
  The rule file says money fields written by the client are never trusted.
- **Steps:** customer due 500; listed sale payable 1000, paid 200, `balance: 0`.
- **Expected:** due 1300 (500 + 800). **Actual:** 0.
- **Delete path:** `deleteSales` sets the due back to the sale's `previousDue`
  snapshot, wiping every payment received since (due 500, sale +800, payment
  −300 = 1000; delete the sale → 500 instead of 200).
- **Tests:** `tests/integration/sales.routes.test.js` and
  `tests/integration/salesIntegrity.test.js` "[BUG-014]".
- **Fixed:** create, edit and delete move the customer's due by the sale's
  own due (`saleDue` = payable − net paid, as the form's "present due") instead
  of setting it: create adds it, edit adds the difference (or moves it between
  customers when the customer changes), delete takes only this sale's due off,
  so payments recorded in between survive. Floored at 0. The request's
  `balance` and the `previousDue` snapshot no longer touch the customer.

### ~~BUG-016 — Product search for the sale form answers 500 for a bad `limit` (Low)~~

- **Where:** `searchProductsAndVariants`: `Math.min(Number(req.query.limit || 20), 50)`
  is `NaN`, 0 or negative and goes straight into `$limit`.
- **Steps:** `GET /sales/get-sales-products?q=abc&limit=abc` (or `0`, `-5`).
- **Expected:** clamped (or 400). **Actual:** 500.
- **Tests:** `tests/integration/sales.routes.test.js` "[BUG-016]".
- **Fixed:** `limit` is clamped to 1–50; a non-number, 0 or negative value
  falls back to 20.

### ~~BUG-017 — Sale-form product search cannot find a product by one word of its name (Medium)~~

- **Where:** `searchProductsAndVariants`: `isLikelyCode = /^[0-9A-Za-z\-_.]{4,}$/`
  treats every single word of four or more letters as a barcode and matches it
  only exactly against sku / barCode / qrCode / slug.
- **Steps:** product "Cotton Shirt Large"; search `q=Shirt`.
- **Expected:** the product. **Actual:** no results (two words, "cotton shirt", work).
- **Tests:** `tests/integration/sales.routes.test.js` "[BUG-017]".
- **Fixed:** a single code-like word is matched exactly against
  sku/barCode/qrCode/slug **and** by substring against the product or variant
  name. An exact code still scores 100 and sorts first.

### ~~BUG-018 — A sales return can take back more units than were sold (Critical)~~

- **Where:** `src/controller/salesReturn.controller.js` `createSalesReturn` /
  `computeReturnAmounts`: the requested `quantity` is never compared with the
  line's sold quantity.
- **Steps:** sale of 2 units; `POST /sales-return/createsalesreturn` with `quantity: 50`.
- **Expected:** 400. **Actual:** 201 — stock +50, refund 50 × the unit price
  posted as a cash payment, the listed customer's due reduced by the same.
- **Tests:** `tests/integration/salesReturn.routes.test.js` "[BUG-018]".
- **Fixed:** `computeReturnAmounts` adds up the units asked back per product
  or variant (over every request row) and refuses with 400 when that exceeds
  the units the invoice sold of it. One return per invoice, so the sold
  quantity is the cap on create and on edit.

### ~~BUG-019 — A product that is not on the sale is refunded at the client's price (Critical)~~

- **Where:** `computeReturnAmounts`: when no sale line matches the item it falls
  back to `Number(item.unitPrice)` from the request.
- **Steps:** return a product the invoice never contained with `unitPrice: 75000`.
- **Expected:** 400. **Actual:** 201, refund 75000, stock of that product +1.
- **Tests:** `tests/integration/salesReturn.routes.test.js` "[BUG-019]".
- **Fixed:** `computeReturnAmounts` refuses (400) an item that matches no
  line of the sale; the request's `unitPrice` is never used.

### ~~BUG-020 — A return against a pending/draft sale adds stock that never left (High)~~

- **Where:** `createSalesReturn` restocks regardless of the sale's
  `invoiceStatus`; pending and draft sales never deducted stock.
- **Expected:** 400 for a sale that is not complete. **Actual:** 201, stock inflated.
- **Tests:** `tests/integration/salesReturn.routes.test.js` "[BUG-020]".
- **Fixed:** create and edit refuse (400) a return against a sale whose
  `invoiceStatus` is not `complete`.

### ~~BUG-021 — A sales-return refund never leaves the refund account (High)~~

- **Where:** `recordReturnTransaction` creates the "cash payment" transaction
  but nothing `$inc`s `Account.balance`, unlike sales, purchases, purchase
  returns, customer and supplier payments and manual transactions, which all do.
- **Expected:** refund account balance − refund. **Actual:** unchanged; the
  account's stored balance and the sum of its transactions drift apart. The
  same holds for `updateSalesReturn` and `deleteSalesReturn`, and for the
  refund rows `deleteSales` cascades away.
- **Tests:** `tests/integration/salesReturn.routes.test.js` "[BUG-021]".
- **Fixed:** the refund now comes out of the refund account's balance
  (`takeRefundFromAccount` in `src/utils/refundLedger.util.js`) and is stamped
  `balanceApplied` on the transaction. Edit gives the old refund back and takes
  the new one; deleting the return or its sale puts the refund back. Refund rows
  saved before the fix carry no stamp, so removing them leaves the balance alone.

### ~~BUG-022 — Deleting a sales return can drive stock negative (Medium)~~

- **Where:** `deleteSalesReturn` (and the revert step of `updateSalesReturn`)
  take the restock back with a bare `$inc: { stock: -qty }`; `min: 0` in the
  schema does not apply to updates.
- **Steps:** return 1 unit, sell the stock down to 0, delete the return.
- **Expected:** refused, or stock floored. **Actual:** stock −1.
- **Tests:** `tests/integration/salesReturn.routes.test.js` "[BUG-022]".
- **Fixed:** taking a return's units back is a guarded `$inc` (`$gte` the
  quantity); when they have been sold again since, delete and edit answer 400.
  Edit adds the new units before taking the old ones back, so an edit that
  keeps them passes even at stock 0.

### ~~BUG-023 — "One return per invoice" has no unique index behind it (Medium)~~

- **Where:** `salesReturn.model.js` pre-save hook does `findOne({ invoiceNumber })`
  outside the session; no unique index on `{ tenantId, invoiceNumber }`.
- **Problem:** parallel requests can each pass the check, creating two returns
  (two refunds, double restock) for one invoice. The race is timing-dependent;
  the test asserts the missing index deterministically.
- **Tests:** `tests/integration/salesReturn.routes.test.js` "[BUG-023]".
- **Fixed:** unique index `{ tenantId, invoiceNumber }` on SalesReturn
  (migration `012-sales-return-unique-invoice` builds it where autoIndex is
  off and lists any existing duplicates instead of failing). The pre-save check
  reads inside the transaction, and a duplicate-key error answers 400 "A sales
  return already exists for this invoice".

### ~~BUG-024 — Editing a sales return always fails with 500 (High)~~

- **Where:** `updateSalesReturn` loads the sale twice (`oldSale`, `newSale`) —
  the same document when the invoice does not change, which is the normal
  case — and saves both; the second save throws a Mongoose `VersionError`.
- **Steps:** `PUT /sales-return/update-salesreturn/:id` with any valid body.
- **Expected:** 200. **Actual:** 500, transaction rolled back.
- **Tests:** `tests/integration/salesReturn.routes.test.js` "[BUG-024]".
- **Fixed:** when the invoice does not change, old and new sale are the same
  document and it is saved once.

### ~~BUG-025 — Concurrent purchases / returns fail with 500 on write conflicts (High)~~

- **Where:** every controller that opens its transaction by hand with
  `session.startTransaction()` and no retry of `TransientTransactionError`:
  `salesReturn`, `purchase`, `purchaseReturn`, `customer`, `employee`,
  `sizeChart` controllers. (`sales.controller.js` uses `session.withTransaction()`,
  which retries, and its concurrency tests pass.)
- **Steps:** 8 purchases of the same product at the same moment; or several
  returns of one invoice.
- **Expected:** all purchases saved (conflicts retried); duplicate returns
  refused with 4xx. **Actual:** 7 of 8 purchases answer 500 (WriteConflict);
  returns answer 500 at random.
- **Tests:** `tests/integration/purchase.routes.test.js` and
  `tests/integration/salesReturn.routes.test.js` "[BUG-025]".
- **Fixed:** sales-return create/edit/delete run in `inTransaction`
  (`session.withTransaction`, which retries). Purchase, purchase-return and
  size-chart handlers are wrapped in `retryTransientErrors`, which reruns the
  handler on a `TransientTransactionError` (both in `src/utils/transaction.util.js`).
  Customer and employee already used `withTransaction`.

### ~~BUG-026 — A purchase quantity sent as a string corrupts stock (High)~~

- **Where:** `createPurchase` / `updatePurchase`: `productInfo.stock = (productInfo.stock || 0) + quantity`
  with `quantity` straight from the body. No schema validation on this route.
- **Steps:** stock 10; purchase with `quantity: "5"`.
- **Expected:** 15. **Actual:** `10 + "5"` = `"105"`, saved as 105.
- **Tests:** `tests/integration/purchase.routes.test.js` "[BUG-026]".
- **Fixed:** `purchaseLineNumbers` turns quantity and prices into numbers on
  create and edit; a non-number, negative or (for quantity) fractional value is
  refused with 400.

### ~~BUG-027 — The supplier's due grows by the client's `dueamount` (Medium)~~

- **Where:** `createPurchase` / `updatePurchase` add `req.body.dueamount` to
  `supplier.openingDues`; it is never checked against `payable − paid` (the
  server-side computation is commented out).
- **Steps:** purchase payable 2250, paid 2250, `dueamount: 9999`.
- **Expected:** supplier due unchanged. **Actual:** +9999.
- **Tests:** `tests/integration/purchase.routes.test.js` "[BUG-027]".
- **Fixed:** `purchaseTotals` works out `payable` (lines + commission +
  shipping, as the form does) and `dueamount` (payable − paid) on the server for
  create and edit; the request's `payable` and `dueamount` are ignored. Paid is
  checked against the server's payable.

### ~~BUG-028 — Purchase search puts the raw query into `$regex` (Low)~~

- **Where:** `searchPurchase`: `{ $regex: invoiceNumber.trim() }` without escaping.
- **Steps:** `GET /purchase/search-purchase?invoiceNumber=(` → 500;
  `?invoiceNumber=.*` matches every purchase.
- **Expected:** literal match. (Sales search escapes the same input.)
- **Tests:** `tests/integration/purchase.routes.test.js` "[BUG-028]".
- **Fixed:** the invoice number is regex-escaped before it reaches `$regex`.

### ~~BUG-029 — Editing a purchase without `allproduct` answers 500 (Low)~~

- **Where:** `updatePurchase` iterates `allproduct` unconditionally after
  reverting the old stock (the transaction is rolled back).
- **Expected:** 400. **Actual:** 500 (TypeError).
- **Tests:** `tests/integration/purchase.routes.test.js` "[BUG-029]".
- **Fixed:** an edit without `allproduct` (or with an empty list) answers 400
  before anything is touched.

### ~~BUG-030 — Deleting or editing a purchase can drive stock negative (Medium)~~

- **Where:** `deletePurchase` / `updatePurchase` revert stock with a bare
  `$inc: { stock: -quantity }` — no `$gte` guard, unlike sales and purchase returns.
- **Steps:** buy 5 (stock 15), sell down to 1, delete the purchase.
- **Expected:** refused (or floored). **Actual:** stock −4.
- **Tests:** `tests/integration/purchase.routes.test.js` "[BUG-030]".
- **Fixed:** `takeBackPurchasedStock` uses a guarded `$inc`; when the bought
  units have been sold, delete and edit answer 400. Edit adds the new lines
  before taking the old ones back.

### ~~BUG-031 — A failed stock adjustment still leaves an adjustment record (Medium)~~

- **Where:** `src/controller/stockAdjust.controller.js` `createStockAdjust`
  creates the `StockAdjust` row first, then loads and saves the product, with
  no transaction.
- **Steps:** adjust an unknown product (404), or decrease below zero (the
  product save fails `min: 0`, 400).
- **Expected:** nothing recorded. **Actual:** the adjustment row exists and is
  listed in the stock-adjustment history and reports, though stock never moved.
- **Tests:** `tests/integration/stockAdjust.routes.test.js` "[BUG-031]".
- **Fixed:** create, edit and delete each run in one transaction, with the
  stock moved before the record is written. An unknown product answers 404 and
  a decrease below 0 answers 400, leaving nothing behind.

### ~~BUG-032 — Stock adjustment quantities are not validated (Medium)~~

- **Where:** `createStockAdjust`: `product.stock += increaseQuantity - decreaseQuantity`.
- **Problem:** sending only `increaseQuantity` makes the delta `NaN` (the save
  fails and leaves an orphan row, see BUG-031); a negative `increaseQuantity`
  silently decreases stock and the "plus" total.
- **Tests:** `tests/integration/stockAdjust.routes.test.js` "[BUG-032]".
- **Fixed:** `adjustQuantity` accepts whole numbers of 0 or more (missing
  counts as 0) on create and edit; anything else is 400.

### ~~BUG-033 — Parallel stock adjustments lose updates (High)~~

- **Where:** create, update and delete all do `findById` → `stock += …` →
  `save()`; nothing is atomic, so concurrent adjustments overwrite each other.
- **Steps:** 20 parallel `+1` adjustments on a product with stock 10.
- **Expected:** 30. **Actual:** less (each request saved the stock it read).
- **Tests:** `tests/integration/stockAdjust.routes.test.js` "[BUG-033]".
- **Fixed:** create, edit and delete move stock and the adjustment counters in
  one atomic pipeline update (`applyAdjustment`); the counters still floor at 0.

### ~~BUG-034 — Uploading a file that is not an image answers 500 (Low)~~

- **Where:** `src/middleware/multer.middleware.js` — `fileFilter` raises an
  error with `statusCode = 400`, but `singleFileUpload`,
  `multipleFileUploadWithFields` and `anyFileUpload` rewrap any non-Multer
  error as `customError(err, 500)`.
- **Steps:** `POST /product/createproduct` with `thumbnail` = a `.gif`.
- **Expected:** 400 "Only image files … are allowed". **Actual:** 500.
- **Tests:** `tests/integration/product.routes.test.js` "[BUG-034]".
- **Fixed:** one `uploadError` converter for every upload wrapper: Multer's
  own errors and the file-type rejection answer 400, anything else 500.
  `multipleFileUpload` goes through the error handler too, instead of its own
  JSON shape.

### ~~BUG-035 — Public product endpoints publish every product's cost price (High)~~

- **Where:** `product.controller.js` `getNewArrivalProducts`,
  `getProductsByPriceRange`, `getRelatedProducts`, `getDiscountProducts`,
  `getBestSellingProducts`, `getNameWiseSearch`. Only `getAllProducts` and
  `getProductBySlug` pass their result through `forAudience()`
  (`src/utils/publicProduct.js`), whose own comment explains why
  `purchasePrice` must never reach an anonymous visitor.
- **Steps:** without a token, `GET /product/newarrival` (or the others).
- **Expected:** no `purchasePrice`. **Actual:** the shop's cost of every
  product (and of every variant, populated) is in the response.
- **Tests:** `tests/integration/product.routes.test.js` "[BUG-035]" (5 cases).
- **Fixed:** the six endpoints pass their result through `forAudience()` and
  take `optionalAuth`, so signed-in staff (the dashboard's product search)
  still get the cost. `stripOne` now also cleans a variant row's nested
  `product` and the price-range `variantdocs`, and the margin fields are
  private too, since a margin and the retail price give the cost away.

### ~~BUG-036 — Deactivated products stay in the storefront's main listing (Medium)~~

- **Where:** `getAllProducts` (`GET /product/getproduct`, public) has no
  `isActive` filter; new-arrival and related-products do filter it.
- **Expected:** a deactivated product is not listed to shoppers. **Actual:** listed.
- **Tests:** `tests/integration/product.routes.test.js` "[BUG-036]".
- **Fixed:** `getAllProducts` lists only active products to visitors and
  shoppers (`listedFor`); staff still get every product, since the dashboard
  re-activates from that list. The cache stays shared.

### ~~BUG-037 — Unknown product, variant or product image answers 200 (Low)~~

- **Where:** `getProductBySlug`, `deleteProductBySlug`, `addProductImage`,
  `deleteProductImage`, `getSingleVariant`, `deactivateVariant`, `deleteVariant`
  answer `200 { product: null }` / `"… not found"` instead of 404 (the
  dashboard cannot tell a miss from a hit by status).
- **Tests:** `tests/integration/product.routes.test.js` "[BUG-037]".
- **Fixed:** those product and variant endpoints and `getCategoryBySlug`
  answer 404. Category activate/deactivate answers 404 for an unknown slug and
  still 200 when it is simply already in that state.

### ~~BUG-038 — Deleting a product leaves its variants behind (Medium)~~

- **Where:** `deleteProductBySlug` deletes the product only. Its variants keep
  pointing at a missing product and still come up in the sale-form search,
  stock lists and variant reports.
- **Tests:** `tests/integration/product.routes.test.js` "[BUG-038]".
- **Fixed:** deleting a product deletes its variants (by `product` and by the
  product's `variant` list) and queues their images for deletion too.

### ~~BUG-039 — Variant create accepts sales counters from the client (Low)~~

- **Where:** `validateVariant` uses `allowUnknown: true` and `createVariant`
  spreads the result into the document, so `posSold`, `totalSales`,
  `salesReturnStock`, `purchaseQuantityStock`… can be set on create (product
  create strips unknown fields correctly).
- **Tests:** `tests/integration/product.routes.test.js` "[BUG-039]".
- **Fixed:** `createVariant` drops the server's counters (`posSold`,
  `webSold`, `totalSales`, `purchaseReturnStock`, `salesReturnStock`,
  `purchaseQuantityStock`, `stockAdjustmentPlus/Minus`) from the validated data.

### ~~BUG-040 — Coupon create/update accept `usedCount` from the client (Low)~~

- **Where:** `src/validation/coupon.validation.js` (`allowUnknown: true`) and
  `createCoupon` / `updateCoupon` pass the whole result to the model.
- **Problem:** `usedCount` (and any other field) is writable — a used-up coupon
  can be reset to 0 uses by an edit. Also, on a validation error
  `validateCoupon` calls `next(err)` and returns `undefined`, so the controller
  keeps running on `undefined` and the error handler is invoked twice.
- **Tests:** `tests/integration/commerce.routes.test.js` "[BUG-040]".
- **Fixed:** the coupon schema strips unknown keys, so only its own fields
  (never `usedCount`) reach the model. `validateCoupon` throws a 400 instead of
  calling `next()` and returning `undefined`.

### BUG-041 — Cart quantities sent as strings are concatenated (Medium)

- **Where:** `src/controller/cart.controller.js` `addToCartController`:
  `cart.items[i].quantity + quantity` with `quantity` from the body.
- **Steps:** add 1, then add `quantity: "2"`.
- **Expected:** 3. **Actual:** `1 + "2"` = `"12"`: refused as "Insufficient
  stock" when stock < 12, otherwise stored as 12 units.
- **Tests:** `tests/integration/commerce.routes.test.js` "[BUG-041]".

### BUG-042 — Shoppers cannot merge their cart or use the wishlist (Medium)

- **Where:** `POST /cart/merge` and every `/wishList/*` route use `authGuard`,
  which only accepts `aud: "staff"` tokens. A storefront session (`aud: "shopper"`)
  is answered 401, so a guest's cart is lost on sign-in and the wishlist is
  unusable from the storefront.
- **Tests:** `tests/integration/commerce.routes.test.js` "[BUG-042]" (2 cases).

### ~~BUG-043 — A checkout that sells out half-way loses stock (High)~~

- **Where:** `src/controller/shopOrder.controller.js` `createOrder`: lines are
  decremented one at a time; when one fails, the order is deleted but the
  lines already decremented are not given back (no transaction, no rollback).
- **Steps:** stock 5, a cart with two lines of 3 units of the same product.
- **Expected:** 409 and stock 5. **Actual:** 409 and stock 2 — 3 units vanish.
- **Tests:** `tests/integration/commerce.routes.test.js` "[BUG-043]".
- **Fixed:** storefront and POS checkout keep a list of the lines already
  taken; on any failure they are put back, the order is deleted and the coupon
  use is released.

### ~~BUG-044 — A coupon's usage limit is not enforced under concurrency (High)~~

- **Where:** storefront `createOrder` (`applyCoupon`), staff `createOrder` and
  POS orders: `usedCount >= usageLimit` is read, the order is written, then
  `$inc: { usedCount: 1 }` runs unconditionally.
- **Steps:** a coupon limited to 1 use; 10 checkouts with it at the same moment.
- **Expected:** at most 1 order carries it. **Actual:** several (4 in the run
  recorded), `usedCount` ends above `usageLimit`.
- **Tests:** `tests/integration/commerce.routes.test.js` "[BUG-044]".
- **Fixed:** `claimCouponUse` (`src/utils/coupon.util.js`) counts the use
  with the usage limit re-checked in the same atomic update, before the order is
  written; storefront, POS and staff orders use it. A failed order releases it.

### BUG-045 — Staff "create order" always fails (High)

- **Where:** `src/controller/order.controller.js` `createOrder` sums
  `item.totalPrice`, a field cart items do not have (the cart stores
  `itemTotal`), so `totalAmount`/`finalAmount` are `NaN` and the order fails
  validation; the catch rewraps it as 500.
- **Steps:** add an item to the staff cart; `POST /order/createorder`.
- **Expected:** 201. **Actual:** 500 "Cast to Number failed for value NaN".
- **Tests:** `tests/integration/commerce.routes.test.js` "[BUG-045]".

### ~~BUG-046 — Marking an order "Delivered" puts its stock back (Critical)~~

- **Where:** `updateOrder`: `if (orderStatus === "Cancelled" || orderStatus === "Delivered")`
  runs the stock rollback for both.
- **Steps:** order of 2 units; `PUT /order/order-update/:id { orderStatus: "Delivered" }`.
- **Expected:** stock unchanged (the goods left). **Actual:** stock +2 for every
  delivered order — inventory is overstated by everything ever delivered.
- **Tests:** `tests/integration/commerce.routes.test.js` "[BUG-046]".
- **Fixed:** only "Cancelled" puts the stock back; "Delivered" leaves it as is.

### ~~BUG-047 — Order status changes have no transition rules (High)~~

- **Where:** `updateOrder` / `deleteOrder`.
- **Problem:** any status can follow any other, and side effects repeat:
  sending "Cancelled" twice restocks twice; deleting a cancelled order
  restocks a third time; "Cancelled" → "Pending" never takes the stock again.
- **Tests:** `tests/integration/commerce.routes.test.js` "[BUG-047]" (2 cases).
- **Fixed:** only the move into or out of "Cancelled" touches stock and
  `totalSales` (`restoreStock` / `retakeStock` in `onlinePayment.service.js`,
  variant xor product as checkout took it); bringing an order back refuses
  with 409 if the stock is gone; deleting a cancelled order gives nothing back.

### BUG-048 — SSLCommerz IPN never checks the paid amount (High)

- **Where:** `src/controller/payment.controller.js` `ipnPayment` marks the
  order paid whenever the gateway says VALID, without comparing
  `validationResponse.amount` (and currency) with the order's `finalAmount`.
- **Problem:** a genuine payment of a small amount, validated by the gateway,
  confirms an order of any size if its `tran_id` is used.
- **Tests:** `tests/integration/commerce.routes.test.js` "[BUG-048]" (gateway mocked with nock).

### BUG-049 — Payment fail/cancel callbacks overwrite paid orders; statuses outside the enum (Medium)

- **Where:** `failPayment`, `cancelPayment`, `ipnPayment`.
- **Problem:** fail/cancel are not verified with the gateway and update any
  order by `tran_id`, including one already paid; all three write
  `orderStatus` values that are not in the schema enum ("failed", "cancelled",
  "confirmed" — the enum uses "Cancelled", "Confirmed"), via
  `findOneAndUpdate` without validators, so status counts and filters miss them.
- **Tests:** `tests/integration/commerce.routes.test.js` "[BUG-049]" (2 cases).

### BUG-050 — Profit double-counts returned units when a product is on two lines (Medium)

- **Where:** `src/utils/saleProfit.util.js` `soldLineStages`: `returnedQty` is
  the sum of every return item matching the line's product/variant, computed
  per line. When the same product appears on two lines of one invoice, one
  returned unit is subtracted from both lines.
- **Rule:** `.claude/rules/profit-calculation.md` — "Only the units still with
  the customer carry cost: quantity − returned quantity".
- **Steps:** one invoice, two lines of 2 units of the same product (cost 100),
  one unit returned.
- **Expected:** buy price 300. **Actual:** 200 — profit overstated by one
  unit's cost (and the Product Profit report drops two units instead of one).
- **Tests:** `tests/integration/profitRules.test.js` "[BUG-050]". The rest of
  the formula matches an independent oracle over 60 random invoices.

### ~~BUG-051 — Customer search puts the raw query into `$regex` (Low)~~

- **Where:** `customer.controller.js` `getAllCustomers` (`q`).
- **Steps:** `GET /customer/get-customers?q=(` → 500; `?q=.*` lists everyone.
- **Tests:** `tests/integration/customer.routes.test.js` "[BUG-051]".
- **Fixed:** the search term is regex-escaped.

### ~~BUG-052 — Deleting a customer payment does not restore the due (High)~~

- **Where:** `deleteCustomerPaymentRecived` deletes the payment and reverses the
  account, but never adds the amount back to `customer.openingDues` (no
  transaction either).
- **Steps:** due 1000, receive 400 (due 600), delete that payment.
- **Expected:** due 1000. **Actual:** due 600 — the money left the account but
  the customer is still credited with having paid it.
- **Tests:** `tests/integration/customer.routes.test.js` "[BUG-052]".
- **Fixed:** delete runs in one transaction that removes the payment, adds
  paid + less + cashBack back to `openingDues` and reverses the account.

### ~~BUG-053 — Editing a customer payment always edits that customer's first payment (Medium)~~

- **Where:** `PUT /customer/update-customer-payment-recived/:customer` →
  `customerPaymentRecived.findOne({ customer })`.
- **Problem:** a customer with several payments cannot have the 2nd or later
  one corrected; the request cannot name a payment (its id answers 404).
- **Tests:** `tests/integration/customer.routes.test.js` "[BUG-053]".
- **Fixed:** the route takes the payment's `_id` and edits exactly that
  payment (a customer id still works and names the customer's latest payment,
  the one the old edit page showed). Only `paymentMode`, `remarks`, `date` and
  `referenceInvoice` are taken from the body besides the amounts. GET accepts
  `?id=`; the dashboard list and edit page now pass the payment's own id.

### ~~BUG-054 — A sale only sees the customer's first advance payment (Medium)~~

- **Where:** `createSales`: `customerAdvancePaymentModel.findOne({ customer })`
  reads the first advance document; its `balance` is the running balance at
  that payment, not the customer's total.
- **Steps:** two advances of 500; a sale adjusting 800 of advance.
- **Expected:** 201. **Actual:** 400 "Insufficient advance balance. Available: 500".
- **Tests:** `tests/integration/customer.routes.test.js` "[BUG-054]".
- **Fixed:** a sale checks the customer's whole advance (the sum of
  `paidAmount` over their advance records) and takes from the records oldest
  first, then rebuilds each record's running `balance`, so the newest record's
  balance (what the sale form shows) is what is left. Giving advance back goes
  onto the oldest record the same way.

### ~~BUG-055 — The customer's due limit is never enforced by the API (Medium)~~

- **Where:** `customer.dueLimit` is stored and shown as CREDIT LIMIT in reports,
  but `createSales` / `updateSales` never check it (the seller's discount
  limit is re-checked server-side "because a client can be bypassed"; the
  credit limit is not).
- **Tests:** `tests/integration/customer.routes.test.js` "[BUG-055]".
- **Fixed:** create and edit refuse (400 `DUE_LIMIT_EXCEEDED`) a sale that
  would take a listed customer with a `dueLimit` over it. The sale's due is
  payable − net paid (`payable` is already net of the advance used); an edit
  counts only what it adds. A `dueLimit` of 0 means no limit.

### ~~BUG-056 — An account's balance can be edited directly (Medium)~~

- **Where:** `src/controller/account.controller.js` `updateAccount`:
  `findOneAndUpdate({ slug }, { ...req.body })`.
- **Problem:** `PUT /account/update-account/:slug { balance: 999999 }` sets the
  balance with no transaction behind it; the stored balance and the ledger
  diverge, and the change is not audited.
- **Tests:** `tests/integration/finance.routes.test.js` "[BUG-056]".
- **Fixed:** `updateAccount` writes only `name` and `isActive`; a `balance`
  (or any other field) in the request is ignored.

### ~~BUG-057 — Manual transactions move money before they are saved, and accept negative amounts (Medium)~~

- **Where:** `createTransaction` `$inc`s the account first, then creates the
  row, with no session; the amount has no lower bound.
- **Steps:** a valid request with `date: "not-a-date"` → 400, but the account
  has already moved by the amount. `amount: -500` on a "cash payment"
  raises the balance.
- **Tests:** `tests/integration/finance.routes.test.js` "[BUG-057]" (2 cases).
- **Fixed:** create, edit and delete each run in one transaction, so a row
  that fails to save leaves the balance untouched. The amount must be a number
  greater than 0 (the direction comes from `transactionType`). Edit writes only
  the transaction's own fields instead of spreading the body.

### ~~BUG-058 — A money transfer never moves money (High)~~

- **Where:** `src/controller/moneyTransfer.controller.js` `createMoneyTransfer`
  (and update/delete) only write a `MoneyTransfer` record: neither account's
  balance changes and no ledger rows are written, so the account balances,
  the dashboard and every ledger report ignore transfers. Accounts are not
  checked to exist, and a transfer to the same account is accepted.
- **Tests:** `tests/integration/finance.routes.test.js` "[BUG-058]" (2 cases).
- **Fixed:** create takes the amount out of `fromAccount` and puts it into
  `toAccount` in one transaction (404 for an unknown account, 400 for the same
  account twice or an amount of 0 or less). Edit undoes the old transfer and
  applies the new one, writing only the transfer's own fields; delete undoes
  it. Transfers saved before the fix never moved money and carry no
  `balanceApplied` stamp, so editing or deleting them does not undo anything.
  The `MoneyTransfer` row is the ledger record; no CrateTransaction rows are
  written, so income/expense reports do not count a transfer as a payment.

### ~~BUG-059 — The money-transfer date is dropped (Low)~~

- **Where:** the controller writes `date`; the schema field is `Date`
  (capital D), so strict mode discards the value the user picked.
- **Tests:** `tests/integration/finance.routes.test.js` "[BUG-059]".
- **Fixed:** create and edit store the date in the schema's `Date` field (the
  dashboard sends and reads `Date`); `date` is accepted too.

### ~~BUG-060 — Audit jobs are not idempotent (Low)~~

- **Where:** `src/workers/audit.worker.js` — a bare `insertOne` per run; the
  job id is not used as a key. A job that runs twice (retry after the write
  but before the ack, a stalled job re-run) writes the entry twice.
- **Tests:** `tests/worker/audit.worker.test.js` "[BUG-060]".
- **Fixed:** the processor upserts keyed by `{ tenantId, jobId }` with
  `$setOnInsert`, so a re-run writes nothing. A unique partial index on those
  fields backs the lookup (migration `013-audit-job-id-index`).

### ~~BUG-061 — A re-run SMS job texts recipients a second time (Medium)~~

- **Where:** `src/workers/sms.worker.js` sends to every recipient in
  `job.data.recipients`, never consulting the log's per-recipient status.
- **Problem:** a retried or stalled job re-sends to everyone already marked
  "sent" (and pays for it), and `sentCount` is `$inc`ed again before being
  overwritten.
- **Tests:** `tests/worker/sms.worker.test.js` "[BUG-061]".
- **Fixed:** the worker reads the log first and skips recipients already
  marked "sent"; `sentCount` / `failedCount` are counted from the
  per-recipient statuses at the end instead of `$inc`ed per run.

### ~~BUG-062 — Failed emails are never retried (Medium)~~

- **Where:** `src/helpers/nodemailer.js` `sendEmail` catches SMTP errors and
  returns `null` unless `throwOnError` is passed; `src/workers/email.worker.js`
  does not pass it, so a failed send "completes" and the queue's 3 attempts
  with backoff never run. The invoice email is silently lost.
- **Tests:** `tests/worker/email.worker.test.js` "[BUG-062]".
- **Fixed:** the worker calls `sendEmail` with `throwOnError`, so an SMTP
  failure fails the job and the queue's attempts and backoff retry it. A store
  with email turned off (`EMAIL_NOT_CONFIGURED`) completes as skipped.

### ~~BUG-005 — `validate()` calls `next()` twice on invalid input (Low)~~

- **Where:** `src/middleware/validate.js`: `if (error) next(new customError(...))`
  is not followed by `return`, so `req[property] = value; next()` runs too.
- **Effect:** the controller is not re-run (Express has already moved past the
  route), but the second `next()` re-enters routing after the response was
  sent; with other route layouts this becomes "headers already sent".
- **Tests:** `tests/middleware/requestPipeline.test.js` "[BUG-005]".
- **Fixed:** `return next(error)`.

### ~~BUG-063 — An unset NODE_ENV returns stack traces to clients (Low)~~

- **Where:** `src/config/nodeEnv.js`: `nodeEnv()` defaults to `"development"`,
  and the error handler then adds `errorStack` to every error response. The
  handler's comment says an unrecognised NODE_ENV must never leak stack
  traces; a missing one does.
- **Tests:** `tests/middleware/errorHandler.test.js` "[BUG-063]".
- **Fixed:** `isDevelopment()` is true only for an explicitly set
  development NODE_ENV, so an unset one gets the safe behaviour (no stack
  traces, no localhost CORS, combined request logs). `nodeEnv()` keeps its
  default because it names the queue prefix.

### ~~BUG-064 — A deactivated permission still grants access (Medium)~~

- **Where:** `src/middleware/checkPermission.middleware.js` `actionsForModule`
  never reads `permission.isActive`; `rbac.effectiveActions` and `getMe` do.
  The platform's "deactivate permission" therefore hides the permission in
  the dashboard but every API route keeps honouring it.
- **Tests:** `tests/middleware/permissions.test.js` "[BUG-064]".
- **Fixed:** `actionsForModule` ignores a permission whose `isActive` is
  false, for role and direct grants alike.

### ~~BUG-065 — Prototype pollution through bracketed form-field names (Critical)~~

- **Where:** `src/utils/parseFormData.util.js` `expandBracketKeys` walks
  `"__proto__[x]"` / `"constructor[prototype][x]"` into `Object.prototype`
  and assigns there. It runs on the request body of product create/update,
  variant create/update and employee create/update.
- **Impact:** any staff member allowed to create a product, variant or
  employee can set properties on `Object.prototype` of the shared API
  process — every tenant's requests are affected until a restart (e.g. a
  polluted `isActive`, `roles` or `status` default changes authorization and
  validation outcomes anywhere an own property is missing).
- **Tests:** `tests/unit/utils.test.js` "[BUG-065]" (2 key shapes).
- **Fixed:** `expandBracketKeys` drops any key with a `__proto__`,
  `constructor` or `prototype` segment, so nothing is written outside the
  result object.

### ~~BUG-066 — Cache namespace version can move backwards (Low)~~

- **Where:** `src/utils/cache.util.js` `bumpOne`: `INCR`, then a separate
  `SET key 2` when the INCR returned 1. Concurrent first bumps interleave:
  25 parallel bumps of a fresh namespace end at version 2, not 26, so cache
  entries written at versions 3…25 become reachable again once later bumps
  pass those numbers — stale lists are served.
- **Tests:** `tests/unit/cacheAndCost.test.js` "[BUG-066]".
- **Fixed:** a first bump that lands on 1 does a second `INCR` instead of a
  `SET` to 2, so the version only ever moves forward.

### ~~BUG-067 — A new sale may carry "return" lines that add stock (High)~~

- **Where:** `src/validation/sales.validation.js` allows `salesStatus: "return"`
  on create; `createSales` then `$inc`s stock by +qty for such a line.
- **Problem:** a cashier can put stock back (and lower `posSold`) on any
  product without a sales return, refund or audit trail behind it.
- **Tests:** `tests/integration/salesIntegrity.test.js` "[BUG-067]".
- **Fixed:** the create schema accepts only `salesStatus: "sale"` lines (400
  otherwise). Returns go through `/sales-return`.

### ~~BUG-068 — Editing a sale after a return moves stock by twice the quantity (High)~~

- **Where:** `updateSales` `effectQty` reads the stored line (flipped to
  "return" by the sales return) as +qty and the resubmitted line ("sale") as
  −qty; the difference is applied to stock.
- **Steps:** sale of 2 (stock 8), return 1 (stock 9), edit the sale's remark
  re-sending the line.
- **Expected:** stock 9. **Actual:** 5.
- **Tests:** `tests/integration/salesIntegrity.test.js` "[BUG-068]".
- **Fixed:** an edit no longer trusts the client's `salesStatus`. A line a
  SalesReturn explains counts as sold on both sides of the diff (the rule
  `deleteSales` already used) and keeps its "return" flag; every other
  resubmitted line is a sale.

### ~~BUG-069 — Sale edits are mass-assigned (`$set: req.body`) (High)~~

- **Where:** `updateSales`; `updateSalesSchema` uses `allowUnknown: true` and
  lists `return`, `presentDue`, `invoiceNumber`, `total`… as editable.
- **Problem:** an edit can set the refund total (`return`, which profit
  subtracts), the due, the invoice number, or any unknown field.
- **Tests:** `tests/integration/salesIntegrity.test.js` "[BUG-069]".
- **Fixed:** the edit writes only `EDITABLE_SALE_FIELDS` (what the sale forms
  send, plus the server-set `netPaid` and `discountGivenBy`). `return`,
  `invoiceNumber`, `createdBy` and unknown keys are dropped. `presentDue`,
  `previousDue` and `balance` are still stored from the form for display; since
  BUG-014 they no longer drive the customer's due.

### ~~BUG-070 — Changing the advance used on a sale is never applied, but deleting credits it back (High)~~

- **Where:** `updateSales` ignores a change of `customerAdvancePaymentAdjust`;
  `deleteSales` `$inc`s the stored value back into the advance.
- **Steps:** advance 1000; sale using 0; edit to 800; delete the sale.
- **Expected:** advance 1000. **Actual:** 1800 — 800 of advance created from nothing.
- **Tests:** `tests/integration/salesIntegrity.test.js` "[BUG-070]".
- **Fixed:** an edit applies the change of `customerAdvancePaymentAdjust` to
  the customer's advance (taking more, refused when the advance is short, or
  giving back the difference; a change of customer gives the old one back and
  takes from the new one).

### ~~BUG-071 — A signed-in shopper sees cost prices on the catalogue (High)~~

- **Where:** `optionalAuth` sets `req.user` for any valid token (shopper
  included) and `forAudience()` only checks `req.user`, so the storefront
  shows `purchasePrice` to every logged-in customer (see also BUG-035 for
  anonymous visitors on the other endpoints).
- **Tests:** `tests/integration/salesIntegrity.test.js` "[BUG-071]".
- **Fixed:** `optionalAuth` loads the user's `roles`, and `forAudience()`
  keeps the cost figures only for a user holding a role (staff). A shopper gets
  the visitor view.

### ~~BUG-072 — Supplier payments: not transactional, and delete keeps the due cut (High)~~

- **Where:** `src/controller/supplier.controller.js` `createSupplierDuePayment`
  saves the reduced due and the payment, then fails on an unknown account
  (404) leaving both; `deleteSupplierDuePayment` refunds the account but never
  restores `supplier.openingDues`.
- **Tests:** `tests/integration/salesIntegrity.test.js` "[BUG-072]" (2 cases).
- **Fixed:** create and delete each run in one transaction (an unknown
  account now leaves the due and the payment untouched); delete adds
  paid + less back to the supplier's `openingDues`.

### ~~BUG-073 — Every Steadfast booking fails after Steadfast accepts it (High)~~

- **Where:** `src/service/couriers/steadFast/SteadFastCourier.js` `createOrder`
  sets `order.orderStatus = "COURIER_" + consignment.status`, a value outside
  the order schema's enum, so `order.save()` fails after the consignment was
  created at Steadfast.
- **Effect:** the API answers 500, the tracking code is never stored, and a
  retry books a second consignment for the same order.
- **Tests:** `tests/integration/shipments.test.js "[BUG-073]"` ("3. records the tracking code after a successful booking through POST /shipments [BUG-073]"; Steadfast mocked with nock).
- **Fix (new path):** `POST /shipments` books through ShipmentService; the order save no longer writes `orderStatus`, and `tests/integration/shipments.test.js` "[BUG-073]" passes. The legacy `test.failing` in `courier.test.js` stays until the legacy route is proxied.
- **Fix (courierV2 stores, Sprint 3):** for a store with `courierV2` on, the legacy `POST /courier/steadfast-create-order` and `/courier/steadfast-bulk-create-orders` are proxied to ShipmentService (`src/middleware/courierLegacyProxy.middleware.js`), so no dashboard path of a courierV2 store can write `orderStatus "COURIER_*"`; `tests/integration/courier.test.js` "Steadfast booking through ShipmentService (courierV2 stores)" "[BUG-073]" passes. Stores without the flag, and every store while `COURIER_LEGACY_PROXY=false` (the rollback switch), still reach `SteadFastCourier`; the legacy `test.failing` "[BUG-073]" stays expected-failing for them.
- **Fixed:** the legacy SteadFastCourier class and the /courier/steadfast-* routes are removed (Sprint 6 legacy removal); every Steadfast booking goes through ShipmentService (POST /shipments), which never writes orderStatus. tests/integration/shipments.test.js "[BUG-073]" passes; the legacy test.failing is removed with the route.

### BUG-074 — The IPN success answer swaps message and data (Low)

- **Where:** `payment.controller.js` `ipnPayment`:
  `apiResponse.sendSuccess(res, 200, updatedOrder, "Payment validated and order confirmed")`
  — the order object goes into `message`, the text into `data`.
- **Tests:** `tests/integration/commerce.routes.test.js` "[BUG-074]".

### ~~BUG-075 — Internal errors answer in a different envelope (Low)~~

- **Where:** `GlobalErrorHandeler.js` `productionError` answers a
  non-operational error with `{ status: "error", message }` — no
  `statusCode`, unlike every other error (`{ statusCode, message, code? }`)
  and unlike `apiResponse.sendError` (`{ status, statusCode, message, data }`).
  Three error shapes in one API; clients must special-case each.
- **Tests:** `tests/contract/envelope.test.js` (routes that reach a 500 are
  listed in `knownFailures.js` `ENVELOPE_DEVIATIONS`).
- **Fixed:** a non-operational error answers `{ statusCode, message }`, the
  same envelope as every other error. `ENVELOPE_DEVIATIONS` now lists only the
  two employee routes, whose empty body comes from BUG-002.

### ~~BUG-076 — Every Pathao booking fails after Pathao accepts it (High)~~

- **Where:** `src/service/couriers/PathaoCourier.js` `createOrder` set
  `order.orderStatus = "COURIER_" + order_status`, a value outside the order
  schema's enum, so `order.save()` failed after Pathao had created the parcel.
  The catch then ran `console.log(err.response.data)`, which throws a TypeError
  for a ValidationError (no `response`), and wrapped any other error with its
  text (which can hold Pathao's answer).
- **Effect:** the API answered 500, the consignment id was never stored, and a
  retry booked a second Pathao parcel for the same order. The Steadfast twin is
  BUG-073.
- **Tests:** `tests/integration/pathaoBooking.test.js` "[BUG-076]" (Pathao mocked with nock).
- **Fixed:** once Pathao accepts, `order.courier` (name, trackingId, status; no
  raw Pathao answer) is stored with `updateOne`, which does not depend on order
  validation; then `orderStatus` moves to "Courier" only from a status ranked
  below it (`ORDER_RANK`), with a conditional write, and a failure of that step
  no longer fails the booking. An order with a stored Pathao tracking id answers
  409 `SHIPMENT_EXISTS` without calling Pathao. Errors are fixed-message
  `customError`s and logs are fixed strings (also in `PathaoAuth` token issue
  and refresh, `getOrderInfo` and the bulk path).
  Concurrency guard (follow-up): just before the Pathao call, one atomic
  `findOneAndUpdate` claims the order (`courier.pathaoClaimAt`/`pathaoClaimId`)
  only if it has no Pathao tracking id and no claim younger than 120 s
  (`PATHAO_CLAIM_TTL_MS`). A concurrent request answers 409 (`SHIPMENT_EXISTS`,
  or `BOOKING_IN_PROGRESS` while a claim is live) without calling Pathao. A
  Pathao failure releases the claim, matched on the claim id; success clears it
  in the same write that stores the tracking id.

### ~~BUG-077 — Legacy Pathao logs the bearer token and webhook bodies (High)~~

- **Where:** `src/service/couriers/PathaoCourier.js`: `console.log("Access Token:", accessToken)`
  on every order-info call, `console.log("Pathao webhook received:", req.body)`, and
  object arguments (`err.response.data`, errors, results) on the create, bulk and webhook paths.
- **Effect:** anyone with log access could act on the seller's Pathao account (the token
  lives up to 5 days) and read customers' names, phones and addresses.
- **Tests:** `tests/unit/pathaoLogHotfix.test.js` (token, recipient phone, TypeError-free
  failures, string-only console arguments).
- **Fixed:** with the BUG-076 changes every log line is a fixed string (`[Courier:pathao] ...`),
  with ids only where useful. The test file guards against a regression.

### BUG-078 — Pathao webhooks never update an order (High)

- **Where:** `PathaoCourier.js` `processWebhook` reads `body.order_status`; Pathao's
  webhook carries the status in `event` (audit D2).
- **Effect:** the courier status, delivery fee and COD collected sent by Pathao are dropped;
  orders never leave the booked state.
- **How to fix:** map the `event` value to a status; the new Pathao provider is meant to do
  this. Add a test with a real-shaped Pathao payload.

### BUG-079 — Pathao token cache is not tied to the credentials (High)

- **Where:** `src/service/couriers/pathaoTokenStore.js` keys the token per tenant only
  (audit D4).
- **Effect:** after a seller switches Pathao account, or sandbox to live, the old account's
  token (up to 5 days, then its refresh token) keeps being used, so parcels land in the wrong account.
- **How to fix:** include a hash of client id, base URL and username in the cache key, or
  drop the cached token whenever those settings change.

### ~~BUG-080 — Hard-coded Pathao sandbox login in `PathaoAuth.js` (Medium)~~

- **Where:** `PathaoAuth.js` `issuePayload()` fell back to a fixed sandbox email and
  password, with a non-API `base_url` field, and in production sent no `grant_type`
  (audit D9). BUG-004 had removed the same pattern from the city/zone code only.
- **Effect:** a store without its own Pathao login silently authenticated as the shared sandbox account.
- **Tests:** `tests/unit/pathaoAuth.test.js` (no login: 422 `COURIER_NOT_CONFIGURED`, no
  request sent; no literal login left in the source).
- **Fixed:** without a username and password `issuePayload()` throws 422
  `COURIER_NOT_CONFIGURED`, before any call to Pathao.

<!-- PHASE2:START -->

---

# Phase 2 — Million-Data Query Performance Bugs

These bugs were found by running every database query of the app against a big
test database: 2M sales, 2.8M ledger rows, 900k variants, 600k customers and
500k products. The biggest shop (`megamart`) alone has 1.1M sales. A query that
is fast with 1,000 sales can take minutes with 1 million. Every bug below is
slow, or crashes the API, at that size.

**This list is the only file you need to fix them.** Each bug says what is wrong,
which file to change, how to fix it step by step, and how fast the fix was when
we tried it on the test database. (Background data, if you ever need it:
`reports/phase2/PHASE2_QUERY_REPORT.md`, `FINDINGS.md`, `AUDIT.md`.)

Severity: **Critical** (takes over 10 s, never finishes, or crashes the API) ·
**High** (over 1 s, or many extra database calls) · **Medium** (slow, but under
1 s) · **Low** (wasted memory or disk).

**29 bugs** — Critical 13, High 11, Medium 4, Low 1. Phase 3 verdict: **NOT READY**
until the Critical bugs are fixed.

## Words used below

- **Index:** a sorted list MongoDB keeps for one or more fields, like the index
  of a book. Without one on `date`, a "last 30 days" report reads all 1.1M sales
  to find the 30 days' worth. You add one in the model file:
  `salesSchema.index({ tenantId: 1, date: -1 })`. Always put `tenantId` first.
- **Full scan:** MongoDB reads every document of the shop because no index fits.
- **Paging with `skip`:** `?page=1000` makes MongoDB read and throw away the
  first 999 pages, so deep pages get slower and slower.
- **Keyset paging ("load more"):** the client sends the last row it has
  (`?after=<createdAt>_<_id>`) and the query asks for rows older than it. Every
  page is equally fast.
- **`$lookup`:** a join to another collection. Running one per sale over 1M sales
  is what makes the reports take minutes. Join only the rows you show (after `$limit`).
- **Unbounded list:** an endpoint with no `limit` that returns the whole
  collection. At this size the API process runs out of memory and crashes.
- **Summary table:** a small collection updated when a sale is saved (for example
  one row per shop per day with that day's totals). Reports read it instead of
  re-adding 1M sales each time.

## Fix order

Do the steps in this order; later steps depend on earlier ones.

| Step | What to do                                                          | Fixes                                                                  |
| ---- | ------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| 1    | Add the missing indexes (only model-file changes, safe and quick)   | P2-002, P2-006, P2-015, P2-017, P2-018, P2-019, P2-022, P2-023, P2-025 |
| 2    | Put a limit on every list and switch to keyset paging               | P2-005, P2-006, P2-010, P2-012, P2-013, P2-020, P2-021, P2-024, P2-028 |
| 3    | Remove the Variant `post('find')` hook                              | P2-007                                                                 |
| 4    | Reorder the report pipelines: filter by date first, page, then join | P2-001, P2-002, P2-008, P2-009, P2-014, P2-015, P2-016, P2-017         |
| 5    | Fix the product searches                                            | P2-004, P2-011                                                         |
| 6    | Add summary tables for profit and the dashboard                     | P2-001, P2-003, P2-014, P2-016                                         |
| 7    | Cache, audit purge, index clean-up                                  | P2-026, P2-027, P2-029                                                 |

## How to check a fix

1. Start the test database: `npm run perf:up` (it is already seeded).
2. Re-measure the queries you changed, for example everything that touches sales:
   `PERF_STEP=replay PERF_FORCE=1 PERF_ONLY='sales' npm run perf:measure`
3. The goal is in each bug's **Target** line. Run `npm test` as well, so the
   Phase 1 tests still pass.
4. When you are done: `docker compose -f docker-compose.perf.yml down -v` removes
   the test database.

## Summary

| Severity | Id         | Summary                                                                | Now                | After the tested fix                               |
| -------- | ---------- | ---------------------------------------------------------------------- | ------------------ | -------------------------------------------------- |
| Critical | BUG-P2-001 | Profit reports take over a minute                                      | >60 s              | 30 days: 22.7 s; a year still >60 s (needs step 6) |
| Critical | BUG-P2-002 | ~~Sales has no date, customer or salesman index~~ **Fixed**            | >60 s              | 30 days: 0.4 s                                     |
| Critical | BUG-P2-003 | Dashboard overview takes 135 s                                         | 135 s              | 0.001–0.35 s                                       |
| Critical | BUG-P2-004 | ~~POS product search never returns~~ **Fixed**                         | >90 s              | not proven yet                                     |
| Critical | BUG-P2-005 | ~~`get-sales` without a page crashes the API~~ **Fixed**               | crash              | 4 ms                                               |
| Critical | BUG-P2-006 | ~~Paged sales list re-sorts every sale on each page~~ **Fixed**        | 4–30 s             | 4 ms                                               |
| Critical | BUG-P2-007 | ~~Variant hook loads whole purchases on every variant read~~ **Fixed** | 0.3–2.7 s per call | 1–525 ms                                           |
| Critical | BUG-P2-008 | ~~Cash ledger is read whole for dropdowns and reports~~ **Fixed**      | >60 s, crash       | 0.4–218 ms; cash-ledger still 18 s                 |
| Critical | BUG-P2-009 | ~~Customer due and balance reports join every customer~~ **Fixed**     | >60 s              | 24 s (needs more work)                             |
| Critical | BUG-P2-010 | List endpoints return whole collections                                | 4–51 s, 11 crash   | 1–6 ms                                             |
| Critical | BUG-P2-011 | ~~Public product search joins the whole catalogue first~~ **Fixed**    | 19.8 s             | not tried                                          |
| Critical | BUG-P2-012 | Courier-return list returns every product                              | 10 s, crash        | not tried                                          |
| Critical | BUG-P2-013 | Account transaction history has no limit                               | 0.9 s → up to 10 s | not tried                                          |
| High     | BUG-P2-014 | Stock reports add up the whole catalogue                               | >60 s              | not tried                                          |
| High     | BUG-P2-015 | Product ledger unwinds every sale line                                 | 11 s               | 3.5 s                                              |
| High     | BUG-P2-016 | Push-sales report pulls 375k lines into Node                           | 51 s               | 30 days: 0.6 s                                     |
| High     | BUG-P2-017 | Purchase and supplier reports read every purchase                      | >60 s              | 0.4 s                                              |
| High     | BUG-P2-018 | Stock-adjust and sales-return reports have no index                    | 41 s               | 0.04–1.3 s                                         |
| High     | BUG-P2-019 | Dashboard customer widgets: 1,145 database calls                       | 42 s               | 28 ms                                              |
| High     | BUG-P2-020 | Every list page counts the whole collection                            | 0.5–0.8 s          | 1 ms                                               |
| High     | BUG-P2-021 | Deep product-list pages use `skip`                                     | 0.3 s              | 3 ms                                               |
| High     | BUG-P2-022 | Variant duplicate check reads all variants                             | 0.6 s per save     | not tried                                          |
| High     | BUG-P2-023 | Track-order has no `invoiceId` index                                   | 0.3 s              | not tried                                          |
| High     | BUG-P2-024 | Due-SMS "send all" loads every customer at once                        | 1.6 s              | not tried                                          |
| Medium   | BUG-P2-025 | Orders have no date or status index                                    | 0.4–0.8 s          | 0.2–0.5 s                                          |
| Medium   | BUG-P2-026 | Audit purge deletes a million rows in one go                           | 2.6 s, blocks      | 12 ms per batch                                    |
| Medium   | BUG-P2-027 | Every sale empties the caches                                          | hit rate 0–24 %    | not tried                                          |
| Medium   | BUG-P2-028 | Three smaller lists have no paging                                     | 0.08–1.4 s         | not tried                                          |
| Low      | BUG-P2-029 | Duplicate and unused indexes                                           | 59 MB wasted       | —                                                  |

## Phase 2 details

### BUG-P2-001 — Profit reports take over a minute (Critical)

- **Problem:** to show profit, the pipeline reads every sale of the shop, then
  joins variants, products and sales returns for each one. 30 days takes 60–68 s;
  a year or two never finishes.
- **Where:** `src/utils/saleProfit.util.js` (`saleProfitStages`,
  `saleLineProfitStages`), used by `src/controller/report.controller.js:4476`,
  `:4681` and `src/controller/dashboard.controller.js:473`.
- **Affects:** Invoice Profit, Product Profit, Top Customer, Top Sales Product,
  Customer Invoice Profit, the dashboard profit box.
- **How to fix:**
  1. Add the `date` index from BUG-P2-002.
  2. Run `npm run migrate` (migration 008) so every sale line has its own
     `purchasePrice`. Then join variants/products only for lines that still have
     no `purchasePrice`.
  3. Join `salesreturns` only for sales that have a `"return"` line.
  4. Put `$sort` + `$skip`/`$limit` before the joins, so only the page's rows are
     joined. Compute the totals row in a separate aggregate.
  5. For ranges longer than about a month, add a daily profit summary table per
     shop, updated on sale create/edit/return (see step 6 of the fix order).
- **Rule:** follow `.claude/rules/profit-calculation.md`. The profit formula stays
  in `saleProfit.util.js` only; don't write a second one.
- **After the tested fix:** 30 days 68 s → 22.7 s with the same results; a summary
  table reads in 0.5–1.5 ms. A year still >60 s without the summary table.
- **Target:** under 1 s for any range.

### ~~BUG-P2-002 — Sales has no date, customer or salesman index (Critical)~~

- **Problem:** `sales` only has indexes on `tenantId`, `invoiceNumber` and
  `createdBy`. So every report or dashboard widget that filters by date,
  customer or salesman reads all 1.1M sales. About 40 queries are hit.
- **Where:** `src/models/sales.model.js` (add the indexes); the slowest query
  is `src/controller/report.controller.js:2867` (Sales Invoice report).
- **Affects:** sales-invoice, sales-product, sales-summary, customer-sales-_,
  salesman-sales-_ reports, the dashboard sales widgets, and the customer and
  salesman pickers.
- **How to fix:**
  1. In `sales.model.js` add:
     ```js
     salesSchema.index({ tenantId: 1, date: -1, _id: -1 });
     salesSchema.index({ tenantId: 1, createdAt: -1, _id: -1 });
     salesSchema.index({ tenantId: 1, "customerType.customerId": 1, date: -1 });
     salesSchema.index({ tenantId: 1, salesMen: 1, date: -1 });
     ```
  2. In the reports, move the `customers` `$lookup` after `$limit`.
  3. The customer and salesman pickers (`/report/sales/customers`,
     `/report/sales/salesmen`) should read the `customers` / `employees`
     collections, not run `distinct` over sales.
- **After the tested fix:** sales-invoice 30 days 31.6 s → 0.4 s (a year: 11 s);
  dashboard widgets 24 s → 0.2–0.35 s; customer picker 24 s → 0.4 s.
  Cost: about 150 MB of index memory, sale saves about 5 % slower.
- **Target:** under 0.5 s for 30 days.
- **Fixed (measured on the perf DB, megamart):** the four indexes are in
  `sales.model.js` (plus `{ paymentStatus, createdAt }`,
  `{ paymentStatus, invoiceStatus, customerType.customerId }` and a covering
  `{ invoiceStatus, customerType.customerId, date, payable, netPaid }`), built by
  migration `014-phase2-indexes`. Reports page before they join: sales-invoice
  30 days 32.6 s → 0.3 s (2 years: timeout → 7.8 s); salesman-sales-invoice
  2 years 36 s → 3.7 s; user-sales-invoice 3.0 → 0.63 s; customer-sales-invoice
  4.6 → 2.3 s. The line reports group per item and price items in batches:
  sales-product 30 days → 3 s (2 years: timeout → 21 s), customer-sales-product
  32 → 2.4 s, customer-sales-summary 32 → 2.0 s, salesman-sales-product timeout →
  8.2 s, user-sales-product 28 → 2.5 s, sales-summary 30 days timeout → 2.2 s.
  The salesman picker 2.8 s → 10 ms; the customer picker reads customers by an
  indexed word-prefix search (`?search=`, at most 50): 29.7 s / 13 MB → 7 ms /
  4.6 KB, and the Sales Invoice report's dropdown searches on the server.
  Still above 0.5 s: the per-item line reports and sales-summary over a month
  (they price tens of thousands of items) — the summary tables of fix step 6.

### BUG-P2-003 — Dashboard overview takes 135 s (Critical)

- **Problem:** `/dashboard/overview` runs 31 aggregates in one request. When the
  cache is empty it takes 135 s, and every new sale empties the cache.
- **Where:** `src/controller/dashboard.controller.js` `getOverview`;
  `src/utils/cache.util.js:77-85`.
- **How to fix:**
  1. Fix BUG-P2-001 and BUG-P2-002 first (most of the time is those queries).
  2. Split the overview into separate widget endpoints, so one slow widget does
     not block the page.
  3. Read the totals from a daily summary table per shop.
  4. Stop emptying the `dashboard` cache on every write (BUG-P2-027).
- **After the tested fix:** each widget 24 s → 0.2–0.35 s; from a summary table
  0.5–1.5 ms.
- **Target:** under 0.5 s.

### ~~BUG-P2-004 — POS product search never returns (Critical)~~

- **Problem:** the POS product picker searches with a case-insensitive "contains"
  regex over 275k products and 496k variants on every keystroke. No index can
  help such a regex. Typing `a` never returns; `sh` takes 14 s.
- **Where:** `src/controller/sales.controller.js:803`
  (`GET /sales/get-sales-products?q=`).
- **How to fix:**
  1. Do nothing until the user has typed at least 2–3 characters.
  2. `$match` first, then `$limit: 20`, and only then any `$lookup`.
  3. Search a field that has an index. Either store a lower-case `nameLower`
     and search by prefix (`^shi`) with `{ tenantId: 1, nameLower: 1 }`, or use
     the text index that already exists (`$text`). Barcode and SKU should be
     exact-match lookups.
- **Watch out:** prefix search finds "shirt" for `shi` but no longer finds
  "t-shirt". `$text` keeps whole-word matching.
- **After the tested fix:** not proven. The test searched for prefixes that match
  no product, so it must be redone with real ones.
- **Target:** under 50 ms per keystroke.
- **Fixed:** products, variants and customers keep `searchWords` (the
  lower-case words of the name, `searchWordsPlugin`, indexed with tenantId,
  backfilled by migration `015-backfill-search-words`). The POS search matches
  scanned codes exactly and names by word prefix from 2 characters, each
  condition its own indexed query (one `$or` under tenantId fell back to a full
  scan), and limits before any join: `q=a` timeout → 8 ms, `q=sh` 13.8 s → 14 ms.
  "shi" finds "Cotton Shirt"; a single letter searches codes only.

### ~~BUG-P2-005 — `get-sales` without a page crashes the API (Critical)~~

- **Problem:** `GET /sales/get-sales` with no `page`/`limit` returns all 1.1M
  sales with 5 populates and puts them in Redis. The API runs out of memory
  (4 GB) and crashes.
- **Where:** `src/controller/sales.controller.js:637`.
- **How to fix:**
  1. Always page: default limit 50, max 100.
  2. Remove the "no page" branch, and never cache a whole-shop array.
  3. Check the dashboard: any screen that calls it without a page must page.
- **After the tested fix:** 3.8 ms per page.
- **Fixed:** the list always pages (default 50, max 100) and never caches a
  whole-shop list; it selects only the fields the screens show. No-page call:
  crash → 50 ms. The sales history table loads 50 rows at a time ("Load more")
  and filters on the server; its stat cards come from `GET /sales/get-sales-stats`.

### ~~BUG-P2-006 — Paged sales list re-sorts every sale on each page (Critical)~~

- **Problem:** each page of the sales list sorts all 1.1M sales by `createdAt`
  in memory, skips to the page, counts every sale again and runs a "contains"
  regex on the invoice number. 4 s on page 1, up to 30 s on the last page.
- **Where:** `src/controller/sales.controller.js:682`.
- **How to fix:**
  1. Add `salesSchema.index({ tenantId: 1, createdAt: -1, _id: -1 })` (BUG-P2-002).
  2. Use keyset paging: `{ $or: [{ createdAt: { $lt: lastCreatedAt } },
{ createdAt: lastCreatedAt, _id: { $lt: lastId } }] }`,
     `sort({ createdAt: -1, _id: -1 })`, `limit(n)`.
  3. Drop the exact total count per page: fetch `limit + 1` rows and return
     `hasNextPage`.
  4. Search invoices by prefix: `invoiceNumber: { $regex: "^" + escaped }`
     (the `{tenantId, invoiceNumber}` index already exists).
- **Watch out:** the UI changes from page numbers to next / load more.
- **After the tested fix:** page 1 12 s → 2 ms; page 1000 → 5 ms; invoice search 1.6 ms.
- **Fixed:** keyset paging (`after=<createdAt>_<_id>`, `nextCursor` in the
  answer) on `{ tenantId, createdAt, _id }`; `limit + 1` replaces the count.
  Page numbers still work for the pickers (the page's ids are read from the
  index first) up to 10,000 rows, deeper is a 400 `USE_CURSOR`. Invoice search
  is an indexed prefix (any case, or the sequence number alone); a phone-like
  term matches the walking customer's mobile. Page 1 15.7 s → 10 ms, page 1000
  16 s → 29 ms, the oldest page by cursor 2–6 ms, search 29 s → 8 ms.

### ~~BUG-P2-007 — Variant hook loads whole purchases on every variant read (Critical)~~

- **Problem:** a `post('find')` hook on the Variant model runs another query on
  `purchases` (field `allproduct.variant`, no index) every time variants are
  read or populated, and loads up to 89k full purchase documents. That happens
  on product lists, stock, the sales list, purchases, and after every sale.
- **Where:** `src/models/variant.model.js:315`.
- **How to fix:**
  1. Remove the hook (the Product model already dropped its twin).
  2. Where a screen really needs the purchased quantity, add
     `purchaseSchema.index({ tenantId: 1, "allproduct.variant": 1 })` and run one
     aggregate for the page's variants:
     `$match {tenantId, "allproduct.variant": {$in: ids}}` → `$unwind "$allproduct"`
     → `$match` again → `$group { _id: "$allproduct.variant", qty: { $sum: "$allproduct.quantity" } }`.
- **After the tested fix:** stock page 351 ms → 1 ms; sales list 1.9 s → 525 ms.
  Purchase saves about 3 % slower.
- **Fixed:** the hook is removed; its one consumer (push-web-sales variants)
  reads the `purchaseQuantityStock` counter purchases already keep.

### ~~BUG-P2-008 — Cash ledger is read whole for dropdowns and reports (Critical)~~

- **Problem:** the ledger (`cratetransactions`, 1.54M rows) is read whole to fill
  dropdowns, and the reports filter on `date` without an index. Cash-ledger
  takes >60 s, transaction-category makes 1,551 database calls, and
  transaction-report crashes the API.
- **Where:** `src/controller/invoice.controller.js:887` and the
  `/invoice/getallaccounts`, `/invoice/transaction-category`,
  `/transaction/get-alltransaction`, `/report/accounts-ledger`,
  `/report/transaction-report` handlers.
- **How to fix:**
  1. Fill the dropdowns from `accounts` and `transitioncategories`, not from the ledger.
  2. Add `{ tenantId: 1, date: -1 }` and `{ tenantId: 1, account: 1, date: 1, createdAt: 1 }`
     to the cratetransaction model.
  3. Page the transaction lists (keyset), and compute totals in one `$group`.
  4. Cash-ledger: keep a running balance instead of re-adding every row.
- **After the tested fix:** getallaccounts 2.6 s → 0.4 ms; transaction-category
  18 s → 0.4 ms; transaction report 30 days 2.8 s → 218 ms; accounts ledger
  8.9 s → 3–10 ms. Cash-ledger still 18 s for 30 days (needs step 4).
- **Fixed:** getallaccounts is one distinct over the ledger's account index
  (21 s → 7 ms); transaction-category reads the categories (52 s → 6 ms, one
  entry per category); `/invoice/transaction-report` pages and totals in one
  `$group` (crash → 4 s for 2 years); the cash ledger joins only the page
  (timeout → 3.5 s for 2 years); the manual transaction list reads a partial
  index holding only manual entries (3 s → 24 ms). Indexes `{ tenantId, date }`
  and `{ tenantId, account, date, createdAt }` added. Not done: step 4 (a
  running balance) — the 2-year totals still add up the range's rows.

### ~~BUG-P2-009 — Customer due and balance reports join every customer (Critical)~~

- **Problem:** for each of 330k customers the report joins sales and payments on
  fields with no index. The due list and balance summary never finish; the
  customer ledger takes 28 s.
- **Where:** `src/controller/report.controller.js:9666` (customer-due-list,
  customer-balance-summary, customer-ledger, customer-payment).
- **How to fix:**
  1. Add `salesSchema.index({ tenantId: 1, "customerType.customerId": 1, date: -1 })`
     and `customerPaymentRecivedSchema.index({ tenantId: 1, customer: 1, date: -1 })`.
  2. Page the customers first, then run one `$group` over sales for just that page
     of customers, instead of a join per customer.
  3. Better: keep a running `due` on the customer, updated on sale, payment and return.
- **Watch out:** the faster version gave slightly different totals for inactive
  customers. Compare the numbers with the old report before you ship it.
- **After the tested fix:** due list >60 s → 24 s (still too slow, needs step 3);
  one customer 725 ms.
- **Fixed:** the due list and balance summary sort and page the customers
  first and look up only the page's customers; their totals count straight from
  customers and sales (inactive/deleted customers subtracted), the balance
  summary's from a covering index. The customer ledger matches each source with
  plain indexed predicates and reads only this customer's returns; the payment
  report finds customers by index, pages each side of the union before merging
  and joins only the page. Due list timeout → 1.2 s, balance summary timeout →
  1.8 s, ledger 29.5 → 1.4 s, payment 45 → 1.1 s (all 2 years / all customers).

### BUG-P2-010 — List endpoints return whole collections (Critical)

- **Problem:** 47 list queries have no limit and return everything with populates.
  11 endpoints crash the API with out-of-memory.
- **Where:** `src/controller/product.controller.js:976` (price-range, 275k products,
  48 s) and `/product/getproduct`, `/product/multiplevarinatproduct`, `/variant`,
  `/search-variant`, `/purchase/all-allpurchases`, `/customer/get-customers`,
  `/order/allorders`, `/auth/getallusers`, `/stock/stock-adjust/category/:id`,
  `/invoice/followup-report`.
- **How to fix:**
  1. Every list takes a limit: default 50, max 100.
  2. Keyset paging (as in BUG-P2-006) with a `{ tenantId: 1, createdAt: -1, _id: -1 }`
     index on each collection.
  3. Use `.select()` and populate only the fields the screen shows.
  4. The price range should be one `$group` with `$min`/`$max`, not a list of products.
- **After the tested fix:** products 15.8 s → 2–3 ms; variants 12.9 s → 2–4 ms;
  orders 7.5 s → 2–4 ms; purchases 4.9 s → 1–2 ms; customers 3.7 s → 1–6 ms.

### ~~BUG-P2-011 — Public product search joins the whole catalogue first (Critical)~~

- **Problem:** `GET /product/search-product?name=` (no login needed) joins variants,
  discounts and subcategories for all 275k products and only then filters by
  name. One search takes 19.8 s, so anyone can slow the server down with it.
- **Where:** `src/controller/product.controller.js:1239` and `:1275`.
- **How to fix:** `$match` on the name first, `$limit: 20`, then the joins. Use the
  same indexed search as BUG-P2-004, require 2–3 characters, and put a rate limit
  on the route.
- **Target:** under 100 ms.
- **Fixed:** the public search matches the name by word prefix (`searchWords`)
  and barcode/sku/slug by prefix, each its own indexed query, limited to 50
  before the joins; `searchWords` never leaves the API; the route is rate
  limited (`searchLimiter`, 120 a minute per caller). `name=saree` 40 ms,
  `barCode=1` 10 ms.

### BUG-P2-012 — Courier-return list returns every product (Critical)

- **Problem:** the filter `courierReturn: { $exists: true, $ne: null }` matches
  every product, because the field is an empty array `[]` by default. So it
  returns all 275k products and 496k variants (10 s each) and crashes Node.
- **Where:** `src/controller/curierReturn.controller.js:88` and `:95`.
- **How to fix:** filter with `{ "courierReturn.0": { $exists: true } }` (the array
  has at least one item), and add a limit with keyset paging.

### BUG-P2-013 — Account transaction history has no limit (Critical)

- **Problem:** `GET /transaction/account-transaction/:accountId` returns every row
  of the account. An account with 91k rows takes 0.9 s; the cash account has
  1.04M rows, 11 times more, which runs the API out of memory.
- **Where:** `src/controller/createTransition.controller.js:250`.
- **How to fix:** add a limit with keyset paging on `createdAt`. The index
  `{ tenantId, account, createdAt }` already exists.

### BUG-P2-014 — Stock reports add up the whole catalogue (High)

- **Problem:** stock-details, stock, low-stock and size-color-stock join variants
  for every product and sort huge results in memory. Stock-details never
  finishes; size-color-stock fails with "`$push` used too much memory".
- **Where:** `src/controller/report.controller.js` (the four stock reports) and
  the dashboard inventory widgets.
- **How to fix:**
  1. Page the products before the variants `$lookup`.
  2. Keep stock and stock-value totals per product (and per shop), updated
     whenever stock changes.
  3. Low stock: keep a `stockAlert` flag and index `{ tenantId: 1, stockAlert: 1 }`.
- **Target:** under 1 s.

### BUG-P2-015 — Product ledger unwinds every sale line (High)

- **Problem:** to show one product's history, the report unwinds every line of
  all 1.1M sales. 11 s and 409 database calls.
- **Where:** `src/controller/report.controller.js:1886` (`/report/product-ledger`).
- **How to fix:**
  1. Add `salesSchema.index({ tenantId: 1, "searchItem.variantId": 1, date: -1 })`
     (and the same for `searchItem.productId`), plus the purchases index from BUG-P2-007.
  2. `$match` on the product/variant before `$unwind`, and again after it.
  3. Require a date range.
- **Watch out:** the tested version did not return exactly the same rows as the
  current report. Compare the results before you ship it.
- **After the tested fix:** sales part 6.9 s → 3.5 s; purchases 0.9 s → 0.24 s.
  This index makes sale saves about 6 % slower, the most of any index here.

### BUG-P2-016 — Push-sales report pulls 375k lines into Node (High)

- **Problem:** the report loads 375k sale lines, 191k orders and 253k products into
  Node and ranks them in JavaScript. 51 s and 575 database calls.
- **Where:** `src/controller/report.controller.js:4887`, `:4904`, `:5088`.
- **How to fix:** add up the sold quantity per product inside MongoDB (`$group`),
  then `$sort` and `$limit: 50`, on the date-indexed range (BUG-P2-002). Return only
  the top N.
- **After the tested fix:** 30 days 0.6 s; 2 years still 11.5 s (needs a summary table).

### BUG-P2-017 — Purchase and supplier reports read every purchase (High)

- **Problem:** purchase-product and purchase-summary unwind every purchase line of
  the shop before filtering by date; they never finish. Supplier payments have
  no date index.
- **Where:** `src/controller/report.controller.js:492` (purchase-product,
  purchase-summary, purchase-invoice, supplier-payment, supplier-ledger).
- **How to fix:**
  1. `$match` the date range before `$unwind`.
  2. Add `supplierDuePaymentSchema.index({ tenantId: 1, date: -1 })`.
- **After the tested fix:** supplier-payment 30 days 0.4 s.

### BUG-P2-018 — Stock-adjust and sales-return reports have no index (High)

- **Problem:** `/invoice/overallStock` sorts all stock adjustments without an
  index (41 s); the product sales-return reports scan every return (14 s).
- **Where:** `/invoice/overallStock`, `/report/product-sales-return`,
  `/report/product-sales-return-summary`, `/report/stock-adjustment`.
- **How to fix:**
  1. Add `stockAdjustSchema.index({ tenantId: 1, createdAt: -1 })` and page overallStock.
  2. Add `salesReturnSchema.index({ tenantId: 1, date: -1 })`.
- **After the tested fix:** overallStock 41 s → 36 ms; sales-return 30 days 1.3 s.

### BUG-P2-019 — Dashboard customer widgets: 1,145 database calls (High)

- **Problem:** the customer and payment widgets read all 330k customers and run one
  query per row in a loop. `/dashboard/inflow-transaction-summary` takes 42 s
  with 1,145 database calls.
- **Where:** `src/controller/dashboard.controller.js:389` (inflow-transaction-summary,
  customer-summary, customer-due-payment-summary, day-cash-summary,
  transaction-summary).
- **How to fix:**
  1. Add `customerPaymentRecivedSchema.index({ tenantId: 1, createdAt: -1 })` and
     `{ tenantId: 1, customer: 1, createdAt: -1 }`.
  2. Replace the per-row loop with one `$group` aggregate.
  3. Cache the customer counts.
- **After the tested fix:** payments for 30 days 203 ms → 28 ms.

### BUG-P2-020 — Every list page counts the whole collection (High)

- **Problem:** each page of the product lists runs `countDocuments` with a
  case-insensitive "contains" regex over 275k products (0.5–0.8 s per page,
  up to 4.8 s for the endpoint).
- **Where:** `src/controller/product.controller.js:830` (`/product/productperpage`),
  `/product/all-single-variant-products`, `/stock/getallmultiplevariant`.
- **How to fix:** fetch `limit + 1` rows and return `hasNextPage` instead of a
  total; search by prefix or `$text` (as in BUG-P2-004).
- **Watch out:** the screen can no longer show "page 3 of 5,500".
- **After the tested fix:** 74 ms → 0.8 ms.

### BUG-P2-021 — Deep product-list pages use `skip` (High)

- **Problem:** the last page of the product list reads and skips 275k entries
  (0.3 s), and gets slower as the catalogue grows.
- **Where:** `src/controller/product.controller.js:715`.
- **How to fix:** keyset paging with `productSchema.index({ tenantId: 1, createdAt: -1, _id: -1 })`.
- **After the tested fix:** 3.4 ms on any page.

### BUG-P2-022 — Variant duplicate check reads all variants (High)

- **Problem:** before saving a variant, the duplicate check searches `variantName`,
  which has no index, so it reads all 496k variants. Every variant create and edit
  takes 0.6 s.
- **Where:** `src/validation/variant.validation.js:74` (`ensureUniqueVariantFields`).
- **How to fix:** add `variantSchema.index({ tenantId: 1, variantName: 1 })`
  (`sku` and `barCode` already have one).
- **Target:** under 5 ms.

### BUG-P2-023 — Track-order has no `invoiceId` index (High)

- **Problem:** looking up one order by its invoice id reads all 220k orders (0.3 s).
  The public shop tracking page and the SteadFast courier webhook use it too.
- **Where:** `src/controller/order.controller.js:632`, `:731`,
  `src/controller/shopOrder.controller.js:259`, `SteadFastCourier.js:128`.
- **How to fix:** add `orderSchema.index({ tenantId: 1, invoiceId: 1 })`.
- **Target:** under 5 ms.

### BUG-P2-024 — Due-SMS "send all" loads every customer at once (High)

- **Problem:** `POST /sms/due-sms/send-all` loads 313k customers into one array
  (1.6 s and a lot of memory), then queues one job per customer.
- **Where:** `src/controller/sms.controller.js:158`.
- **How to fix:** select only customers with a due greater than 0, read them with
  a cursor in batches of 1,000–5,000, and queue each batch.

### BUG-P2-025 — Orders have no date or status index (Medium)

- **Problem:** the order status and order summary endpoints read all 220k orders
  (0.4–0.8 s).
- **Where:** `src/controller/invoice.controller.js:403` and `/order/getorderstatus`,
  `/order/getordercountandamount`, `/order/datewiseordersummary`,
  `/invoice/order-status`.
- **How to fix:** add `orderSchema.index({ tenantId: 1, createdAt: -1, _id: -1 })`
  and `orderSchema.index({ tenantId: 1, orderStatus: 1, createdAt: -1 })`.
- **After the tested fix:** 30 days 0.86 s → 0.5 s; status counts 0.45 s → 0.22 s.

### BUG-P2-026 — Audit purge deletes a million rows in one go (Medium)

- **Problem:** the purge job keeps 30 days but the TTL index keeps 180, so its
  first run deletes about 1M audit rows in a single `deleteMany`. It also runs on
  every server start (every deploy).
- **Where:** `src/jobs/purgeAuditLogs.job.js:20`.
- **How to fix:** either let the TTL index do the work (set it to the 30-day
  policy) or delete in batches of 1,000–5,000 by `_id`. Don't run it at startup.
- **After the tested fix:** 12 ms per 5,000-row batch.

### BUG-P2-027 — Every sale empties the caches (Medium)

- **Problem:** each sale invalidates the product, report and dashboard caches, so
  the cache rarely helps: product list hit rate 90 % → 24 % while selling, and
  the sales-invoice report 0 % (each miss took 122 s). The cache version keys
  never expire.
- **Where:** `src/utils/cache.util.js:69` (`incr` with no expiry) and `:77-85`.
- **How to fix:** only invalidate what the sale really changes (a sale today
  doesn't change last month's report), and give the version keys an expiry (`EX`).

### BUG-P2-028 — Three smaller lists have no paging (Medium)

- **Problem:** three lists return everything: customer advance payments (16.5k
  rows, 80 ms), `/invoice/pushwebsalesvariant` (496k variants, 1.4 s) and
  `/sales-return/allsalesreturn` (33k returns, 250 ms).
- **Where:** `/customer/get-customer-advance-payment-reviced`,
  `/invoice/pushwebsalesvariant`, `/sales-return/allsalesreturn`.
- **How to fix:** limit plus keyset paging with `{ tenantId: 1, createdAt: -1, _id: -1 }`.

### BUG-P2-029 — Duplicate and unused indexes (Low)

- **Problem:** the tenant plugin adds `{ tenantId: 1 }` to every collection, even
  where another index already starts with `tenantId`. That is 25 useless indexes
  (59 MB). Also, the size chart's unique `slug` index is never created, because
  `slug` is declared twice.
- **Where:** `src/tenancy/tenantPlugin.js`, `src/models/sizeChart.model.js`.
- **How to fix:** drop the single `{ tenantId: 1 }` where a compound index starts
  with `tenantId`; declare `slug` once in sizeChart, as unique. Check production
  index usage (`$indexStats`) before dropping anything.

## Not tested yet

The audit found places the test run never measured, so there may be more bugs:

- The invoice transaction summaries, the orders "invoicewise" branch, the shop
  (storefront) paths and the `updateMany` calls on size chart and discount.
- Profit reports over 1–2 years: they were stopped at 60 s, so the real time is unknown.
- The POS search fix (BUG-P2-004) has to be re-measured with prefixes that match products.

<!-- PHASE2:END -->
