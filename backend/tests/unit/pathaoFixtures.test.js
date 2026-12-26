const fs = require("fs");
const path = require("path");
const fx = require("../fixtures/pathao");
const nock = require("nock");
const { useLogScan } = require("../helpers/pathaoLogScan");

// Fails a test whose console output holds a Pathao secret, token or full phone number
useLogScan();

// This file makes no HTTP call; a slip must fail instead of reaching a real Pathao host
nock.disableNetConnect();

const DIR = path.join(__dirname, "../fixtures/pathao");
const FORBIDDEN = ["test@pathao.com", "zcommerce-h4ja.onrender.com", "<present,", "DL121224VS8TTJ", "RL121224VS8TTJ", "TS-123"];

function allFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? allFiles(path.join(dir, e.name)) : [path.join(dir, e.name)]
  );
}

describe("Pathao fixtures", () => {
  it("loads each plain fixture with source and httpStatus", () => {
    const names = fx.fixtureNames();
    expect(names).toEqual(
      expect.arrayContaining([
        "token", "stores", "create-order", "bulk.202", "order-info",
        "cities", "zones", "areas", "price-plan",
      ])
    );
    for (const n of names) {
      const f = fx.loadFixture(n);
      expect(f.source).toBe("S4");
      expect(Number.isInteger(f.httpStatus)).toBe(true);
    }
    expect(fx.loadFixture("bulk.202").httpStatus).toBe(202);
  });

  it("returns deep copies", () => {
    const a = fx.loadFixture("create-order");
    a.body.code = 999;
    expect(fx.loadFixture("create-order").body.code).toBe(200);
  });

  it("throws on an unknown or unsafe name", () => {
    expect(() => fx.loadFixture("nope")).toThrow(/Unknown Pathao fixture/);
    expect(() => fx.loadFixture("../index")).toThrow(/Unknown Pathao fixture/);
    expect(() => fx.webhookFixture("order.nope")).toThrow(/Unknown Pathao fixture/);
  });

  it("has 24 webhook fixtures, each with a distinct event matching its file name", () => {
    const names = fx.webhookNames();
    expect(names).toHaveLength(24);
    const events = names.map((n) => {
      const f = fx.loadFixture(n);
      expect(n).toBe(`webhooks/${f.body.event}`);
      expect(f.body.updated_at).toBeTruthy();
      expect(f.body.timestamp).toBeTruthy();
      return f.body.event;
    });
    expect(new Set(events).size).toBe(24);
  });

  it("gives order events consignment fields and store events none", () => {
    for (const n of fx.webhookNames()) {
      const b = fx.loadFixture(n).body;
      if (b.event.startsWith("store.")) {
        expect(b.consignment_id).toBeUndefined();
        expect(typeof b.store_name).toBe("string");
        expect(b.is_active).toBe(1);
      } else {
        expect(b.consignment_id).toBe("DL0000000001");
        expect(b.store_id).toBe(130820);
      }
    }
  });

  it("carries return_consignment_id on exactly the three return events", () => {
    const withReturn = fx
      .webhookNames()
      .map((n) => fx.loadFixture(n).body)
      .filter((b) => "return_consignment_id" in b)
      .map((b) => b.event)
      .sort();
    expect(withReturn).toEqual([
      "order.return-id-created",
      "order.return-in-transit",
      "order.returned-to-merchant",
    ]);
  });

  it("exports the test credentials", () => {
    expect(fx.TEST_CREDS).toEqual({
      clientId: "cid-test",
      clientSecret: "csecret-test-0000",
      username: "owner@example.test",
      password: "pw-test-0000",
    });
    expect(fx.TEST_WEBHOOK.secret).toBe("whsec-test");
    expect(fx.TEST_WEBHOOK.integration).toHaveLength(36);
  });

  it("contains no value from the real report", () => {
    const files = allFiles(DIR);
    expect(files.length).toBeGreaterThan(30);
    for (const f of files) {
      const text = fs.readFileSync(f, "utf8");
      for (const bad of FORBIDDEN) expect(text).not.toContain(bad);
    }
  });
});
