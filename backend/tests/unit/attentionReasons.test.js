// shipment.validation must read the reason list without loading the service chain.
describe("attentionReasons", () => {
  afterEach(() => jest.dontMock("../../src/service/couriers/shipmentQuery.service"));

  it("loads, with validation, without shipmentQuery.service or shipment.service ever being required", () => {
    jest.isolateModules(() => {
      const boom = (name) => () => { throw new Error(`${name} must not be loaded`); };
      jest.doMock("../../src/service/couriers/shipmentQuery.service", boom("shipmentQuery.service"));
      jest.doMock("../../src/service/couriers/shipment.service", boom("shipment.service"));
      const { ATTENTION_REASONS } = require("../../src/service/couriers/attentionReasons");
      expect(ATTENTION_REASONS[0]).toBe("failed");
      expect(() => require("../../src/validation/shipment.validation")).not.toThrow();
    });
    jest.dontMock("../../src/service/couriers/shipment.service");
  });

  it("the query service still exports the same list", () => {
    const { ATTENTION_REASONS } = require("../../src/service/couriers/attentionReasons");
    expect(require("../../src/service/couriers/shipmentQuery.service").ATTENTION_REASONS).toBe(ATTENTION_REASONS);
  });
});
