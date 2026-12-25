/**
 * The static scan behind TEST_INVENTORY.md: which controller function a route calls and what
 * that function's source does (cache namespaces bumped, queues fed, audit, models, transaction).
 * Split out of tests/scripts/generateInventory.js so a unit test can check one row.
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "../..");
const CONTROLLERS = path.join(ROOT, "src/controller");

const sources = {};
const read = (file) => {
  sources[file] = sources[file] ?? fs.readFileSync(path.join(CONTROLLERS, file), "utf8");
  return sources[file];
};

// `const shipmentController = require("../../controller/shipment.controller")` in a route file
// names the one controller the handler lives in. Two controllers can export the same function
// name (list), so searching every file for the name picks whichever sorts first.
const controllerFileOf = (routeFile, variable) => {
  if (!routeFile) return null;
  const src = fs.readFileSync(path.join(ROOT, routeFile), "utf8");
  const m = src.match(new RegExp(`const ${variable}\\s*=\\s*require\\(\\s*"[^"]*controller/([\\w.-]+?)(?:\\.js)?"\\s*\\)`));
  return m ? `${m[1]}.js` : null;
};

// A handler ends where the next one starts; the audit helper `const auditBooking` is not a handler
const NEXT_HANDLER = /\n(exports\.\w+\s*=|  \w+\s*=\s*asynchandeler|const auditBooking\s*=)/;

const bodyIn = (src, fn) => {
  const start = src.search(new RegExp(`(exports\\.${fn}\\s*=|\\b${fn}\\s*=\\s*asynchandeler|^const ${fn}\\s*=)`, "m"));
  if (start === -1) return null;
  const rest = src.slice(start + 1);
  const next = rest.search(NEXT_HANDLER);
  return src.slice(start, next === -1 ? undefined : start + 1 + next);
};

const handlerBody = (handlerExpr, routeFile) => {
  const m = handlerExpr.match(/^(\w+)\.(\w+)$/);
  if (!m) return null;
  const [, variable, fn] = m;
  const own = controllerFileOf(routeFile, variable);
  const files = own ? [own] : fs.readdirSync(CONTROLLERS).filter((f) => f.endsWith(".js"));
  for (const file of files) {
    const body = bodyIn(read(file), fn);
    if (body !== null) return { file, body };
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

// One inventory row's effects: what a route's handler does, found from the route file
const effectsOf = (handlerExpr, routeFile) => {
  const found = handlerBody(handlerExpr, routeFile);
  return { controller: found?.file, effects: scan(found?.body) };
};

module.exports = { handlerBody, scan, effectsOf };
