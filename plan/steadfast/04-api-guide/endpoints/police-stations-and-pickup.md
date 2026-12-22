# Police Stations and Pickup Requests

> [API matrix](../api-matrix.md) · Researched 2026-12-22 · **Not in v1 scope** — documented so the design leaves room for it.

## Police stations — `GET /police_stations` · **VERIFIED** (S1, S2)

Returns districts with their police stations (thana).

```json
{
  "status": "success",
  "data": [
    { "id": 66, "name": "Bagerhat", "policestations": [
      { "id": 127, "name": "Bagerhat sadar", "hub_id": 78, "district_id": 66, "ps_type": 3, "big_parcel": 1, "post_code": null, "status": 1 }
    ] }
  ]
}
```

Envelope again differs: `status: "success"` (string). Large payload — cache for 7 days per base URL (reference data, not tenant data).

Not used for delivery addresses: `create_order` takes free text only.

## Create pickup request — `POST /create_pickup_request` · **VERIFIED** (S2, S4)

| Field | Type | Required | Note |
|---|---|---|---|
| `address_id` | number | **yes** | A saved pickup address from the portal's Pickup Addresses page. **No API lists these** |
| `police_station_id` | number | **yes** | From `/police_stations` |
| `address` | string | **yes** | ≤ 255 chars |
| `contact_number` | string | **yes** | 11 digits, operator 013–019 |
| `note` | string | no | ≤ 500 chars |
| `estim_qty` | number | no | Rough parcel count |

Response **201**: `{ "message": "Pickup request created successfully.", "data": { "id": 20542037, "user_address_id": 5, "police_station_id": 92, "pickup_location": "...", "estim_qty": 12, "req_status": null, "created_at": "..." } }`

A repeat while one request is pending gives **`409 PICKUP_REQUEST_EXISTS`** (S4) — treat as success-already-pending. `address_id` has no lookup endpoint, so v1 does not call this (staff would have to copy the id from the portal). Most merchants have a standing daily pickup ([open-questions.md Q5](../../11-risk-and-decisions/open-questions.md)).
