const { createTenantIndexes } = require("./003-create-tenant-indexes");

const COURIER_COLLECTIONS = [
  "shipments",
  "shipmentevents",
  "courierbatches",
  "courierapilogs",
  "courierwebhookevents",
  "courierpayouts",
  "courierintegrationstates",
  "orders",
  "courierreturns",
];

// Builds the indexes declared by the Steadfast courier models (and the new
// Order / CourierReturn ones) where autoIndex is off. Like 014, it runs
// createTenantIndexes(): existing indexes are left as they are, so a re-run is
// safe. `courier` lists what the run touched in the courier collections.
module.exports = {
  name: "021-courier-indexes",
  up: async () => {
    const result = await createTenantIndexes();
    const courier = result.created.filter((name) => COURIER_COLLECTIONS.includes(name.split(".")[0]));
    return { ...result, courier };
  },
  COURIER_COLLECTIONS,
};
