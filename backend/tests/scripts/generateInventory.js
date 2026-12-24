#!/usr/bin/env node
/**
 * Generates tests/TEST_INVENTORY.md and docs/openapi.yaml from the code.
 *
 *   node tests/scripts/generateInventory.js
 *
 * Routes come from tests/helpers/routeInventory.js (the same parser the route
 * matrix uses), so the inventory, the OpenAPI document and the tests never
 * disagree about which endpoints exist. Per-route side effects (cache
 * namespaces bumped/read, queues fed, models touched) are found by a static
 * scan of the handler's source. The real backend/.env is never read.
 */
const fs = require("fs");
const path = require("path");
const Module = require("module");

const ROOT = path.resolve(__dirname, "../..");
process.env.NODE_ENV = "test";
process.env.TENANCY_MODE = "";

// dotenv → no-op, so loading models never reads backend/.env
const origLoad = Module._load;
Module._load = function load(request, ...rest) {
  if (request === "dotenv") return { config: () => ({ parsed: {} }) };
  return origLoad.call(this, request, ...rest);
};
require(path.join(ROOT, "node_modules/module-alias"))(ROOT);

const { routeInventory } = require("../helpers/routeInventory");

// ------------------------------------------------------------------ handler scan
const controllerSource = {};
const handlerBody = (handlerExpr) => {
  const m = handlerExpr.match(/^(\w+)\.(\w+)$/);
  if (!m) return null;
  const [, , fn] = m;
  for (const file of fs.readdirSync(path.join(ROOT, "src/controller"))) {
    if (!file.endsWith(".js")) continue;
    controllerSource[file] = controllerSource[file] || fs.readFileSync(path.join(ROOT, "src/controller", file), "utf8");
    const src = controllerSource[file];
    const start = src.search(new RegExp(`(exports\\.${fn}\\s*=|\\b${fn}\\s*=\\s*asynchandeler|^const ${fn}\\s*=)`, "m"));
    if (start === -1) continue;
    const rest = src.slice(start + 1);
    const next = rest.search(/\n(exports\.\w+\s*=|  \w+\s*=\s*asynchandeler|const auditBooking\s*=)/);
    return { file, body: src.slice(start, next === -1 ? undefined : start + 1 + next) };
  }
  return null;
};

