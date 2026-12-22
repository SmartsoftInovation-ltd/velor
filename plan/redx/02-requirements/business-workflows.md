# Business Workflows (RedX)

> Phase 3 · Shared workflows W1–W8: Steadfast [business-workflows](../../steadfast/02-requirements/business-workflows.md). RedX variants below.

| Id | Workflow | Steps |
|---|---|---|
| WRX-1 | Onboarding | Owner completes RedX profile + requests live token → seller pastes sandbox token, tests, picks/creates pickup store → books 3 test parcels in sandbox → platform verifies weight unit once → seller pastes live token, switches to live → generates webhook URL and saves it in RedX |
| WRX-2 | Book one order | Ready to ship → Book with RedX → confirm area, store, weight, COD → see estimate → Book → tracking id → status read |
| WRX-3 | Uncertain booking | Booking shows "Not sure if RedX booked this" → staff search the invoice in the RedX portal → attach tracking id **or** mark not booked → rebook |
| WRX-4 | Bulk | Select orders → Book with RedX → items with one area queue; "Needs area" list for the rest → progress → fix and book the rest one by one |
| WRX-5 | Cancel | Customer cancels → shipment `booked` → Cancel with reason → "Cancel requested" → status read shows cancelled |
| WRX-6 | Delivery failed / return | RedX `agent-returning` → Returning → `returned` → "Receive returned stock" task (shared manual stock-in, Q4) |
| WRX-7 | Area change at RedX | `agent-area-change` → On hold + Needs attention → poll shows new area → destination updated |
| WRX-8 | Token rejected | 401 → RedX paused for this store, banner → owner pastes new token → test → resume |
