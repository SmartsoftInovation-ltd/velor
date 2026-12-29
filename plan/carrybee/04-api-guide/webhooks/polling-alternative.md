# Polling (E10)

> [Webhooks](README.md) · Same scheduler as Steadfast ([steadfast polling design](../../../steadfast/04-api-guide/webhooks/polling-alternative.md)); this page lists only the CarryBee differences.

## Why we still poll

- Webhook retry policy and timeout are unknown (CU2); a missed event may never come again.
- Until the signature is verified, webhooks only trigger reads.
- There is no tracking-history call; E10 is the only truth.

## Schedule [APP]

| Shipment state | Webhook healthy | Webhook not healthy |
|---|---|---|
| `booked` | every 6 h | every 60 min |
| `in_transit`, `on_hold` | every 6 h | every 30 min |
| final, `awaitsReturn` | every 12 h | every 2 h |
| final, done | stop after 7 days | stop after 7 days |
| any, > 45 days | stop, flag `stale` | stop, flag `stale` |

Plus: one E10 re-read 60 s after each webhook for that consignment (debounced), and an on-demand "Refresh" (1 per 60 s per shipment).

`nextPollAt` is stored on the Shipment (`sync.nextPollAt`), picked by the shared cron with a Redis lock (Steadfast ADR-013). Calls go through the CarryBee rate limiter.

## Load estimate (fictional)

A tenant with 300 active CarryBee shipments and a healthy webhook: about 300 × 4 = 1,200 polls a day + 1 re-read per event (about 8 events per parcel over its life). Unhealthy webhook: about 300 × 30 = 9,000 a day, still under 10 a minute.
