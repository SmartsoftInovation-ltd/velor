const fs = require("fs");
const path = require("path");
const metrics = require("../../perf/courier/metrics");

const TEMPLATE = path.join(__dirname, "../../perf/courier/REPORT_TEMPLATE.md");

// A run that passes every verdict (the 30 k figures are not needed: the verdicts read the numbers)
const passing = () => ({
  startedAt: "2026-12-25T10:00:00.000Z",
  durationSec: 912,
  params: { tenants: 20, parcels: 2000, workers: 2, concurrency: 5, batches: 2, batchSize: 100, webhooks: 500, webhookRps: 50, listShipments: 5000, minutes: 15, stubLatencyMs: 150, chaos: false },
  environment: { node: "v22.0.0", platform: "linux x64", cpus: 8, memGb: 16, mongo: "27018 (perf)", redis: "6380 (perf)" },
  measures: {
    keyRate: { maxPerMinute: 640, perMinute: { "y-1": { 100: 640 } } },
    pollLag: { due: 1800, polled: 1800, unpolled: 0, p50Min: 0.4, p95Min: 1.2, maxMin: 2.1 },
    explain: {
      active: { plan: { stage: "FETCH", inputStage: { stage: "IXSCAN", keyPattern: { tenantId: 1, "sync.nextPollAt": 1 } } } },
      cancelled: { plan: { stage: "FETCH", inputStage: { stage: "IXSCAN", keyPattern: { tenantId: 1, status: 1, createdAt: -1 } } } },
    },
    batches: { durationsSec: [31, 44], finished: 2, started: 2, size: 100, booked: [100, 100], failed: [0, 0] },
    duplicates: { invoices: 400, createdTwice: 0 },
    webhooks: { sent: 500, ok: 500, p50Ms: 12, p95Ms: 40, p99Ms: 90 },
    list: { samples: 50, p50Ms: 20, p95Ms: 60, shipments: 5000 },
    chaos: { enabled: false },
  },
});

