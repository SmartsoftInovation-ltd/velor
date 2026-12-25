const http = require("http");
const express = require("express");
const nock = require("nock");
const request = require("supertest");
const { createStub } = require("../../scripts/steadfastStub");
const { loadFixture, htmlGatewayError } = require("../fixtures/steadfast");
const { signWebhook } = require("../helpers/webhook");
const { SteadfastProvider } = require("../../src/service/couriers/providers/steadfast/steadfastProvider");
const { createSteadfastClient } = require("../../src/service/couriers/providers/steadfast/steadfastClient");
const { createPauseStore } = require("../../src/service/couriers/courierPauseStore");

const KEYS = { "Api-Key": "test-api-key", "Secret-Key": "test-secret-key" };
const P = "/api/v1";
const orderBody = (over = {}) => ({ ...loadFixture("create_order.request").body, ...over });

let stub;
beforeAll(() => nock.enableNetConnect(/127\.0\.0\.1/));
afterAll(() => nock.enableNetConnect());
beforeEach(() => {
  stub = createStub();
});
afterEach(async () => {
  await stub.close();
  jest.restoreAllMocks();
});

const post = (path, body, headers = KEYS) => request(stub.app).post(`${P}${path}`).set(headers).send(body);
const get = (path, headers = KEYS) => request(stub.app).get(`${P}${path}`).set(headers);

