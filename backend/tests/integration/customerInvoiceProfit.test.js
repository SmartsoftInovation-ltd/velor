const mongoose = require("mongoose");
const { connectTestDb, clearTestDb, disconnectTestDb } = require("../helpers/db");
const { runForTenant } = require("../../src/tenancy/context");

jest.mock("../../src/config/redis.config", () => require("../mocks/redisCache"));

const salesModel = require("../../src/models/sales.model");
const productModel = require("../../src/models/product.model");
const variantModel = require("../../src/models/variant.model");
const salesReturnModel = require("../../src/models/salesReturn.model");
const { getCustomerInvoiceProfitReport } = require("../../src/controller/report.controller");

// The report reads startDate/endDate as local days, so "today" must be the
// local date — toISOString() is UTC and is yesterday just after local midnight.
const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

// PROFIT comes from utils/saleProfit.util.js, recomputed from each line's
// salesRate / discount / quantity: Σ lineNet − invoice discount − refunds −
// BUY PRICE (purchasePrice × quantity of the sold lines, variant first).
// SALES TOTAL is the gross of the sold lines and DISCOUNT the invoice's discount.
describe("customer invoice profit report", () => {
  const tenantId = new mongoose.Types.ObjectId();
  const productId = new mongoose.Types.ObjectId();
  const variantProductId = new mongoose.Types.ObjectId();
  const variantId = new mongoose.Types.ObjectId();

  beforeAll(connectTestDb);
  afterEach(async () => {
    await clearTestDb();
    // Each case reads the same report key; a cached payload would leak across them.
    require("../mocks/redisCache").__reset();
  });
  afterAll(disconnectTestDb);

  const insert = (model, doc) =>
    runForTenant(tenantId, () =>
      model.collection.insertOne({ tenantId, createdAt: new Date(), updatedAt: new Date(), ...doc }),
    );

  const sale = (doc) =>
    insert(salesModel, {
      date: new Date(),
      customerType: { type: "walking", walking: { customerName: "Zahirul Islam", mobileNumber: "01999878862" } },
      discountPercent: 0,
      lessTaka: 0,
      ...doc,
    });

  const runReport = () =>
    runForTenant(tenantId, async () => {
      const today = localToday();
      let body;
      let error;
      const req = { body: { startDate: today, endDate: today }, query: {} };
      const res = { status: () => res, json: (b) => (body = b) };
      await getCustomerInvoiceProfitReport(req, res, (err) => (error = err));
      if (error) throw error;
      return body.data;
    });

  beforeEach(async () => {
    await insert(productModel, { _id: productId, name: "Shirt", purchasePrice: 250 });
    await insert(productModel, { _id: variantProductId, name: "Pant", purchasePrice: 999 });
    await insert(variantModel, { _id: variantId, product: variantProductId, purchasePrice: 400 });
  });

  it("takes the buy price from the product and subtracts discount and less", async () => {
    // 10 × 250 = 2500 cost; 5000 total, 5% = 250 + less 250 = 500 discount
    await sale({
      invoiceNumber: "INV-1",
      total: 5000,
      discountPercent: 5,
      lessTaka: 250,
      searchItem: [{ productId, quantity: 10, salesRate: 500, salesStatus: "sale" }],
    });

    const { rows, totals } = await runReport();
    expect(rows[0]).toMatchObject({ buyPrice: 2500, salesTotal: 5000, discount: 500, profit: 2000 });
    expect(totals).toMatchObject({ count: 1, totalBuyPrice: 2500, totalSales: 5000, totalDiscount: 500, totalProfit: 2000 });
  });

  it("takes a seller's item discount and less taka off together", async () => {
    // 4 × 1000 = 4000; 10% on the line = 400, less 300 → 3300 net; cost 4 × 250 = 1000
    await sale({
      invoiceNumber: "INV-ITEM-LESS",
      total: 3300,
      lessTaka: 300,
      searchItem: [
        { productId, quantity: 4, salesRate: 1000, discount: 10, discountType: "percent", discountSource: "seller", salesStatus: "sale" },
      ],
    });

    const { rows } = await runReport();
    expect(rows[0]).toMatchObject({ buyPrice: 1000, salesTotal: 4000, discount: 700, profit: 2300 });
  });

  it("prefers the variant's purchase price and skips returned lines", async () => {
    // variant line: 3 × 400 = 1200 (not the product's 999); the return line costs nothing
    await sale({
      invoiceNumber: "INV-2",
      total: 3000,
      searchItem: [
        { productId: variantProductId, variantId, quantity: 3, salesRate: 1000, salesStatus: "sale" },
        { productId, quantity: 4, salesRate: 500, salesStatus: "return" },
      ],
    });

    const { rows } = await runReport();
    expect(rows[0]).toMatchObject({ buyPrice: 1200, salesTotal: 3000, discount: 0, profit: 1800 });
  });

  it("sums totals across invoices", async () => {
    await sale({ invoiceNumber: "INV-3", total: 1000, searchItem: [{ productId, quantity: 2, salesRate: 500 }] });
    await sale({ invoiceNumber: "INV-4", total: 2000, lessTaka: 100, searchItem: [{ productId, quantity: 4, salesRate: 500 }] });

    const { totals } = await runReport();
    // cost 500 + 1000, discount 0 + 100, profit 500 + 900
    expect(totals).toMatchObject({ count: 2, totalBuyPrice: 1500, totalSales: 3000, totalDiscount: 100, totalProfit: 1400 });
  });
});

