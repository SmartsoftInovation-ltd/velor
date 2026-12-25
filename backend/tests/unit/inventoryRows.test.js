const { effectsOf } = require("../helpers/handlerScan");

const ROUTES = "src/routes/api/shipment.api.js";

describe("inventory rows (generateInventory's handler scan)", () => {
  it("the audit flag is on the booking row and not on the preview row", () => {
    expect(effectsOf("shipmentController.book", ROUTES).effects.audit).toBe(true);
    expect(effectsOf("shipmentController.preview", ROUTES).effects.audit).toBe(false);
  });

  it("a handler is found in the controller its route file requires, not the first file with that name", () => {
    expect(effectsOf("shipmentController.list", ROUTES).controller).toBe("shipment.controller.js");
    expect(effectsOf("shipmentController.returns", ROUTES).controller).toBe("shipment.controller.js");
  });

  it("without a route file it still falls back to searching every controller", () => {
    expect(effectsOf("shipmentController.preview").controller).toBeDefined();
    expect(effectsOf("nope").controller).toBeUndefined();
    expect(effectsOf("shipmentController.doesNotExist", ROUTES).controller).toBeUndefined();
  });
});
