const { dhakaDay } = require("../helpers/day");

describe("dhakaDay", () => {
  it("is the next day once UTC passes 18:00", () => {
    expect(dhakaDay(new Date("2026-12-24T18:30:00Z"))).toBe("2026-12-25");
  });
  it("is still the same day one second before Dhaka midnight", () => {
    expect(dhakaDay(new Date("2026-12-24T17:59:59Z"))).toBe("2026-12-24");
  });
  it("defaults to now and has the YYYY-MM-DD shape", () => {
    expect(dhakaDay()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