describe("invoice profit report", () => {
  const tenantId = new mongoose.Types.ObjectId();
  const productId = new mongoose.Types.ObjectId();
  const { getInvoiceProfitReport } = require("../../src/controller/report.controller");

  beforeAll(connectTestDb);
  afterEach(async () => {
    await clearTestDb();
    require("../mocks/redisCache").__reset();
  });
  afterAll(disconnectTestDb);

  const insert = (model, doc) =>
    runForTenant(tenantId, () =>
      model.collection.insertOne({ tenantId, createdAt: new Date(), updatedAt: new Date(), ...doc }),
    );

  const runReport = (extra = {}) =>
    runForTenant(tenantId, async () => {
      const today = localToday();
      let body;
      let error;
      const req = { body: { startDate: today, endDate: today, ...extra }, query: {} };
      const res = { status: () => res, json: (b) => (body = b) };
      await getInvoiceProfitReport(req, res, (err) => (error = err));
      if (error) throw error;
      return body.data;
    });

  beforeEach(() => insert(productModel, { _id: productId, name: "Shirt", purchasePrice: 400 }));

  it("shows the bill next to a profit that leaves delivery out", async () => {
    // 5650 total, less 650 → disc 650; cost 10 × 400 = 4000; profit 5650 − 650 − 4000
    await insert(salesModel, {
      date: new Date(),
      invoiceNumber: "INV-1",
      customerType: { type: "walking", walking: { customerName: "Sujon", mobileNumber: "01999878862" } },
      total: 5650,
      discountPercent: 0,
      lessTaka: 650,
      deliveryCost: 120,
      payable: 5120,
      paid: 200,
      changes: 80, // no netPaid stored: falls back to paid − changes
      presentDue: 5000,
      paymentStatus: "partial",
      searchItem: [{ productId, quantity: 10, salesRate: 565, salesStatus: "sale" }],
    });

    const { rows, totals } = await runReport();
    expect(rows[0]).toMatchObject({
      invoiceNumber: "INV-1",
      customerName: "Sujon",
      total: 5650,
      discount: 650,
      delivery: 120,
      payable: 5120,
      paid: 120,
      due: 5000,
      profit: 1000,
    });
    expect(totals).toMatchObject({ count: 1, totalDelivery: 120, totalPaid: 120, totalProfit: 1000 });
  });

  // One invoice carries one discount: the line's own, or the invoice percent,
  // or less taka. DISC shows whichever it was and TOTAL stays the gross price.
  const bill = (doc) =>
    insert(salesModel, {
      date: new Date(),
      customerType: { type: "walking", walking: { customerName: "Sujon" } },
      discountPercent: 0,
      lessTaka: 0,
      ...doc,
    });

  it("takes a line's own discount, per unit or percent, off the gross total", async () => {
    // amount: (1000 − 100) × 2 = 1800; cost 800; profit 1000
    await bill({ invoiceNumber: "AMT", searchItem: [{ productId, quantity: 2, salesRate: 1000, discount: 100, discountType: "amount" }] });
    // percent: 1000 × 2 − 10% = 1800; cost 800; profit 1000
    await bill({ invoiceNumber: "PCT", searchItem: [{ productId, quantity: 2, salesRate: 1000, discount: 10, discountType: "percent" }] });

    const { rows, totals } = await runReport();
    for (const row of rows) expect(row).toMatchObject({ total: 2000, discount: 200, buyPrice: 800, profit: 1000 });
    expect(totals).toMatchObject({ totalSales: 4000, totalDiscount: 400, totalProfit: 2000 });
  });

  it("takes an invoice percent or less taka off the gross total", async () => {
    // 2000 − 5% = 1900; cost 800; profit 1100
    await bill({ invoiceNumber: "GLOBAL", discountPercent: 5, searchItem: [{ productId, quantity: 2, salesRate: 1000 }] });
    // 2000 − 150 = 1850; cost 800; profit 1050
    await bill({ invoiceNumber: "LESS", lessTaka: 150, searchItem: [{ productId, quantity: 2, salesRate: 1000 }] });

    const { rows } = await runReport();
    const byInvoice = Object.fromEntries(rows.map((r) => [r.invoiceNumber, r]));
    expect(byInvoice.GLOBAL).toMatchObject({ total: 2000, discount: 100, profit: 1100 });
    expect(byInvoice.LESS).toMatchObject({ total: 2000, discount: 150, profit: 1050 });
  });

  it("recomputes from the lines instead of trusting the stored total", async () => {
    await bill({ invoiceNumber: "TAMPERED", total: 99999, searchItem: [{ productId, quantity: 1, salesRate: 1000 }] });

    const { rows } = await runReport();
    expect(rows[0]).toMatchObject({ total: 1000, profit: 600 });
  });

  it("lists sales of every invoice status", async () => {
    for (const invoiceStatus of ["complete", "draft", "pending"]) {
      await bill({ invoiceNumber: invoiceStatus, invoiceStatus, searchItem: [{ productId, quantity: 1, salesRate: 1000 }] });
    }

    const { rows, totals } = await runReport();
    expect(rows.map((r) => r.invoiceNumber).sort()).toEqual(["complete", "draft", "pending"]);
    expect(totals).toMatchObject({ count: 3, totalProfit: 1800 });
  });

  it("gives back the refund and the cost of the units a sales return took back", async () => {
    // Sold 5 × 1000 less 500 = 4500. 2 units returned: the line flips to
    // "return" and 1800 is refunded. 3 units stay: cost 3 × 400 = 1200.
    const { insertedId } = await bill({
      invoiceNumber: "RET",
      lessTaka: 500,
      return: 1800,
      searchItem: [{ productId, quantity: 5, salesRate: 1000, salesStatus: "return" }],
    });
    await insert(salesReturnModel, { invoiceNumber: insertedId, allproduct: [{ product: productId, variant: null, quantity: 2 }] });

    const { rows } = await runReport();
    // 5000 − 500 − 1800 − 1200
    expect(rows[0]).toMatchObject({ total: 5000, discount: 500, returned: 1800, buyPrice: 1200, profit: 1500 });
  });

  it("uses the cost stamped on the line over the catalogue's current price", async () => {
    // Catalogue says 400 today; the line was sold when it cost 300
    await bill({ invoiceNumber: "STAMPED", searchItem: [{ productId, quantity: 2, salesRate: 1000, purchasePrice: 300 }] });

    const { rows } = await runReport();
    expect(rows[0]).toMatchObject({ buyPrice: 600, profit: 1400 });
  });

  it("leaves out a return line that no sales return stands behind", async () => {
    await bill({
      invoiceNumber: "INLINE",
      searchItem: [
        { productId, quantity: 1, salesRate: 1000, salesStatus: "sale" },
        { productId, quantity: 3, salesRate: 1000, salesStatus: "return" },
      ],
    });

    const { rows } = await runReport();
    expect(rows[0]).toMatchObject({ total: 1000, buyPrice: 400, profit: 600 });
  });

  it("adds up to the profit the dashboard's Total Sale box shows", async () => {
    const { getSalesSummary } = require("../../src/controller/dashboard.controller");
    const { PERMISSION_OPTIONS } = require("../../src/middleware/checkPermission.middleware");
    // The box only shows profit to a user with the "Allow to Total Sale Profit" option
    const user = { _id: new mongoose.Types.ObjectId(), Options: [PERMISSION_OPTIONS.SALE_PROFIT], roles: [] };
    await bill({ invoiceNumber: "A", discountPercent: 5, searchItem: [{ productId, quantity: 2, salesRate: 1000 }] });
    await bill({ invoiceNumber: "B", searchItem: [{ productId, quantity: 3, salesRate: 700, discount: 50, discountType: "amount" }] });

    const { totals } = await runReport();
    const box = await runForTenant(tenantId, async () => {
      let body;
      let error;
      const res = { status: () => res, json: (b) => (body = b) };
      await getSalesSummary({ query: { range: "today" }, body: {}, user }, res, (err) => (error = err));
      if (error) throw error;
      return body.data;
    });

    // A: 2000 − 100 − 800 = 1100; B: 3 × 650 − 1200 = 750
    expect(totals.totalProfit).toBe(1850);
    expect(box.sales.profit).toBe(1850);
  });

  it("filters by payment status", async () => {
    const base = { date: new Date(), customerType: { type: "walking", walking: {} }, searchItem: [] };
    await insert(salesModel, { ...base, invoiceNumber: "P", total: 100, paymentStatus: "paid" });
    await insert(salesModel, { ...base, invoiceNumber: "D", total: 200, paymentStatus: "due" });

    const { rows } = await runReport({ paymentStatus: "due" });
    expect(rows.map((r) => r.invoiceNumber)).toEqual(["D"]);
  });
});

