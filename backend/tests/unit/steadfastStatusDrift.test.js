const table = require("../fixtures/courier-status-table.json");
const { STEADFAST_STATUSES, STEADFAST_RETURN_STATUSES, mapStatus } = require("../../src/service/couriers/providers/steadfast/steadfastStatus");

// The dashboard's courierStatusOf is tested against this same file (shipmentMetaDrift.test.ts)
describe("steadfast status table drift (N5)", () => {
  it("the fixture holds exactly the status words of the table, plus unknown", () => {
    const expected = [...new Set([...STEADFAST_STATUSES, ...STEADFAST_RETURN_STATUSES, "unknown"])].sort();
    expect(Object.keys(table.statuses).sort()).toEqual(expected);
  });

  it.each(Object.entries(table.statuses))("%s maps to %s", (word, status) => {
    expect(mapStatus(word).status).toBe(status);
  });
});
