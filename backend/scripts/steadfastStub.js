// Local Steadfast stand-in for load tests, the rehearsal and manual work.
// In memory, answers in the shapes of tests/fixtures/steadfast, binds 127.0.0.1 only.
// It never prints an API key, secret key or webhook token: only fixed strings are logged.
const crypto = require("crypto");
const express = require("express");
const axios = require("axios");
const { loadFixture, htmlGatewayError } = require("../tests/fixtures/steadfast");

const HOST = "127.0.0.1";
const MODES = ["ok", "html502", "timeout"];
const MAX_BULK_ITEMS = 500;
const PARCEL_STATES = ["in_review", "delivery_processing", "cod_processing", "return_requests"];

const fx = (name) => loadFixture(name).body;
const last4 = (key) => String(key).slice(-4);

function createStub({ latencyMs = 0, rpmPerKey = 1000, now = () => new Date() } = {}) {
  let mode = "ok";
  let nextCid = 1424107;
  let orders; // cid -> order
  let byInvoice; // invoice -> order
  let counters;
  let server = null;
  const sockets = new Set();
  const held = new Set(); // responses parked by "timeout" mode

  function reset() {
    orders = new Map();
    byInvoice = new Map();
    counters = { requests: 0, byKeyPerMinute: {}, createsByInvoice: {}, maxPerKeyPerMinute: 0 };
    nextCid = 1424107;
  }
  reset();

  const findOrder = (id) => orders.get(Number(id));
  const findByTracking = (code) => [...orders.values()].find((o) => o.trackingCode === code);

  function createOrder(payload) {
    const invoice = payload && payload.invoice;
    if (!invoice) return { error: { httpStatus: 422, body: { status: 422, errors: { invoice: ["The invoice field is required."] } } } };
    // Every attempt that reaches booking counts, so a value above 1 shows a double send.
    counters.createsByInvoice[String(invoice)] = (counters.createsByInvoice[String(invoice)] || 0) + 1;
    if (byInvoice.has(String(invoice))) return { duplicate: true };
    const cid = nextCid++;
    const order = {
      cid,
      invoice: String(invoice),
      trackingCode: crypto.randomBytes(4).toString("hex").toUpperCase(),
      status: "in_review",
      payload,
      createdAt: now().toISOString(),
      events: [],
    };
    order.events.push({ consignment_id: cid, tracking_type: 1, text: "Consignment created by Sender(API).", created_at: order.createdAt });
    orders.set(cid, order);
    byInvoice.set(order.invoice, order);
    return { order };
  }

  const consignmentOf = (o) => ({
    consignment_id: o.cid,
    invoice: o.invoice,
    tracking_code: o.trackingCode,
    tracking_link: `https://steadfast.com.bd/tl/${o.trackingCode.toLowerCase()}`,
    recipient_name: o.payload.recipient_name,
    recipient_phone: o.payload.recipient_phone,
    recipient_address: o.payload.recipient_address,
    cod_amount: o.payload.cod_amount,
    status: o.status,
    note: o.payload.note || null,
    created_at: o.createdAt,
    updated_at: o.createdAt,
  });

  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "5mb" }));

  // ---- helper routes (not Steadfast) ----
  app.get("/__stats", (req, res) => res.json(stats()));
  app.post("/__reset", (req, res) => {
    reset();
    res.json({ ok: true });
  });
  app.post("/__mode/:mode", (req, res) => {
    if (!MODES.includes(req.params.mode)) return res.status(400).json({ ok: false, message: "Unknown mode" });
    setMode(req.params.mode);
    return res.json({ ok: true, mode: req.params.mode });
  });
  app.post("/__advance/:cid/:status", async (req, res) => {
    const { webhookUrl, token } = req.body || {};
    const result = await advanceAndNotify(req.params.cid, req.params.status, { webhookUrl, token });
    if (!result.found) return res.status(404).json({ ok: false, message: "Unknown consignment" });
    return res.json({ ok: true, webhook: result.webhook });
  });

  // ---- /api/v1 ----
  const api = express.Router();

  api.use((req, res, next) => {
    counters.requests += 1;
    if (mode === "timeout") {
      held.add(res); // never answered
      res.on("close", () => held.delete(res));
      return undefined;
    }
    return next();
  });
  api.use((req, res, next) => (latencyMs > 0 ? setTimeout(next, latencyMs) : next()));
  api.use((req, res, next) => {
    if (mode !== "html502") return next();
    return res.status(502).type("html").send(htmlGatewayError());
  });
  api.use((req, res, next) => {
    const apiKey = req.get("Api-Key");
    if (!apiKey || !req.get("Secret-Key")) return res.status(401).json(fx("create_order.401"));
    const bucket = (counters.byKeyPerMinute[last4(apiKey)] ||= {});
    const minute = Math.floor(now().getTime() / 60000);
    bucket[minute] = (bucket[minute] || 0) + 1;
    counters.maxPerKeyPerMinute = Math.max(counters.maxPerKeyPerMinute, bucket[minute]);
    if (bucket[minute] > rpmPerKey) return res.status(429).json(fx("create_order.429_lockout"));
    return next();
  });

  api.get("/ping", (req, res) => res.json({ ...fx("ping"), time: now().toISOString() }));

  api.post("/create_order", (req, res) => {
    const r = createOrder(req.body);
    if (r.error) return res.status(r.error.httpStatus).json(r.error.body);
    if (r.duplicate) return res.status(loadFixture("create_order.duplicate").httpStatus).json(fx("create_order.duplicate"));
    return res.json({ ...fx("create_order.success"), consignment: consignmentOf(r.order) });
  });

  api.post("/create_order/bulk-order/extended", (req, res) => {
    const items = req.body && req.body.data;
    if (!Array.isArray(items) || items.length === 0 || items.length > MAX_BULK_ITEMS) {
      return res.status(400).json({ status: 400, message: `Send between 1 and ${MAX_BULK_ITEMS} orders in data.` });
    }
    const data = items.map((item) => {
      const r = createOrder(item);
      const invoice = item && item.invoice;
      if (r.error) return { invoice, status: "error", error: ["The invoice field is required."], consignment_id: null };
      if (r.duplicate) return { ...fx("bulk_extended.duplicate").data[0], invoice };
      return {
        invoice: r.order.invoice,
        status: "success",
        consignment_id: r.order.cid,
        tracking_code: r.order.trackingCode,
        tracking_link: `https://steadfast.com.bd/tl/${r.order.trackingCode.toLowerCase()}`,
      };
    });
    return res.json({ status: 200, message: "Processed bulk order entries.", data });
  });

  const notFound = (res) => res.status(404).json({ status: 404, message: "Not Found" });
  const statusOf = (res, order) => (order ? res.json({ status: 200, delivery_status: order.status }) : notFound(res));
  api.get("/status_by_cid/:id", (req, res) => statusOf(res, findOrder(req.params.id)));
  api.get("/status_by_invoice/:invoice", (req, res) => statusOf(res, byInvoice.get(req.params.invoice)));
  api.get("/status_by_trackingcode/:code", (req, res) => statusOf(res, findByTracking(req.params.code)));
  api.get("/status_with_return_status_by_cid/:id", (req, res) => statusOf(res, findOrder(req.params.id)));
  api.get("/trackings_by_invoice/:invoice", (req, res) => {
    const order = byInvoice.get(req.params.invoice);
    return order ? res.json({ status: 200, tracking: order.events }) : notFound(res);
  });

  api.get("/get_balance", (req, res) => res.json(fx("balance")));
  api.get("/payments", (req, res) => res.json(fx("payments.list")));
  api.get("/payments/:id", (req, res) => {
    const body = fx("payment.detail");
    body.payment.payment_id = req.params.id;
    return res.json(body);
  });
  api.get("/parcel_states/:state", (req, res) => {
    if (!PARCEL_STATES.includes(req.params.state)) return notFound(res);
    return res.json({ ...fx("parcel_states.in_review"), state: req.params.state });
  });

  api.post("/create_return_request", (req, res) => {
    const b = req.body || {};
    const given = ["consignment_id", "invoice", "tracking_code"].filter((k) => b[k] !== undefined && b[k] !== null && b[k] !== "");
    if (given.length !== 1) return res.status(422).json({ status: 422, message: "Give exactly one of consignment_id, invoice or tracking_code." });
    const order =
      given[0] === "consignment_id" ? findOrder(b.consignment_id) : given[0] === "invoice" ? byInvoice.get(String(b.invoice)) : findByTracking(String(b.tracking_code));
    if (!order) return notFound(res);
    if (order.status === "delivered") return res.status(loadFixture("return.422").httpStatus).json(fx("return.422"));
    const now0 = now().toISOString();
    return res.status(loadFixture("return.created").httpStatus).json({
      ...fx("return.created"),
      consignment_id: order.cid,
      reason: b.reason ?? null,
      created_at: now0,
      updated_at: now0,
    });
  });
  api.get("/get_return_requests", (req, res) => res.json(fx("return_requests.list")));

  api.use((req, res) => notFound(res));
  app.use("/api/v1", api);

  // JSON parse failures and the like: fixed message, never the request.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => res.status(400).json({ status: 400, message: "Bad request" }));

  function stats() {
    return JSON.parse(JSON.stringify(counters));
  }

  function setMode(next) {
    if (!MODES.includes(next)) throw new Error("Unknown stub mode");
    mode = next;
  }

  // Stores the status. Returns false for an unknown consignment.
  function advance(consignmentId, status) {
    const order = findOrder(consignmentId);
    if (!order) return false;
    order.status = status;
    order.events.push({ consignment_id: order.cid, tracking_type: 2, text: `Status changed to ${status}.`, created_at: now().toISOString() });
    return true;
  }

  // advance() plus, when a webhookUrl is given, a delivery_status webhook signed like Steadfast.
  async function advanceAndNotify(consignmentId, status, { webhookUrl, token } = {}) {
    if (!advance(consignmentId, status)) return { found: false, webhook: null };
    if (!webhookUrl) return { found: true, webhook: null };
    const order = findOrder(consignmentId);
    const raw = JSON.stringify({
      notification_type: "delivery_status",
      consignment_id: order.cid,
      invoice: order.invoice,
      cod_amount: order.payload.cod_amount,
      status,
      delivery_charge: 100,
      tracking_message: `Status changed to ${status}.`,
      updated_at: now().toISOString().replace("T", " ").slice(0, 19),
    });
    const bearer = token || "";
    try {
      const r = await axios.post(webhookUrl, raw, {
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${bearer}`,
          "X-Signature": crypto.createHmac("sha256", bearer).update(raw).digest("hex"),
          "Idempotency-Key": crypto.randomUUID(),
          "User-Agent": "Steadfast-Webhook/1.0",
        },
        transformRequest: [(d) => d],
        validateStatus: () => true,
        timeout: 10000,
      });
      return { found: true, webhook: { delivered: true, httpStatus: r.status } };
    } catch {
      return { found: true, webhook: { delivered: false, httpStatus: null } };
    }
  }

  function listen(port = 4010) {
    return new Promise((resolve, reject) => {
      const s = app.listen(port, HOST, () => resolve(s));
      s.once("error", reject);
      s.on("connection", (sock) => {
        sockets.add(sock);
        sock.on("close", () => sockets.delete(sock));
      });
      server = s;
    });
  }

  function close() {
    for (const res of held) res.destroy();
    held.clear();
    for (const sock of sockets) sock.destroy();
    if (!server) return Promise.resolve();
    const s = server;
    server = null;
    return new Promise((resolve) => s.close(() => resolve()));
  }

  return { app, listen, close, stats, setMode, advance, advanceAndNotify, reset };
}

function parseArgs(argv) {
  const out = { port: 4010, latency: 0, rpm: 1000 };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === "--port") out.port = Number(argv[++i]);
    else if (flag === "--latency") out.latency = Number(argv[++i]);
    else if (flag === "--rpm") out.rpm = Number(argv[++i]);
  }
  return out;
}

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2));
  const stub = createStub({ latencyMs: args.latency || 0, rpmPerKey: args.rpm || 1000 });
  stub
    .listen(args.port)
    .then((server) => console.log(`Steadfast stub on http://${HOST}:${server.address().port}/api/v1`))
    .catch(() => {
      console.error("Steadfast stub could not start");
      process.exit(1);
    });
}

module.exports = { createStub };
