# Wireframes (RedX)

> Phase 4 · Text wireframes; visual style follows the shared [wireframes](../../steadfast/06-ui-ux/wireframes.md) and the existing `IntegrationForm` look.

## W-RX-1 RedX settings card (desktop)

```
┌ RedX ─────────────────────────────────────────── [● Connected · Sandbox] ┐
│ Enabled            [on]                                                  │
│ Mode               ( Sandbox | Live )                                     │
│ Sandbox token      ● saved        expires: unknown              [Change] │
│ Live token         not set        [Paste token]                           │
│                    RedX issues the live token from Developer APIs >       │
│                    "Request token".                                       │
│ [Test connection]  ✓ Connected: 2 pickup stores                          │
│──────────────────────────────────────────────────────────────────────────│
│ Default pickup store  [ Malibag – Malibag            ▾ ]  [+ Add store]   │
│ Default weight        [ 500 ] g      Closed box by default [ off ]        │
│──────────────────────────────────────────────────────────────────────────│
│ Webhook URL   not generated            [Generate]                         │
│               After generating, paste the URL in RedX > Developer APIs >  │
│               Webhook > Configuration.                                    │
│ Last webhook  never · rejected calls (24 h): 0                            │
│                                                   [Cancel]  [Save]        │
└──────────────────────────────────────────────────────────────────────────┘
```

Generate/Rotate dialog: shows the full URL once in a read-only field with Copy, a warning "Anyone with this URL can ask Velor to refresh your RedX parcels. Do not share it.", and "I have saved it in RedX" to close.

## W-RX-2 Book modal, RedX section

```
Courier: ( Steadfast | RedX )
Delivery area *   [ Mohammadpur(Dhaka) · 1207        ▾ ]  ← from post code 1207
                   Suggestions: Mohammadpur(Dhaka) · Shyamoli
Pickup store      [ Malibag ▾ ]
Weight            [ 500 ] g        Declared value [ 1200 ] ৳
COD               [ 1250 ] ৳       Closed box [ ]
Instruction       [ Call before delivery          ]
Estimated RedX charge: ৳60 delivery + ৳0 COD
                                              [Cancel]  [Book with RedX]
```

Live mode, weight gate not passed: Book disabled, note "RedX live booking is being verified by Velor. Use sandbox for now."

## W-RX-3 Unknown booking resolver (shipment detail)

```
⚠ Not sure if RedX booked this parcel.
RedX did not answer in time. Search invoice SL-1A2B3C4D in the RedX portal.
( ) I found it — tracking id [            ]   [Attach]
( ) It is not in RedX                          [Mark not booked]
Velor will never send this booking again by itself.
```

## W-RX-4 Cancel dialog

```
Cancel RedX parcel 20A312THJDJ8?
Reason * [ Customer cancelled the order ]
RedX accepts cancel requests; the parcel shows "Cancelled" once RedX confirms.
                                  [Keep parcel]  [Request cancel]
```

## Mobile

Same fields stacked; the area picker opens full-screen with search; Mode is a two-option select.
