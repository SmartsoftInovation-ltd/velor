const { createTenantIndexes } = require("./003-create-tenant-indexes");

// Builds the two Pathao indexes the Shipment model now declares (order.created match by
// merchant_order_id + store_id, and the awaiting-webhook deadline job) where autoIndex is off.
// Like 021 it runs createTenantIndexes(): existing indexes are left as they are, so a re-run is
// safe. `shipments` lists the shipments indexes the run built or confirmed.
module.exports = {
  name: "027-pathao-shipment-indexes",
  up: async () => {
    const result = await createTenantIndexes();
    const shipments = result.created.filter((name) => name.startsWith("shipments."));
    return { ...result, shipments };
  },
};