describe("product profit report", () => {
  const tenantId = new mongoose.Types.ObjectId();
  const productId = new mongoose.Types.ObjectId();
  const parentId = new mongoose.Types.ObjectId();
  const variantId = new mongoose.Types.ObjectId();
  const { getProductProfitReport, getInvoiceProfitReport } = require("../../src/controller/report.controller");

  beforeAll(connectTestDb);
  afterEach(async () => {
    await clearTestDb();
    require("../mocks/redisCache").__reset();
  });
  afterAll(disconnectTestDb);

  const insert = (model, doc) =>
    runForTenant(tenantId, () =>
      model.collection.insertOne({ tenantId, createdAt: new Date(), updatedAt: new Date(), ...doc }),
    );

  const run = (handler, extra = {}) =>
    runForTenant(tenantId, async () => {
      const today = localToday();
      let body;
      let error;
      const req = { body: { startDate: today, endDate: today, ...extra }, query: {} };
      const res = { status: () => res, json: (b) => (body = b) };
      await handler(req, res, (err) => (error = err));
      if (error) throw error;
      return body.data;
    });
  const runReport = (extra) => run(getProductProfitReport, extra);

  const bill = (doc) =>
    insert(salesModel, {
      date: new Date(),
      customerType: { type: "walking", walking: { customerName: "Sujon" } },
      discountPercent: 0,
      lessTaka: 0,
      ...doc,
    });

  beforeEach(async () => {
    await insert(productModel, { _id: productId, name: "Casual Half Shirt", barCode: "111", color: "Black", size: "L", purchasePrice: 400 });
    await insert(productModel, { _id: parentId, name: "Jeans Pant", purchasePrice: 999 });
    await insert(variantModel, { _id: variantId, product: parentId, barCode: "222", color: "Blue", size: "32", purchasePrice: 700 });
  });

  it("lists one row per sold line with the line's own discount and profit", async () => {
    await bill({
      invoiceNumber: "INV-1",
      searchItem: [
        // (1950 − 250) × 1 − 400
        { productId, variantId: null, quantity: 1, salesRate: 1950, discount: 250, discountType: "amount", barcode: "111", color: "Black", size: "L" },
        // 1000 × 2 − 10% − 2 × 700
        { productId: null, variantId, quantity: 2, salesRate: 1000, discount: 10, discountType: "percent", barcode: "", color: "", size: "" },
      ],
    });

    const { rows, totals } = await runReport();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      invoiceNumber: "INV-1",
      productName: "Casual Half Shirt",
      barcode: "111",
      color: "Black",
      size: "L",
      qty: 1,
      salesPrice: 1950,
      total: 1950,
      discount: 250,
      profit: 1300,
    });
    // A variant line takes its product's name, and blanks on the line fall
    // back to the variant
    expect(rows[1]).toMatchObject({
      productName: "Jeans Pant",
      barcode: "222",
      color: "Blue",
      size: "32",
      qty: 2,
      salesPrice: 1000,
      total: 2000,
      discount: 200,
      profit: 400,
    });
    expect(totals).toMatchObject({ count: 2, totalQty: 3, totalSalesPrice: 2950, totalAmount: 3950, totalDiscount: 450, totalProfit: 1700 });
  });

  it("leaves a name and details empty when neither the line nor the catalogue has them", async () => {
    await bill({ invoiceNumber: "GONE", searchItem: [{ productId: new mongoose.Types.ObjectId(), quantity: 1, salesRate: 500 }] });

    const { rows } = await runReport();
    expect(rows[0]).toMatchObject({ productName: null, barcode: null, color: null, size: null, profit: 500 });
  });

  it("never shows a variant's own name as the product name", async () => {
    // The line was saved under the variant's name; the variant's product is gone
    const orphan = new mongoose.Types.ObjectId();
    await insert(variantModel, { _id: orphan, product: new mongoose.Types.ObjectId(), purchasePrice: 0 });
    await bill({
      invoiceNumber: "NAMES",
      searchItem: [
        { productId: null, variantId, quantity: 1, salesRate: 100, productDescription: "Jeans Pant - Blue 32" },
        { productId: null, variantId: orphan, quantity: 1, salesRate: 100, productDescription: "Orphan Variant Red" },
      ],
    });

    const { rows } = await runReport();
    expect(rows.map((r) => r.productName)).toEqual(["Jeans Pant", null]);
  });

  it("gives each line its share of an invoice discount, adding up to the invoice profit", async () => {
    // less 300 over 3 units = 100 a unit
    await bill({
      invoiceNumber: "LESS",
      lessTaka: 300,
      searchItem: [
        { productId, quantity: 1, salesRate: 1000 },
        { variantId, quantity: 2, salesRate: 1500 },
      ],
    });
    await bill({ invoiceNumber: "PCT", discountPercent: 10, searchItem: [{ productId, quantity: 2, salesRate: 1000 }] });

    const { rows, totals } = await runReport();
    const byKey = Object.fromEntries(rows.map((r) => [`${r.invoiceNumber}:${r.lineIndex}`, r]));
    expect(byKey["LESS:0"]).toMatchObject({ discount: 100, profit: 500 }); // 1000 − 100 − 400
    expect(byKey["LESS:1"]).toMatchObject({ discount: 200, profit: 1400 }); // 3000 − 200 − 1400
    expect(byKey["PCT:0"]).toMatchObject({ discount: 200, profit: 1000 }); // 2000 − 200 − 800

    const invoices = await run(getInvoiceProfitReport);
    expect(totals.totalProfit).toBe(invoices.totals.totalProfit);
  });

  it("counts only the units a sales return left with the customer", async () => {
    const { insertedId } = await bill({
      invoiceNumber: "RET",
      return: 2000,
      searchItem: [
        { productId, quantity: 5, salesRate: 1000, salesStatus: "return" },
        { variantId, quantity: 1, salesRate: 1500, salesStatus: "return" },
      ],
    });
    await insert(salesReturnModel, {
      invoiceNumber: insertedId,
      allproduct: [
        { product: productId, variant: null, quantity: 2 },
        { product: null, variant: variantId, quantity: 1 },
      ],
    });

    const { rows } = await runReport();
    // The variant line came back whole and drops out; 3 shirts stay
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ qty: 3, total: 3000, discount: 0, buyPrice: 1200, profit: 1800 });
  });

  it("searches by invoice, barcode or the name the line was sold under", async () => {
    await bill({ invoiceNumber: "A-1", searchItem: [{ productId, quantity: 1, salesRate: 100, barcode: "111", productDescription: "Casual Half Shirt" }] });
    await bill({ invoiceNumber: "B-2", searchItem: [{ variantId, quantity: 1, salesRate: 100, barcode: "222", productDescription: "Jeans Pant" }] });

    expect((await runReport({ search: "jeans" })).rows.map((r) => r.invoiceNumber)).toEqual(["B-2"]);
    require("../mocks/redisCache").__reset();
    expect((await runReport({ search: "111" })).rows.map((r) => r.invoiceNumber)).toEqual(["A-1"]);
  });
});

