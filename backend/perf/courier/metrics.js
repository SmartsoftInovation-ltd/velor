"use strict";
// Pure helpers of the courier load test: percentiles, per-minute maxima and the NFR verdicts.
// No I/O except reading REPORT_TEMPLATE.md in renderReport. Nothing here sees a key or a token.
const fs = require("fs");
const path = require("path");

const TEMPLATE_PATH = path.join(__dirname, "REPORT_TEMPLATE.md");

// The limits of the brief (testing-strategy section 4)
const LIMITS = Object.freeze({
  keyPerMinute: 800, // NFR-8
  pollLagP95Min: 10, // NFR-5
  batchSeconds: 120, // NFR-3
  webhookP99Ms: 1000, // NFR-17
  listP95Ms: 500, // NFR-2
});

// Nearest rank: the smallest value that at least p percent of the values are at or below
function percentile(values, p) {
  if (!Array.isArray(values) || values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[Math.min(rank, sorted.length) - 1];
}

// { key: { minute: count } } -> the largest count in any minute for any key
function maxPerMinute(byKeyPerMinute) {
  let max = 0;
  for (const minutes of Object.values(byKeyPerMinute || {})) {
    for (const count of Object.values(minutes || {})) max = Math.max(max, Number(count) || 0);
  }
  return max;
}

const keyRateVerdict = (max) => ({ pass: Number.isFinite(max) && max <= LIMITS.keyPerMinute });

// Every stage of a plan tree, however the server nested it
function collectStages(node, out = []) {
  if (!node || typeof node !== "object") return out;
  if (typeof node.stage === "string") out.push(node);
  for (const key of ["inputStage", "queryPlan", "winningPlan", "thenStage", "elseStage"]) collectStages(node[key], out);
  if (Array.isArray(node.inputStages)) node.inputStages.forEach((s) => collectStages(s, out));
  if (node.shards) Object.values(node.shards).forEach((s) => collectStages(s, out));
  return out;
}

/**
 * Whether an explain plan is acceptable (Ruling F25). kind "active" is the scheduler's
 * active-parcel query: an IXSCAN on the sync.nextPollAt partial index. kind "cancelled" is the
 * cancelled-parcel query: any IXSCAN, since those parcels are outside the partial index and
 * read through { status, createdAt }. A COLLSCAN anywhere fails both. Accepts the whole explain
 * output or a bare plan.
 */
function explainVerdict(explain, { kind = "active" } = {}) {
  const plan = explain?.queryPlanner?.winningPlan ?? explain?.winningPlan ?? explain;
  const stages = collectStages(plan);
  if (stages.length === 0) return { pass: false, reason: "no plan" };
  if (stages.some((s) => s.stage === "COLLSCAN")) return { pass: false, reason: "COLLSCAN" };
  const scans = stages.filter((s) => s.stage === "IXSCAN");
  if (scans.length === 0) return { pass: false, reason: "no IXSCAN" };
  const indexNames = scans.map((s) => s.indexName || Object.keys(s.keyPattern || {}).join(","));
  if (kind === "cancelled") return { pass: true, reason: "IXSCAN", index: indexNames.join(" + ") };
  const onPoll = scans.some((s) => Object.keys(s.keyPattern || {}).includes("sync.nextPollAt"));
  return onPoll
    ? { pass: true, reason: "IXSCAN on sync.nextPollAt", index: indexNames.join(" + ") }
    : { pass: false, reason: "IXSCAN is not on sync.nextPollAt", index: indexNames.join(" + ") };
}

const num = (v) => typeof v === "number" && Number.isFinite(v);
const fmt = (v, digits = 1) => (num(v) ? String(Math.round(v * 10 ** digits) / 10 ** digits) : "n/a");

// One verdict per NFR. A measure that is missing fails: a silent pass would hide a broken run.
function evaluate(results) {
  const m = results.measures || {};
  const out = [];
  const add = (id, nfr, label, measured, limit, pass) => out.push({ id, nfr, label, measured, limit, pass: Boolean(pass) });

  const rate = m.keyRate?.maxPerMinute;
  add("key-rate", "NFR-8", "Most requests to one key in any minute", fmt(rate, 0), `<= ${LIMITS.keyPerMinute}`, num(rate) && keyRateVerdict(rate).pass);

  const lag = m.pollLag?.p95Min;
  add("poll-lag", "NFR-5", "Poll lag p95 (minutes)", fmt(lag, 2), `<= ${LIMITS.pollLagP95Min}`, num(lag) && lag <= LIMITS.pollLagP95Min);

  const active = explainVerdict(m.explain?.active?.plan, { kind: "active" });
  add("poll-explain", "testing-strategy 4", "Scheduler query (active parcels) plan", active.reason, "IXSCAN on sync.nextPollAt", active.pass);
  const cancelled = explainVerdict(m.explain?.cancelled?.plan, { kind: "cancelled" });
  add("cancelled-explain", "testing-strategy 4", "Scheduler query (cancelled parcels) plan", cancelled.reason, "IXSCAN, no COLLSCAN", cancelled.pass);

  const durations = m.batches?.durationsSec || [];
  const slowest = durations.length ? Math.max(...durations) : null;
  add("batch-time", "NFR-3", "Slowest bulk batch (seconds)", fmt(slowest, 0), `<= ${LIMITS.batchSeconds}`, num(slowest) && slowest <= LIMITS.batchSeconds);
  const started = m.batches?.started ?? 0;
  const size = m.batches?.size;
  const booked = m.batches?.booked || [];
  const allBooked = num(size) && booked.length === started && booked.every((b) => b >= size);
  add("batch-finished", "NFR-3", "Bulk batches finished with every order booked", `${m.batches?.finished ?? 0} of ${started} finished, booked ${booked.join("/") || "n/a"} of ${size ?? "n/a"} each`, "all finished, all booked", started > 0 && m.batches?.finished === started && allBooked);

  const twice = m.duplicates?.createdTwice;
  add("duplicates", "NFR-1", "Invoices created more than once at the stub", num(twice) ? String(twice) : "n/a", "0", num(twice) && twice === 0 && (m.duplicates?.invoices ?? 0) > 0);

  const p99 = m.webhooks?.p99Ms;
  const sent = m.webhooks?.sent ?? 0;
  add("webhook-p99", "NFR-17", "Webhook answer p99 (ms), every delivery answered 200", `${fmt(p99, 0)} ms, ${m.webhooks?.ok ?? 0} of ${sent} answered 200`, `<= ${LIMITS.webhookP99Ms} and all 200`, num(p99) && p99 <= LIMITS.webhookP99Ms && sent > 0 && m.webhooks?.ok === sent);

  const listP95 = m.list?.p95Ms;
  add("list-p95", "NFR-2", "Shipment list p95 (ms)", fmt(listP95, 0), `<= ${LIMITS.listP95Ms}`, num(listP95) && listP95 <= LIMITS.listP95Ms);

  if (results.params?.chaos) {
    add("chaos", "chaos", "A worker was killed and replaced", m.chaos?.killed && m.chaos?.replaced ? "yes" : "no", "yes", m.chaos?.killed && m.chaos?.replaced);
  }
  return out;
}

const rows = (obj) => Object.entries(obj || {}).map(([k, v]) => `| ${k} | ${v} |`).join("\n");
const table = (head, obj) => `| ${head[0]} | ${head[1]} |\n|---|---|\n${rows(obj)}`;

function renderReport(results, template = fs.readFileSync(TEMPLATE_PATH, "utf8")) {
  const verdicts = evaluate(results);
  const allPass = verdicts.every((v) => v.pass);
  const m = results.measures || {};
  const verdictTable = [
    "| NFR | Measure | Measured | Limit | Verdict |",
    "|---|---|---|---|---|",
    ...verdicts.map((v) => `| ${v.nfr} | ${v.label} | ${v.measured} | ${v.limit} | ${v.pass ? "PASS" : "FAIL"} |`),
  ].join("\n");
  const values = {
    startedAt: results.startedAt,
    durationSec: fmt(results.durationSec, 0),
    resultLine: `RESULT: ${allPass ? "PASS" : "FAIL"}`,
    parameters: table(["Parameter", "Value"], results.params),
    environment: table(["Item", "Value"], results.environment),
    verdictTable,
    pollDetail: table(["Poll lag", "Value"], {
      "parcels due inside the run": m.pollLag?.due ?? "n/a",
      "polled": m.pollLag?.polled ?? "n/a",
      "not polled by the end (counted at their lag so far)": m.pollLag?.unpolled ?? "n/a",
      "p50 (min)": fmt(m.pollLag?.p50Min, 2),
      "p95 (min)": fmt(m.pollLag?.p95Min, 2),
      "max (min)": fmt(m.pollLag?.maxMin, 2),
    }),
    explainDetail: table(["Scheduler query", "Plan"], {
      "active parcels": `${explainVerdict(m.explain?.active?.plan, { kind: "active" }).reason} (${explainVerdict(m.explain?.active?.plan, { kind: "active" }).index || "-"})`,
      "cancelled parcels": `${explainVerdict(m.explain?.cancelled?.plan, { kind: "cancelled" }).reason} (${explainVerdict(m.explain?.cancelled?.plan, { kind: "cancelled" }).index || "-"})`,
    }),
    batchDetail: table(["Bulk batches", "Value"], {
      "started": m.batches?.started ?? "n/a",
      "finished": m.batches?.finished ?? "n/a",
      "booked per batch": (m.batches?.booked || []).join(", ") || "n/a",
      "failed per batch": (m.batches?.failed || []).join(", ") || "n/a",
      "durations (s)": (m.batches?.durationsSec || []).map((s) => fmt(s, 0)).join(", ") || "n/a",
      "invoices booked": m.duplicates?.invoices ?? "n/a",
      "invoices created more than once": m.duplicates?.createdTwice ?? "n/a",
    }),
    webhookDetail: table(["Webhooks", "Value"], {
      "sent": m.webhooks?.sent ?? "n/a",
      "answered 200": m.webhooks?.ok ?? "n/a",
      "p50 (ms)": fmt(m.webhooks?.p50Ms, 0),
      "p95 (ms)": fmt(m.webhooks?.p95Ms, 0),
      "p99 (ms)": fmt(m.webhooks?.p99Ms, 0),
    }),
    listDetail: table(["Shipment list", "Value"], {
      "shipments in the big store": m.list?.shipments ?? "n/a",
      "samples": m.list?.samples ?? "n/a",
      "p50 (ms)": fmt(m.list?.p50Ms, 0),
      "p95 (ms)": fmt(m.list?.p95Ms, 0),
    }),
    chaosDetail: results.params?.chaos
      ? table(["Chaos", "Value"], { "worker killed": m.chaos?.killed ? "yes" : "no", "replacement started": m.chaos?.replaced ? "yes" : "no" })
      : "Not run (`--chaos true` kills one worker half way).",
    keyRateDetail: `Busiest key: ${fmt(m.keyRate?.maxPerMinute, 0)} requests in one minute (limit ${LIMITS.keyPerMinute}).`,
  };
  // One pass, so a value that happens to contain braces is never expanded again
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, name) => (name in values ? String(values[name]) : "n/a"));
}

module.exports = { LIMITS, percentile, maxPerMinute, keyRateVerdict, explainVerdict, evaluate, renderReport, collectStages, TEMPLATE_PATH };
