import type {
  AttentionQuery, CodReportQuery, LocationLevel, LogsQuery, OverviewQuery, PayoutsQuery, QuoteInput, ReadyQuery, ReturnsQuery, ShipmentQuery,
} from "./types";

// Every courier cache key lives under ["courier"], so one prefix clears them all.
export const ck = {
  all: ["courier"] as const,
  settings: () => [...ck.all, "settings"] as const,
  pathaoSettings: () => [...ck.all, "pathao", "settings"] as const,
  pathaoStores: () => [...ck.all, "pathao", "stores"] as const,
  ready: (q: ReadyQuery = {}) => [...ck.all, "ready", q] as const,
  readyAll: () => [...ck.all, "ready"] as const,
  preview: (orderId: string) => [...ck.all, "preview", orderId] as const,
  shipment: (id: string) => [...ck.all, "shipment", id] as const,
  byOrder: (orderId: string) => [...ck.all, "by-order", orderId] as const,
  shipments: (q: ShipmentQuery = {}) => [...ck.all, "shipments", q] as const,
  shipmentsAll: () => [...ck.all, "shipments"] as const,
  counts: (q: Omit<ShipmentQuery, "status" | "q" | "cursor" | "limit"> = {}) => [...ck.all, "counts", q] as const,
  countsAll: () => [...ck.all, "counts"] as const,
  attention: (q: AttentionQuery = {}) => [...ck.all, "attention", q] as const,
  attentionAll: () => [...ck.all, "attention"] as const,
  events: (id: string) => [...ck.all, "events", id] as const,
  batch: (id: string) => [...ck.all, "batch", id] as const,
  // No provider: the Steadfast health (and, as a prefix, every courier's)
  health: (provider?: string) => (provider ? ([...ck.all, "health", provider] as const) : ([...ck.all, "health"] as const)),
  returns: (q: ReturnsQuery) => [...ck.all, "returns", q] as const,
  returnsAll: () => [...ck.all, "returns"] as const,
  overview: (q: OverviewQuery) => [...ck.all, "overview", q] as const,
  overviewAll: () => [...ck.all, "overview"] as const,
  balance: () => [...ck.all, "balance"] as const,
  payouts: (q: PayoutsQuery = {}) => [...ck.all, "payouts", q] as const,
  payoutsAll: () => [...ck.all, "payouts"] as const,
  payout: (paymentId: string) => [...ck.all, "payout", paymentId] as const,
  codReport: (q: CodReportQuery = {}) => [...ck.all, "cod-report", q] as const,
  codReportAll: () => [...ck.all, "cod-report"] as const,
  logs: (q: LogsQuery) => [...ck.all, "logs", q] as const,
  logsAll: () => [...ck.all, "logs"] as const,
  // Pathao Sprint 3 booking
  couriers: () => [...ck.all, "couriers"] as const,
  courierStores: (provider: string) => [...ck.all, "couriers", provider, "stores"] as const,
  locations: (provider: string, level: LocationLevel, parentId: number | null = null) =>
    [...ck.all, "locations", provider, level, parentId] as const,
  quote: (input: QuoteInput) => [...ck.all, "quote", input] as const,
};
