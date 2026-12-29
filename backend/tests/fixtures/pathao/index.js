const fs = require("fs");
const path = require("path");

const TEST_BASE_URL = "https://pathao.test.example";
const TEST_CREDS = {
  clientId: "cid-test",
  clientSecret: "csecret-test-0000",
  username: "owner@example.test",
  password: "pw-test-0000",
};
const TEST_WEBHOOK = {
  secret: "whsec-test",
  integration: "int-test-000000000000000000000000000", // 36 chars
};

const DIR = __dirname;

// Deep copy so a test can never mutate a shared fixture.
const clone = (v) => JSON.parse(JSON.stringify(v));

function listJson(dir, prefix) {
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => prefix + f.slice(0, -".json".length))
    .sort();
}

function fixtureNames() {
  return listJson(DIR, "");
}

function webhookNames() {
  return listJson(path.join(DIR, "webhooks"), "webhooks/");
}

// name is "token", "create-order", ... or "webhooks/<event>".
function loadFixture(name) {
  const file = path.join(DIR, `${name}.json`);
  if (!/^(webhooks\/)?[\w.-]+$/.test(String(name)) || !fs.existsSync(file)) {
    throw new Error(`Unknown Pathao fixture: ${name}`);
  }
  return clone(JSON.parse(fs.readFileSync(file, "utf8")));
}

function webhookFixture(event) {
  return loadFixture(`webhooks/${event}`);
}

module.exports = {
  TEST_BASE_URL,
  TEST_CREDS,
  TEST_WEBHOOK,
  loadFixture,
  webhookFixture,
  fixtureNames,
  webhookNames,
};
