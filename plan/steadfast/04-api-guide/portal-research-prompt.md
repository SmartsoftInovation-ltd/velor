# Prompt for Claude in Chrome: Steadfast portal API research

> [API guide](README.md) · Use after a person has logged in to the Steadfast merchant portal themselves. Purpose: close the gaps U1–U16 in [unverified-information.md](unverified-information.md).
>
> Used on 2026-12-22. Result: [sources/courier-api-report-2026-12-22.md](sources/courier-api-report-2026-12-22.md) (source S4). Re-run before Sprint 3 to catch changes in the portal guide.

Paste everything below the line into Claude in Chrome, with the logged-in portal tab open.

---

I am logged in to the Steadfast Courier merchant portal (portal.packzy.com / steadfast.com.bd) in this tab. Research the portal and report everything about its API integration. This is **read-only research**.

## Hard rules

1. **Do not create, edit, cancel or return any parcel.** Do not click Submit, Save, Create, Confirm, Delete, Generate, Regenerate or Request on any page.
2. **Do not regenerate or reset API keys or tokens.** The keys are in live use.
3. **Never copy or write any secret value.** For an API key, secret key, webhook token or password, write only `<present, N characters>`. Never put one in a screenshot or the report.
4. Do not change any setting, address, payment method or profile field.
5. Customer names, phones and addresses in existing parcels: do not copy them. Describe the field and replace values with `<redacted>`.
6. If a page asks for confirmation or a payment, stop and tell me.

## What to find

Visit every menu item. Look especially at sections named API, Developer, Integration, Settings, Webhook, Callback, Documentation or Help.

For each item, write what you found and the exact page (menu path and URL path, without query strings that contain tokens):

1. **API docs inside the portal.** Base URL, every endpoint (method, path, request fields with type/required/limits, example response), and any endpoint not in the public docs (cancel, edit, pickup addresses, coverage areas, delivery charge, fraud check, stats).
2. **Authentication.** Header names, whether there is more than one key pair, IP allow-listing, key expiry, lock-out rules.
3. **Sandbox / test mode.** Is there a test environment, test keys or a test toggle?
4. **Webhooks / callback URL.** Where it is configured, which fields (URL, auth token, events), the event list, the payload example for each event, the signature header or token format, retry policy, timeout, source IPs, and whether there is a "send test" button (do not press it; just note it).
5. **Bulk order.** Exact request body (JSON array or `{"data": "<json string>"}`), maximum per request, and the per-item response format.
6. **Cancel / edit consignment.** Is it possible in the portal, in which statuses, and is there an API for it?
7. **Status list.** Every delivery status shown in the portal, with its meaning and the order they occur.
8. **Tracking.** The tracking event types and what each means.
9. **Return requests.** When a return can be requested, fees, and the statuses.
10. **Payments / COD.** Payment list fields, what `total`, `amount`, `charges` and `due_bills` mean, the payout schedule, and the timezone of dates.
11. **Delivery charges.** The charge plan (inside/outside Dhaka, weight slabs, COD charge %) and whether the per-parcel charge is visible.
12. **Validation rules.** Phone format, address length, name length, COD min/max, invoice uniqueness rules, and any error codes or messages shown.
13. **Rate limits** stated anywhere.
14. **Pickup addresses / stores.** How they are managed and whether an ID is shown that the API uses.
15. **Account limits.** KYC, restrictions, or anything that blocks API use.

## Output

Return one Markdown report:

- A table: `# | Topic | Finding | Source (menu path / URL) | Confidence (seen in docs / seen in UI / inferred)`.
- Then one section per endpoint, with method, path, request fields, a response example (with every value that is a secret or personal data replaced by a placeholder).
- A final list: "Not found in the portal", one line per topic above that you could not find.

Do not guess. If something is not shown in the portal, say "not found".
