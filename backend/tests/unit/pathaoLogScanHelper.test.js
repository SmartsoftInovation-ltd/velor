// The Pathao log-scan helper must see what code logs, even under a test's own console spy,
// and must name every kind of value it guards.
const nock = require("nock");
const { TEST_CREDS, TEST_WEBHOOK } = require("../fixtures/pathao");
const { useLogScan, scanText } = require("../helpers/pathaoLogScan");

nock.disableNetConnect();
const scan = useLogScan({ secrets: ["file-only-token-1"] });

describe("pathaoLogScan helper", () => {
  it("finds the fixture secrets, tokens, webhook values and a full phone", () => {
    for (const value of [TEST_CREDS.clientSecret, TEST_CREDS.password, TEST_WEBHOOK.secret, TEST_WEBHOOK.integration, "access-token-test-0000", "refresh-token-test-0000"]) {
      expect(scanText(`x ${value} y`)).toEqual([`secret "${value}"`]);
    }
    expect(scanText("phone=01712345678")).toEqual(['full phone "01712345678"']);
    expect(scanText("phone=+8801812345678")).toEqual(['full phone "+8801812345678"']);
  });

  it("lets masked phones, ids and the standard log line through", () => {
    expect(scanText("[Courier:pathao] create_order 200 12ms shipment=ship1 phone=017****5678")).toEqual([]);
    expect(scanText("consignment 017123456789012")).toEqual([]);
  });

  it("records console output under a test's own mockImplementation spy", () => {
    const spy = jest.spyOn(console, "warn").mockImplementation(() => {});
    console.warn("[Courier:pathao] token ERR 5ms shipment=-");
    expect(spy).toHaveBeenCalledTimes(1);
    expect(scan.lines()).toEqual(["[Courier:pathao] token ERR 5ms shipment=-"]);
    spy.mockRestore();
  });

  it("checks the file's own extra secrets", () => {
    const spy = jest.spyOn(console, "log").mockImplementation(() => {});
    console.log("nothing secret here");
    expect(scan.lines()).toHaveLength(1);
    expect(scanText(scan.lines().join("\n"), ["file-only-token-1"])).toEqual([]);
    expect(scanText("bearer file-only-token-1", ["file-only-token-1"])).toEqual(['secret "file-only-token-1"']);
    spy.mockRestore();
  });
});
