import type { AttentionQuery, ReadyQuery, ShipmentQuery } from "./types";

// Every courier cache key lives under ["courier"], so one prefix clears them all.
export const ck = {
  all: ["courier"] as const,
  settings: () => [...ck.all, "settings"] as const,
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
};