describe("top sales product report", () => {
  const tenantId = new mongoose.Types.ObjectId();
  const shirtId = new mongoose.Types.ObjectId();
  const parentId = new mongoose.Types.ObjectId();
  const variantId = new mongoose.Types.ObjectId();
  const { getTopSalesProductReport } = require("../../src/controller/report.controller");

  beforeAll(connectTestDb);
  afterEach(async () => {
    await clearTestDb();
    require("../mocks/redisCache").__reset();
  });
  afterAll(disconnectTestDb);

  const insert = (model, doc) =>
    runForTenant(tenantId, () =>
      model.collection.insertOne({ tenantId, createdAt: new Date(), updatedAt: new Date(), ...doc }),
    );

  const runReport = (extra = {}) =>
    runForTenant(tenantId, async () => {
      const today = localToday();
      let body;
      let error;
      const req = { body: { startDate: today, endDate: today, ...extra }, query: {} };
      const res = { status: () => res, json: (b) => (body = b) };
      await getTopSalesProductReport(req, res, (err) => (error = err));
      if (error) throw error;
      return body.data;
    });

  const bill = (searchItem, doc = {}) =>
    insert(salesModel, {
      date: new Date(),
      customerType: { type: "walking", walking: { customerName: "Sujon" } },
      discountPercent: 0,
      lessTaka: 0,
      searchItem,
      ...doc,
    });

  beforeEach(async () => {
    await insert(productModel, { _id: shirtId, name: "Casual Full Shirt", barCode: "688", color: "Black", size: "M", purchasePrice: 800 });
    await insert(productModel, { _id: parentId, name: "Jeans Pant", purchasePrice: 1 });
    await insert(variantModel, { _id: variantId, product: parentId, barCode: "690", color: "Light Wash", size: "34", purchasePrice: 900 });
  });

  it("adds a product's lines up across invoices and ranks by quantity sold", async () => {
    await bill([{ productId: shirtId, quantity: 12, salesRate: 1650 }]);
    await bill([
      { productId: shirtId, quantity: 8, salesRate: 1650 },
      { productId: null, variantId, quantity: 10, salesRate: 1700 },
    ]);

    const { rows, totals } = await runReport();
    expect(rows).toHaveLength(2);
    // 20 × 1650 = 33000; cost 20 × 800; profit 17000
    expect(rows[0]).toMatchObject({
      productName: "Casual Full Shirt",
      barcode: "688",
      color: "Black",
      size: "M",
      buyPrice: 800,
      salesPrice: 1650,
      qty: 20,
      total: 33000,
      profit: 17000,
    });
    // The variant takes its product's name and its own purchase price
    expect(rows[1]).toMatchObject({ productName: "Jeans Pant", barcode: "690", buyPrice: 900, salesPrice: 1700, qty: 10, total: 17000, profit: 8000 });
    expect(totals).toMatchObject({ count: 2, totalBuyPrice: 1700, totalSalesPrice: 3350, totalQty: 30, totalAmount: 50000, totalProfit: 25000 });
  });

  it("takes the line's own discount off the total, as the stored subtotal does", async () => {
    await bill([{ productId: shirtId, quantity: 2, salesRate: 1000, discount: 100, discountType: "amount" }]);

    const { rows } = await runReport();
    // (1000 − 100) × 2 = 1800; cost 1600
    expect(rows[0]).toMatchObject({ salesPrice: 1000, qty: 2, total: 1800, profit: 200 });
  });

  it("keeps only the top N, with totals for just those", async () => {
    await bill([
      { productId: shirtId, quantity: 5, salesRate: 1000 },
      { variantId, quantity: 1, salesRate: 1000 },
    ]);

    const { rows, totals } = await runReport({ top: 1 });
    expect(rows.map((r) => r.productName)).toEqual(["Casual Full Shirt"]);
    expect(totals).toMatchObject({ count: 1, totalQty: 5 });
  });
});

