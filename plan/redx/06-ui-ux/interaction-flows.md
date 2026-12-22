# Interaction Flows (RedX)

> Phase 4 · Shared flows: Steadfast [interaction-flows](../../steadfast/06-ui-ux/interaction-flows.md).

| Flow | Steps | Error paths |
|---|---|---|
| Connect | Paste sandbox token → Save → Test → "Connected: N stores" → choose store | 401: "RedX rejected the access token…" · 403: "RedX refused this account. Finish the RedX profile…" · 5 tests/10 min: "Please wait 10 minutes" |
| Go live | Paste live token → Save → Mode Live → Save → Test | Mode Live without token: field error |
| Book | Open modal → area prefilled → estimate → Book → toast "Booked with RedX: 20A312THJDJ8" | 422 area/store/weight: inline field errors · 202: resolver panel · 502/503: banner with next step |
| Bulk | Select → RedX → summary "80 ready, 20 need an area" → Start → progress | Batch paused: banner with reason and Resume |
| Cancel | Detail → Cancel → reason → Request → "Cancel requested" pill → later "Cancelled" | Not allowed: tooltip "RedX has the parcel; ask RedX support" · refused: RedX message |
| Webhook URL | Generate → dialog shows URL once → Copy → "I have saved it in RedX" | Rotate: confirm "The old URL keeps working for 7 days" |