describe("courier load metrics (pure)", () => {
  it("1. percentile is nearest-rank", () => {
    const values = Array.from({ length: 100 }, (_, i) => i + 1).reverse();
    expect(metrics.percentile(values, 95)).toBe(95);
    expect(metrics.percentile(values, 99)).toBe(99);
    expect(metrics.percentile([5, 1, 3], 50)).toBe(3);
    expect(metrics.percentile([7], 99)).toBe(7);
    expect(metrics.percentile([], 95)).toBeNull();
  });

  it("2. maxPerMinute finds the busiest minute and the verdict fails above 800", () => {
    const stats = { k1: { m1: 700, m2: 812 }, k2: { m1: 90 } };
    expect(metrics.maxPerMinute(stats)).toBe(812);
    expect(metrics.maxPerMinute({})).toBe(0);
    expect(metrics.LIMITS.keyPerMinute).toBe(800);
    expect(metrics.keyRateVerdict(812).pass).toBe(false);
    expect(metrics.keyRateVerdict(800).pass).toBe(true);
  });

  it("3. explainVerdict passes an IXSCAN on sync.nextPollAt and fails a COLLSCAN", () => {
    const ix = { queryPlanner: { winningPlan: { stage: "LIMIT", inputStage: { stage: "FETCH", inputStage: { stage: "IXSCAN", indexName: "tenantId_1_sync.nextPollAt_1", keyPattern: { tenantId: 1, "sync.nextPollAt": 1 } } } } } };
    const coll = { queryPlanner: { winningPlan: { stage: "SORT", inputStage: { stage: "COLLSCAN" } } } };
    const wrongIndex = { queryPlanner: { winningPlan: { stage: "FETCH", inputStage: { stage: "IXSCAN", keyPattern: { tenantId: 1, provider: 1 } } } } };
    expect(metrics.explainVerdict(ix).pass).toBe(true);
    expect(metrics.explainVerdict(coll).pass).toBe(false);
    expect(metrics.explainVerdict(wrongIndex).pass).toBe(false);
    // a COLLSCAN anywhere in the tree fails, even beside an IXSCAN (an OR plan)
    const mixed = { stage: "OR", inputStages: [{ stage: "IXSCAN", keyPattern: { "sync.nextPollAt": 1 } }, { stage: "COLLSCAN" }] };
    expect(metrics.explainVerdict(mixed).pass).toBe(false);
  });

  it("3b. the cancelled-parcel query passes on any IXSCAN (status, createdAt) and fails on a COLLSCAN", () => {
    const viaStatus = { stage: "FETCH", inputStage: { stage: "IXSCAN", keyPattern: { tenantId: 1, status: 1, createdAt: -1 } } };
    expect(metrics.explainVerdict(viaStatus, { kind: "cancelled" }).pass).toBe(true);
    // the active query's rule (needs sync.nextPollAt) is not asked of it
    expect(metrics.explainVerdict(viaStatus).pass).toBe(false);
    expect(metrics.explainVerdict({ stage: "COLLSCAN" }, { kind: "cancelled" }).pass).toBe(false);
    expect(metrics.explainVerdict(null, { kind: "cancelled" }).pass).toBe(false);
  });

  it("4. renderReport fills every placeholder and prints PASS only when every verdict passes", () => {
    const template = fs.readFileSync(TEMPLATE, "utf8");
    const placeholders = template.match(/\{\{\s*\w+\s*\}\}/g) || [];
    expect(placeholders.length).toBeGreaterThan(5);

    const ok = metrics.renderReport(passing());
    expect(ok).not.toMatch(/\{\{/);
    expect(ok).toMatch(/RESULT: PASS/);
    expect(ok).not.toMatch(/RESULT: FAIL/);

    const bad = passing();
    bad.measures.webhooks.p99Ms = 1500;
    const failed = metrics.renderReport(bad);
    expect(failed).not.toMatch(/\{\{/);
    expect(failed).toMatch(/RESULT: FAIL/);
    expect(failed).not.toMatch(/RESULT: PASS/);
    expect(metrics.evaluate(bad).filter((v) => !v.pass).map((v) => v.id)).toEqual(["webhook-p99"]);
  });

  it("5. every NFR limit decides its own verdict", () => {
    const cases = [
      ["poll-lag", (m) => { m.pollLag.p95Min = 10.5; }],
      ["poll-explain", (m) => { m.explain.active.plan = { stage: "COLLSCAN" }; }],
      ["cancelled-explain", (m) => { m.explain.cancelled.plan = { stage: "COLLSCAN" }; }],
      ["batch-time", (m) => { m.batches.durationsSec = [31, 121]; }],
      ["batch-finished", (m) => { m.batches.finished = 1; }],
      ["duplicates", (m) => { m.duplicates.createdTwice = 1; }],
      ["list-p95", (m) => { m.list.p95Ms = 501; }],
      ["key-rate", (m) => { m.keyRate.maxPerMinute = 801; }],
    ];
    for (const [id, mutate] of cases) {
      const r = passing();
      mutate(r.measures);
      expect(metrics.evaluate(r).filter((v) => !v.pass).map((v) => v.id)).toEqual([id]);
    }
  });

  it("6. with chaos the run also needs the kill, the finished batches and zero duplicates", () => {
    const r = passing();
    r.params.chaos = true;
    r.measures.chaos = { enabled: true, killed: true, replaced: true };
    const verdicts = metrics.evaluate(r);
    expect(verdicts.map((v) => v.id)).toContain("chaos");
    expect(verdicts.every((v) => v.pass)).toBe(true);
    r.measures.chaos.killed = false;
    expect(metrics.evaluate(r).filter((v) => !v.pass).map((v) => v.id)).toEqual(["chaos"]);
  });

  it("7. a missing measure fails its verdict instead of passing silently", () => {
    const r = passing();
    r.measures.webhooks = { sent: 0, ok: 0, p99Ms: null };
    r.measures.pollLag.p95Min = null;
    expect(metrics.evaluate(r).filter((v) => !v.pass).map((v) => v.id).sort()).toEqual(["poll-lag", "webhook-p99"]);
  });

  it("8. a webhook run where not every delivery got 200 fails, however fast the answers", () => {
    const r = passing();
    r.measures.webhooks.ok = 0; // all 401 or 429, answered quickly
    expect(metrics.evaluate(r).filter((v) => !v.pass).map((v) => v.id)).toEqual(["webhook-p99"]);
  });

  it("9. a batch that finished with orders failed fails, and so does the chaos run", () => {
    const r = passing();
    r.measures.batches.booked = [100, 60];
    r.measures.batches.failed = [0, 40];
    expect(metrics.evaluate(r).filter((v) => !v.pass).map((v) => v.id)).toEqual(["batch-finished"]);
    r.params.chaos = true;
    r.measures.chaos = { enabled: true, killed: true, replaced: true };
    expect(metrics.evaluate(r).filter((v) => !v.pass).map((v) => v.id)).toEqual(["batch-finished"]);
    expect(metrics.renderReport(r)).toMatch(/RESULT: FAIL/);
  });
});
