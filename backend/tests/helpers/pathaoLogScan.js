// Log-scan gate for Pathao test files (plan/pathao/07-implementation-plan/testing-strategy.md §4).
//
//   const { useLogScan } = require("../helpers/pathaoLogScan");
//   useLogScan();                       // at the top level of the test file
//   useLogScan({ secrets: [TOKEN] });   // plus values only this file knows
//
// Every console call made while a test runs is recorded, and the test fails afterwards if any
// output holds a fixture secret, password, token, the webhook secret or integration id, or a full
// Bangladeshi phone number.
//
// The recording sits under the test's own console spies: `console` is swapped for a proxy whose
// methods record their arguments and then call whatever is installed at that moment (the real
// method, or a test's `jest.spyOn(console, …).mockImplementation(…)`). A test can therefore keep
// spying and asserting on its own log lines, and `jest.restoreAllMocks()` does not erase the record.
const { TEST_CREDS, TEST_WEBHOOK, loadFixture } = require("../fixtures/pathao");

const METHODS = ["log", "info", "warn", "error", "debug", "trace"];
// A full number, with or without +88 / 88 in front; masked forms (017****5678) do not match
const FULL_PHONE = /(?<!\d)(?:\+?88)?01[3-9]\d{8}(?!\d)/;

function fixtureSecrets() {
  const token = loadFixture("token").body;
  return [
    TEST_CREDS.clientSecret,
    TEST_CREDS.password,
    TEST_WEBHOOK.secret,
    TEST_WEBHOOK.integration,
    token.access_token,
    token.refresh_token,
  ];
}

const render = (arg) => {
  if (typeof arg === "string") return arg;
  if (arg instanceof Error) return `${arg.name}: ${arg.message} ${arg.stack || ""}`;
  try {
    return JSON.stringify(arg) ?? String(arg);
  } catch {
    return String(arg);
  }
};

/** Findings for `text`: the names of the secrets it holds, and "full phone" if it holds one. */
function scanText(text, secrets = fixtureSecrets()) {
  const found = secrets.filter((s) => s && text.includes(s)).map((s) => `secret "${s}"`);
  const phone = text.match(FULL_PHONE);
  if (phone) found.push(`full phone "${phone[0]}"`);
  return found;
}

function useLogScan({ secrets = [] } = {}) {
  const all = [...fixtureSecrets(), ...secrets].filter(Boolean).map(String);
  let calls = [];
  let realConsole;

  beforeAll(() => {
    realConsole = global.console;
    // One function proxy per installed method: calling it records, and every property read
    // (`mockImplementation`, `mock.calls`, …) reaches the method itself, so `jest.spyOn(console, m)`
    // keeps returning a usable spy.
    const wrapped = new WeakMap();
    const wrap = (key, fn, target) => {
      if (!wrapped.has(fn)) {
        wrapped.set(fn, new Proxy(fn, {
          apply(method, _this, args) {
            calls.push({ method: key, text: args.map(render).join(" ") });
            return Reflect.apply(method, target, args);
          },
        }));
      }
      return wrapped.get(fn);
    };
    global.console = new Proxy(realConsole, {
      get(target, key, receiver) {
        const value = Reflect.get(target, key, receiver);
        if (typeof value !== "function" || !METHODS.includes(key)) return value;
        return wrap(key, value, target);
      },
    });
  });

  beforeEach(() => {
    calls = [];
  });

  afterEach(() => {
    const leaks = [];
    for (const { method, text } of calls) {
      for (const finding of scanText(text, all)) leaks.push(`console.${method}: ${finding}`);
    }
    calls = [];
    if (leaks.length) throw new Error(`Log scan found sensitive values in console output:\n  ${leaks.join("\n  ")}`);
  });

  afterAll(() => {
    if (realConsole) global.console = realConsole;
  });

  return { lines: () => calls.map((c) => c.text) };
}

module.exports = { useLogScan, scanText, fixtureSecrets, FULL_PHONE };
