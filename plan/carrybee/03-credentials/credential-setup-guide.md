# Credential Setup Guide (CarryBee)

> For sellers and the support team. UI details: [configuration-ui](../09-dashboard-api-integration/configuration-ui.md).

## Sandbox (first)

1. Log in to `https://merchant.carrybee.com`. Open account menu > **API Integration** > Credentials. Switch to **Sandbox**.
2. In Velor: Courier → Courier Settings → **CarryBee**. Environment: **Sandbox**.
3. Copy **Client ID**, **Client Secret**, **Client Context** one by one into the three fields. Save.
4. Press **Test connection**. Expected: "Connected (sandbox). 0 stores" or the store list.
5. **Stores**: press **Create store**, pick your outlet, choose City → Zone → Area, save. Wait until it shows "Approved".
6. **Webhook**: press **Generate secret**, copy it. In CarryBee, open API Integration > Webhooks > **Add Webhook**: paste our **Webhook URL** and the **secret**, tick all events, sandbox switch **on**. Copy the **integration header value** CarryBee shows into Velor's "CarryBee integration header" field and save in Velor **first**. Then save the form in CarryBee. Velor shows "Webhook check passed".
7. Book one test order and cancel it.

## Live

1. In Velor, set Environment to **Live** (confirm: this clears the sandbox values).
2. In CarryBee, switch Credentials to **Live** and copy the three values; save and test.
3. Create or pick the live store; wait for approval.
4. Add a second CarryBee webhook with the sandbox switch **off**, same URL; generate a new secret in Velor for it and repeat the header step.

## When the test fails

| Message | What to do |
|---|---|
| "CarryBee rejected the credentials" | Check you copied the set for the **same** environment as the Velor setting. Do not retry many times; lock-out rules are unknown |
| "No approved store" | Create a store or wait for CarryBee approval |
| "Webhook check not received" | The integration header in Velor must be saved **before** saving in CarryBee; check the URL has no extra spaces |
