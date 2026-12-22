# GET /parcel/track/{tracking_id} — Tracking history

> [API matrix](../api-matrix.md) X3 · Source: [S4 §4.2](../sources/courier-api-report-2026-12-22-redx.md), finding row 8.

## Response (S4)

```json
{"tracking":[{"message_en":"Package is created successfully","message_bn":"<Bangla text>","time":"2020-02-04T21:19:41.000Z"}]}
```

- Text messages in English and Bangla with a UTC time. **No event type code** and no event id.
- Order of the array (oldest or newest first) is not stated; we sort by `time`.

## Velor mapping to `ShipmentEvent`

| ShipmentEvent field | Value |
|---|---|
| `type` | `tracking` |
| `source` | `tracking` |
| `text` | `message_en` (≤ 500); `message_bn` kept in `textBn` (new optional field, shown when the dashboard language is Bangla) |
| `occurredAt` | `time` parsed as UTC; invalid → receipt time |
| `externalId` | none |
| `dedupeKey` | `tracking:` + sha256(`time` + `\n` + `message_en`).slice(0, 32) |

Fetched on the shipment detail page when the last fetch is older than 5 minutes (same as Steadfast H10), and once after each status change found by polling. Not polled on a schedule.
