// Bulk booking test helpers (Sprint 4 Tasks 4 and 5, ruling F7). Call makeOrders and
// makeBatch inside the tenant's context (runForTenant): both write through the tenant plugin.
const Order = require("../../src/models/order.model");
const CourierBatch = require("../../src/models/courierBatch.model");
const { loadFixture } = require("../fixtures/steadfast");

const invoiceOf = (i) => `SL-B${String(i + 1).padStart(4, "0")}`;

// The Sprint 2 fixture order, Confirmed, with invoice SL-B0001, SL-B0002, ...
const bulkOrder = (i, over = {}) => ({
  items: [{ name: "T-Shirt", quantity: 2, size: "L" }],
  totalAmount: 1000,
  finalAmount: 1060,
  paymentMethod: "cod",
  orderStatus: "Confirmed",
  invoiceId: invoiceOf(i),
  shippingInfo: {
    fullName: "Rahim Uddin",
    phone: "+880 1712-345678",
    address: "House 12, Road 5, Dhanmondi, Dhaka-1209",
    note: "Call before delivery",
  },
  ...over,
});

const makeOrders = (n, over = {}) =>
  Order.create(Array.from({ length: n }, (_, i) => bulkOrder(i, over)), { ordered: true });

/**
 * Writes a CourierBatch exactly as H4 does: one pending item per order in round 0, chunked
 * in order by chunkSize, every order counted as pending. retryOf: { [orderId]: shipmentId }.
 */
const makeBatch = (orderIds, { chunkSize = 100, createdBy = null, retryOf = {} } = {}) => {
  const items = orderIds.map((order, i) => ({
    order,
    retryOf: retryOf[String(order)] ?? null,
    chunk: Math.floor(i / chunkSize),
    round: 0,
    status: "pending",
  }));
  return CourierBatch.create({
    provider: "steadfast",
    status: "queued",
    total: items.length,
    counts: { booked: 0, failed: 0, skipped: 0, pending: items.length, checking: 0 },
    orderIds,
    items,
    round: 0,
    chunks: Math.ceil(items.length / chunkSize),
    chunkSize,
    createdBy,
  });
};

// Item shapes taken from the extended bulk fixtures, re-keyed to the invoice that was sent
const fixtureItem = (fixture, invoiceInFixture) =>
  loadFixture(fixture).body.data.find((d) => d.invoice === invoiceInFixture);
// Each booked item gets its own consignment id, unique across calls in one test file
let nextConsignment = 2000000;
const bulkItem = {
  success: (invoice) => {
    const cid = nextConsignment++;
    return { ...fixtureItem("bulk_extended.mixed", "SL-0001"), invoice, consignment_id: cid, tracking_code: `TC${cid}` };
  },
  error: (invoice) => ({ ...fixtureItem("bulk_extended.mixed", "SL-0002"), invoice }),
  duplicate: (invoice) => ({ ...fixtureItem("bulk_extended.duplicate", "SL-0001"), invoice }),
};

/**
 * A nock reply function for POST /create_order/bulk-order/extended built from the request
 * body. itemFor(invoice, index) returns the answer item, or null to leave the invoice out.
 * sent (optional array) collects every invoice Steadfast received.
 */
const bulkReply = (itemFor = (invoice) => bulkItem.success(invoice), sent = null) => (uri, body) => {
  const parsed = typeof body === "string" ? JSON.parse(body) : body;
  const invoices = (parsed.data || []).map((d) => d.invoice);
  if (sent) sent.push(...invoices);
  const data = invoices.map((invoice, i) => itemFor(invoice, i)).filter(Boolean);
  return [200, { status: 200, message: "Processed bulk order entries.", data }];
};

module.exports = { invoiceOf, bulkOrder, makeOrders, makeBatch, bulkItem, bulkReply };
