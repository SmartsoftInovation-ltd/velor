const { dateRangeMatch } = require("../../src/utils/dateRange.util");

describe("dateRangeMatch", () => {
  it("keeps the milliseconds of a Date instance (a day-end instant)", () => {
    const to = new Date("2026-03-05T17:59:59.999Z");
    const range = dateRangeMatch({ from: new Date("2026-03-04T18:00:00.000Z"), to });
    expect(range.$lte.getTime()).toBe(to.getTime());
    expect(range.$gte.toISOString()).toBe("2026-03-04T18:00:00.000Z");
  });

  it("parses ISO strings, and either end may be left out", () => {
    const range = dateRangeMatch({ to: "2026-03-05T17:59:59.999Z" });
    expect(range).toEqual({ $lte: new Date("2026-03-05T17:59:59.999Z") });
    expect(dateRangeMatch({})).toBeNull();
    expect(dateRangeMatch({ from: "" })).toBeNull();
  });

  it("rejects an invalid date with a 400", () => {
    expect(() => dateRangeMatch({ from: "nope" })).toThrow(/Invalid "from" date/);
  });
});
