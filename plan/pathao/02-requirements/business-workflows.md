# Business Workflows (Pathao)

> Back to [README](../README.md). Shared workflows W1–W8: [../../steadfast/02-requirements/business-workflows.md](../../steadfast/02-requirements/business-workflows.md). Pathao differences only.

## PW1 Connect Pathao (once per store)

1. Owner opens Courier Settings → Pathao, chooses Sandbox, enters the sandbox credentials from Pathao's page, tests, books a sandbox parcel.
2. Switches to Live, enters the live client id/secret and portal login, tests, picks the pickup store.
3. Copies the Velor webhook URL into Pathao → Developer's API → Webhook Integration, copies Pathao's Secret and integration secret into Velor.
4. Ticks all events incl. the 3 return events, presses TEST for each; Velor shows "Last webhook: just now".

## PW2 Book with Pathao

Order `CourierPending` → Ready to Ship → choose Pathao → modal pre-filled (store, weight 0.5, city auto-matched) → staff pick zone (quote appears) → Book → consignment id shown. If "Checking with Pathao", staff do nothing; Velor resolves or asks within 30 min.

## PW3 Unconfirmed booking

Needs attention → "Pathao did not confirm order INV-1001" → staff search the Pathao portal for merchant order id INV-1001 → "Found it" + consignment id, or "Not in Pathao — book again".

## PW4 Delivery and return

Events arrive → shipment moves; on `order.returned` the shipment shows "Returning"; on `order.returned-to-merchant` warehouse confirms items → stock-in.

## PW5 Password change at Pathao

Owner changes the Pathao portal password → (days later) token refresh fails → banner "Pathao refused the login" → owner enters the new password → test → bookings resume.
