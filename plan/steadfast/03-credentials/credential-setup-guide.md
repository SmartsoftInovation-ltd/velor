# Credential Setup Guide

> Phase 3 · Back to [credential-inventory.md](credential-inventory.md)

## A. For a seller (production)

1. Sign in to the Steadfast merchant portal (`https://steadfast.com.bd/login`) with **your own** account.
2. Open **Tools > API** (`/user/api`). Create a key pair named "Velor" (up to 5 pairs are allowed) and copy the **API Key** (32 characters) and **Secret Key** (24 characters). KYC must be approved first, or booking stays on hold (`403`).
3. In our dashboard: **Website Management → Courier → Courier Settings → Steadfast**.
4. Paste both keys → **Save** → **Test connection**. You should see your Steadfast balance.
5. Click **Generate webhook token**, copy the token and the **Webhook URL** shown.
6. In the Steadfast portal open **Tools > Webhook** (`/user/webhook/add`). There is **one callback URL per account**: if one is already set and it is not ours, find out who uses it before replacing it. Paste our URL (https) as the Callback URL and the token as the auth token. Save. Steadfast uses the token for the `Bearer` header and to sign each body (`X-Signature`).
7. Back in our dashboard, switch **Enabled** on. The health badge turns green; "Webhook: waiting for first event" changes to "active" after the first status change.

If the test says **"Keys rejected"**: do not retry repeatedly. Steadfast locks the key for 60 minutes (`429`, even with correct keys) after ten failures in five minutes (S4). Re-copy the keys and try once.

## B. Environments

| Environment | Steadfast account | Keys entered by | Booking |
|---|---|---|---|
| Local development | none | — | Mocked (nock / stub). Never put real keys in `.env` or the local DB |
| CI | none | — | nock with network disabled |
| UAT | **Dedicated test merchant account** (requested from Steadfast, Q1; there is **no sandbox**, S4). Until it exists: production account of an internal test store with `bookingEnabled=false`, KYC approved | QA lead | Only with QA lead approval; each real test parcel recalled the same day with a return request (allowed only before delivery, ADR-015) or via support, and logged in the release notes |
| Production | Each seller's own | Seller (or platform support on request) | Live |

## C. Validation procedure (after any credential change)

1. Test connection → 200 + balance.
2. `GET /ping` via the health endpoint → reachable.
3. Book nothing; check **Integration logs** shows the `get_balance` call with status 200 and **no key values** in the log body.
4. If webhook token changed: ask the seller to update the portal, then watch for the next webhook. The portal has no "Send test" button (S4); check that the first delivery verifies (Bearer + `X-Signature`).

## D. Rotation

| Credential | Procedure |
|---|---|
| API key + secret | Create a **new** key pair in SF Tools > API (up to 5 allowed) → paste both in our settings → Test → revoke the old pair in the portal. This gives an overlap with no failed calls. If the old pair is revoked first, queued jobs fail with 401 and are retried automatically once the new keys are saved (auth-failed pause lifts on save) |
| Webhook token | Generate new token in our UI → our endpoint accepts **old and new** for 48 h → seller updates portal → old token expires automatically |
| Portal password | Seller's responsibility; unrelated to our system |

## E. Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Test → "Keys rejected" (401) | Wrong/rotated keys, or another merchant's keys | Re-copy; check account |
| Test → "Account restricted" (403) | KYC not submitted / needs resubmitting, or account inactive at SF | Submit KYC in the portal (`/user/kyc`); contact Steadfast 09678045045 |
| Test → "Too many attempts" (429) | Lock-out after repeated failures | Wait 60 min, then one attempt |
| Test → "Steadfast unreachable" | Outage or our egress blocked | Check `/ping`; check server outbound HTTPS |
| No webhooks arriving | URL/token not saved in portal, `API_PUBLIC_URL` wrong, firewall | Compare URL; check Integration logs for 401s (token mismatch) |
| Webhooks 401 | Token mismatch, or `X-Signature` mismatch (token changed in the portal but not here, or body altered by a proxy) | Regenerate token, update portal; make sure no proxy rewrites the body. Steadfast does not retry 4xx |
| Bookings fail with duplicate invoice for new orders | Two stores share one SF account with clashing prefixes | One SF account per store |
