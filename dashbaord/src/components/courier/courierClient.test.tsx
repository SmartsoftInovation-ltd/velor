import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { courierApi, courierErrorOf } from "./api";
import { ck } from "./queryKeys";
import { useCourierSocket } from "./hooks/useCourierSocket";
import type { BatchView, CourierSettingsView } from "./types";

const get = vi.fn();
const post = vi.fn();
const patch = vi.fn();
vi.mock("../../hooks/useAxiosSecure", () => ({
  default: {
    get: (...a: unknown[]) => get(...a),
    post: (...a: unknown[]) => post(...a),
    patch: (...a: unknown[]) => patch(...a),
  },
}));

const fake = vi.hoisted(() => ({ on: vi.fn(), off: vi.fn() }));
vi.mock("../../socket/socket", () => ({ initSocket: () => fake }));

const ok = (data: unknown, status = 200, message = "ok") => ({ status, data: { statusCode: status, message, data } });

describe("courierApi", () => {
  beforeEach(() => vi.clearAllMocks());

  it("settings, saveSettings and test hit the settings paths and return data.data", async () => {
    get.mockResolvedValue(ok({ connected: true }));
    expect(await courierApi.settings()).toEqual({ connected: true });
    expect(get).toHaveBeenCalledWith("/courier/settings/steadfast");
    patch.mockResolvedValue(ok({ connected: false }));
    expect(await courierApi.saveSettings({ enabled: true })).toEqual({ connected: false });
    expect(patch).toHaveBeenCalledWith("/courier/settings/steadfast", { enabled: true });
    post.mockResolvedValue(ok({ ok: true, detail: { current_balance: 5 } }));
    expect(await courierApi.test()).toEqual({ ok: true, detail: { current_balance: 5 } });
    expect(post).toHaveBeenCalledWith("/courier/settings/steadfast/test");
  });

  it("ready passes the query as params", async () => {
    get.mockResolvedValue(ok({ items: [], nextCursor: null }));
    const q = { sort: "oldest", limit: 50 } as const;
    expect(await courierApi.ready(q)).toEqual({ items: [], nextCursor: null });
    expect(get).toHaveBeenCalledWith("/shipments/ready", { params: q });
  });

  it("preview posts {orderId, overrides}", async () => {
    post.mockResolvedValue(ok({ eligible: true }));
    const overrides = { codAmount: 10, note: "x" };
    expect(await courierApi.preview("o1", overrides)).toEqual({ eligible: true });
    expect(post).toHaveBeenCalledWith("/shipments/preview", { orderId: "o1", overrides });
    await courierApi.preview("o1", undefined, "s1");
    expect(post).toHaveBeenLastCalledWith("/shipments/preview", { orderId: "o1", shipmentId: "s1", overrides: undefined });
  });

  it("book posts {orderId, overrides} and reports the HTTP status and message", async () => {
    post.mockResolvedValue(ok({ id: "s1" }, 202, "Booking queued"));
    const res = await courierApi.book("o1", { deliveryType: "hub" });
    expect(post).toHaveBeenCalledWith("/shipments", { orderId: "o1", overrides: { deliveryType: "hub" } });
    expect(res).toEqual({ shipment: { id: "s1" }, httpStatus: 202, message: "Booking queued" });
  });

  it("retry posts {overrides} to the shipment's retry path", async () => {
    post.mockResolvedValue(ok({ id: "s1" }, 200, "Retried"));
    const res = await courierApi.retry("s1", { note: "again" });
    expect(post).toHaveBeenCalledWith("/shipments/s1/retry", { overrides: { note: "again" } });
    expect(res).toEqual({ shipment: { id: "s1" }, httpStatus: 200, message: "Retried" });
  });

  it("byOrder and shipment read their paths", async () => {
    get.mockResolvedValue(ok({ items: [{ id: "s1" }] }));
    expect(await courierApi.byOrder("o1")).toEqual({ items: [{ id: "s1" }] });
    expect(get).toHaveBeenCalledWith("/shipments/by-order/o1");
    get.mockResolvedValue(ok({ id: "s1" }));
    expect(await courierApi.shipment("s1")).toEqual({ id: "s1" });
    expect(get).toHaveBeenLastCalledWith("/shipments/s1");
  });
});

