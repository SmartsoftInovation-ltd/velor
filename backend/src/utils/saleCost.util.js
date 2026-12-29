const mongoose = require("mongoose");
const productModel = require("../models/product.model");
const variantModel = require("../models/variant.model");
const Discount = require("../models/discount.model");
const { applicableDiscountPipeline } = require("../service/catalogDiscount.service");

const lineKey = (it) =>
  it?.variantId ? `v:${it.variantId}` : it?.productId ? `p:${it.productId}` : null;

/**
 * Freezes what each sale line's goods cost onto the line, so the profit of an
 * old invoice does not move when a later purchase changes the catalogue price.
 *
 * The cost is read from the catalogue here, never taken from the request. A
 * line that was already on the sale (`previousItems`) keeps the cost it was
 * first stamped with.
 */
const stampPurchasePrices = async (items, session, previousItems = []) => {
  if (!Array.isArray(items) || !items.length) return items;

  const stamped = new Map();
  for (const it of previousItems) {
    const key = lineKey(it);
    if (key && it.purchasePrice != null) stamped.set(key, it.purchasePrice);
  }

  const missing = items.filter((it) => !stamped.has(lineKey(it)));
  const idsOf = (field) => [...new Set(missing.map((it) => it?.[field]).filter(Boolean).map(String))];
  const priceMap = async (model, ids) => {
    if (!ids.length) return new Map();
    const docs = await model.find({ _id: { $in: ids } }).select("purchasePrice").session(session ?? null).lean();
    return new Map(docs.map((d) => [String(d._id), d.purchasePrice]));
  };
  const [variantPrices, productPrices] = await Promise.all([
    priceMap(variantModel, idsOf("variantId")),
    priceMap(productModel, idsOf("productId")),
  ]);

  // Same order the profit formula reads the catalogue in: the variant's
  // purchasePrice, falling back to the product's.
  return items.map((it) => ({
    ...it,
    purchasePrice:
      stamped.get(lineKey(it)) ??
      variantPrices.get(String(it?.variantId)) ??
      productPrices.get(String(it?.productId)) ??
      0,
  }));
};

// The sale line's discountType for a catalogue Discount's type
const LINE_TYPE = { tk: "amount", percentance: "percent" };
const catalogueValue = (d) =>
  d.discountType === "tk" ? Number(d.discountValueByAmount || 0) : Number(d.discountValueByPercentance || 0);

/**
 * Marks whose each line's discount is: "catalogue" when it is exactly the
 * product's or variant's own discount (same type and value), "seller" for any
 * other discount, null when the line has none. The seller's limit and the
 * one-discount rule read it, so it is decided here from the catalogue and any
 * `discountSource` in the request is ignored — a client could otherwise pass a
 * seller's 30% off as the catalogue's.
 *
 * The catalogue discount is read the way the sale form picks it up: only while
 * it is active and in date, the variant's own for a variant line, otherwise
 * the product's. A line already on the sale (`previousItems`) with the same
 * discount keeps its first stamp, so a sale stays editable after the
 * catalogue's discount changes. Lines saved before the stamp existed are
 * decided from the catalogue as it is now.
 */
const stampDiscountSource = async (items, session, previousItems = []) => {
  if (!Array.isArray(items) || !items.length) return items;

  const sameDiscount = (a, b) =>
    Number(a?.discount || 0) === Number(b?.discount || 0) &&
    (a?.discountType || "amount") === (b?.discountType || "amount");

  const stamped = new Map();
  for (const it of previousItems) {
    const key = lineKey(it);
    if (key && it.discountSource) stamped.set(key, it);
  }
  const keptStamp = (it) => {
    const prev = stamped.get(lineKey(it));
    return prev && sameDiscount(prev, it) ? prev.discountSource : null;
  };

  const missing = items.filter((it) => Number(it?.discount || 0) > 0 && !keptStamp(it));
  const idsOf = (field) => [...new Set(missing.map((it) => it?.[field]).filter(Boolean).map(String))];
  const discountRefs = async (model, ids) => {
    if (!ids.length) return new Map();
    const docs = await model.find({ _id: { $in: ids } }).select("discount").session(session ?? null).lean();
    return new Map(docs.filter((d) => d.discount).map((d) => [String(d._id), String(d.discount)]));
  };
  const [variantRefs, productRefs] = await Promise.all([
    discountRefs(variantModel, idsOf("variantId")),
    discountRefs(productModel, idsOf("productId")),
  ]);

  const discountIds = [...new Set([...variantRefs.values(), ...productRefs.values()])];
  const discounts = new Map();
  if (discountIds.length) {
    const docs = await Discount.aggregate([
      { $match: { _id: { $in: discountIds.map((id) => new mongoose.Types.ObjectId(id)) } } },
      ...(await applicableDiscountPipeline()),
    ]).session(session ?? null);
    for (const d of docs) discounts.set(String(d._id), d);
  }

  return items.map((it) => {
    const { discountSource: _fromRequest, ...line } = it;
    if (!(Number(line.discount || 0) > 0)) return { ...line, discountSource: null };

    const kept = keptStamp(line);
    if (kept) return { ...line, discountSource: kept };

    const ref = line.variantId
      ? variantRefs.get(String(line.variantId)) ?? productRefs.get(String(line.productId))
      : productRefs.get(String(line.productId));
    const catalogue = ref && discounts.get(ref);
    const isCatalogue =
      !!catalogue &&
      LINE_TYPE[catalogue.discountType] === (line.discountType || "amount") &&
      catalogueValue(catalogue) === Number(line.discount);
    return { ...line, discountSource: isCatalogue ? "catalogue" : "seller" };
  });
};

module.exports = { stampPurchasePrices, stampDiscountSource };