describe("top customer report", () => {
  const tenantId = new mongoose.Types.ObjectId();
  const productId = new mongoose.Types.ObjectId();
  const typeId = new mongoose.Types.ObjectId();
  const bigId = new mongoose.Types.ObjectId();
  const smallId = new mongoose.Types.ObjectId();
  const { CustomerType, customerModel } = require("../../src/models/customer.model");
  const { getTopCustomerReport } = require("../../src/controller/report.controller");

  beforeAll(connectTestDb);
  afterEach(async () => {
    await clearTestDb();
    require("../mocks/redisCache").__reset();
  });
  afterAll(disconnectTestDb);

  const insert = (model, doc) =>
    runForTenant(tenantId, () =>
      model.collection.insertOne({ tenantId, createdAt: new Date(), updatedAt: new Date(), ...doc }),
    );

  const listedSale = (customerId, doc) =>
    insert(salesModel, {
      customerType: { type: "listed", customerId, walking: null },
      discountPercent: 0,
      lessTaka: 0,
      ...doc,
    });

  const runReport = (extra = {}) =>
    runForTenant(tenantId, async () => {
      const today = localToday();
      let body;
      let error;
      const req = { body: { startDate: today, endDate: today, ...extra }, query: {} };
      const res = { status: () => res, json: (b) => (body = b) };
      await getTopCustomerReport(req, res, (err) => (error = err));
      if (error) throw error;
      return body.data;
    });

  beforeEach(async () => {
    await insert(productModel, { _id: productId, name: "Shirt", purchasePrice: 100 });
    await insert(CustomerType, { _id: typeId, customerType: "Retailsale" });
    await insert(customerModel, { _id: bigId, fullName: "Big", mobileNumber: "01999878862", customSerialId: "CUS-1", customerType: typeId });
    await insert(customerModel, { _id: smallId, fullName: "Small", mobileNumber: "01999878863", customSerialId: "CUS-2", customerType: typeId });
  });

  it("groups listed sales per customer, ranks by sales total and skips walking sales", async () => {
    const early = new Date();
    early.setHours(0, 0, 1, 0);
    const late = new Date();
    // Big: 2 invoices, qty 3 + 2, cost 500, total 1500, discount 10% of 1000 + 50
    await listedSale(bigId, { date: early, total: 1000, discountPercent: 10, payable: 900, paid: 500, presentDue: 400, searchItem: [{ productId, quantity: 3, salesRate: 1000 / 3 }] });
    await listedSale(bigId, { date: late, total: 500, lessTaka: 50, payable: 450, paid: 450, presentDue: 0, searchItem: [{ productId, quantity: 2, salesRate: 250 }, { productId, quantity: 9, salesRate: 250, salesStatus: "return" }] });
    await listedSale(smallId, { date: early, total: 300, payable: 300, paid: 300, presentDue: 0, searchItem: [{ productId, quantity: 1, salesRate: 300 }] });
    await insert(salesModel, { date: late, total: 9999, customerType: { type: "walking", walking: { customerName: "Walk" } }, searchItem: [] });

    const { rows, totals } = await runReport();
    expect(rows.map((r) => r.customerName)).toEqual(["Big", "Small"]);
    expect(rows[0]).toMatchObject({
      customerCode: "CUS-1",
      customerType: "Retailsale",
      invoices: 2,
      itemsQty: 5,
      salesTotal: 1500,
      discount: 150,
      payable: 1350,
      paid: 950,
      due: 400,
      profit: 850, // 1500 − 150 − 500
    });
    expect(new Date(rows[0].lastSaleDate).getTime()).toBe(late.getTime());
    expect(totals).toMatchObject({ count: 2, totalInvoices: 3, totalSales: 1800, totalProfit: 1050 });
  });

  it("keeps only the top N customers", async () => {
    await listedSale(bigId, { date: new Date(), searchItem: [{ productId, quantity: 1, salesRate: 1000 }] });
    await listedSale(smallId, { date: new Date(), searchItem: [{ productId, quantity: 1, salesRate: 10 }] });

    const { rows, totals } = await runReport({ top: 1 });
    expect(rows.map((r) => r.customerName)).toEqual(["Big"]);
    expect(totals).toMatchObject({ count: 1, totalSales: 1000 });
  });
});

describe("supplier ledger report", () => {
  const tenantId = new mongoose.Types.ObjectId();
  const supplierObjId = new mongoose.Types.ObjectId();
  const { SupplierModel, SupplierDuePayment } = require("../../src/models/supplier.model");
  const Purchase = require("../../src/models/purchase.model");
  const PurchaseReturn = require("../../src/models/purchaseReturn.model");
  const { getSupplierLedgerReport } = require("../../src/controller/report.controller");

  beforeAll(connectTestDb);
  afterEach(clearTestDb);
  afterAll(disconnectTestDb);

  const insert = (model, doc) =>
    runForTenant(tenantId, () =>
      model.collection.insertOne({ tenantId, createdAt: new Date(), updatedAt: new Date(), ...doc }),
    );

  const runReport = (body = {}) =>
    runForTenant(tenantId, async () => {
      let out;
      let error;
      const req = { body: { supplierId: String(supplierObjId), ...body }, query: {} };
      const res = { status: () => res, json: (b) => (out = b) };
      await getSupplierLedgerReport(req, res, (err) => (error = err));
      if (error) throw error;
      return out.data;
    });

  beforeEach(async () => {
    await insert(SupplierModel, { _id: supplierObjId, supplierId: "01711111111", supplierName: "Acme", initialDue: 5000, deletedAt: null });
    await insert(Purchase, { serial: "PUR-SI-00002", invoiceNumber: "P-2", date: new Date("2026-04-10"), supplierId: supplierObjId, payable: 50000, paid: 20000 });
    await insert(PurchaseReturn, { serial: "PUR-RTN-SI-00003", returnDate: new Date("2026-04-11"), supplier: supplierObjId, totalReturnAmount: 5000 });
    await insert(SupplierDuePayment, { supplierPaymentSerialId: "SP-SI-00004", date: new Date("2026-04-12"), supplierId: "01711111111", paidAmount: 10000, isActive: true, deletedAt: null });
    // a deleted payment never counts
    await insert(SupplierDuePayment, { date: new Date("2026-04-12"), supplierId: "01711111111", paidAmount: 999, isActive: false, deletedAt: new Date() });
  });

  it("lists opening, purchase, return and payment and nets them to the balance", async () => {
    const { rows, totals } = await runReport();
    expect(rows.map((r) => [r.category, r.received, r.payment])).toEqual([
      ["Add Supplier", 5000, 0],
      ["Add Purchase", 50000, 20000],
      ["Purchase Return", 0, 5000],
      ["Add Supplier Payment", 0, 10000],
    ]);
    expect(totals).toMatchObject({ totalReceived: 55000, totalPayment: 35000, balance: 20000 });
  });

  it("folds entries before the range into the opening balance", async () => {
    const { rows, totals } = await runReport({ startDate: "2026-04-11", endDate: "2026-04-30" });
    // 5000 opening + (50000 − 20000) purchase before the range
    expect(rows[0]).toMatchObject({ category: "Add Supplier", description: "Opening Balance (brought forward)", received: 35000 });
    expect(rows).toHaveLength(3);
    expect(totals.balance).toBe(20000);
  });
});