describe("courierApi (sprint 4)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("bulk posts {orderIds} to /shipments/bulk and unwraps data", async () => {
    const start = { batchId: "b1", total: 2, accepted: 2, skipped: [], round: 0 };
    post.mockResolvedValue(ok(start, 202));
    expect(await courierApi.bulk(["o1", "o2"])).toEqual(start);
    expect(post).toHaveBeenCalledWith("/shipments/bulk", { orderIds: ["o1", "o2"] });
  });

  it("batch reads and retryFailed posts to the batch paths", async () => {
    get.mockResolvedValue(ok({ id: "b1" }));
    expect(await courierApi.batch("b1")).toEqual({ id: "b1" });
    expect(get).toHaveBeenCalledWith("/shipments/batches/b1");
    post.mockResolvedValue(ok({ batchId: "b1", accepted: 1 }, 202));
    expect(await courierApi.retryFailed("b1")).toEqual({ batchId: "b1", accepted: 1 });
    expect(post).toHaveBeenCalledWith("/shipments/batches/b1/retry-failed");
  });

  it("shipments, counts and attention pass the query as params", async () => {
    get.mockResolvedValue(ok({ items: [], nextCursor: null }));
    const q = { status: "booked,in_transit", q: "x" };
    expect(await courierApi.shipments(q)).toEqual({ items: [], nextCursor: null });
    expect(get).toHaveBeenLastCalledWith("/shipments", { params: q });
    get.mockResolvedValue(ok({ all: 3, byStatus: {}, attention: 1 }));
    expect(await courierApi.counts({ batch: "b1" })).toEqual({ all: 3, byStatus: {}, attention: 1 });
    expect(get).toHaveBeenLastCalledWith("/shipments/counts", { params: { batch: "b1" } });
    get.mockResolvedValue(ok({ items: [], nextCursor: null }));
    await courierApi.attention({ reason: "failed", limit: 10 });
    expect(get).toHaveBeenLastCalledWith("/shipments/attention", { params: { reason: "failed", limit: 10 } });
  });

  it("events reads and refresh posts to the shipment's paths", async () => {
    get.mockResolvedValue(ok({ items: [], trackingFetchedAt: null }));
    expect(await courierApi.events("s1")).toEqual({ items: [], trackingFetchedAt: null });
    expect(get).toHaveBeenCalledWith("/shipments/s1/events");
    post.mockResolvedValue(ok({ shipment: { id: "s1" }, eventsAdded: 2, trackingFetchedAt: "t" }));
    expect(await courierApi.refresh("s1")).toEqual({ shipment: { id: "s1" }, eventsAdded: 2, trackingFetchedAt: "t" });
    expect(post).toHaveBeenCalledWith("/shipments/s1/refresh");
  });

  it("check keeps 200 versus 202 and the message", async () => {
    post.mockResolvedValue(ok({ result: "booked", shipment: { id: "s1" } }, 200, "Shipment checked"));
    expect(await courierApi.check("s1")).toEqual({
      result: "booked", shipment: { id: "s1" }, httpStatus: 200, message: "Shipment checked",
    });
    expect(post).toHaveBeenCalledWith("/shipments/s1/check");
    post.mockResolvedValue(ok({ shipment: { id: "s1" } }, 202, "Already being checked"));
    const r = await courierApi.check("s1");
    expect(r.httpStatus).toBe(202);
    expect(r.message).toBe("Already being checked");
  });
});