const uniq = (a) => [...new Set(a)].sort();
const scan = (body = "") => ({
  bumps: uniq([...body.matchAll(/bumpNsVersion\(\s*"([^"]+)"/g)].map((m) => m[1]).concat(/bumpNsVersion\(\s*NS\w*\s*\)/.test(body) ? ["<module NS>"] : [])),
  reads: /buildCacheKey|getCache\(/.test(body),
  jobs: uniq([...body.matchAll(/(\w+Queue)\.(add|addBulk)\(\s*"?([\w-]*)"?/g)].map((m) => `${m[1]}${m[3] ? `:${m[3]}` : ""}`)),
  audit: /logAudit\(|auditBooking\(/.test(body),
  models: uniq([...body.matchAll(/\b([A-Z]\w*|\w+Model)\.(find\w*|create|update\w*|delete\w*|aggregate|bulkWrite|countDocuments|exists|insertMany)\(/g)].map((m) => m[1]).filter((n) => !["Promise", "Object", "Array", "JSON", "Math", "Number", "String", "Date"].includes(n))),
  transaction: /withTransaction|startTransaction/.test(body),
});

// ------------------------------------------------------------------ models
const loadModels = () => {
  const mongoose = require("mongoose");
  for (const dir of ["src/models", "src/models/platform"]) {
    for (const f of fs.readdirSync(path.join(ROOT, dir))) if (f.endsWith(".js")) require(path.join(ROOT, dir, f));
  }
  const SECRET = /password|token|secret|apiKey|otp/i;
  return mongoose.modelNames().sort().map((name) => {
    const M = mongoose.model(name);
    const s = M.schema;
    const fields = [];
    const secrets = [];
    s.eachPath((p, t) => {
      if (["_id", "__v"].includes(p)) return;
      const o = t.options || {};
      const flags = [];
      if (o.required) flags.push("required");
      if (o.unique) flags.push("unique");
      if (o.enum) flags.push(`enum: ${(Array.isArray(o.enum) ? o.enum : o.enum.values || []).join("/")}`);
      if (o.immutable) flags.push("immutable");
      if (o.min !== undefined) flags.push(`min ${Array.isArray(o.min) ? o.min[0] : o.min}`);
      if (SECRET.test(p)) secrets.push(p);
      fields.push(`\`${p}\` ${t.instance}${flags.length ? ` (${flags.join(", ")})` : ""}`);
    });
    const indexes = s.indexes().map(([f, o]) => `${JSON.stringify(f)}${o?.unique ? " unique" : ""}${o?.expireAfterSeconds !== undefined ? ` ttl=${o.expireAfterSeconds}` : ""}`);
    const hooks = [];
    for (const [k, arr] of s.s.hooks._pres) for (const h of arr) if (!["validateBeforeSave", "shardingPlugin", "saveSubdocs", "validateRestoreSubdocs"].includes(h.fn.name)) hooks.push(`pre ${k}${h.fn.name ? ` ${h.fn.name}` : ""}`);
    for (const [k] of s.s.hooks._posts) hooks.push(`post ${k}`);
    return {
      name,
      collection: M.collection.collectionName,
      scoped: Boolean(s.path("tenantId")),
      fields,
      indexes,
      hooks: uniq(hooks),
      virtuals: Object.keys(s.virtuals).filter((v) => v !== "id"),
      secrets,
    };
  });
};

// ------------------------------------------------------------------ write
const routes = routeInventory();
const rows = routes.map((r) => {
  const handler = r.chain[r.chain.length - 1];
  const found = handlerBody(handler);
  return { ...r, handler, controller: found?.file, effects: scan(found?.body) };
});

const md = [];
md.push("# Test inventory (generated)");
md.push("");
md.push("Generated by `node tests/scripts/generateInventory.js` from the source; do not edit by hand.");
md.push(`Routes: **${rows.length}** · Models: see below · Risk ranking at the end.`);
md.push("");
md.push("Legend — auth: `staff` (authGuard, staff audience), `shopper` (shopperGuard), `guestOrAuth`, `optional` (optionalAuth), `public`, `webhook` (webhookKey), `platform` (platformGuard). Permission: the `[module, action]` that `authorize()` (or the first pair of `authorizeAny()`) requires. Effects are a static scan of the handler: cache namespaces bumped (`bump`), cache read (`cache`), queue jobs, audit event, models touched, transaction.");
md.push("");
let group = "";
for (const r of rows.sort((a, b) => a.file.localeCompare(b.file) || a.path.localeCompare(b.path))) {
  if (r.file !== group) {
    group = r.file;
    md.push("", `## ${group.replace("src/routes/", "")}`, "", "| Method | Path | Auth | Permission | Middleware | Handler | Effects |", "|---|---|---|---|---|---|---|");
  }
  const mw = [...r.routerUse, ...r.chain.slice(0, -1)].filter((m) => !/^authGuard$|^authorize/.test(m)).join(", ") || "—";
  const e = r.effects;
  const effects = [
    e.bumps.length && `bump: ${e.bumps.join(", ")}`,
    e.reads && "cache",
    e.jobs.length && `jobs: ${e.jobs.join(", ")}`,
    e.audit && "audit",
    e.transaction && "txn",
    e.models.length && `models: ${e.models.join(", ")}`,
  ].filter(Boolean).join("; ") || "—";
  md.push(`| ${r.method} | \`${r.fullPath}\` | ${r.auth} | ${r.permission ? `${r.permission[0]}:${r.permission[1]}` : r.platformManaged ? "platform-managed (403)" : "—"} | ${mw.replace(/\|/g, "\\|")} | ${r.handler}${r.controller ? ` (${r.controller})` : ""} | ${effects.replace(/\|/g, "\\|")} |`);
}

md.push("", "## Models", "");
const models = loadModels();
for (const m of models) {
  md.push(`### ${m.name} — \`${m.collection}\` (${m.scoped ? "tenant-scoped" : "GLOBAL"})`, "");
  md.push(`- Fields: ${m.fields.join("; ")}`);
  md.push(`- Indexes: ${m.indexes.join("; ") || "none"}`);
  md.push(`- Hooks: ${m.hooks.join("; ") || "none"}`);
  if (m.virtuals.length) md.push(`- Virtuals: ${m.virtuals.join(", ")}`);
  if (m.secrets.length) md.push(`- **Never expose:** ${m.secrets.join(", ")}`);
  md.push("");
}

md.push(fs.readFileSync(path.join(__dirname, "inventory.static.md"), "utf8"));
fs.writeFileSync(path.join(ROOT, "tests/TEST_INVENTORY.md"), md.join("\n"));

// ------------------------------------------------------------------ OpenAPI
const y = [];
const q = (s) => JSON.stringify(s);
y.push("openapi: 3.0.3");
y.push("info:");
y.push("  title: Velor backend API");
y.push("  version: \"phase1-generated\"");
y.push("  description: >-");
y.push("    Generated from the route source by tests/scripts/generateInventory.js.");
y.push("    Every response uses SuccessEnvelope (2xx) or ErrorEnvelope (4xx/5xx);");
y.push("    tests/contract/envelope.test.js checks every route against them.");
y.push("servers:");
y.push("  - url: /api/v1");
y.push("components:");
y.push("  securitySchemes:");
y.push("    staffBearer: { type: http, scheme: bearer, bearerFormat: JWT, description: \"aud=staff, carries sub/tid/tv\" }");
y.push("    shopperBearer: { type: http, scheme: bearer, bearerFormat: JWT, description: \"aud=shopper\" }");
y.push("    platformBearer: { type: http, scheme: bearer, bearerFormat: JWT }");
y.push("  parameters:");
y.push("    Tenant: { name: x-tenant, in: header, required: false, schema: { type: string }, description: \"store slug; required in strict tenancy for tenant routes\" }");
y.push("  schemas:");
y.push("    SuccessEnvelope:");
y.push("      type: object");
y.push("      required: [status, statusCode, message]");
y.push("      properties:");
y.push("        status: { type: string, enum: [OK] }");
y.push("        statusCode: { type: integer, minimum: 200, maximum: 299 }");
y.push("        message: { type: string }");
y.push("        data: {}");
y.push("    ErrorEnvelope:");
y.push("      type: object");
y.push("      required: [statusCode, message]");
y.push("      properties:");
y.push("        statusCode: { type: integer, minimum: 400, maximum: 599 }");
y.push("        message: { type: string }");
y.push("        code: { type: string, description: \"machine-readable, e.g. TENANT_CONTEXT_REQUIRED\" }");
y.push("  responses:");
y.push("    Success: { description: OK, content: { application/json: { schema: { $ref: \"#/components/schemas/SuccessEnvelope\" } } } }");
y.push("    Error: { description: Error, content: { application/json: { schema: { $ref: \"#/components/schemas/ErrorEnvelope\" } } } }");
y.push("paths:");
// Curated detail the code scan cannot infer, keyed "METHOD /path". Edit this
// table (not docs/openapi.yaml) so a regeneration keeps it.
// tag: replaces the file-derived tag; summary; query: extra query params (raw
// flow-mapping text); body: JSON-schema text for the request body;
// deprecated: true marks the operation deprecated; extraResponses: extra status codes documented as Error; successResponses: extra
// 2xx codes documented as Success (e.g. 202 for a booking still being checked).
const SHIPMENT_BOOK_BODY = "{ type: object, required: [orderId], properties: { orderId: { type: string }, overrides: { type: object } } }";
const OVERRIDES = {
  "GET /contact-messages": { tag: "contact-messages", query: [
    '{ name: "page", in: query, required: false, schema: { type: integer } }',
    '{ name: "status", in: query, required: false, schema: { type: string, enum: ["unread", "read"] } }'] },
  "DELETE /contact-messages/{id}": { tag: "contact-messages" },
  "PATCH /contact-messages/{id}/read": { tag: "contact-messages", body: "{ type: object, properties: { isRead: { type: boolean } } }" },
  "POST /order/incomplete-orders/{id}/convert": { extraResponses: ["409"] },
  "GET /shop/cart/status": { summary: "When staff last placed this shopper's incomplete order, so the storefront can drop those cart lines" },
  "POST /shop/order/incomplete": { body: "{ type: object, properties: { shippingInfo: { type: object }, deliveryChargeId: { type: string } } }" },
  "POST /shop/contact": { body: "{ type: object, properties: { name: { type: string }, email: { type: string }, subject: { type: string }, message: { type: string } } }" },
  "POST /shop/subscribe": { body: "{ type: object, properties: { email: { type: string } } }" },
  "POST /shop/products/{slug}/reviews": { body: "{ type: object, properties: { rating: { type: integer }, title: { type: string }, comment: { type: string } } }" },
  // Courier settings: S1 grows health, capabilities and the editable list; S3 reports a lock-out as a normal answer
  "GET /courier/settings/{courier}": { tag: "courier", summary: "The store's courier connection: schema, masked values, health, capabilities" },
  "PATCH /courier/settings/{courier}": { tag: "courier", summary: "Save the store's courier keys (a new key resets the health)", body: "{ type: object, properties: { enabled: { type: boolean }, apiKey: { type: string }, secretKey: { type: string } } }" },
  "POST /courier/settings/{courier}/test": { tag: "courier", summary: "Test the saved keys through the Steadfast client (a paused key is not sent)" },
  "POST /courier/settings/{courier}/webhook-token": { tag: "courier", summary: "Make a new webhook token and show it once; the previous token stays valid for 48 hours (courierV2 stores only)" },
  "POST /hooks/steadfast/{webhookKey}": { tag: "hooks", summary: "Steadfast's signed webhook: the Bearer token and the X-Signature HMAC-SHA256 over the raw body are both checked (a courierV2 store; others keep the Bearer-only handler). Answers 200 once the event is stored, 401 for bad auth, 503 only when it could not be stored; deduped on Idempotency-Key", successResponses: [], omitResponses: ["201"], extraResponses: ["413", "503"] },
  "POST /shipments/{id}/cancel-request": { tag: "shipments", summary: "Record a cancel request on a booked parcel (local only; the seller cancels in the Steadfast portal)", body: "{ type: object, properties: { reason: { type: string, maxLength: 250 } } }", omitResponses: ["201"], extraResponses: ["422"] },
  "POST /shipments/{id}/return-request": { tag: "shipments", summary: "Ask Steadfast to bring an undelivered parcel back (recall); 422 RECALL_NOT_ALLOWED carries Steadfast's reason", body: "{ type: object, properties: { reason: { type: string, maxLength: 500 } } }", omitResponses: ["201"], extraResponses: ["422", "502", "503"] },
  // Sprint 5 Task 12: S5 integration logs, P1 / P2 platform courier health and logs
  "GET /courier/settings/{courier}/logs": { tag: "courier", summary: "Redacted Steadfast calls (type=api) or webhook deliveries (type=webhook), newest first (cursor). Webhook bodies are masked and only the owner role sees them; headers, tokens and signatures are never served", query: [
    '{ name: "type", in: query, required: false, schema: { type: string, enum: [api, webhook], default: api } }',
    '{ name: "ok", in: query, required: false, schema: { type: boolean } }',
    '{ name: "from", in: query, required: false, schema: { type: string, format: date-time } }',
    '{ name: "to", in: query, required: false, schema: { type: string, format: date-time } }',
    '{ name: "shipmentId", in: query, required: false, schema: { type: string } }',
    '{ name: "cursor", in: query, required: false, schema: { type: string } }',
    '{ name: "limit", in: query, required: false, schema: { type: integer, minimum: 1, maximum: 100 } }'] },
  "GET /platform/tenants/{tenantId}/courier/health": { tag: "tenant", summary: "One store's Steadfast health, webhook rejections in 24 hours and shipment counts (platform operators)" },
  "GET /platform/tenants/{tenantId}/courier/logs": { tag: "tenant", summary: "One store's integration logs, same shape as the seller's; webhook bodies always masked (platform operators)", query: [
    '{ name: "type", in: query, required: false, schema: { type: string, enum: [api, webhook], default: api } }',
    '{ name: "ok", in: query, required: false, schema: { type: boolean } }',
    '{ name: "from", in: query, required: false, schema: { type: string, format: date-time } }',
    '{ name: "to", in: query, required: false, schema: { type: string, format: date-time } }',
    '{ name: "shipmentId", in: query, required: false, schema: { type: string } }',
    '{ name: "cursor", in: query, required: false, schema: { type: string } }',
    '{ name: "limit", in: query, required: false, schema: { type: integer, minimum: 1, maximum: 100 } }'] },
  // Courier (Sprint 2): booking and read routes, behind the courierV2 rollout flag
  "GET /shipments/ready": { tag: "shipments", summary: "Orders that can be booked with Steadfast, with the reason a row can't (cursor)", query: [
    '{ name: "cursor", in: query, required: false, schema: { type: string } }',
    '{ name: "limit", in: query, required: false, schema: { type: integer, minimum: 1, maximum: 100 } }',
    '{ name: "q", in: query, required: false, schema: { type: string, maxLength: 100 } }',
    '{ name: "from", in: query, required: false, schema: { type: string, format: date-time } }',
    '{ name: "to", in: query, required: false, schema: { type: string, format: date-time } }',
    '{ name: "status", in: query, required: false, schema: { type: string, enum: [Confirmed, Packaging, CourierPending] } }',
    '{ name: "payment", in: query, required: false, schema: { type: string, enum: [cod, paid] } }',
    '{ name: "sort", in: query, required: false, schema: { type: string, enum: [newest, oldest], default: newest } }'] },
  "GET /shipments": { tag: "shipments", summary: "This store's shipments, newest first (cursor; no Steadfast call)", query: [
    '{ name: "status", in: query, required: false, schema: { type: string, maxLength: 200, description: "Comma list of shipment statuses" } }',
    '{ name: "q", in: query, required: false, schema: { type: string, maxLength: 100 } }',
    '{ name: "from", in: query, required: false, schema: { type: string, format: date-time } }',
    '{ name: "to", in: query, required: false, schema: { type: string, format: date-time } }',
    '{ name: "batch", in: query, required: false, schema: { type: string } }',
    '{ name: "cursor", in: query, required: false, schema: { type: string } }',
    '{ name: "limit", in: query, required: false, schema: { type: integer, minimum: 1, maximum: 100 } }'] },
  "GET /shipments/counts": { tag: "shipments", summary: "Shipment counts per status and the Needs Attention total (tab badges)", query: [
    '{ name: "from", in: query, required: false, schema: { type: string, format: date-time } }',
    '{ name: "to", in: query, required: false, schema: { type: string, format: date-time } }',
    '{ name: "batch", in: query, required: false, schema: { type: string } }'] },
  "GET /shipments/attention": { tag: "shipments", summary: "Shipments that need staff, each with one reason (cursor)", query: [
    '{ name: "reason", in: query, required: false, schema: { type: string, enum: [failed, stalled, unknown, exception, provider-cancel-request, stale] } }',
    '{ name: "cursor", in: query, required: false, schema: { type: string } }',
    '{ name: "limit", in: query, required: false, schema: { type: integer, minimum: 1, maximum: 100 } }'] },
  "GET /shipments/returns": { tag: "shipments", summary: "The returns list in four tabs (recalls, coming-back, to-receive, received) with the tab counts (cursor)", query: [
    '{ name: "tab", in: query, required: false, schema: { type: string, enum: [recalls, coming-back, to-receive, received] } }',
    '{ name: "from", in: query, required: false, schema: { type: string, format: date-time } }',
    '{ name: "to", in: query, required: false, schema: { type: string, format: date-time } }',
    '{ name: "cursor", in: query, required: false, schema: { type: string } }',
    '{ name: "limit", in: query, required: false, schema: { type: integer, minimum: 1, maximum: 100 } }'] },
  // Sprint 5 Task 11: the H19 overview and the health read for booking staff
  "GET /shipments/overview": { tag: "shipments", summary: "The store's own shipment analytics for a range of at most 366 days: status counts, success rate, average hours to deliver, COD summary, a Dhaka-day series, attention total and the newest deliveries (no Steadfast call)", query: [
    '{ name: "from", in: query, required: true, schema: { type: string, format: date-time } }',
    '{ name: "to", in: query, required: true, schema: { type: string, format: date-time } }'] },
  "GET /shipments/health": { tag: "shipments", summary: "The integration health (auth status, pause, provider suspension, alerts) for the dashboard banner; readable with courier-delivery:view (no Steadfast call)" },
  // Courier finance (Sprint 5 Task 9): balance, payouts, payout detail and the COD report
  "GET /courier-finance/steadfast/balance": { tag: "courier-finance", summary: "The Steadfast balance, cached per store for five minutes (a Steadfast failure is 502 COURIER_UNAVAILABLE)", extraResponses: ["502", "503"] },
  "GET /courier-finance/steadfast/payouts": { tag: "courier-finance", summary: "Payouts synced from Steadfast, newest first, with the time of the last sync (cursor)", query: [
    '{ name: "status", in: query, required: false, schema: { type: string, enum: [ready, paid] } }',
    '{ name: "from", in: query, required: false, schema: { type: string, format: date-time } }',
    '{ name: "to", in: query, required: false, schema: { type: string, format: date-time } }',
    '{ name: "cursor", in: query, required: false, schema: { type: string } }',
    '{ name: "limit", in: query, required: false, schema: { type: integer, minimum: 1, maximum: 100 } }'] },
  "GET /courier-finance/steadfast/payouts/{paymentId}": { tag: "courier-finance", summary: "One payout with its parcels, each matched to our shipment by invoice (or null)" },
  "GET /courier-finance/cod-report": { tag: "courier-finance", csvResponse: true, summary: "COD reconciliation for shipments created in a range: summary and rows (cursor), or a CSV download with format=csv (up to 10 000 rows; X-Truncated when capped). Only confirmed deliveries count as delivered", query: [
    '{ name: "from", in: query, required: false, schema: { type: string, format: date-time } }',
    '{ name: "to", in: query, required: false, schema: { type: string, format: date-time } }',
    '{ name: "cursor", in: query, required: false, schema: { type: string } }',
    '{ name: "limit", in: query, required: false, schema: { type: integer, minimum: 1, maximum: 100 } }',
    '{ name: "format", in: query, required: false, schema: { type: string, enum: [json, csv], default: json } }'] },
  "POST /shipments/{id}/receive": { tag: "shipments", summary: "Staff confirm the returned items: the units go back to stock once, in one transaction (409 ALREADY_RECEIVED on a repeat; 422 reasons carry productId and variantId)", body: "{ type: object, required: [lines], properties: { lines: { type: array, minItems: 1, maxItems: 100, items: { type: object, required: [productId, quantity], properties: { productId: { type: string }, variantId: { type: string, nullable: true }, quantity: { type: integer, minimum: 0, maximum: 100000 } } } }, note: { type: string, maxLength: 250 } } }", omitResponses: ["201"], extraResponses: ["409", "422"] },
  "POST /shipments/{id}/check": { tag: "shipments", summary: "Check again: ask Steadfast now about a booking still waiting on it (once a minute per shipment)", successResponses: ["202"], omitResponses: ["201"], extraResponses: ["422", "429", "503"] },
  "POST /shipments/preview": { tag: "shipments", summary: "Preview the Steadfast payload and validation for one order, or for the retry of its failed shipment (no Steadfast call)", body: "{ type: object, required: [orderId], properties: { orderId: { type: string }, shipmentId: { type: string }, overrides: { type: object } } }", extraResponses: ["422"] },
  "POST /shipments": { tag: "shipments", summary: "Book one order with Steadfast", body: SHIPMENT_BOOK_BODY, successResponses: ["202"], extraResponses: ["409", "422", "502", "503"] },
  "POST /courier/steadfast-create-order": { tag: "courier", summary: "Deprecated: with courierV2 on, books one order through the shipment service (same answer as POST /shipments); with it off, the legacy flow runs unchanged", body: "{ type: object, required: [orderId], properties: { orderId: { type: string }, merchantId: {} } }", deprecated: true, successResponses: ["202"], extraResponses: ["409", "422", "502", "503"] },
  "POST /courier/steadfast-bulk-create-orders": { tag: "courier", summary: "Deprecated: with courierV2 on, books up to 100 orders one by one through the shipment service; with it off, the legacy flow runs unchanged", body: "{ type: object, required: [orderIds], properties: { orderIds: { type: array, maxItems: 100, items: { type: string } }, merchantId: {} } }", deprecated: true },
  // Courier (Sprint 4): bulk booking
  "POST /shipments/bulk": { tag: "shipments", summary: "Start a bulk booking of up to 500 orders (202 at once; the worker books them in chunks)", body: "{ type: object, required: [orderIds], properties: { orderIds: { type: array, minItems: 1, maxItems: 500, uniqueItems: true, items: { type: string } } } }", successResponses: ["202"], extraResponses: ["422", "502", "503"] },
  "GET /shipments/batches/{batchId}": { tag: "shipments", summary: "A bulk booking's progress, with the failed, skipped and still-checking orders" },
  "POST /shipments/batches/{batchId}/retry-failed": { tag: "shipments", summary: "Re-queue only the failed orders of a finished bulk booking (202)", successResponses: ["202"], extraResponses: ["422", "502"] },
  "GET /shipments/by-order/{orderId}": { tag: "shipments", summary: "Shipments of one order" },
  "GET /shipments/{id}": { tag: "shipments", summary: "One shipment" },
  "GET /shipments/{id}/events": { tag: "shipments", summary: "Shipment timeline (stored events)" },
  "POST /shipments/{id}/refresh": { tag: "shipments", summary: "Pull a shipment's Steadfast status and tracking now (once a minute per shipment)", extraResponses: ["422", "429", "502", "503"] },
  "POST /shipments/{id}/retry": { tag: "shipments", summary: "Retry a failed booking with the same invoice", body: "{ type: object, properties: { overrides: { type: object } } }", successResponses: ["202"], extraResponses: ["409", "422", "502", "503"] },
};
const byPath = {};
for (const r of rows) {
  const p = (r.fullPath.replace(/^\/api\/v1/, "") || "/").replace(/:(\w+)/g, "{$1}").replace(/\*/g, "{wildcard}");
  (byPath[p] = byPath[p] || []).push(r);
}
for (const p of Object.keys(byPath).sort()) {
  y.push(`  ${q(p)}:`);
  for (const r of byPath[p]) {
    y.push(`    ${r.method.toLowerCase()}:`);
    y.push(`      operationId: ${q(`${r.method.toLowerCase()}_${p.replace(/[^\w]+/g, "_")}`)}`);
    const ov = OVERRIDES[`${r.method} ${p}`] || {};
    y.push(`      tags: [${q(ov.tag || r.file.replace(/^src\/routes\/(api|platform)\//, "").replace(/\.api\.js$|\.js$/, ""))}]`);
    if (ov.summary) y.push(`      summary: ${q(ov.summary)}`);
    if (ov.deprecated) y.push("      deprecated: true");
    const sec = { staff: "staffBearer", shopper: "shopperBearer", platform: "platformBearer" }[r.auth];
    y.push(sec ? `      security: [{ ${sec}: [] }]` : "      security: []");
    if (r.permission) y.push(`      x-permission: ${q(`${r.permission[0]}:${r.permission[1]}`)}`);
    if (r.rateLimited.length) y.push(`      x-rate-limit: [${r.rateLimited.map(q).join(", ")}]`);
    const params = [...p.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
    y.push("      parameters:");
    y.push("        - $ref: \"#/components/parameters/Tenant\"");
    for (const name of params) y.push(`        - { name: ${q(name)}, in: path, required: true, schema: { type: string } }`);
    for (const line of ov.query || []) y.push(`        - ${line}`);
    if (["POST", "PUT", "PATCH"].includes(r.method)) {
      y.push("      requestBody:");
      y.push(`        content: { ${r.upload ? "multipart/form-data" : "application/json"}: { schema: ${ov.body && !r.upload ? ov.body : "{ type: object }"} } }`);
    }
    y.push("      responses:");
    if (ov.csvResponse) y.push("        \"200\": { description: OK, content: { application/json: { schema: { $ref: \"#/components/schemas/SuccessEnvelope\" } }, text/csv: { schema: { type: string } } } }");
    else y.push("        \"200\": { $ref: \"#/components/responses/Success\" }");
    if (r.method === "POST" && !(ov.omitResponses || []).includes("201")) y.push("        \"201\": { $ref: \"#/components/responses/Success\" }");
    for (const code of ov.successResponses || []) y.push(`        "${code}": { $ref: "#/components/responses/Success" }`);
    y.push("        \"400\": { $ref: \"#/components/responses/Error\" }");
    if (r.auth !== "public") y.push("        \"401\": { $ref: \"#/components/responses/Error\" }");
    if (r.permissionGuarded) y.push("        \"403\": { $ref: \"#/components/responses/Error\" }");
    y.push("        \"404\": { $ref: \"#/components/responses/Error\" }");
    for (const code of ov.extraResponses || []) y.push(`        "${code}": { $ref: "#/components/responses/Error" }`);
    if (r.rateLimited.length) y.push("        \"429\": { $ref: \"#/components/responses/Error\" }");
  }
}
fs.mkdirSync(path.join(ROOT, "docs"), { recursive: true });
fs.writeFileSync(path.join(ROOT, "docs/openapi.yaml"), `${y.join("\n")}\n`);

console.log(`wrote tests/TEST_INVENTORY.md (${rows.length} routes, ${models.length} models) and docs/openapi.yaml`);
process.exit(0);
