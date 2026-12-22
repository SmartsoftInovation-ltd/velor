# Credential Setup Guide (Pathao)

> Back to [README](../README.md). For store owners and support staff.

## Sandbox

1. Log in to `https://merchant.pathao.com` → Developer's API. Copy the sandbox client id, client secret, username and password shown there.
2. Velor → Courier Settings → Pathao → Environment **Sandbox** → paste the four values → Save → **Test connection**.
3. Pick a store from the list (sandbox stores). Book one order; a `SANDBOX` badge marks it.

## Live

1. In the Pathao portal → Developer's API, copy your **live** client id and client secret.
2. Velor → Courier Settings → Pathao → Environment **Live** → client id, client secret, your Pathao **login email and password** → Save → Test connection.
3. Choose your pickup store. A new store needs about one hour of Pathao approval before it appears.

## Webhook

1. Copy the webhook URL shown on the Velor card (`https://<api host>/api/v1/hooks/pathao/<your key>`).
2. Pathao portal → Developer's API → Webhook Integration → paste it as Callback URL; set a Secret (or copy the one shown).
3. Copy the Secret into Velor "Webhook secret" and the 36-character value Pathao asks you to return into "Integration secret".
4. Tick **all** events, including **Return Id Created**, **Return In Transit** and **Returned To Merchant**.
5. Press TEST on each event; the Velor card must show "Last webhook: just now".

## Platform team (CI / local)

Put the sandbox values in the CI secret store as `PATHAO_SANDBOX_CLIENT_ID`, `PATHAO_SANDBOX_CLIENT_SECRET`, `PATHAO_SANDBOX_USERNAME`, `PATHAO_SANDBOX_PASSWORD`. Never commit them; the sandbox contract tests skip when they are empty. Template: [environment-variables.example](environment-variables.example).

## When something changes

| Change | Do |
|---|---|
| Pathao portal password changed | Enter the new password in Velor and test |
| Switched Pathao account | Enter all four values; Velor drops the old tokens automatically |
| Webhook Secret changed | Update Velor within 48 h (old value still accepted for 48 h) |