describe("courierApi (sprint 5)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("health reads /shipments/health and unwraps data.health", async () => {
    const health = { authStatus: "ok", alerts: [] };
    get.mockResolvedValue(ok({ health }));
    expect(await courierApi.health()).toBe(health);
    expect(get).toHaveBeenCalledWith("/shipments/health");
  });

  it("cancelRequest and recall post the reason to their own paths", async () => {
    post.mockResolvedValue(ok({ shipment: { id: "s1" }, instructions: { portalUrl: "u", phone: "p" } }));
    expect((await courierApi.cancelRequest("s1", "wrong address")).instructions.phone).toBe("p");
    expect(post).toHaveBeenCalledWith("/shipments/s1/cancel-request", { reason: "wrong address" });
    post.mockResolvedValue(ok({ shipment: { id: "s1" }, outcome: "requested" }));
    expect((await courierApi.recall("s1", "customer left")).outcome).toBe("requested");
    expect(post).toHaveBeenLastCalledWith("/shipments/s1/return-request", { reason: "customer left" });
  });

  it("returns passes the query as params; receive posts lines and note", async () => {
    get.mockResolvedValue(ok({ items: [], nextCursor: null, counts: { recalls: 0, "coming-back": 0, "to-receive": 0, received: 0 } }));
    const q = { tab: "to-receive", limit: 25 } as const;
    expect((await courierApi.returns(q)).counts["to-receive"]).toBe(0);
    expect(get).toHaveBeenCalledWith("/shipments/returns", { params: q });
    post.mockResolvedValue(ok({ shipment: { id: "s1" }, received: [] }));
    const lines = [{ productId: "p1", variantId: null, quantity: 2 }];
    await courierApi.receive("s1", lines, "box ok");
    expect(post).toHaveBeenCalledWith("/shipments/s1/receive", { lines, note: "box ok" });
    await courierApi.receive("s1", lines);
    expect(post).toHaveBeenLastCalledWith("/shipments/s1/receive", { lines, note: undefined });
  });

  it("overview reads /shipments/overview with from and to", async () => {
    get.mockResolvedValue(ok({ attention: 3 }));
    const q = { from: "2026-12-01T00:00:00.000Z", to: "2026-12-25T00:00:00.000Z" };
    expect(await courierApi.overview(q)).toEqual({ attention: 3 });
    expect(get).toHaveBeenCalledWith("/shipments/overview", { params: q });
  });

  it("balance, payouts and payout read the finance paths", async () => {
    get.mockResolvedValue(ok({ balance: 10, cachedAt: "t" }));
    expect(await courierApi.balance()).toEqual({ balance: 10, cachedAt: "t" });
    expect(get).toHaveBeenCalledWith("/courier-finance/steadfast/balance");
    get.mockResolvedValue(ok({ items: [], nextCursor: null, lastSyncedAt: null }));
    await courierApi.payouts({ status: "paid", limit: 10 });
    expect(get).toHaveBeenLastCalledWith("/courier-finance/steadfast/payouts", { params: { status: "paid", limit: 10 } });
    get.mockResolvedValue(ok({ payout: { paymentId: "p 1" }, parcels: [] }));
    await courierApi.payout("p 1");
    expect(get).toHaveBeenLastCalledWith("/courier-finance/steadfast/payouts/p%201");
  });

  it("codReport reads JSON; codReportCsv asks for a blob with format=csv", async () => {
    get.mockResolvedValue(ok({ summary: {}, items: [], nextCursor: null }));
    await courierApi.codReport({ from: "a", to: "b", limit: 25 });
    expect(get).toHaveBeenCalledWith("/courier-finance/cod-report", { params: { from: "a", to: "b", limit: 25 } });
    const blob = new Blob(["Invoice\r\n"], { type: "text/csv" });
    get.mockResolvedValue({
      status: 200, data: blob,
      headers: { "x-truncated": "true" },
    });
    expect(await courierApi.codReportCsv({ from: "a", to: "b" })).toEqual({ blob, truncated: true, unreconciled: null });
    expect(get).toHaveBeenLastCalledWith("/courier-finance/cod-report", { params: { from: "a", to: "b", format: "csv" }, responseType: "blob" });
  });

  it("codReportCsv: no X-Truncated header means complete, ", async () => {
    const blob = new Blob(["x"], { type: "text/csv" });
    get.mockResolvedValue({ status: 200, data: blob, headers: {} });
    expect(await courierApi.codReportCsv({})).toEqual({ blob, truncated: false, unreconciled: null });
  });

  it("codReportCsv reads X-Unreconciled as a number, and ignores a value that is not one", async () => {
    const blob = new Blob(["x"], { type: "text/csv" });
    get.mockResolvedValue({ status: 200, data: blob, headers: { "x-unreconciled": "9000.00" } });
    expect(await courierApi.codReportCsv({})).toEqual({ blob, truncated: false, unreconciled: 9000 });
    get.mockResolvedValue({ status: 200, data: blob, headers: { "x-unreconciled": "abc" } });
    expect((await courierApi.codReportCsv({})).unreconciled).toBeNull();
  });

  it("logs reads the settings logs path; rotateWebhookToken posts to the token path", async () => {
    get.mockResolvedValue(ok({ items: [], nextCursor: null }));
    await courierApi.logs({ type: "webhook", ok: false, limit: 50 });
    expect(get).toHaveBeenCalledWith("/courier/settings/steadfast/logs", { params: { type: "webhook", ok: false, limit: 50 } });
    post.mockResolvedValue(ok({ token: "t", previousValidUntil: null }));
    expect(await courierApi.rotateWebhookToken()).toEqual({ token: "t", previousValidUntil: null });
    expect(post).toHaveBeenCalledWith("/courier/settings/steadfast/webhook-token");
  });
});

