# Proposed Architecture (RedX delta)

> Phase 3 · Shared to-be architecture: Steadfast [proposed-architecture](../../steadfast/05-architecture/proposed-architecture.md) (principles, state machine, idempotency, transactions, capabilities). Decisions: [RDX-001 … RDX-015](../11-risk-and-decisions/architecture-decisions.md).

## 1. Principles (in addition to the shared eight)

1. **RedX is just another provider** behind the registry; services never branch on `"redx"`, they read `capabilities()` (RDX-001, RDX-002).
2. **Sandbox and live never mix** (RDX-004).
3. **No automatic resend** when RedX cannot be asked whether a parcel exists (RDX-006).
4. **The webhook is a doorbell**, not a messenger: it triggers a poll; `/parcel/info` is the truth (RDX-007).
5. **Grams inside Velor**; the unit RedX wants is a verified platform setting (RDX-005).

## 2. High-level view

```mermaid
flowchart TB
  subgraph Dash[Dashboard]
    RS[RedX settings card: token, mode, pickup store, webhook URL]
    BM[Book modal: area picker, pickup store, charge estimate]
    SL[Shipments list/detail: Test badge, Cancel]
  end
  subgraph API[API process]
    CS[/courier/settings/redx/*/]
    LK[/courier/redx/areas · pickup-stores · charge-quote/]
    SH[/shipments/* shared/]
    HK[/hooks/redx/:webhookKey?token=/]
    SVC[ShipmentService shared]
    REG[Provider registry]
    RP[RedxProvider + redxClient]
  end
  subgraph W[Courier worker shared]
    JB[book · sync · tracking jobs]
  end
  R[(Redis: queue, area cache p:, quote/store cache t:, token pause)]
  M[(Mongo: Shipment env=sandbox/live, ShipmentEvent, CourierWebhookEvent, TenantSettings.redx)]
  RX[(RedX sandbox / live)]
  RS --> CS --> REG
  BM --> LK --> RP
  BM --> SH --> SVC --> REG --> RP --> RX
  SVC --> M
  SVC --> R --> JB --> RP
  RX -. webhook .-> HK --> M
  HK --> R
```

## 3. State machine

The shared state machine applies unchanged. RedX never produces `awaiting_approval` (no approval stage documented). Mapping: [status-lifecycle](../04-api-guide/business-rules/status-lifecycle.md). Flags used by RedX: `cancelRequest` (with `providerAccepted`), `returnProgress`, `settlement` (`paid`), `attention` (`area_change`).

## 4. Idempotency (RedX column)

| Layer | Steadfast | RedX |
|---|---|---|
| DB | one active shipment per order; unique `(provider, invoice)` | same |
| Courier | invoice unique per account; lookup by invoice | **unknown uniqueness; no lookup** → `unknown_booking` waits for staff (RDX-006) |
| Queue | deterministic `book:<shipmentId>` | same; the job never re-sends after an uncertain answer |
| Webhook dedupe | `Idempotency-Key` header | sha256(`tracking_number|status|timestamp`) |

## 5. Capabilities

| Flag | Steadfast | RedX |
|---|---|---|
| `cancel` | false | **true** |
| `sandbox` | false | **true** |
| `bulk` / `bulkMax` | `sync` / 500 | **`none` / 0** |
| `returnRequest` | `recall` (planned) | `none` |
| `chargeQuote` | false | **true** |
| `balance` / `payouts` | true / false | false / false |
| `webhookAuth` | `hmac` (planned) | **`urlToken`** |
| `weightUnit` | null | **`g`** (switchable) |
| `reconcileByInvoice` (new) | true | **false** |
| `areas` (new) | `none` | **`required`** |
| `pickupStores` (new) | `none` | **`api`** |

## 6. Key flows

[data-flow.md](data-flow.md): booking, uncertain booking, bulk, cancel, webhook, polling.
