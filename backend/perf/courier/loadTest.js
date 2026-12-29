#!/usr/bin/env node
"use strict";
/**
 * Courier load test (Sprint 6 Task 19). One command runs the Steadfast stub, the API, the courier
 * workers, the poll scheduler, bulk batches and signed webhooks against the local perf stack,
 * measures the NFRs and writes perf/courier/out/<time>.json and .md (REPORT_TEMPLATE filled).
 *
 *   npm run perf:up
 *   npm run perf:courier -- [flags]        # exit 1 when any verdict fails
 *
 * Flags (defaults are the scaled-down run; the full figures are in brackets):
 *   --tenants 20 [200]  --parcels 2000 [30000]  --workers 2 [4]  --concurrency 5
 *   --batches 2 [10]  --batchSize 100 [500]  --webhooks 500 [5000]  --webhookRps 50 [200]
 *   --listShipments 5000 [50000]  --minutes 15 [60]  --stubLatencyMs 150  --chaos false
 *
 * Safety: assertPerfTarget() runs before any src/ module loads and refuses a non-local or
 * non-"perf" database. Every Steadfast call goes to the in-process stub on 127.0.0.1. Logs are
 * fixed text plus counts; keys (perf-key-<n>), secrets and webhook tokens are never printed.
 * "--role worker" is internal: the chaos run starts one worker as a child process it can kill.
 */
const { assertPerfTarget, assertConnectedTarget } = require("../lib/guard");
const target = assertPerfTarget();

const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const crypto = require("crypto");
const { spawn } = require("child_process");
const { performance } = require("perf_hooks");

const DEFAULTS = {
  tenants: 20, parcels: 2000, workers: 2, concurrency: 5, batches: 2, batchSize: 100,
  webhooks: 500, webhookRps: 50, listShipments: 5000, minutes: 15, stubLatencyMs: 150, chaos: false,
};
const OUT_DIR = path.join(__dirname, "out");

function parseArgs(argv) {
  const args = { ...DEFAULTS, role: "main" };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (!flag.startsWith("--")) throw new Error("Unknown argument");
    const name = flag.slice(2);
    const value = argv[i + 1];
    if (name === "role") args.role = value;
    else if (name === "chaos") args.chaos = value === "true";
    else if (name in DEFAULTS) {
      const n = Number(value);
      if (!Number.isFinite(n) || n < 0) throw new Error(`Bad value for --${name}`);
      args[name] = n;
    } else throw new Error(`Unknown flag --${name}`);
    i += 1;
  }
  if (args.tenants < 1 || args.parcels < args.tenants) throw new Error("Need at least one tenant and one parcel per tenant");
  if (args.batchSize < 1 || args.batchSize > 500) throw new Error("--batchSize must be between 1 and 500");
  if (args.minutes <= 0) throw new Error("--minutes must be above 0");
  return args;
}

// Everything printed goes through say(); other stdout (access logs, job logs) is dropped
const realWrite = process.stdout.write.bind(process.stdout);
const say = (line) => realWrite(`[perf:courier] ${line}\n`);
process.stdout.write = (chunk, ...rest) => {
  if (String(chunk).startsWith("[perf:courier]")) return realWrite(chunk, ...rest);
  const cb = rest.find((f) => typeof f === "function");
  if (cb) cb();
  return true;
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const flatten = (n) => Math.round(n * 100) / 100;

function prepareEnv(role) {
  Object.assign(process.env, {
    TENANCY_MODE: "strict",
    ACCESS_TOKEN_SECRET: "perf-access-secret-perf-access-secret-000001",
    REFRESH_TOKEN_SCCERET: "perf-refresh-secret-perf-refresh-secret-0001",
    RATE_LIMIT_MAX: "1000000",
    COURIER_ALERT_EMAIL: "off", // a load run never sends mail
    API_PUBLIC_URL: "http://127.0.0.1",
  });
  // The seeded fake keys are encrypted under a key made for this run; a child worker inherits it
  if (role === "main") process.env.SETTINGS_ENCRYPTION_KEYS = `v1:${crypto.randomBytes(32).toString("base64")}`;
}

async function connectMongo() {
  require("module-alias/register");
  const mongoose = require("mongoose");
  require("../lib/db").loadModels();
  // autoIndex off: a shared perf database may hold millions of other documents; indexes of the
  // courier collections are ensured explicitly below.
  await mongoose.connect(target.uri, { autoIndex: false, maxPoolSize: 50, appName: "velor-perf-courier" });
  assertConnectedTarget(mongoose.connection);
  return mongoose;
}

async function ensureIndexes(mongoose) {
  for (const name of ["Shipment", "CourierBatch", "CourierIntegrationState", "CourierWebhookEvent", "ShipmentEvent", "CourierApiLog", "Tenant", "TenantSettings"]) {
    try {
      await mongoose.model(name).createIndexes();
    } catch {
      say(`index setup failed for ${name}`);
    }
  }
}

// ---- child worker (chaos) ----
async function childWorker(args) {
  const mongoose = await connectMongo();
  void mongoose;
  const { startCourierWorker } = require("../../src/workers/courier.worker");
  startCourierWorker({ concurrency: args.concurrency });
  if (process.send) process.send({ ready: true });
}

function spawnChild(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [__filename, "--role", "worker", "--concurrency", String(args.concurrency)], {
      stdio: ["ignore", "ignore", "ignore", "ipc"],
      env: process.env,
    });
    const timer = setTimeout(() => reject(new Error("Child worker did not start")), 60000);
    child.once("message", () => { clearTimeout(timer); resolve(child); });
    child.once("exit", () => { clearTimeout(timer); reject(new Error("Child worker exited early")); });
  });
}

