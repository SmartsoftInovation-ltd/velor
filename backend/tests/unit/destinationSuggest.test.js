// Sprint 3 Task 8: the destination the Book modal starts from (history, then city match, then none).
const { suggestDestination, phoneKey, addressKey } = require("../../src/service/couriers/destinationSuggest");
const { useLogScan } = require("../helpers/pathaoLogScan");

useLogScan();

const order = (over = {}) => ({
  shippingInfo: { fullName: "Rahim", phone: "+880 1712-345678", address: "House 1,  Road 2, Dhanmondi", city: "Dhaka", ...over },
});

const provider = ({ locations = true, city = { id: 1, name: "Dhaka" } } = {}) => ({
  name: "pathao",
  capabilities: () => ({ locations }),
  suggestCity: jest.fn(async () => city),
});

const booked = (over = {}) => ({
  recipient: { phone: "01712345678", address: "house 1, road 2, dhanmondi, DHAKA" },
  destination: { cityId: 1, zoneId: 298, areaId: 7, cityName: "Dhaka", zoneName: "Dhanmondi", areaName: "Road 2", source: "staff" },
  ...over,
});

describe("suggestDestination", () => {
  it("keys: the phone without country code or punctuation, the address folded", () => {
    expect(phoneKey("+880 1712-345678")).toBe("01712345678");
    expect(phoneKey("8801712345678")).toBe("01712345678");
    expect(addressKey("  House 1,\n Road  2 ")).toBe("house 1, road 2");
  });

  it("the same customer and address booked before: that parcel's zone, source history", async () => {
    const p = provider();
    const findShipments = jest.fn(async () => [booked()]);
    const out = await suggestDestination({ order: order(), provider: p, ctx: {} }, { findShipments });
    expect(findShipments).toHaveBeenCalledWith("pathao", "01712345678");
    expect(out).toEqual({ cityId: 1, zoneId: 298, areaId: 7, cityName: "Dhaka", zoneName: "Dhanmondi", areaName: "Road 2", source: "history" });
    expect(p.suggestCity).not.toHaveBeenCalled();
  });

  it("a different address falls back to the city match, source auto", async () => {
    const p = provider();
    const findShipments = async () => [booked({ recipient: { phone: "01712345678", address: "Somewhere else, Dhaka" } })];
    const out = await suggestDestination({ order: order(), provider: p, ctx: { tenantId: "t" } }, { findShipments });
    expect(p.suggestCity).toHaveBeenCalledWith({ tenantId: "t" }, "Dhaka");
    expect(out).toEqual({ cityId: 1, zoneId: null, areaId: null, cityName: "Dhaka", zoneName: null, areaName: null, source: "auto" });
  });

  it("an unknown city and no history: null", async () => {
    const out = await suggestDestination({ order: order({ city: "Atlantis" }), provider: provider({ city: null }), ctx: {} }, { findShipments: async () => [] });
    expect(out).toBeNull();
  });

  it("a failing history lookup still tries the city", async () => {
    jest.spyOn(console, "warn").mockImplementation(() => {});
    const out = await suggestDestination({ order: order(), provider: provider(), ctx: {} }, {
      findShipments: async () => { throw new Error("db down"); },
    });
    expect(out.source).toBe("auto");
    console.warn.mockRestore();
  });

  it("a courier without locations gets no suggestion", async () => {
    const p = provider({ locations: false });
    const findShipments = jest.fn();
    expect(await suggestDestination({ order: order(), provider: p, ctx: {} }, { findShipments })).toBeNull();
    expect(findShipments).not.toHaveBeenCalled();
  });
});
