import type { ReadyQuery } from "./types";

// Every courier cache key lives under ["courier"], so one prefix clears them all.
export const ck = {
  all: ["courier"] as const,
  settings: () => [...ck.all, "settings"] as const,
  ready: (q: ReadyQuery = {}) => [...ck.all, "ready", q] as const,
  readyAll: () => [...ck.all, "ready"] as const,
  preview: (orderId: string) => [...ck.all, "preview", orderId] as const,
  shipment: (id: string) => [...ck.all, "shipment", id] as const,
  byOrder: (orderId: string) => [...ck.all, "by-order", orderId] as const,
};
