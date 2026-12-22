# Tracking History by Invoice

> [API matrix](../api-matrix.md) · Verification: **VERIFIED** (S2 example response; S4) — only `tracking_type` 1 and 2 are documented · Researched 2026-12-22

| Item | Value |
|---|---|
| Purpose | Full event trail of one consignment (not just current status) |
| Method | `GET` |
| URL | `https://portal.packzy.com/api/v1/trackings_by_invoice/{invoice}` |
| Path param | `invoice` — our invoice string |
| Auth | `Api-Key`, `Secret-Key` |
| Source | S2 "Get Trackings By Invoice" |

## Response — HTTP 200 (S2, abridged, values fictionalised)

```json
{
  "status": 200,
  "tracking": [
    {
      "id": 1138890547,
      "consignment_id": 170577767,
      "sender_id": null,
      "tracking_type": 1,
      "icon": null,
      "text": "Consignment created by Sender(API).",
      "user_type": null,
      "user_id": 37722,
      "deliveryman_id": null,
      "admin_id": null,
      "updated_by": null,
      "confirm_status": 0,
      "status": 1,
      "hide_sender": 0,
      "created_at": "2026-12-22T09:46:19.000000Z",
      "updated_at": "2026-12-22T09:46:19.000000Z"
    },
    {
      "id": 1139149020,
      "consignment_id": 170577767,
      "tracking_type": 10,
      "text": "Consignment status has been updated as Pending",
      "created_at": "2026-12-22T11:51:07.000000Z"
    },
    {
      "id": 1139177650,
      "consignment_id": 170577767,
      "tracking_type": 6,
      "text": "Changes: Note '-' to 'Test Note'.",
      "created_at": "2026-12-22T12:04:23.000000Z"
    }
  ]
}
```

| Field | Meaning | Confidence |
|---|---|---|
| `id` | Event id, unique at Steadfast | Observed — use as dedupe key |
| `consignment_id` | Owning consignment | Observed — **also our way to recover a lost consignment id** |
| `tracking_type` | Event category. S4 documents `1` = "Consignment created by Sender(API).", `2` = "Parcel received at … hub." Seen in S2 examples only: `10` status update, `6` field change. No full list | Partial |
| `text` | Human-readable English sentence | Observed — show as-is in the timeline |
| `hide_sender` | `1` probably means "do not show to merchant" | Guess — hide events with `1` |
| `created_at` | Event time (UTC, ISO) | Observed |
| `user_id`, `admin_id`, `deliveryman_id` | Actor ids | Observed — do not store (no value, possible personal data) |

## Errors

401 on bad keys. Unknown invoice: undocumented.

## Our use

- "Tracking timeline" in shipment detail, fetched on demand and cached 5 min (proposal), plus a nightly refresh for active shipments.
- The `tracking_update` webhook pushes the same kind of step as it happens (`tracking_message`, no `tracking_type`); store it with `source: "webhook"`, and let the next fetch fill in the Steadfast event id.
- Persist events into `ShipmentEvent` with `source: "tracking"` and `externalId = id` (unique) — [database-design.md](../../05-architecture/database-design.md).
