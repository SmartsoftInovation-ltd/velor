# Steadfast courier runbook

How to roll the Steadfast courier (courierV2) out store by store, watch it, and roll it back.
Commands run from `backend/`. Nothing here prints a key or a token; keep it that way when you paste output.

Tools used below:

| Command | What it does |
|---|---|
| `npm run migrate -- --tenant <slug>` | Runs the default migrations for one store (021, 022, 023, 025). 024 is never in the default run. |
| `npm run courier:check -- --tenant <slug>` or `-- --all` | Read-only reconciliation JSON per store. Exit 1 when any store is not `ok`. |
| `npm run courier:flag -- --tenant <slug> --on` or `--off` | Switches `courierV2` for one store and writes an audit entry. Prints `{ tenant, courierV2 }`. |
| `npm run courier:rehearse` | The rollback rehearsal, on a local copy only (section 9). |

`courier:check` fields: `legacyOrders`, `legacyShipments`, `orphanLegacyShipments`, `backfillMatches`, `bookedWithoutConsignment`, `ordersWithTwoActive`, `ordersWithTwoLiveParcels`, `duplicateConsignments`, `ok`. `legacyShipments` counts only legacy parcels whose order still exists and is still a Steadfast order. `orphanLegacyShipments` is informational and not part of `ok`: legacy parcels whose order was deleted or is no longer Steadfast. Of the rest, everything except `legacyOrders` must be 0 or true. `ordersWithTwoLiveParcels` is the "duplicate parcels" number: a cancelled or failed first attempt followed by a booked second attempt is a legitimate rebook and does not count.

## 0. Global switch (`COURIER_ENABLED`)

Courier management exists only where `COURIER_ENABLED=true` (any case). Unset, or any other value, means off, so the same build ships to every branch and the env decides.

Off:

- Every courier HTTP surface answers 404 `Not found`, before auth: `/courier/*`, `/shipments/*`, `/courier-return/*`, `/courier-finance/*`, `/courier-locations/*`, `/merchant/*`, the Steadfast and Pathao webhooks under `/hooks`, the order screens' courier lists (`/order/getcourierinfo`, `/order/getallcourierpendingorder`, `/order/couriersendedorders`), `/invoice/courier-sendinfo`, and the platform console's `/platform/tenants/:id/courier/*` and courier settings sections.
- No courier cron registers (poll, batch sweep, health and alert mail, nightly, provider probe, reconcile sweep), the API does not start the courier events bridge, and `npm run worker:courier` exits without starting a worker.
- `getFeatures` reports `courierEnabled: false`, `couriers.pathao/steadfast: false` and `courierV2: false` whatever the store saved; the dashboard hides every courier menu, page, Store Settings card, Platform Console courier control and order action from that one flag.

On: everything below applies unchanged. Turning it on for production: set `COURIER_ENABLED=true` on the API and the courier worker, then restart both. Turning it back off is the same with the variable removed. Stored courier settings and shipments are kept either way.

## 1. Deploy order

