import { beforeEach, describe, expect, it, vi } from "vitest";
import { pathaoApi } from "./pathaoApi";
import { ck } from "./queryKeys";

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

const ok = (data: unknown) => ({ status: 200, data: { statusCode: 200, message: "ok", data } });

describe("pathaoApi", () => {
  beforeEach(() => vi.clearAllMocks());

  it("settings reads GET /courier/settings/pathao and unwraps data", async () => {
    const view = { connected: true, health: { authStatus: "ok", tokenExpiresAt: "2026-01-01T00:00:00.000Z" } };
    get.mockResolvedValue(ok(view));
    expect(await pathaoApi.settings()).toEqual(view);
    expect(get).toHaveBeenCalledWith("/courier/settings/pathao");
  });

  it("saveSettings sends PATCH with the patch and unwraps data", async () => {
    patch.mockResolvedValue(ok({ connected: false }));
    expect(await pathaoApi.saveSettings({ storeId: 7 })).toEqual({ connected: false });
    expect(patch).toHaveBeenCalledWith("/courier/settings/pathao", { storeId: 7 });
  });

  it("test posts to /test and returns both the ok and the failed result", async () => {
    const good = { ok: true, detail: { tokenIssued: true, storeFound: true, storeActive: true, storeCount: 2 } };
    post.mockResolvedValue(ok(good));
    expect(await pathaoApi.test()).toEqual(good);
    expect(post).toHaveBeenCalledWith("/courier/settings/pathao/test");
    const bad = { ok: false, error: "Bad login", reason: "AUTH_FAILED" };
    post.mockResolvedValue(ok(bad));
    expect(await pathaoApi.test()).toEqual(bad);
  });

  it("stores reads GET /stores and returns {stores, cachedAt}", async () => {
    const body = { stores: [{ storeId: 1, name: "Main", address: null, active: true, cityId: 1, zoneId: 2, isDefault: true, isDefaultReturn: false }], cachedAt: "2026-01-01T00:00:00.000Z" };
    get.mockResolvedValue(ok(body));
    expect(await pathaoApi.stores()).toEqual(body);
    expect(get).toHaveBeenCalledWith("/courier/settings/pathao/stores");
  });

  it("query keys stay under [courier]", () => {
    expect(ck.pathaoSettings()).toEqual(["courier", "pathao", "settings"]);
    expect(ck.pathaoStores()).toEqual(["courier", "pathao", "stores"]);
    expect(ck.pathaoSettings().slice(0, 1)).toEqual(ck.all);
  });
});
