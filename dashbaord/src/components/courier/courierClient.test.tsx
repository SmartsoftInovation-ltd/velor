import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { courierApi, courierErrorOf } from "./api";
import { ck } from "./queryKeys";
import { useCourierSocket } from "./hooks/useCourierSocket";
import type { CourierSettingsView } from "./types";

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

  it("registers two handlers and removes the same references on unmount", () => {
    const { unmount } = renderHook(() => useCourierSocket(true), { wrapper });
    expect(fake.on).toHaveBeenCalledTimes(2);
    unmount();
    expect(fake.off).toHaveBeenCalledTimes(2);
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
    expect(keys()).toEqual([ck.shipment("s1"), ck.byOrder("o1"), ["order", "o1"]]);
    handler("courier:shipment-updated")(evt);
    handler("courier:shipment-updated")(evt);
    vi.advanceTimersByTime(999);
    expect(keys().filter((k) => JSON.stringify(k) === JSON.stringify(ck.readyAll()))).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(keys().filter((k) => JSON.stringify(k) === JSON.stringify(ck.readyAll()))).toHaveLength(1);
    expect(keys().filter((k) => JSON.stringify(k) === JSON.stringify(["orders"]))).toHaveLength(1);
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
});