describe("supplier balance summary report", () => {
  const tenantId = new mongoose.Types.ObjectId();
  const aId = new mongoose.Types.ObjectId();
  const bId = new mongoose.Types.ObjectId();
  const { SupplierModel } = require("../../src/models/supplier.model");
  const Purchase = require("../../src/models/purchase.model");
  const { getSupplierBalanceSummaryReport } = require("../../src/controller/report.controller");

  beforeAll(connectTestDb);
  afterEach(clearTestDb);
  afterAll(disconnectTestDb);

  const insert = (model, doc) =>
    runForTenant(tenantId, () =>
      model.collection.insertOne({ tenantId, createdAt: new Date(), updatedAt: new Date(), ...doc }),
    );

  const runReport = (body = {}) =>
    runForTenant(tenantId, async () => {
      let out;
      let error;
      const res = { status: () => res, json: (b) => (out = b) };
      await getSupplierBalanceSummaryReport({ body, query: {} }, res, (err) => (error = err));
      if (error) throw error;
      return out.data;
    });

  const purchase = (supplierId, date, payable, paid) =>
    insert(Purchase, { supplierId, date: new Date(date), payable, paid, dueamount: payable - paid, invoiceNumber: String(Math.random()) });

  beforeEach(async () => {
    await insert(SupplierModel, { _id: aId, supplierSerialId: "SUPL-1", supplierName: "Color Mens", mobile: "01999878862", contactPersonName: "Tarek", initialDue: 30000, openingDues: 92000, deletedAt: null });
    await insert(SupplierModel, { _id: bId, supplierSerialId: "SUPL-2", supplierName: "Black Mens", mobile: "01999878863", contactPersonName: "Karim", initialDue: 20000, openingDues: 20000, deletedAt: null });
    await purchase(aId, "2026-04-01", 50000, 0);
    await purchase(aId, "2026-04-10", 20000, 5000);
  });

  it("sums purchases per supplier and takes the balance from the supplier's current due", async () => {
    const { rows, totals } = await runReport();
    const a = rows.find((r) => r.supplierName === "Color Mens");
    expect(a).toMatchObject({ supplierCode: "SUPL-1", contactPerson: "Tarek", openingBalance: 30000, totalPurchase: 70000, totalPaid: 5000, balance: 92000 });
    // a supplier without purchases still shows with its opening balance
    expect(rows.find((r) => r.supplierName === "Black Mens")).toMatchObject({ totalPurchase: 0, balance: 20000 });
    expect(totals).toMatchObject({ count: 2, totalOpening: 50000, totalPurchase: 70000, totalPaid: 5000, totalBalance: 112000 });
  });

  it("moves the due of purchases before the range into the opening balance", async () => {
    const { rows } = await runReport({ startDate: "2026-04-05", endDate: "2026-04-30", supplierId: String(aId) });
    expect(rows).toHaveLength(1);
    // 30000 + 50000 due from 1 Apr; only the 10 Apr purchase is in range
    expect(rows[0]).toMatchObject({ openingBalance: 80000, totalPurchase: 20000, totalPaid: 5000, balance: 92000 });
  });
});

describe("supplier dues report", () => {
  const tenantId = new mongoose.Types.ObjectId();
  const aId = new mongoose.Types.ObjectId();
  const { SupplierModel } = require("../../src/models/supplier.model");
  const Purchase = require("../../src/models/purchase.model");
  const { getSupplierDuesReport } = require("../../src/controller/report.controller");

  beforeAll(connectTestDb);
  afterEach(clearTestDb);
  afterAll(disconnectTestDb);

  const insert = (model, doc) =>
    runForTenant(tenantId, () =>
      model.collection.insertOne({ tenantId, createdAt: new Date(), updatedAt: new Date(), ...doc }),
    );

  it("lists suppliers with a due, their purchase count and last purchase date", async () => {
    await insert(SupplierModel, { _id: aId, supplierSerialId: "SUPL-1", supplierName: "Color Mens", openingDues: 5000, deletedAt: null });
    await insert(SupplierModel, { supplierName: "Settled", openingDues: 0, deletedAt: null });
    await insert(Purchase, { supplierId: aId, date: new Date("2026-04-01"), invoiceNumber: "A" });
    await insert(Purchase, { supplierId: aId, date: new Date("2026-04-10"), invoiceNumber: "B" });

    const data = await runForTenant(tenantId, async () => {
      let out;
      const res = { status: () => res, json: (b) => (out = b) };
      await getSupplierDuesReport({ body: {}, query: {} }, res, (err) => { throw err; });
      return out.data;
    });

    expect(data.rows).toHaveLength(1);
    expect(data.rows[0]).toMatchObject({ supplierName: "Color Mens", purchaseCount: 2, totalDue: 5000 });
    expect(new Date(data.rows[0].lastPurchaseDate).toISOString()).toBe("2026-04-10T00:00:00.000Z");
    expect(data.totals).toMatchObject({ count: 1, totalPurchaseCount: 2, totalDue: 5000 });
  });
});