1. Deploy the API with `COURIER_ENABLED=true` (section 0) and every store's `courierV2` off. Check `/healthz` is green.
2. Deploy the courier worker as its own service, same image, command `npm run worker:courier` (Dokploy). Without it nothing is polled, booked in bulk or synced.
3. Re-run `createTenantIndexes` (migration 003's function; `npm run migrate` does it) so the Sprint 4 to 6 indexes exist, including the partial poll indexes on Shipment.
4. Restart the API and the courier worker together. The Redis channel name from `courierEvents.channel()` changed in Sprint 6 (Task 8): an API and a worker on different builds do not hear each other, so live updates and settings invalidation would stop until both run the new build.
5. Set the optional env values you want (all have defaults):
   - `COURIER_COD_CSV_CAP`: row cap of the COD CSV export.
   - `COURIER_BALANCE_CACHE_SEC`: how long the Steadfast balance is cached.
   - `COURIER_POLL_CRON` (default every 5 minutes, `off` stops polling), `COURIER_POLL_BATCH`, `COURIER_BATCH_SWEEP_CRON` (default every 10 minutes, `off` disables), `COURIER_WEBHOOK_CEILING_PER_MIN` (1200), `COURIER_WEBHOOK_RATE_PER_MIN` (120, the unauthenticated failure budget), `COURIER_WEBHOOK_UNKNOWN_PER_IP` (300 requests per IP per 15 minutes to a key that matches no live store, or a cancelled one; past it those keys get 429 instead of 404 for the rest of the window, while a live store's key from the same IP is never counted or blocked), `COURIER_ALERT_EMAIL` (`off` disables alert mail).
   - `COURIER_LEGACY_RETIRED` stays unset until section 6.
6. Take a Mongo snapshot of `orders`, `tenantsettings`, `merchants`, `courierreturns` and the courier collections before the first migration.

## 2. Per-tenant migrations

Run for each store, one at a time:

```
npm run migrate -- --tenant <slug>
```

This applies 021 (indexes), 022 (one `source: "legacy"` Shipment per Steadfast order the old screen booked, with `skipped.rebooked` for orders re-booked on the old screen), 023 (`courier-delivery:add` and `courier-return:add` for everyone who could `edit`) and 025 (repairs legacy shipments that were already final at import, and stamps `keyHash`). 024 is opt-in and never runs here (section 8).

Rules:

- Rehearse 022, 023 and 025 on a copy of the data first. `npm run courier:rehearse` does it end to end on a local database (section 9).
- Never run 025 with `--force`. It repairs only what has not been repaired; a forced re-run can move parcels that became final after the switch back to "imported".
- Read the migration's result (printed as JSON, also stored in the `migrations` collection): it carries the counts and a `down` note.
- After 022, run `npm run courier:check -- --tenant <slug>`: `backfillMatches` must be `true`.

## 3. Pre-flip checklist, per store

- [ ] Steadfast KYC approved on the store's account.
- [ ] The portal callback URL is the URL shown in the dashboard WebhookPanel (Q13). One URL per Steadfast account: it replaces whatever was there.
- [ ] Q14 confirmed: the account the store connected is the one it ships with.
- [ ] Review stores that share one Steadfast account before `uniqueKey` is enabled (R7). Migration 025 reports a key another store holds as `"keyHash": "duplicate"`; sort those out first, otherwise the second store's next key save is refused.
- [ ] `npm run courier:check -- --tenant <slug>` prints `"ok":true`.
- [ ] Legacy cancelled and partially delivered parcels are restocked through the legacy screen before the flip (re-review 1 N3). Imported final parcels are never received again by the new screens, so stock that is not put back now stays out.
- [ ] `keyHash` is present for the store: the 025 result says `"keyHash": "present"` or `"stamped"`. `"duplicate"` means another store holds the same key (see the R7 item above); `"none"` means the store has no key yet.
- [ ] The owner has an email address. Alert mails (NO_SUCCESS_2H, BULK_FAILURE_RATE, WEBHOOK_UNSIGNED, WEBHOOK_SILENT) go to the owner only (Task 10).
- [ ] Test connection succeeds in Courier Settings.

Notes for the person flipping:

- The webhook URL path contains the store's hook key, so the key shows up in access logs. It is a routing id, not a secret. Authentication is the Bearer token plus the HMAC `X-Signature` over the raw body. Do not paste a Bearer token or a signature anywhere.
- Legacy webhook limits (stores with `courierV2` off): an in-memory per-IP limit of the global numbers, plus the 1,200 per minute ceiling per store (`COURIER_WEBHOOK_CEILING_PER_MIN`). A store that knows the URL but not the token cannot use up the ceiling for Steadfast's signed deliveries.

## 4. Pilot

1. Flip the pilot stores: `npm run courier:flag -- --tenant <slug> --on`. The legacy booking routes now proxy to the new service for them; `COURIER_LEGACY_PROXY=false` stops the proxying without a deploy.
2. Watch for 48 hours (migration-strategy section 4 step 8):
   - API error rate and `unknown_booking` count (a growing count means Steadfast timeouts or 5xx).
   - Webhook authentication failures (401) and rate-limit answers (429) per store.
   - Hours since the last signed webhook per store (`WEBHOOK_SILENT` at 24 h).
   - Steadfast 429 lock-outs, queue depth of `worker:courier`.
   - Alerts `NO_SUCCESS_2H` and `BULK_FAILURE_RATE` in Courier Settings and in the owner's mailbox.
   - First-pass call volume of legacy final parcels: the first poll after the flip asks Steadfast about every imported parcel once. Expect one burst, then silence for final ones. A steady stream means `importedFinal` is not set (rerun the check, read the 025 result).
3. Daily: `npm run courier:check -- --all`. `ordersWithTwoLiveParcels` must be 0 every day. A non-zero value is a P1: cancel one parcel in the Steadfast portal and file a bug with both consignment ids.
4. Exit criteria: two weeks, zero duplicate parcels, zero cross-tenant incidents, no P1 bugs.

## 5. General availability

Flip every remaining store with the same command, a few at a time. Two weeks stable (zero duplicate parcels, `courier:check` ok everywhere, no open P1). Fill in `courier-readiness-report.md` as you go.

## 6. Retirement

1. Set `COURIER_LEGACY_RETIRED=true` on the API and restart it. The old courier routes answer 410 `LEGACY_RETIRED` for every store.
2. Keep that window for one release, at least 2 weeks. Watch the 410 counts in the access logs: a store that keeps hitting the old URLs has a bookmark or an old tab to fix.
3. Unsetting the variable and restarting brings the old routes back (rollback for this stage).

## 7. Removal

Merge the local branch `sprint-06-legacy-removal` (the repository owner does this; it is never pushed by the agents) and deploy. After this the legacy handler, the legacy screens and the Merchant routes are gone, and `COURIER_LEGACY_PROXY` and `COURIER_LEGACY_RETIRED` do nothing.

## 8. Migration 024 (purge Merchant secrets)

Irreversible. Take a Mongo backup first, then per store:

```
npm run migrate -- --tenant <slug> --only 024-purge-merchant-secrets --confirm-irreversible
```

Without `--confirm-irreversible` the runner refuses. 024 is never part of `npm run migrate` on its own.

## 9. Rollback, per stage

| Stage | Switch | Data impact |
|---|---|---|
| Polling misbehaves (any stage) | `COURIER_POLL_CRON=off` on the API, restart. Optionally stop `worker:courier`. | None. Shipments keep their last state; polling resumes when the variable is removed. |
| A store has problems after the flip | `npm run courier:flag -- --tenant <slug> --off`. The store is out of the poll list at once and the legacy screens return. | Parcels booked through the new path keep `order.courier` filled, so the old screens still show them. |
| The legacy proxy misroutes | `COURIER_LEGACY_PROXY=false`, restart. Old routes run the old handler again, untouched. | None. |
| Steadfast incident | `COURIER_STEADFAST_ENABLED=false`, restart API and worker. Every call stops, booking answers 503 `COURIER_DISABLED`, the UI shows a banner. | None. |
| Retirement (410) | Unset `COURIER_LEGACY_RETIRED`, restart. | None. |
| Removal | Revert the deploy (git). | Only 024 cannot be undone (the Merchant secrets are gone by design). |
| Migrations 022, 023 | `022.down` and `023.down` (exported by the migration files) delete the legacy shipments and take back the added grants. Use them on a copy only, through the `courier:rehearse` logic. In production, flag the store off instead. | `022.down` deletes every `source: "legacy"` Shipment and its events and unsets `order.courier.shipmentId` and `consignmentId` on those orders. |

### The rollback rehearsal

```
REHEARSAL_MONGO_URI=mongodb://127.0.0.1:27018/velor_rehearsal \
REHEARSAL_REDIS_URL=redis://127.0.0.1:6380/5 \
npm run courier:rehearse
```

It refuses to start unless every host is local and the database name holds "rehearsal" or "test". It starts the Steadfast stub in-process and works on a store called `rehearsal-store`, which it drops at the end. A single-node replica set (the perf stack) is reached directly; no `directConnection` option is needed in the URI.

Steps: seed (20 legacy Steadfast orders with spread statuses, 2 Pathao orders, roles) then snapshot, migrate (021, 022, 023, 025), check, flag on with one poll and drain against the stub, legacy data kept, flag off (the store leaves the poll list), poll cron off registers nothing, reverse (`023.down` then `022.down`, then order statuses, stock, grants and Pathao orders must equal the snapshot), cleanup. The last line is `REHEARSAL PASSED` or `REHEARSAL FAILED at <step>`. Attach the output to the readiness report.

## 10. Alerts

Alerts show in Courier Settings and go to the store owner by mail (`COURIER_ALERT_EMAIL=off` mutes the mail). Cleared automatically when the cause is gone.

| Alert or symptom | Check | Action |
|---|---|---|
| Store auth failed (`COURIER_AUTH_FAILED`) | Integration logs: 401 on which operation | Ask the seller to re-enter both keys and test the connection. Never retry for them: ten failures in five minutes make Steadfast lock the key for an hour. |
| Account restricted (`COURIER_ACCOUNT_RESTRICTED`) | Steadfast portal: KYC | The seller finishes KYC. |
| Many `unknown_booking` | API logs for 5xx and timeouts; `/ping` through Test connection | A Steadfast outage: wait, the reconcile jobs recover. Persistent for more than an hour: pause booking for the affected stores. |
| `NO_SUCCESS_2H` | `lastSuccessAt` for the store in the integration state; the store's recent 4xx and 5xx in the logs; is `worker:courier` running | If one store: keys or account (see above). If every store: Steadfast down or the worker stopped. |
| `BULK_FAILURE_RATE` | The last batch's failed items and their reasons in the batch screen | Fix the cause the items share (address, phone, COD), then "Retry failed". |
| `WEBHOOK_UNSIGNED` | Webhook 401 counts for the store | The token in Steadfast's portal does not match ours. Generate a new token in the WebhookPanel and paste it into Steadfast. |
| `WEBHOOK_SILENT` (24 h without a signed webhook) | `lastSignedWebhookAt`; the portal's callback URL | Polling keeps statuses current (up to 2 hours late). Re-save the URL and token in the portal. |
| Stuck bulk batch | The batch stays "running" with items "pending" or "checking" | The batch sweeper (`COURIER_BATCH_SWEEP_CRON`, every 10 minutes) re-adds a lost chunk job and finishes the batch. If it does not move after two sweeps, check `worker:courier` and Redis. |
| 410 spikes after `COURIER_LEGACY_RETIRED=true` | Access logs: which store and which path | Tell the store to use the new Shipments screens; unset the variable and restart if a pilot store is blocked. |
| Queue depth growing | Is `worker:courier` running, is Redis healthy | Scale the worker; check the rate-limit waits. |
| Duplicate parcel reported | Shipment events and API logs for both consignments; `courier:check` | Cancel one in the Steadfast portal and file a P1 with both ids. |
| Global incident | None | `COURIER_STEADFAST_ENABLED=false`, restart API and worker. |
