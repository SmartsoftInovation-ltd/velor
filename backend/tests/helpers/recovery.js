// Shared by the failure-recovery suites (Sprint 6 Task 18): a clock only `Date` follows, and
// booked shipments written straight to Mongo.
const Order = require("../../src/models/order.model");
const Shipment = require("../../src/models/shipment.model");

// Only `Date` is faked. Timers, `performance` and `process.hrtime` stay real, so BullMQ, the
// Mongo driver and axios keep their own clocks; `advanceTimers` lets the faked `Date` keep
// ticking with real time after a jump. The code under test reads `new Date()` on the job side
// (a poll's 60 s gap, a reconcile lease, `lastSuccessAt`), so a test that says "ten minutes
// later" must move that clock too, not only the `now` it passes to a cron function.
const KEEP_REAL = [
  "hrtime", "nextTick", "performance", "queueMicrotask", "requestAnimationFrame", "cancelAnimationFrame",
  "requestIdleCallback", "cancelIdleCallback", "setImmediate", "clearImmediate", "setInterval", "clearInterval",
  "setTimeout", "clearTimeout",
];
const startClock = (at = new Date()) => {
  jest.useFakeTimers({ now: at, advanceTimers: true, doNotFake: KEEP_REAL });
  return at;
};
const setClock = (at) => jest.setSystemTime(at);
const stopClock = () => jest.useRealTimers();

let seq = 0;

/**
 * n booked, active shipments whose poll is due at `nextPollAt` (default: an hour ago), each with
 * its own invoice and consignment id. Call inside the tenant's context. Returns the lean docs.
 */
const makeBookedShipments = async (n, { nextPollAt = new Date(Date.now() - 3600000), status = "booked" } = {}) => {
  const base = seq;
  seq += n;
  const orders = await Order.create(
    Array.from({ length: n }, (_, i) => ({
      items: [{ name: "T-Shirt", quantity: 2, size: "L" }],
      totalAmount: 1000,
      finalAmount: 1060,
      paymentMethod: "cod",
      orderStatus: "Confirmed",
      invoiceId: `SL-R${base + i + 1}`,
      shippingInfo: { fullName: "Rahim Uddin", phone: "+880 1712-345678", address: "House 12, Road 5, Dhanmondi, Dhaka-1209" },
    })),
    { ordered: true },
  );
  const shipments = await Shipment.create(
    orders.map((o, i) => ({
      order: o._id,
      provider: "steadfast",
      invoice: o.invoiceId,
      status,
      active: true,
      providerStatus: "in_review",
      consignmentId: String(7000000 + base + i),
      trackingCode: `TC${base + i}`,
      bookedAt: new Date(Date.now() - 3600000),
      recipient: { name: "Rahim Uddin", phone: "01712345678", address: "House 12, Road 5, Dhanmondi, Dhaka-1209" },
      codAmount: 1060,
      source: "dashboard",
      sync: { nextPollAt },
    })),
    { ordered: true },
  );
  return shipments.map((s) => s.toObject());
};

module.exports = { startClock, setClock, stopClock, makeBookedShipments };