describe("courierErrorOf", () => {
  it("reads status, code and data from a 409 response", () => {
    const error = {
      response: { status: 409, data: { statusCode: 409, message: "This order already has a shipment.", code: "SHIPMENT_EXISTS",
        data: { shipmentId: "s1", status: "booked" } } },
    };
    expect(courierErrorOf(error)).toEqual({
      status: 409, code: "SHIPMENT_EXISTS", message: "This order already has a shipment.",
      data: { shipmentId: "s1", status: "booked" },
    });
  });

  it("gives status null and the unreachable message for a network error", () => {
    const e = courierErrorOf({ request: {}, message: "Network Error" });
    expect(e.status).toBeNull();
    expect(e.code).toBeNull();
    expect(e.data).toBeNull();
    expect(e.message).toMatch(/Cannot reach the server/);
  });
});

describe("ck", () => {
  it("namespaces every key under courier and keeps queries distinct", () => {
    const keys = [ck.settings(), ck.ready(), ck.readyAll(), ck.preview("o"), ck.shipment("s"), ck.byOrder("o")];
    for (const k of keys) expect(k[0]).toBe("courier");
    expect(ck.ready({ q: "a" })).not.toEqual(ck.ready({ q: "b" }));
  });

  it("holds the Sprint 5 key prefixes", () => {
    const qc = new QueryClient();
    const q = { from: "a", to: "b" };
    qc.setQueryData(ck.returns({ tab: "recalls" }), 1);
    qc.setQueryData(ck.overview(q), 1);
    qc.setQueryData(ck.codReport({ from: "a" }), 1);
    qc.setQueryData(ck.payouts({}), 1);
    qc.setQueryData(ck.logs({ type: "api" }), 1);
    qc.invalidateQueries({ queryKey: ck.returnsAll() });
    expect(qc.getQueryState(ck.returns({ tab: "recalls" }))?.isInvalidated).toBe(true);
    expect(qc.getQueryState(ck.overview(q))?.isInvalidated).toBe(false);
    qc.invalidateQueries({ queryKey: ck.overviewAll() });
    qc.invalidateQueries({ queryKey: ck.codReportAll() });
    qc.invalidateQueries({ queryKey: ck.payoutsAll() });
    qc.invalidateQueries({ queryKey: ck.logsAll() });
    for (const k of [ck.overview(q), ck.codReport({ from: "a" }), ck.payouts({}), ck.logs({ type: "api" })])
      expect(qc.getQueryState(k)?.isInvalidated).toBe(true);
    for (const k of [ck.health(), ck.balance(), ck.payout("p1"), ck.returnsAll(), ck.logsAll()]) expect(k.slice(0, 1)).toEqual(["courier"]);
    expect(ck.payouts({ status: "paid" })).not.toEqual(ck.payouts({ status: "ready" }));
  });

  it("keeps the new list keys under their All prefix so one invalidation hits them", () => {
    const qc = new QueryClient();
    qc.setQueryData(ck.shipments({ q: "a" }), 1);
    qc.setQueryData(ck.counts({}), 1);
    qc.setQueryData(ck.attention({}), 1);
    expect(ck.shipments({ q: "a" }).slice(0, 2)).toEqual(["courier", "shipments"]);
    qc.invalidateQueries({ queryKey: ck.shipmentsAll() });
    expect(qc.getQueryState(ck.shipments({ q: "a" }))?.isInvalidated).toBe(true);
    expect(qc.getQueryState(ck.counts({}))?.isInvalidated).toBe(false);
    for (const k of [ck.events("s"), ck.batch("b"), ck.countsAll(), ck.attentionAll()]) expect(k[0]).toBe("courier");
  });
});

