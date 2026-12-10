const { useIntegrationApp } = require("../setup/integration");
const { api } = require("../helpers/api");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { tenantFactory, forTenant } = require("../factories");
const productModel = require("../../src/models/product.model");
const variantModel = require("../../src/models/variant.model");
const { runForTenant } = require("../../src/tenancy/context");

/**
 * The purchase, sale, order and purchase-return forms search with ?sellable=1:
 * an item with no barcode and no price at all, or with no stock, is left out. The stock pages
 * search without it and still see everything.
 */
describe("product search for the buying and selling forms", () => {
  const ctx = useIntegrationApp({ clearAfterEach: false });
  let as;

  beforeAll(async () => {
    const tenant = await tenantFactory.create({ slug: "sellshop" });
    const f = forTenant(tenant);
    const owner = await createUserIn(tenant, { owner: true });
    as = () => api(ctx.server, { token: tokenFor(owner), tenant: "sellshop" });

    const parent = await f.product.create({ name: "Kurta Parent", variantType: "multipleVariant" });
    const bareProduct = await f.product.create({ name: "Kurta Bare", variantType: "singleVariant" });
    const bareVariant = await f.variant.create({ product: parent._id, variantName: "Kurta Bare Variant", size: "M", color: "Red" });
    const coded = await f.product.create({ name: "Kurta Coded", variantType: "singleVariant", barCode: "7771" });
    const priced = await f.product.create({ name: "Kurta Priced", variantType: "singleVariant" });
    const empty = await f.product.create({ name: "Kurta Sold Out", variantType: "singleVariant", barCode: "7772" });
    const pricedVariant = await f.variant.create({ product: parent._id, variantName: "Kurta Priced Variant", retailPrice: 90, size: "L", color: "Blue" });
    const emptyVariant = await f.variant.create({ product: parent._id, variantName: "Kurta Sold Out Variant", barCode: "7773", size: "S", color: "Red" });
    await runForTenant(tenant._id, async () => {
      await productModel.updateMany({ _id: { $in: [coded._id, bareProduct._id] } }, { $set: { stock: 5 } });
      await productModel.updateOne({ _id: priced._id }, { $set: { stock: 5, wholesalePrice: 50 } });
      await productModel.updateOne({ _id: empty._id }, { $set: { stock: 0, retailPrice: 90 } });
      await variantModel.updateMany({ _id: { $in: [pricedVariant._id, bareVariant._id] } }, { $set: { stockVariant: 3 } });
      await variantModel.updateOne({ _id: emptyVariant._id }, { $set: { stockVariant: 0, retailPrice: 90 } });
    });
    // Factories may fill in a barcode or a price: strip them from the bare items
    await runForTenant(tenant._id, async () => {
      const unset = { $unset: { barCode: 1 }, $set: { purchasePrice: 0, retailPrice: 0, wholesalePrice: 0 } };
      await productModel.updateOne({ _id: bareProduct._id }, unset);
      await variantModel.updateOne({ _id: bareVariant._id }, unset);
    });
  });

  const names = (res) => res.body.data.map((row) => row.variantName || row.name);

  it("leaves out an item with neither a barcode nor any price", async () => {
    const res = await as().get("/sales/get-sales-products").query({ q: "kurta", sellable: 1 }).expect(200);
    expect(names(res)).toEqual(expect.arrayContaining(["Kurta Coded", "Kurta Priced", "Kurta Priced Variant"]));
    expect(names(res)).not.toContain("Kurta Bare");
    expect(names(res)).not.toContain("Kurta Bare Variant");
  });

  it("leaves out an item with no stock, even with a barcode and a price", async () => {
    const res = await as().get("/sales/get-sales-products").query({ q: "kurta", sellable: 1 }).expect(200);
    expect(names(res)).not.toContain("Kurta Sold Out");
    expect(names(res)).not.toContain("Kurta Sold Out Variant");
    // A scan of its barcode finds nothing either
    const scan = await as().get("/sales/get-sales-products").query({ q: "7772", sellable: 1 }).expect(200);
    expect(scan.body.data).toEqual([]);
  });

  it("still lists every item without the flag (stock pages)", async () => {
    const res = await as().get("/sales/get-sales-products").query({ q: "kurta" }).expect(200);
    expect(names(res)).toEqual(expect.arrayContaining(["Kurta Bare", "Kurta Bare Variant", "Kurta Sold Out", "Kurta Sold Out Variant"]));
  });
});