// ---- measures ----
function postWebhook(agent, port, webhookKey, token, body, idempotencyKey) {
  return new Promise((resolve) => {
    const raw = JSON.stringify(body);
    const started = performance.now();
    const req = http.request({
      host: "127.0.0.1", port, path: `/api/v1/hooks/steadfast/${webhookKey}`, method: "POST", agent,
      headers: {
        "content-type": "application/json", "content-length": Buffer.byteLength(raw), "user-agent": "Steadfast-Webhook/1.0",
        authorization: `Bearer ${token}`, "x-signature": crypto.createHmac("sha256", token).update(raw).digest("hex"), "idempotency-key": idempotencyKey,
      },
    }, (res) => {
      res.resume();
      res.on("end", () => resolve({ ms: performance.now() - started, status: res.statusCode }));
    });
    req.on("error", () => resolve({ ms: performance.now() - started, status: 0 }));
    req.end(raw);
  });
}

async function main(args) {
  const metrics = require("./metrics");
  const seed = require("./seed");
  say(`starting minutes=${args.minutes} tenants=${args.tenants} parcels=${args.parcels} workers=${args.workers} chaos=${args.chaos}`);

  const mongoose = await connectMongo();
  const ctx = require("../../src/tenancy/context");
  const { createStub } = require("../../scripts/steadfastStub");
  const settingsService = require("../../src/settings/settings.service");
  settingsService.setSettingsPublisher(async () => {});
  const Shipment = require("../../src/models/shipment.model");
  const CourierBatch = require("../../src/models/courierBatch.model");
  const { cache, connection } = require("../../src/config/redis.config");

  const cleanups = [];
  const cleanup = async () => { for (const fn of cleanups.reverse()) { try { await fn(); } catch { /* best effort */ } } };
  let code = 0;
  try {
    await ensureIndexes(mongoose);
    const removed = await seed.cleanup();
    say(`cleared ${removed} earlier load-test tenants`);

    // Steadfast stand-in on an ephemeral port
    const stub = createStub({ latencyMs: args.stubLatencyMs });
    const stubServer = await stub.listen(0);
    cleanups.push(() => stub.close());
    const stubUrl = `http://127.0.0.1:${stubServer.address().port}/api/v1`;

    // ---- seed ----
    const seedStart = Date.now();
    const tenants = await seed.seedTenants({ count: args.tenants, baseUrl: stubUrl });
    // Parcels fall due over the first 10 minutes from the moment the run starts (about when seeding ends)
    const baseTime = Date.now() + 30000;
    const parcelMap = await seed.seedParcels({ tenants, parcels: args.parcels, stubUrl, baseTime });
    const big = await seed.seedBigTenant({ count: args.listShipments });
    const batchOrders = [];
    for (let b = 0; b < args.batches; b += 1) batchOrders.push(await seed.seedBatchOrders({ tenant: tenants[b % tenants.length], batch: b, size: args.batchSize }));
    say(`seeded tenants=${tenants.length} parcels=${parcelMap.size} listShipments=${args.listShipments} batchOrders=${args.batches * args.batchSize} in ${Math.round((Date.now() - seedStart) / 1000)}s`);

    // ---- API on an ephemeral port ----
    const { server, io } = require("../../src/app");
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    cleanups.push(() => { io.close(); return new Promise((resolve) => server.close(resolve)); });
    const apiPort = server.address().port;

    // ---- workers: in-process, plus one child process in the chaos run ----
    const { startCourierWorker } = require("../../src/workers/courier.worker");
    const { courierQueue } = require("../../src/queues/courier.queue");
    const inProcess = args.chaos ? Math.max(0, args.workers - 1) : args.workers;
    const workers = [];
    for (let i = 0; i < inProcess; i += 1) workers.push(startCourierWorker({ concurrency: args.concurrency }));
    cleanups.push(async () => { await Promise.all(workers.map((w) => w.close())); await courierQueue.close(); });
    let child = null;
    let childPid = null; // the only process this script is allowed to signal
    const chaos = { enabled: args.chaos, killed: false, replaced: false };
    if (args.chaos) {
      child = await spawnChild(args);
      childPid = child.pid;
      cleanups.push(() => { if (child && child.exitCode === null) child.kill("SIGTERM"); });
    }
    say(`workers inProcess=${inProcess} child=${args.chaos ? 1 : 0}`);

    // ---- measures ----
    const { runPollScheduler } = require("../../src/jobs/courierPollScheduler.job");
    const bulkBooking = require("../../src/service/couriers/bulkBooking.service");
    const shipmentQuery = require("../../src/service/couriers/shipmentQuery.service");

    // Explain of the scheduler's own two lookups (filter, sort and limit come from the job module)
    const { cancelledDueQuery, activeDueQuery } = require("../../src/jobs/courierPollScheduler.job");
    const explainAt = new Date(baseTime + 5 * 60000);
    const schedulerLimit = Number(process.env.COURIER_POLL_BATCH) || 200;
    const explainFor = (q) => ctx.runForTenant(tenants[0].id, async () =>
      Shipment.find(q.filter).sort(q.sort).limit(q.limit).select("_id").lean().explain("queryPlanner"));
    const cancelledQ = cancelledDueQuery(explainAt, schedulerLimit);
    const explain = {
      active: { plan: await explainFor(activeDueQuery(explainAt, schedulerLimit - cancelledQ.limit)) },
      cancelled: { plan: await explainFor(cancelledQ) },
    };

    const t0 = Date.now();
    const endAt = t0 + args.minutes * 60000;
    const phaseAt = (fraction) => t0 + Math.floor(args.minutes * 60000 * fraction);

    // poll lag: first time a parcel's lastPolledAt is seen
    const firstSeen = new Map();
    let watermark = t0 - 1000;
    const sampleLag = async () => {
      const from = watermark;
      watermark = Date.now() - 5000;
      const rows = await Shipment.collection.find({ "sync.lastPolledAt": { $gte: new Date(from) } }, { projection: { "sync.lastPolledAt": 1 } }).toArray();
      for (const r of rows) {
        const id = String(r._id);
        if (parcelMap.has(id) && !firstSeen.has(id)) firstSeen.set(id, new Date(r.sync.lastPolledAt).getTime());
      }
    };

    // the lock key is shared with the real cron (240 s); this run asks every 60 s, so the lock is bypassed
    const noLock = { set: async () => "OK" };
    let ticks = 0;
    let queuedTotal = 0;
    const tick = async () => {
      const res = await runPollScheduler({ now: new Date(), redis: noLock });
      ticks += 1;
      queuedTotal += res.queued;
      say(`t+${Math.round((Date.now() - t0) / 1000)}s scheduler queued=${res.queued} tenants=${res.tenants}`);
    };

    const webhookSamples = [];
    const webhookTargets = new Set(); // `${tenantId}:${cid}`: left out of the poll-lag figure (a webhook also refreshes the parcel)
    const runWebhooks = async () => {
      const byTenant = new Map();
      for (const p of parcelMap.values()) {
        if (!byTenant.has(p.tenantId)) byTenant.set(p.tenantId, []);
        byTenant.get(p.tenantId).push(p.cid);
      }
      const agent = new http.Agent({ keepAlive: true, maxSockets: 200 });
      const pending = [];
      const startedAt = performance.now();
      for (let i = 0; i < args.webhooks; i += 1) {
        const wait = startedAt + (i * 1000) / args.webhookRps - performance.now();
        if (wait > 1) await sleep(wait);
        const tenant = tenants[i % tenants.length];
        const list = byTenant.get(String(tenant.id));
        const cid = list[Math.floor(i / tenants.length) % list.length];
        webhookTargets.add(`${tenant.id}:${cid}`);
        const body = {
          notification_type: "delivery_status", consignment_id: Number(cid), invoice: `PP-${i}`, cod_amount: 1060, status: "delivered",
          delivery_charge: 100, tracking_message: "Parcel delivered to the customer.", updated_at: new Date().toISOString().replace("T", " ").slice(0, 19),
        };
        pending.push(postWebhook(agent, apiPort, tenant.webhookKey, tenant.webhookToken, body, `perf-wh-${i}`).then((r) => webhookSamples.push(r)));
      }
      await Promise.all(pending);
      agent.destroy();
      say(`webhooks done sent=${webhookSamples.length}`);
    };

    const batchResults = [];
    const killAndReplace = async () => {
      await sleep(1500); // the chunk jobs are in flight
      if (child && child.pid === childPid && child.exitCode === null) {
        process.kill(childPid, "SIGKILL"); // our own child only
        chaos.killed = true;
        say("chaos: worker killed");
      }
      child = await spawnChild(args);
      childPid = child.pid;
      chaos.replaced = true;
      say("chaos: replacement worker started");
    };
    const runBatches = async () => {
      const started = await Promise.all(Array.from({ length: args.batches }, async (_, b) => {
        const tenant = tenants[b % tenants.length];
        const began = Date.now();
        try {
          const { batch } = await ctx.runForTenant(tenant.id, () => bulkBooking.startBulk(batchOrders[b], { actor: null }));
          return { tenant, began, id: batch._id };
        } catch {
          return { tenant, began, id: null };
        }
      }));
      say(`bulk batches started=${started.filter((s) => s.id).length} of ${args.batches}`);
      const killed = args.chaos ? killAndReplace() : null;
      await Promise.all(started.map(async (s) => {
        if (!s.id) { batchResults.push({ finished: false, sec: null, booked: 0, failed: 0 }); return; }
        const deadline = s.began + 300000;
        while (Date.now() < deadline) {
          const row = await ctx.runForTenant(s.tenant.id, () => CourierBatch.findById(s.id).select("status counts").lean());
          if (row && ["completed", "completed_with_errors"].includes(row.status)) {
            batchResults.push({ finished: true, sec: (Date.now() - s.began) / 1000, booked: row.counts?.booked ?? 0, failed: row.counts?.failed ?? 0 });
            return;
          }
          await sleep(500);
        }
        batchResults.push({ finished: false, sec: (Date.now() - s.began) / 1000, booked: 0, failed: 0 });
      }));
      if (killed) await killed;
      say(`bulk batches finished=${batchResults.filter((r) => r.finished).length} of ${args.batches}`);
    };

    const listSamples = [];
    const runList = async () => {
      const call = (query) => ctx.runForTenant(big.id, () => shipmentQuery.listShipments(query));
      await call({ limit: 25 }); // warm-up, not timed
      let cursor = (await call({ limit: 25 })).nextCursor;
      let deep = cursor;
      for (let i = 0; i < 20 && deep; i += 1) deep = (await call({ limit: 25, cursor: deep })).nextCursor;
      const shapes = [{ limit: 25 }, { limit: 25, status: ["booked", "in_transit"] }, { limit: 25, cursor }, { limit: 25, cursor: deep }];
      for (let i = 0; i < 50; i += 1) {
        const started = performance.now();
        await call(shapes[i % shapes.length]);
        listSamples.push(performance.now() - started);
      }
      say("list timing done samples=50");
    };

    // ---- timeline ----
    const tasks = [
      { at: phaseAt(0.25), name: "webhooks", run: runWebhooks },
      { at: phaseAt(args.chaos ? 0.5 : 0.2), name: "batches", run: runBatches },
      { at: phaseAt(0.7), name: "list", run: runList },
    ];
    const inFlight = [];
    let nextTick = t0;
    let nextSample = t0 + 5000;
    say("run started");
    while (Date.now() < endAt) {
      const now = Date.now();
      if (now >= nextTick) { nextTick += 60000; inFlight.push(tick()); }
      if (now >= nextSample) { nextSample += 5000; await sampleLag(); }
      for (const t of tasks.filter((x) => !x.started && now >= x.at)) {
        t.started = true;
        say(`phase ${t.name} begins`);
        inFlight.push(t.run());
      }
      await sleep(250);
    }
    // a phase that did not get its start inside a very short run still runs
    for (const t of tasks.filter((x) => !x.started)) { t.started = true; inFlight.push(t.run()); }
    await Promise.allSettled(inFlight);
    await sleep(2000);
    await sampleLag();
    const finishedAt = Date.now();

    // ---- results ----
    const graceMs = Math.min(120000, args.minutes * 15000); // 2 min, less in a very short run
    const due = [];
    const lags = [];
    let unpolled = 0;
    for (const [id, p] of parcelMap) {
      if (p.dueAt > endAt - graceMs) continue; // too late in the run to be polled before it ends
      if (webhookTargets.has(`${p.tenantId}:${p.cid}`)) continue;
      due.push(id);
      const effectiveDue = Math.max(p.dueAt, t0);
      const seen = firstSeen.get(id);
      if (seen === undefined) { unpolled += 1; lags.push((endAt - effectiveDue) / 60000); } else lags.push(Math.max(0, seen - effectiveDue) / 60000);
    }
    const stats = stub.stats();
    const twice = Object.values(stats.createsByInvoice).filter((n) => n > 1).length;
    const webhookMs = webhookSamples.map((s) => s.ms);
    const info = await cache.info("server");
    const redisVersion = (/redis_version:([\d.]+)/.exec(info) || [])[1] || "unknown";
    const mongoVersion = (await mongoose.connection.db.admin().command({ buildInfo: 1 })).version;

    const results = {
      startedAt: new Date(t0).toISOString(),
      durationSec: (finishedAt - t0) / 1000,
      params: { tenants: args.tenants, parcels: args.parcels, workers: args.workers, concurrency: args.concurrency, batches: args.batches, batchSize: args.batchSize, webhooks: args.webhooks, webhookRps: args.webhookRps, listShipments: args.listShipments, minutes: args.minutes, stubLatencyMs: args.stubLatencyMs, chaos: args.chaos },
      environment: {
        node: process.version, platform: `${os.platform()} ${os.arch()}`, cpus: os.cpus().length, memGb: Math.round(os.totalmem() / 1073741824),
        mongo: `${mongoVersion} (perf, port ${new URL(target.uri.replace("mongodb://", "http://")).port || "27017"})`, redis: `${redisVersion} (perf)`,
        topology: `one Node process: API, ${inProcess} worker(s)${args.chaos ? " plus 1 child worker" : ""}, scheduler, stub`,
      },
      measures: {
        keyRate: { maxPerMinute: metrics.maxPerMinute(stats.byKeyPerMinute), keys: Object.keys(stats.byKeyPerMinute).length, stubRequests: stats.requests },
        pollLag: { due: due.length, polled: due.length - unpolled, unpolled, p50Min: metrics.percentile(lags, 50), p95Min: metrics.percentile(lags, 95), maxMin: lags.length ? Math.max(...lags) : null, schedulerRuns: ticks, queued: queuedTotal },
        explain,
        batches: { started: args.batches, size: args.batchSize, finished: batchResults.filter((r) => r.finished).length, booked: batchResults.map((r) => r.booked), failed: batchResults.map((r) => r.failed), durationsSec: batchResults.filter((r) => r.sec !== null).map((r) => flatten(r.sec)) },
        duplicates: { invoices: Object.keys(stats.createsByInvoice).length, createdTwice: twice },
        webhooks: { sent: webhookSamples.length, ok: webhookSamples.filter((s) => s.status === 200).length, p50Ms: metrics.percentile(webhookMs, 50), p95Ms: metrics.percentile(webhookMs, 95), p99Ms: metrics.percentile(webhookMs, 99) },
        list: { samples: listSamples.length, shipments: args.listShipments, p50Ms: metrics.percentile(listSamples, 50), p95Ms: metrics.percentile(listSamples, 95) },
        chaos,
      },
    };

    fs.mkdirSync(OUT_DIR, { recursive: true });
    const stamp = new Date().toISOString().replace(/:/g, "-");
    fs.writeFileSync(path.join(OUT_DIR, `${stamp}.json`), JSON.stringify(results, null, 2));
    fs.writeFileSync(path.join(OUT_DIR, `${stamp}.md`), metrics.renderReport(results));
    const verdicts = metrics.evaluate(results);
    for (const v of verdicts) say(`${v.pass ? "PASS" : "FAIL"} ${v.id} measured=${v.measured} limit=${v.limit}`);
    const allPass = verdicts.every((v) => v.pass);
    say(`RESULT: ${allPass ? "PASS" : "FAIL"} report=out/${stamp}.md`);
    code = allPass ? 0 : 1;
  } finally {
    await cleanup();
    try { await seed.cleanup(); } catch { /* the next run clears it */ }
    const keys = await cache.keys("bull-*:courier:*").catch(() => []);
    if (keys.length) await cache.del(...keys).catch(() => {});
    await Promise.allSettled([connection.quit(), cache.quit(), mongoose.disconnect()]);
  }
  return code;
}

(async () => {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (err) {
    say(`bad arguments: ${err.message}`);
    process.exit(2);
  }
  prepareEnv(args.role);
  process.on("unhandledRejection", () => say("unhandled rejection"));
  try {
    if (args.role === "worker") return await childWorker(args);
    const code = await main(args);
    process.exit(code);
  } catch {
    say("run failed");
    process.exit(2);
  }
  return undefined;
})();