describe("useCourierSocket", () => {
  let client: QueryClient;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const handler = (event: string) => fake.on.mock.calls.find((c) => c[0] === event)![1] as (e: unknown) => void;

  beforeEach(() => {
    vi.clearAllMocks();
    client = new QueryClient();
  });
  afterEach(() => vi.useRealTimers());

  it("registers three handlers and removes the same references on unmount", () => {
    const { unmount } = renderHook(() => useCourierSocket(true), { wrapper });
    expect(fake.on).toHaveBeenCalledTimes(3);
    unmount();
    expect(fake.off).toHaveBeenCalledTimes(3);
    for (const [event, fn] of fake.on.mock.calls) expect(fake.off).toHaveBeenCalledWith(event, fn);
  });

  it("registers nothing when disabled", () => {
    renderHook(() => useCourierSocket(false), { wrapper });
    expect(fake.on).not.toHaveBeenCalled();
  });

  it("invalidates shipment, by-order and order at once, and the lists once after 1 s", () => {
    vi.useFakeTimers();
    const spy = vi.spyOn(client, "invalidateQueries");
    renderHook(() => useCourierSocket(true), { wrapper });
    const evt = { shipmentId: "s1", orderId: "o1", status: "booked", providerStatus: null, trackingCode: null };
    handler("courier:shipment-updated")(evt);
    const keys = () => spy.mock.calls.map((c) => (c[0] as { queryKey: unknown }).queryKey);
    expect(keys()).toEqual([ck.shipment("s1"), ck.byOrder("o1"), ["order", "o1"], ck.events("s1")]);
    handler("courier:shipment-updated")(evt);
    handler("courier:shipment-updated")(evt);
    vi.advanceTimersByTime(999);
    expect(keys().filter((k) => JSON.stringify(k) === JSON.stringify(ck.readyAll()))).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(keys().filter((k) => JSON.stringify(k) === JSON.stringify(ck.readyAll()))).toHaveLength(1);
    expect(keys().filter((k) => JSON.stringify(k) === JSON.stringify(["orders"]))).toHaveLength(1);
  });

  it("integration-status patches both the health cache and the settings cache, alerts included", () => {
    renderHook(() => useCourierSocket(true), { wrapper });
    const alerts = [{ code: "NO_SUCCESS_2H", at: "2026-12-25T01:00:00.000Z" }];
    const evt = { provider: "steadfast", authStatus: "failed", pausedUntil: null, pauseReason: "auth", providerSuspended: null, alerts };
    expect(() => handler("courier:integration-status")(evt)).not.toThrow();
    expect(client.getQueryData(ck.health())).toBeUndefined();
    const base = { authStatus: "ok", lastSuccessAt: "t", pausedUntil: null, pauseReason: null, providerSuspended: null, alerts: [] };
    client.setQueryData(ck.health(), base);
    client.setQueryData(ck.settings(), { connected: true, health: base });
    handler("courier:integration-status")(evt);
    const health = client.getQueryData(ck.health()) as typeof base;
    expect(health).toMatchObject({ authStatus: "failed", pauseReason: "auth", lastSuccessAt: "t", alerts });
    const view = client.getQueryData(ck.settings()) as CourierSettingsView;
    expect(view.health).toMatchObject({ authStatus: "failed", lastSuccessAt: "t", alerts });
  });

  it("a pathao event patches the Pathao view only and keeps tokenExpiresAt", () => {
    renderHook(() => useCourierSocket(true), { wrapper });
    const base = { authStatus: "ok", lastSuccessAt: "t", pausedUntil: null, pauseReason: null, providerSuspended: null, alerts: [], tokenExpiresAt: "2026-12-30T00:00:00.000Z" };
    const sf = { authStatus: "ok", lastSuccessAt: "t", pausedUntil: null, pauseReason: null, providerSuspended: null, alerts: [] };
    const evt = { provider: "pathao", authStatus: "failed", pausedUntil: null, pauseReason: "auth", providerSuspended: null };
    // Empty Pathao cache: nothing is created
    handler("courier:integration-status")(evt);
    expect(client.getQueryData(ck.pathaoSettings())).toBeUndefined();
    client.setQueryData(ck.pathaoSettings(), { connected: true, values: { a: 1 }, health: base });
    client.setQueryData(ck.health(), sf);
    client.setQueryData(ck.settings(), { connected: true, health: sf });
    handler("courier:integration-status")(evt);
    const view = client.getQueryData(ck.pathaoSettings()) as { health: typeof base; values: unknown };
    expect(view.health).toMatchObject({ authStatus: "failed", pauseReason: "auth", lastSuccessAt: "t", tokenExpiresAt: base.tokenExpiresAt });
    expect(view.values).toEqual({ a: 1 });
    expect(client.getQueryData(ck.health())).toBe(sf);
    expect((client.getQueryData(ck.settings()) as CourierSettingsView).health).toBe(sf);
  });

  it("an event with no provider is treated as steadfast", () => {
    renderHook(() => useCourierSocket(true), { wrapper });
    client.setQueryData(ck.health(), { authStatus: "ok", pausedUntil: null, pauseReason: null, providerSuspended: null, alerts: [] });
    handler("courier:integration-status")({ authStatus: "failed", pausedUntil: null, pauseReason: "auth", providerSuspended: null });
    expect((client.getQueryData(ck.health()) as { authStatus: string }).authStatus).toBe("failed");
  });

  it("an event without alerts keeps the cached alerts", () => {
    renderHook(() => useCourierSocket(true), { wrapper });
    const kept = [{ code: "WEBHOOK_SILENT", at: "t" }];
    client.setQueryData(ck.health(), { authStatus: "ok", pausedUntil: null, pauseReason: null, providerSuspended: null, alerts: kept });
    handler("courier:integration-status")({ provider: "steadfast", authStatus: "ok", pausedUntil: null, pauseReason: null, providerSuspended: null });
    expect((client.getQueryData(ck.health()) as { alerts: unknown }).alerts).toBe(kept);
  });

  it("three shipment-updated events inside 1 s invalidate returns, overview and the COD report once each", () => {
    vi.useFakeTimers();
    const spy = vi.spyOn(client, "invalidateQueries");
    renderHook(() => useCourierSocket(true), { wrapper });
    const evt = { shipmentId: "s1", orderId: "o1", status: "booked", providerStatus: null, trackingCode: null };
    const count = (key: readonly unknown[]) =>
      spy.mock.calls.filter((c) => JSON.stringify((c[0] as { queryKey: unknown }).queryKey) === JSON.stringify(key)).length;
    for (let i = 0; i < 3; i++) handler("courier:shipment-updated")(evt);
    expect(count(ck.returnsAll()) + count(ck.overviewAll()) + count(ck.codReportAll())).toBe(0);
    vi.advanceTimersByTime(1000);
    expect(count(ck.returnsAll())).toBe(1);
    expect(count(ck.overviewAll())).toBe(1);
    expect(count(ck.codReportAll())).toBe(1);
  });

  it("patches cached settings health only, and tolerates an empty cache", () => {
    renderHook(() => useCourierSocket(true), { wrapper });
    const evt = { provider: "steadfast", authStatus: "failed", pausedUntil: null, pauseReason: "auth", providerSuspended: null };
    expect(() => handler("courier:integration-status")(evt)).not.toThrow();
    expect(client.getQueryData(ck.settings())).toBeUndefined();

    const view = { schema: { key: "s" }, values: { a: 1 }, connected: true,
      health: { authStatus: "ok", lastSuccessAt: "t", pausedUntil: null, pauseReason: null, providerSuspended: null } };
    client.setQueryData(ck.settings(), view);
    handler("courier:integration-status")(evt);
    const next = client.getQueryData(ck.settings()) as CourierSettingsView;
    expect(next.health.authStatus).toBe("failed");
    expect(next.health.pauseReason).toBe("auth");
    expect(next.health.lastSuccessAt).toBe("t");
    expect(next.schema).toBe(view.schema);
    expect(next.values).toBe(view.values);
  });

  const batchView = (): BatchView => ({ id: "b1", status: "running", total: 5, round: 0,
    counts: { booked: 1, failed: 0, skipped: 0, pending: 4, checking: 0 }, failed: [], skipped: [], checking: [],
    startedAt: null, finishedAt: null, createdAt: "t" });
  const progress = { batchId: "b1", status: "completed",
    counts: { booked: 5, failed: 0, skipped: 0, pending: 0, checking: 0 } };

  it("batch progress patches a cached batch at once and marks it stale", () => {
    client.setQueryData(ck.batch("b1"), batchView());
    renderHook(() => useCourierSocket(true), { wrapper });
    handler("courier:batch-progress")(progress);
    const next = client.getQueryData(ck.batch("b1")) as BatchView;
    expect(next.status).toBe("completed");
    expect(next.counts.booked).toBe(5);
    expect(next.total).toBe(5);
    expect(client.getQueryState(ck.batch("b1"))?.isInvalidated).toBe(true);
  });

  it("M2: a batch-progress event with a lower done-count than the cache is not applied, but the batch is still marked stale", () => {
    const cached = { ...batchView(), status: "running" as const, counts: { booked: 50, failed: 2, skipped: 0, pending: 45, checking: 3 } };
    client.setQueryData(ck.batch("b1"), cached);
    renderHook(() => useCourierSocket(true), { wrapper });
    // done: 50 + 2 + 0 + 3 = 55 cached; the late event carries 10 + 0 + 0 + 0
    handler("courier:batch-progress")({ batchId: "b1", status: "running",
      counts: { booked: 10, failed: 0, skipped: 0, pending: 90, checking: 0 } });
    const next = client.getQueryData(ck.batch("b1")) as BatchView;
    expect(next.counts.booked).toBe(50);
    expect(next.counts.checking).toBe(3);
    expect(client.getQueryState(ck.batch("b1"))?.isInvalidated).toBe(true);

    // An equal done-count is applied (status can change with the same count)
    handler("courier:batch-progress")({ batchId: "b1", status: "completed",
      counts: { booked: 50, failed: 2, skipped: 3, pending: 0, checking: 0 } });
    const after = client.getQueryData(ck.batch("b1")) as BatchView;
    expect(after.status).toBe("completed");
    expect(after.counts.skipped).toBe(3);
  });

  it("batch progress adds no entry when the batch is not cached", () => {
    renderHook(() => useCourierSocket(true), { wrapper });
    handler("courier:batch-progress")(progress);
    expect(client.getQueryData(ck.batch("b1"))).toBeUndefined();
    expect(client.getQueryCache().find({ queryKey: ck.batch("b1") })).toBeUndefined();
  });

  it("shipment-updated invalidates the timeline at once and the three lists once after 1 s", () => {
    vi.useFakeTimers();
    const spy = vi.spyOn(client, "invalidateQueries");
    renderHook(() => useCourierSocket(true), { wrapper });
    const evt = { shipmentId: "s1", orderId: "o1", status: "booked", providerStatus: null, trackingCode: null };
    const count = (key: readonly unknown[]) =>
      spy.mock.calls.filter((c) => JSON.stringify((c[0] as { queryKey: unknown }).queryKey) === JSON.stringify(key)).length;
    handler("courier:shipment-updated")(evt);
    expect(count(ck.events("s1"))).toBe(1);
    handler("courier:shipment-updated")(evt);
    handler("courier:shipment-updated")(evt);
    vi.advanceTimersByTime(999);
    expect(count(ck.shipmentsAll()) + count(ck.countsAll()) + count(ck.attentionAll())).toBe(0);
    vi.advanceTimersByTime(1);
    expect(count(ck.shipmentsAll())).toBe(1);
    expect(count(ck.countsAll())).toBe(1);
    expect(count(ck.attentionAll())).toBe(1);
  });

  it("unmount clears the pending debounce timer and leaves no handler", () => {
    vi.useFakeTimers();
    const spy = vi.spyOn(client, "invalidateQueries");
    const { unmount } = renderHook(() => useCourierSocket(true), { wrapper });
    handler("courier:shipment-updated")({ shipmentId: "s1", orderId: "o1" });
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    spy.mockClear();
    vi.advanceTimersByTime(2000);
    expect(spy).not.toHaveBeenCalled();
    for (const [event, fn] of fake.on.mock.calls) expect(fake.off).toHaveBeenCalledWith(event, fn);
  });

  it("flipping enabled to false removes the handlers and clears the timer", () => {
    vi.useFakeTimers();
    const { rerender } = renderHook(({ on }) => useCourierSocket(on), { wrapper, initialProps: { on: true } });
    handler("courier:shipment-updated")({ shipmentId: "s1", orderId: "o1" });
    expect(vi.getTimerCount()).toBe(1);
    rerender({ on: false });
    expect(vi.getTimerCount()).toBe(0);
    expect(fake.off).toHaveBeenCalledTimes(3);
    for (const [event, fn] of fake.on.mock.calls) expect(fake.off).toHaveBeenCalledWith(event, fn);
  });
});
