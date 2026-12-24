describe("attentionReasons", () => {
  it("loads without the shipment service chain, and the query service still exports it", () => {
    jest.isolateModules(() => {
      const { ATTENTION_REASONS } = require("../../src/service/couriers/attentionReasons");
      expect(ATTENTION_REASONS[0]).toBe("failed");
      require("../../src/validation/shipment.validation");
      const loaded = Object.keys(require.cache).filter((k) => /shipmentQuery\.service|shipment\.service/.test(k));
      expect(loaded).toEqual([]);
      expect(require("../../src/service/couriers/shipmentQuery.service").ATTENTION_REASONS).toBe(ATTENTION_REASONS);
    });
  });
});
