# User Stories (CarryBee)

> Shared stories (lists, timeline, logs): [Steadfast user stories](../../steadfast/02-requirements/user-stories.md).

## Store owner

- **US-CB-1** As a store owner, I paste my CarryBee sandbox credentials, test them, and see "Connected (sandbox)". *AC:* FR-CB-CM-1, -3.
- **US-CB-2** As a store owner, I create a CarryBee pickup store from my outlet's details and see it as "Waiting for approval" until CarryBee approves it. *AC:* FR-CB-CM-5, -4.
- **US-CB-3** As a store owner, I copy the webhook URL and secret into CarryBee, paste back the integration header, and see "Webhook connected" after CarryBee's check. *AC:* FR-CB-CM-6, -7.
- **US-CB-4** As a store owner, I switch to live after the checklist and re-enter my live credentials. *AC:* FR-CB-CM-2, -9.

## Order manager

- **US-CB-5** I book one order and see the consignment ID, delivery fee and COD fee at once. *AC:* FR-CB-SH-1, -3.
- **US-CB-6** When the address cannot be matched to a CarryBee area, I pick city, zone and area myself before booking. *AC:* FR-CB-SH-2.
- **US-CB-7** I book 200 orders and watch them turn "Booked" as CarryBee reports each one; failed ones show why. *AC:* FR-CB-SH-4, -5, -7.
- **US-CB-8** I cancel a parcel that has not been picked up, giving a reason, and see it become "Cancelled" when CarryBee confirms. *AC:* FR-CB-RT-1.
- **US-CB-9** A customer wants to return a delivered item; I request a return pickup and later confirm the items are back in stock. *AC:* FR-CB-RT-2, -5.
- **US-CB-10** A customer wants a different size; I create an exchange that delivers the new item and collects the old one with the price difference. *AC:* FR-CB-RT-4.

## Accounts

- **US-CB-11** I see per-parcel CarryBee fees, collected COD, and which parcels CarryBee has paid (invoice id). *AC:* FR-CB-MN-1..3.

## Platform operator

- **US-CB-12** I see each tenant's CarryBee health (auth, store, webhook, signature mode) and can promote a proven signature mode. *AC:* [signature-verification](../04-api-guide/webhooks/signature-verification.md).
