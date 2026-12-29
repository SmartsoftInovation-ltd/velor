import { beforeEach, describe, expect, it, vi } from "vitest";
import { courierApi } from "./api";
import { ck } from "./queryKeys";
import type { QuoteInput } from "./types";

const get = vi.fn();
const post = vi.fn();
vi.mock("../../hooks/useAxiosSecure", () => ({
  default: {
    get: (...a: unknown[]) => get(...a),
    post: (...a: unknown[]) => post(...a),
  },
}));

const ok = (data: unknown, status = 200, message = "ok") => ({ status, data: { statusCode: status, message, data } });

const quoteInput: QuoteInput = {
  provider: "pathao", storeId: "130820", itemType: "parcel", deliverySpeed: "normal", weightKg: 0.5, cityId: 1, zoneId: 2, codAmount: 1250,
};

describe("courierApi Pathao booking calls", () => {
  beforeEach(() => vi.clearAllMocks());

  it("couriers reads GET /shipments/couriers and returns the items", async () => {
    const items = [{ provider: "steadfast", label: "Steadfast", isDefault: true, environment: null, defaults: null, capabilities: {} }];
    get.mockResolvedValue(ok({ items }));
    expect(await courierApi.couriers()).toEqual(items);
    expect(get).toHaveBeenCalledWith("/shipments/couriers");
  });

  it("courierStores reads the booking-staff stores route and unwraps data", async () => {
    const body = { stores: [{ storeId: 130820, name: "Main" }], cachedAt: "2026-01-01T00:00:00.000Z" };
    get.mockResolvedValue(ok(body));
    expect(await courierApi.courierStores("pathao")).toEqual(body);
    expect(get).toHaveBeenCalledWith("/shipments/couriers/pathao/stores");
  });

  it("locations hits the city, zone and area routes and returns items", async () => {
    get.mockResolvedValue(ok({ items: [{ id: 1, name: "Dhaka" }] }));
    expect(await courierApi.locations("pathao", "city")).toEqual([{ id: 1, name: "Dhaka" }]);
    expect(get).toHaveBeenLastCalledWith("/courier-locations/pathao/cities");
    await courierApi.locations("pathao", "zone", 1);
    expect(get).toHaveBeenLastCalledWith("/courier-locations/pathao/cities/1/zones");
    await courierApi.locations("pathao", "area", 52);
    expect(get).toHaveBeenLastCalledWith("/courier-locations/pathao/zones/52/areas");
  });

  it("quote posts the input to /shipments/quote and unwraps data", async () => {
    const quote = { finalPrice: 80, price: 80, discount: 0, promoDiscount: 0, additionalCharge: 0, codPercentage: 0.01,
      codEnabled: true, planId: 69, codFeeEstimate: 12.5, cachedAt: "2026-01-01T00:00:00.000Z" };
    post.mockResolvedValue(ok(quote));
    expect(await courierApi.quote(quoteInput)).toEqual(quote);
    expect(post).toHaveBeenCalledWith("/shipments/quote", quoteInput);
  });

  it("resolve posts the body and returns a BookResult", async () => {
    post.mockResolvedValue(ok({ id: "s1", status: "booked" }, 200, "Booked"));
    expect(await courierApi.resolve("s1", { found: true, consignmentId: "DL1234" }))
      .toEqual({ shipment: { id: "s1", status: "booked" }, httpStatus: 200, message: "Booked" });
    expect(post).toHaveBeenCalledWith("/shipments/s1/resolve", { found: true, consignmentId: "DL1234" });
    post.mockResolvedValue(ok({ id: "s1", status: "unknown_booking" }, 202, "Checking"));
    const res = await courierApi.resolve("s1", { found: false });
    expect(res.httpStatus).toBe(202);
    expect(post).toHaveBeenLastCalledWith("/shipments/s1/resolve", { found: false });
  });

  it("book sends provider only when given", async () => {
    post.mockResolvedValue(ok({ id: "s1" }, 201));
    await courierApi.book("o1", { weightKg: 2 });
    expect(post).toHaveBeenLastCalledWith("/shipments", { orderId: "o1", overrides: { weightKg: 2 } });
    expect(Object.keys(post.mock.calls[0][1])).not.toContain("provider");
    await courierApi.book("o1", undefined, "pathao");
    expect(post).toHaveBeenLastCalledWith("/shipments", { orderId: "o1", overrides: undefined, provider: "pathao" });
  });

  it("preview sends provider and shipmentId only when given", async () => {
    post.mockResolvedValue(ok({ eligible: true }));
    await courierApi.preview("o1");
    expect(post).toHaveBeenLastCalledWith("/shipments/preview", { orderId: "o1", overrides: undefined });
    await courierApi.preview("o1", { storeId: "1" }, null, "pathao");
    expect(post).toHaveBeenLastCalledWith("/shipments/preview", { orderId: "o1", overrides: { storeId: "1" }, provider: "pathao" });
    await courierApi.preview("o1", undefined, "s9", "pathao");
    expect(post).toHaveBeenLastCalledWith("/shipments/preview", { orderId: "o1", shipmentId: "s9", overrides: undefined, provider: "pathao" });
  });

  it("bulk sends provider and options only when given", async () => {
    post.mockResolvedValue(ok({ batchId: "b1", total: 2, accepted: 2, skipped: [], round: 0 }, 202));
    await courierApi.bulk(["o1", "o2"]);
    expect(post).toHaveBeenLastCalledWith("/shipments/bulk", { orderIds: ["o1", "o2"] });
    const options = { storeId: "130820", weightKg: 0.5, itemType: "parcel" as const, deliverySpeed: "normal" as const };
    expect(await courierApi.bulk(["o1"], "pathao", options)).toMatchObject({ batchId: "b1" });
    expect(post).toHaveBeenLastCalledWith("/shipments/bulk", { orderIds: ["o1"], provider: "pathao", options });
  });

  it("ready passes provider as a query param", async () => {
    get.mockResolvedValue(ok({ items: [], nextCursor: null }));
    await courierApi.ready({ provider: "pathao", limit: 20 });
    expect(get).toHaveBeenCalledWith("/shipments/ready", { params: { provider: "pathao", limit: 20 } });
  });

  it("query keys stay under [courier]", () => {
    expect(ck.couriers()).toEqual(["courier", "couriers"]);
    expect(ck.courierStores("pathao")).toEqual(["courier", "couriers", "pathao", "stores"]);
    expect(ck.locations("pathao", "city")).toEqual(["courier", "locations", "pathao", "city", null]);
    expect(ck.locations("pathao", "zone", 1)).toEqual(["courier", "locations", "pathao", "zone", 1]);
    expect(ck.quote(quoteInput)).toEqual(["courier", "quote", quoteInput]);
    for (const key of [ck.couriers(), ck.courierStores("pathao"), ck.locations("pathao", "area", 5), ck.quote(quoteInput)]) {
      expect(key.slice(0, 1)).toEqual(ck.all);
    }
  });
});