describe("transaction report", () => {
  const tenantId = new mongoose.Types.ObjectId();
  const CrateTransaction = require("../../src/models/crateTransaction.model");
  const Account = require("../../src/models/account.model");
  const TransactionCategory = require("../../src/models/transitionCategory.model");
  const {
    getTransactionReport,
    getTransactionSummaryReport,
    getAllTransactionSummaryReport,
    getAccountsLedgerReport,
    getAccountDayTransactionReport,
    getAccountTransactionSummaryReport,
    getAccountBalanceReport,
    getFundHandoverReport,
  } = require("../../src/controller/report.controller");
  const { MANUAL_ENTRY_ONLY } = require("../../src/controller/createTransition.controller");

  beforeAll(connectTestDb);
  afterEach(clearTestDb);
  afterAll(disconnectTestDb);

  const insert = (model, doc) =>
    runForTenant(tenantId, () =>
      model.collection.insertOne({ tenantId, createdAt: new Date(), updatedAt: new Date(), ...doc }),
    );

  const runReport = (body = {}, handler = getTransactionReport) =>
    runForTenant(tenantId, async () => {
      let out;
      const res = { status: () => res, json: (b) => (out = b) };
      await handler({ body, query: {} }, res, (err) => { throw err; });
      return out.data;
    });

  it("lists only hand-typed entries, receive vs payment by type, with balance", async () => {
    const cash = new mongoose.Types.ObjectId();
    const rent = new mongoose.Types.ObjectId();
    const credit = new mongoose.Types.ObjectId();
    await insert(Account, { _id: cash, name: "Cash" });
    await insert(TransactionCategory, { _id: rent, name: "Shop Rent", allowedType: "cash payment" });
    await insert(TransactionCategory, { _id: credit, name: "Owner Credit", allowedType: "cash recived" });
    await insert(CrateTransaction, {
      date: new Date("2026-08-02"), transactionSerialId: "TRXID-1", account: cash, transactionCategory: rent,
      transactionDescription: "Sujon", voucherNumber: "2548", transactionType: "cash payment", amount: 5000,
    });
    await insert(CrateTransaction, {
      date: new Date("2026-08-04"), transactionSerialId: "TRXID-2", account: cash, transactionCategory: credit,
      transactionDescription: "Raja", voucherNumber: "659884", transactionType: "cash recived", amount: 3000,
    });
    // Auto-generated by a sale — belongs to the sales reports, not this one.
    await insert(CrateTransaction, {
      date: new Date("2026-08-03"), account: cash, transactionType: "cash recived", amount: 900,
      saleReference: new mongoose.Types.ObjectId(),
    });

    const data = await runReport();

    expect(data.rows).toHaveLength(2);
    expect(data.rows[0]).toMatchObject({
      transactionId: "TRXID-1", category: "Shop Rent", description: "Sujon",
      referenceId: "2548", account: "Cash", receive: 0, payment: 5000,
    });
    expect(data.rows[1]).toMatchObject({ transactionId: "TRXID-2", receive: 3000, payment: 0 });
    expect(data.totals).toMatchObject({ count: 2, receive: 3000, payment: 5000, balance: -2000 });

    const received = await runReport({ transactionType: "cash recived" });
    expect(received.rows.map((r) => r.transactionId)).toEqual(["TRXID-2"]);
    expect(received.totals).toMatchObject({ receive: 3000, payment: 0, balance: 3000 });
  });

  it("summary totals each category's entries — count, receive and payment", async () => {
    const cash = new mongoose.Types.ObjectId();
    const wifi = new mongoose.Types.ObjectId();
    const credit = new mongoose.Types.ObjectId();
    await insert(Account, { _id: cash, name: "Cash" });
    await insert(TransactionCategory, { _id: wifi, name: "Wifi Bill", allowedType: "cash payment" });
    await insert(TransactionCategory, { _id: credit, name: "Owner Credit", allowedType: "cash recived" });
    for (const month of ["01", "02", "03"]) {
      await insert(CrateTransaction, {
        date: new Date(`2026-${month}-05`), account: cash, transactionCategory: wifi,
        transactionType: "cash payment", amount: 1000,
      });
    }
    await insert(CrateTransaction, {
      date: new Date("2026-02-10"), account: cash, transactionCategory: credit,
      transactionType: "cash recived", amount: 4000,
    });
    await insert(CrateTransaction, {
      date: new Date("2026-02-11"), account: cash, transactionCategory: wifi,
      transactionType: "cash payment", amount: 700, purchaseReference: new mongoose.Types.ObjectId(),
    });

    const data = await runReport({}, getTransactionSummaryReport);

    expect(data.rows).toHaveLength(2);
    expect(data.rows[0]).toMatchObject({ category: "Owner Credit", count: 1, receive: 4000, payment: 0 });
    expect(data.rows[1]).toMatchObject({ category: "Wifi Bill", count: 3, receive: 0, payment: 3000 });
    expect(data.totals).toMatchObject({ count: 4, categories: 2, receive: 4000, payment: 3000, balance: 1000 });
  });

  it("all-transaction summary puts module rows under one line each, ahead of manual categories", async () => {
    const cash = new mongoose.Types.ObjectId();
    const wifi = new mongoose.Types.ObjectId();
    const salesCategory = new mongoose.Types.ObjectId();
    await insert(Account, { _id: cash, name: "Cash" });
    await insert(TransactionCategory, { _id: wifi, name: "Wifi Bill", allowedType: "cash payment" });
    await insert(TransactionCategory, { _id: salesCategory, name: "Sales Payment", allowedType: "cash recived" });
    const row = (extra) => insert(CrateTransaction, { date: new Date("2026-08-05"), account: cash, ...extra });

    await row({ transactionCategory: salesCategory, transactionType: "cash recived", amount: 150000, saleReference: new mongoose.Types.ObjectId() });
    await row({ transactionCategory: salesCategory, transactionType: "cash recived", amount: 50000, saleReference: new mongoose.Types.ObjectId() });
    await row({ transactionType: "cash payment", amount: 20000, supplierPaymentReference: new mongoose.Types.ObjectId() });
    await row({ transactionType: "cash payment", amount: 10000, purchaseReference: new mongoose.Types.ObjectId() });
    await row({ transactionCategory: wifi, transactionType: "cash payment", amount: 1000 });

    const data = await runReport({}, getAllTransactionSummaryReport);

    expect(data.rows.map((r) => [r.category, r.count, r.receive, r.payment])).toEqual([
      ["Product Sales", 2, 200000, 0],
      ["Supplier Purchase Payment", 1, 0, 10000],
      ["Supplier Dues Payment", 1, 0, 20000],
      ["Wifi Bill", 1, 0, 1000],
    ]);
    expect(data.totals).toMatchObject({ count: 5, receive: 200000, payment: 31000, balance: 169000 });
  });

  // A module added to MANUAL_ENTRY_ONLY but not to the summary's source list
  // would have its rows land under its category name instead of its own line.
  it("all-transaction summary knows every module reference", async () => {
    const cash = new mongoose.Types.ObjectId();
    for (const field of Object.keys(MANUAL_ENTRY_ONLY)) {
      await insert(CrateTransaction, {
        date: new Date(), account: cash, transactionType: "cash payment", amount: 1,
        [field]: new mongoose.Types.ObjectId(),
      });
    }

    const data = await runReport({}, getAllTransactionSummaryReport);

    expect(data.rows).toHaveLength(Object.keys(MANUAL_ENTRY_ONLY).length);
    expect(data.rows.every((r) => r.isAuto)).toBe(true);
  });

  it("accounts ledger lists every row, module rows under their source document's number", async () => {
    const cash = new mongoose.Types.ObjectId();
    const rent = new mongoose.Types.ObjectId();
    const paymentId = new mongoose.Types.ObjectId();
    const { SupplierDuePayment } = require("../../src/models/supplier.model");
    await insert(Account, { _id: cash, name: "Cash" });
    await insert(TransactionCategory, { _id: rent, name: "Shop Rent", allowedType: "cash payment" });
    await insert(SupplierDuePayment, { _id: paymentId, supplierPaymentSerialId: "SUPLP-SI-09" });
    await insert(CrateTransaction, {
      date: new Date("2026-08-01"), transactionSerialId: "TRXID-1", account: cash, transactionCategory: rent,
      transactionDescription: "Sujon", voucherNumber: "58689", transactionType: "cash payment", amount: 20000,
    });
    await insert(CrateTransaction, {
      date: new Date("2026-08-02"), transactionSerialId: "TRXID-2", account: cash,
      transactionDescription: "Supplier payment", transactionType: "cash payment", amount: 50000,
      supplierPaymentReference: paymentId,
    });

    const data = await runReport({}, getAccountsLedgerReport);

    expect(data.rows.map((r) => [r.transactionId, r.category, r.referenceId, r.payment])).toEqual([
      ["TRXID-1", "Shop Rent", "58689", 20000],
      ["SUPLP-SI-09", "Supplier Dues Payment", "", 50000],
    ]);
    expect(data.totals).toMatchObject({ count: 2, receive: 0, payment: 70000, balance: -70000 });
  });

  it("account day transaction totals each day per account", async () => {
    const cash = new mongoose.Types.ObjectId();
    const bkash = new mongoose.Types.ObjectId();
    await insert(Account, { _id: cash, name: "Cash" });
    await insert(Account, { _id: bkash, name: "Bikash" });
    const row = (date, account, transactionType, amount, extra = {}) =>
      insert(CrateTransaction, { date: new Date(date), account, transactionType, amount, ...extra });

    await row("2026-08-01T10:00:00", cash, "cash recived", 80000);
    await row("2026-08-01T15:00:00", cash, "cash payment", 50000, { purchaseReference: new mongoose.Types.ObjectId() });
    await row("2026-08-01T16:00:00", bkash, "cash recived", 3000);
    await row("2026-08-02T11:00:00", cash, "cash payment", 1000);

    const data = await runReport({}, getAccountDayTransactionReport);

    expect(data.rows.map((r) => [r.date, r.account, r.receive, r.payment, r.balance])).toEqual([
      ["2026-08-01", "Bikash", 3000, 0, 3000],
      ["2026-08-01", "Cash", 80000, 50000, 30000],
      ["2026-08-02", "Cash", 0, 1000, -1000],
    ]);
    expect(data.totals).toMatchObject({ receive: 83000, payment: 51000, balance: 32000 });
  });

  it("account transaction summary totals each account, listing idle ones at zero", async () => {
    const cash = new mongoose.Types.ObjectId();
    const bkash = new mongoose.Types.ObjectId();
    const rocket = new mongoose.Types.ObjectId();
    await insert(Account, { _id: cash, name: "Cash", createdAt: new Date("2026-01-01") });
    await insert(Account, { _id: bkash, name: "Bikash", createdAt: new Date("2026-01-02") });
    await insert(Account, { _id: rocket, name: "Rocket", createdAt: new Date("2026-01-03") });
    const row = (account, transactionType, amount, extra = {}) =>
      insert(CrateTransaction, { date: new Date("2026-08-01"), account, transactionType, amount, ...extra });

    await row(cash, "cash recived", 80000, { saleReference: new mongoose.Types.ObjectId() });
    await row(cash, "cash payment", 50000);
    await row(bkash, "cash recived", 50000);
    await row(bkash, "cash payment", 20000, { supplierPaymentReference: new mongoose.Types.ObjectId() });

    const data = await runReport({}, getAccountTransactionSummaryReport);

    expect(data.rows.map((r) => [r.account, r.receive, r.payment, r.balance])).toEqual([
      ["Cash", 80000, 50000, 30000],
      ["Bikash", 50000, 20000, 30000],
      ["Rocket", 0, 0, 0],
    ]);
    expect(data.totals).toMatchObject({ receive: 130000, payment: 70000, balance: 60000 });
  });

  it("account balance sums each account's transactions up to the chosen day", async () => {
    const cash = new mongoose.Types.ObjectId();
    const bkash = new mongoose.Types.ObjectId();
    await insert(Account, { _id: cash, name: "Cash", createdAt: new Date("2026-01-01") });
    await insert(Account, { _id: bkash, name: "Bikash", createdAt: new Date("2026-01-02") });
    const row = (date, account, transactionType, amount, extra = {}) =>
      insert(CrateTransaction, { date: new Date(date), account, transactionType, amount, ...extra });

    await row("2026-08-01T10:00:00", cash, "cash recived", 50000, { saleReference: new mongoose.Types.ObjectId() });
    await row("2026-08-20T10:00:00", cash, "cash payment", 30000);
    await row("2026-08-31T22:00:00", bkash, "cash recived", 30000);
    await row("2026-09-02T10:00:00", bkash, "cash recived", 9999);

    const data = await runReport({ asOfDate: "2026-08-31" }, getAccountBalanceReport);

    expect(data.rows.map((r) => [r.account, r.balance])).toEqual([
      ["Cash", 20000],
      ["Bikash", 30000],
    ]);
    expect(data.totals).toMatchObject({ balance: 50000 });
  });

  it("fund handover report lists each handover with giver/receiver and payment mode", async () => {
    const FundHandoverDescription = require("../../src/models/fundHandoverDescription.model");
    const cash = new mongoose.Types.ObjectId();
    await insert(Account, { _id: cash, name: "Cash" });
    await insert(FundHandoverDescription, {
      date: new Date("2026-08-02"), handoverSerialId: "MH-SI-02", transactionDescription: "zksidjeid",
      name: "Sujon/Akram", voucherNumber: "585", fundPaymentMode: cash, amount: 20000,
    });
    await insert(FundHandoverDescription, {
      date: new Date("2026-08-01"), handoverSerialId: "MH-SI-01", transactionDescription: "ckdjweidjed",
      name: "Sujon/Akram", voucherNumber: "546", fundPaymentMode: cash, amount: 50000,
    });

    const data = await runReport({}, getFundHandoverReport);

    expect(data.rows.map((r) => [r.handoverId, r.description, r.voucherNumber, r.name, r.paymentMode, r.amount])).toEqual([
      ["MH-SI-01", "ckdjweidjed", "546", "Sujon/Akram", "Cash", 50000],
      ["MH-SI-02", "zksidjeid", "585", "Sujon/Akram", "Cash", 20000],
    ]);
    expect(data.totals).toMatchObject({ count: 2, amount: 70000 });
  });
});