describe("steadfast stub", () => {
  it("1. create_order books once and refuses the same invoice again", async () => {
    const a = await post("/create_order", orderBody());
    expect(a.status).toBe(200);
    expect(typeof a.body.consignment.consignment_id).toBe("number");
    expect(typeof a.body.consignment.tracking_code).toBe("string");
    expect(stub.stats().createsByInvoice["SL-1A2B3C4D"]).toBe(1);
    const b = await post("/create_order", orderBody());
    expect(b.status).toBe(loadFixture("create_order.duplicate").httpStatus);
    expect(b.body).toEqual(loadFixture("create_order.duplicate").body);
    expect(stub.stats().createsByInvoice["SL-1A2B3C4D"]).toBe(2);
  });

  it("2. bulk answers success and duplicate items matched by invoice", async () => {
    await post("/create_order", orderBody({ invoice: "SL-0001" }));
    const res = await post("/create_order/bulk-order/extended", {
      data: [orderBody({ invoice: "SL-0001" }), orderBody({ invoice: "SL-0002" }), orderBody({ invoice: "SL-0003" })],
    });
    expect(res.status).toBe(200);
    expect(stub.stats().createsByInvoice).toEqual({ "SL-0001": 2, "SL-0002": 1, "SL-0003": 1 });
    const byInvoice = Object.fromEntries(res.body.data.map((i) => [i.invoice, i]));
    expect(byInvoice["SL-0001"]).toEqual(loadFixture("bulk_extended.duplicate").body.data[0]);
    expect(byInvoice["SL-0002"].status).toBe("success");
    expect(typeof byInvoice["SL-0002"].consignment_id).toBe("number");
    expect(byInvoice["SL-0003"].tracking_code).toEqual(expect.any(String));
    const tooMany = await post("/create_order/bulk-order/extended", { data: Array.from({ length: 501 }, (_, i) => orderBody({ invoice: `X-${i}` })) });
    expect(tooMany.status).toBe(400);
  });

  it("3. status reads follow advance()", async () => {
    const created = (await post("/create_order", orderBody())).body.consignment;
    expect((await get(`/status_by_cid/${created.consignment_id}`)).body.delivery_status).toBe("in_review");
    expect(stub.advance(created.consignment_id, "delivered")).toBe(true);
    expect((await get(`/status_by_cid/${created.consignment_id}`)).body).toEqual({ status: 200, delivery_status: "delivered" });
    expect((await get("/status_by_invoice/SL-1A2B3C4D")).body.delivery_status).toBe("delivered");
    expect((await get(`/status_by_trackingcode/${created.tracking_code}`)).body.delivery_status).toBe("delivered");
    expect((await get(`/status_with_return_status_by_cid/${created.consignment_id}`)).body.delivery_status).toBe("delivered");
    expect((await get("/trackings_by_invoice/SL-1A2B3C4D")).body.tracking.length).toBeGreaterThan(0);
    expect((await get("/status_by_cid/999")).status).toBe(404);
    expect(stub.advance(999, "delivered")).toBe(false);
  });

  it("3b. the other client paths answer", async () => {
    expect((await get("/ping")).body.message).toBe("pong");
    expect((await get("/get_balance")).body.current_balance).toEqual(expect.any(Number));
    expect((await get("/payments")).body.payments.length).toBeGreaterThan(0);
    expect((await get("/payments/SFC-88213")).body.payment.payment_id).toBe("SFC-88213");
    expect((await get("/parcel_states/in_review")).body.state).toBe("in_review");
    expect((await get("/parcel_states/bogus")).status).toBe(404);
    expect((await get("/get_return_requests")).body.data.length).toBeGreaterThan(0);
    const created = (await post("/create_order", orderBody())).body.consignment;
    const ret = await post("/create_return_request", { consignment_id: created.consignment_id, reason: "x" });
    expect(ret.status).toBe(201);
    expect(ret.body.consignment_id).toBe(created.consignment_id);
    const bad = await post("/create_return_request", {});
    expect(bad.status).toBe(422);
  });

  it("4. missing keys give 401; one key past rpmPerKey gets the 429 lock-out", async () => {
    const none = await request(stub.app).get(`${P}/ping`);
    expect(none.status).toBe(401);
    expect(none.body).toEqual(loadFixture("create_order.401").body);
    await stub.close();
    stub = createStub({ rpmPerKey: 1000, now: () => new Date("2026-12-25T10:00:30Z") });
    for (let i = 0; i < 1000; i += 1) {
      const r = await get("/ping");
      if (r.status !== 200) throw new Error(`request ${i} gave ${r.status}`);
    }
    const over = await get("/ping");
    expect(over.status).toBe(429);
    expect(over.body).toEqual(loadFixture("create_order.429_lockout").body);
    const s = stub.stats();
    expect(s.maxPerKeyPerMinute).toBe(1001);
    expect(Object.values(s.byKeyPerMinute["-key"])).toEqual([1001]);
    expect(s.requests).toBe(1001);
  }, 30000);

  it("5. html502 mode fails every route and ok restores", async () => {
    stub.setMode("html502");
    for (const [m, p] of [["get", "/ping"], ["post", "/create_order"], ["get", "/get_balance"]]) {
      const r = await request(stub.app)[m](`${P}${p}`).set(KEYS).send({});
      expect(r.status).toBe(502);
      expect(r.text).toBe(htmlGatewayError());
    }
    stub.setMode("ok");
    expect((await get("/ping")).status).toBe(200);
    expect(() => stub.setMode("nope")).toThrow();
  });

  it("5b. timeout mode never answers", async () => {
    stub.setMode("timeout");
    const server = await stub.listen(0);
    const port = server.address().port;
    const outcome = await new Promise((resolve) => {
      const req = http.get({ host: "127.0.0.1", port, path: `${P}/ping`, headers: KEYS }, () => resolve("answered"));
      req.on("error", () => resolve("closed"));
      setTimeout(() => {
        req.destroy();
        resolve("silent");
      }, 300);
    });
    expect(outcome).toBe("silent");
  });

  it("5c. latency delays answers and reset clears state", async () => {
    await stub.close();
    stub = createStub({ latencyMs: 80 });
    const t0 = Date.now();
    await get("/ping");
    expect(Date.now() - t0).toBeGreaterThanOrEqual(70);
    await post("/create_order", orderBody());
    stub.reset();
    expect(stub.stats()).toEqual({ requests: 0, byKeyPerMinute: {}, createsByInvoice: {}, maxPerKeyPerMinute: 0 });
    expect((await post("/create_order", orderBody())).status).toBe(200);
  });

  it("6. __advance posts a webhook signed like Steadfast", async () => {
    const seen = [];
    const receiver = express();
    receiver.post("/hook", express.raw({ type: "*/*" }), (req, res) => {
      seen.push({ headers: req.headers, raw: req.body.toString("utf8") });
      res.sendStatus(200);
    });
    const rs = await new Promise((resolve) => {
      const s = receiver.listen(0, "127.0.0.1", () => resolve(s));
    });
    try {
      const created = (await post("/create_order", orderBody())).body.consignment;
      const token = "test-webhook-token";
      const res = await request(stub.app)
        .post(`/__advance/${created.consignment_id}/delivered`)
        .send({ webhookUrl: `http://127.0.0.1:${rs.address().port}/hook`, token });
      expect(res.status).toBe(200);
      expect(seen).toHaveLength(1);
      const { headers, raw } = seen[0];
      expect(headers["x-signature"]).toBe(signWebhook(raw, token));
      expect(headers.authorization).toBe(`Bearer ${token}`);
      expect(headers["idempotency-key"]).toBeTruthy();
      expect(headers["user-agent"]).toBe("Steadfast-Webhook/1.0");
      const body = JSON.parse(raw);
      expect(body).toMatchObject({ notification_type: "delivery_status", consignment_id: created.consignment_id, invoice: "SL-1A2B3C4D", status: "delivered" });
      expect((await get(`/status_by_cid/${created.consignment_id}`)).body.delivery_status).toBe("delivered");
      expect((await request(stub.app).post("/__advance/999/delivered").send({})).status).toBe(404);
      // without a webhook the status still moves
      expect((await request(stub.app).post(`/__advance/${created.consignment_id}/cancelled`)).status).toBe(200);
      expect(seen).toHaveLength(1);
    } finally {
      await new Promise((resolve) => rs.close(resolve));
    }
  });

  it("6b. the helper routes: stats, mode, reset", async () => {
    await get("/ping");
    expect((await request(stub.app).get("/__stats")).body.requests).toBe(1);
    expect((await request(stub.app).post("/__mode/html502")).status).toBe(200);
    expect((await get("/ping")).status).toBe(502);
    expect((await request(stub.app).post("/__mode/bogus")).status).toBe(400);
    await request(stub.app).post("/__mode/ok");
    await request(stub.app).post("/__reset");
    expect((await request(stub.app).get("/__stats")).body.requests).toBe(0);
  });

  it("7. the real provider books against it", async () => {
    const server = await stub.listen(0);
    const baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
    const store = createPauseStore({ redis: { get: async () => null, set: async () => "OK", del: async () => 1 } });
    const provider = new SteadfastProvider({
      clientFactory: (o) => createSteadfastClient({ ...o, pauseStore: store, rateLimiter: { acquire: async () => {} } }),
    });
    const ctx = { tenantId: "t1", credentials: { apiKey: "test-api-key", secretKey: "test-secret-key" }, baseUrl, shipmentId: "s1" };
    const input = loadFixture("booking_input.sample").body;
    jest.spyOn(console, "log").mockImplementation(() => {});
    const r = await provider.book(ctx, input);
    expect(r.outcome).toBe("booked");
    expect(r.consignmentId).toMatch(/^\d+$/);
    expect(r.trackingCode).toEqual(expect.any(String));
    expect(stub.stats().createsByInvoice["SL-1A2B3C4D"]).toBe(1);
  });

  it("8. a run prints neither key nor webhook token", async () => {
    const out = [];
    for (const m of ["log", "warn", "error", "info"]) jest.spyOn(console, m).mockImplementation((...a) => out.push(a.join(" ")));
    const created = (await post("/create_order", orderBody())).body.consignment;
    await get("/ping", {});
    await request(stub.app).post(`/__advance/${created.consignment_id}/delivered`).send({ webhookUrl: "http://127.0.0.1:1/hook", token: "test-webhook-token" });
    const server = await stub.listen(0);
    expect(server).toBeTruthy();
    const text = out.join("\n");
    expect(text).not.toContain("test-api-key");
    expect(text).not.toContain("test-webhook-token");
    expect(text).not.toContain("test-secret-key");
  });
});
