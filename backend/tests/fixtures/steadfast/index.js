const fs = require("fs");
const path = require("path");

const TEST_BASE_URL = "https://steadfast.test.example/api/v1";
const TEST_KEYS = {
  apiKey: "sf-test-api-key-0123456789abcdefABCD",
  secretKey: "sf-test-secret-0123456789ab",
};

const S4_STATUSES = [
  "in_review",
  "pending",
  "hold",
  "delivered_approval_pending",
  "partial_delivered_approval_pending",
  "cancelled_approval_pending",
  "unknown_approval_pending",
  "delivered",
  "partial_delivered",
  "cancelled",
  "exceptional",
  "unknown",
];

// "proccessing" is Steadfast's own spelling; keep it exactly.
const S4_RETURN_STATUSES = [
  "partial_delivered_return_proccessing",
  "partial_delivered_return_rider_assigned",
  "partial_delivered_return_received",
  "cancelled_return_proccessing",
  "cancelled_return_rider_assigned",
  "cancelled_return_received",
];

const DIR = __dirname;

// Deep copy so a test can never mutate a shared fixture.
const clone = (v) => JSON.parse(JSON.stringify(v));

function fixtureNames() {
  return fs
    .readdirSync(DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.slice(0, -".json".length))
    .sort();
}

function loadFixture(name) {
  const file = path.join(DIR, `${name}.json`);
  if (!/^[\w.]+$/.test(String(name)) || !fs.existsSync(file)) {
    throw new Error(`Unknown Steadfast fixture: ${name}`);
  }
  return clone(JSON.parse(fs.readFileSync(file, "utf8")));
}

function statusFixture(status) {
  return { source: "S4", httpStatus: 200, body: { status: 200, delivery_status: status } };
}

function htmlGatewayError() {
  return fs.readFileSync(path.join(DIR, "html_gateway_error.html"), "utf8");
}

module.exports = {
  TEST_BASE_URL,
  TEST_KEYS,
  S4_STATUSES,
  S4_RETURN_STATUSES,
  loadFixture,
  statusFixture,
  htmlGatewayError,
  fixtureNames,
};
