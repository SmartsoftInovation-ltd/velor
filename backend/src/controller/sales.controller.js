const { customError } = require("../lib/CustomError");
const { apiResponse } = require("../utils/apiResponse");
const { asynchandeler } = require("../lib/asyncHandeler");
const mongoose = require("mongoose");
const salesModel = require("../models/sales.model");
const { statusCodes } = require("../constant/constant");
const productModel = require("../models/product.model");
const variantModel = require("../models/variant.model");
const { sendSMS } = require("../helpers/sms");
const { sendEmail } = require("../helpers/nodemailer");
const {
  customerModel,
  customerAdvancePaymentModel,
} = require("../models/customer.model");
const Account = require("../models/account.model");
const CrateTransaction = require("../models/crateTransaction.model");
const SalesReturn = require("../models/salesReturn.model");
const { deleteRefundTransactions } = require("../utils/refundLedger.util");
const { SYSTEM_CATEGORIES, getSystemCategory } = require("../utils/systemCategory.util");
const StoreInformation = require("../models/storeInformation.model");
const { smsQueue } = require("../queues/sms.queue");
const { emailQueue } = require("../queues/email.queue");
const { buildInvoiceHtml } = require("../helpers/invoiceTemplate");
const SmsLog = require("../models/smsLog.model");
const { clientCommandMessageReg } = require("bullmq");
const { applicableDiscountPipeline } = require("../service/catalogDiscount.service");
const { getInvoicePrefix } = require("../integrations/config");
const { nameContainsFilter, idsMatchingAny } = require("../utils/searchWords.util");
const {
  bumpNsVersion,
  buildCacheKey,
  getCache,
  setCache,
} = require("@/utils/cache.util");

const { stampPurchasePrices, stampDiscountSource } = require("@/utils/saleCost.util");

const NS = "sales";

// A sale line's own discount in taka: a percentage of the line, or taka off
// each unit (the profit formula reads it the same way, saleProfit.util.js).
const lineDiscountTaka = (it) => {
  const gross = Number(it?.salesRate || 0) * Number(it?.quantity || 0);
  const discount = Number(it?.discount || 0);
  return it?.discountType === "percent" ? (gross * discount) / 100 : discount * Number(it?.quantity || 0);
};

// A line whose discount is the product's or variant's own. Read from the
// server-side stamp (stampDiscountSource), never from the request.
const isCatalogueLine = (it) => it?.discountSource === "catalogue" && Number(it?.discount || 0) > 0;
const isSellerLine = (it) => Number(it?.discount || 0) > 0 && it?.discountSource !== "catalogue";

// Server-side discount-limit enforcement. The frontend disables discount fields
// and warns the seller, but a client can be bypassed, so the same rule is
// re-checked here from the trusted req.user.discountLimit.
//
// Rule: the seller's discountLimit caps what the SELLER gives, as one
// percentage of the gross line value (salesRate × quantity of the sale lines,
// catalogue-discounted lines included):
//   (seller's line discounts + invoice discountPercent + lessTaka) / gross.
// A product's own (catalogue) discount is set by the store, not the seller,
// so it is left out: otherwise a heavily-discounted product would make the
// sale unsaveable even though the seller added nothing. The items must be
// stamped (stampDiscountSource) before this runs. discountLimit === 0 means
// "no limit" (consistent with the customer dueLimit convention). The cap
// applies to every user, including superadmins.
//
// A listed customer's regularDiscountPercent is set by the store, not the
// seller, so it never counts against the seller's limit: the sale may carry up
// to whichever is higher. A 10%-limit seller can bill a 20% customer at 20%,
// but not above it. The customer's figure is read from the database by the
// caller (customerRegularDiscount), never from the request.
const enforceDiscountLimit = (user, body, customerRegular = 0) => {
  const sellerLimit = Number(user?.discountLimit || 0);
  if (sellerLimit <= 0) return;
  const limit = Math.max(sellerLimit, Number(customerRegular || 0));

  // Only sale lines contribute to a discount cap; returns/exchanges don't.
  const items = (Array.isArray(body?.searchItem) ? body.searchItem : []).filter(
    (it) => !it?.salesStatus || it.salesStatus === "sale",
  );

  let gross = 0;
  let net = 0;
  let sellerItemTaka = 0;
  for (const it of items) {
    const lineGross = Number(it?.salesRate || 0) * Number(it?.quantity || 0);
    const own = lineDiscountTaka(it);
    gross += lineGross;
    net += lineGross - own;
    if (isSellerLine(it)) sellerItemTaka += own;
  }

  if (gross <= 0) return;

  // discountPercent is a share of the lines after their own discounts, as in
  // the profit formula's netSales.
  const invoiceDiscount = (net * Number(body?.discountPercent || 0)) / 100;
  const lessTaka = Number(body?.lessTaka || 0);

  const totalDiscount = sellerItemTaka + invoiceDiscount + lessTaka;
  const effectivePercent = (totalDiscount / gross) * 100;

  // Round to 2 dp to avoid rejecting on floating-point noise at the boundary.
  if (Math.round(effectivePercent * 100) / 100 > limit) {
    throw new customError(
      `Discount limit exceeded. Your limit is ${limit}% but this sale applies ${effectivePercent.toFixed(
        2,
      )}%.`,
      statusCodes.FORBIDDEN,
    );
  }
};

// The listed customer's regular discount %, from the database; 0 for a walking sale
const customerRegularDiscount = async (customerType) => {
  if (customerType?.type !== "listed" || !customerType?.customerId) return 0;
  if (!mongoose.isValidObjectId(customerType.customerId)) return 0;
  const customer = await customerModel.findById(customerType.customerId).select("regularDiscountPercent").lean();
  return Number(customer?.regularDiscountPercent || 0);
};

// Discount levels on a sale (see .claude/rules/profit-calculation.md):
// - a product's or variant's own (catalogue) discount stands alone: with one
//   on any line, neither discountPercent nor lessTaka may be given;
// - otherwise a discount the seller types on a line and the invoice
//   discountPercent exclude each other, and lessTaka goes with either.
// The form locks the fields, but a client can be bypassed, so the rule is
// re-checked here on the merged, stamped (stampDiscountSource) sale.
const enforceSingleDiscount = (sale) => {
  const items = Array.isArray(sale?.searchItem) ? sale.searchItem : [];
  const invoicePercent = Number(sale?.discountPercent || 0) > 0 && "an invoice discount";
  const lessTaka = Number(sale?.lessTaka || 0) > 0 && "less taka";

  let levels = [];
  if (items.some(isCatalogueLine)) {
    levels = ["a product's own discount", invoicePercent, lessTaka].filter(Boolean);
  } else if (items.some(isSellerLine)) {
    levels = ["an item discount", invoicePercent].filter(Boolean);
  }

  if (levels.length > 1) {
    throw new customError(
      `Only one discount is allowed on a sale, but this one has ${levels.join(" and ")}.`,
      statusCodes.BAD_REQUEST,
    );
  }
};

// Sale payments are always money coming in, filed under one fixed system
// category (see utils/systemCategory.util.js).
const getSalesPaymentCategory = (session) =>
  getSystemCategory(SYSTEM_CATEGORIES.SALES_PAYMENT, session);

// `netPaid` is the cash the shop kept: what the customer handed over, less any
// change given back. Both `changes` and `netPaid` are derived server-side on
// every write — the sales forms are not the only caller, and a client value
// could drift from paid and payable. Change is only ever the overpay above
// payable, so it is computed rather than trusted; an edit that lowers payable
// without resending it would otherwise leave a stale figure behind, and that
// figure now scales what posts to the account. `paid` itself is left untouched
// so the audit trail of what the customer handed over survives.
const toPaisa = (n) => Math.round((Number(n) || 0) * 100) / 100;

const normalizeNetPaid = (body, fallback = {}) => {
  if (
    body.paid === undefined &&
    body.changes === undefined &&
    body.payable === undefined
  ) {
    return;
  }
  const paid = Number(body.paid ?? fallback.paid ?? 0) || 0;
  const payable = Number(body.payable ?? fallback.payable ?? 0) || 0;
  // Snap to paisa. Subtracting two decimal amounts in binary floating point
  // leaves noise (1500 - 1061.45 = 438.54999999999995), which would then be
  // stored and posted to an account. Two decimals is the real precision here,
  // so fractions are kept and only the artefact is dropped.
  body.changes = toPaisa(Math.max(0, paid - payable));
  body.netPaid = toPaisa(Math.max(0, paid - body.changes));
};

/**
 * A walking customer has no account to bill later, so the sale has to be
 * settled in full at the counter. The dashboard's receivable figure counts
 * listed customers only for the same reason — a walking due is money nobody
 * can go and collect.
 *
 * Overpaying is fine: the excess comes back as `changes`. Only a shortfall is
 * rejected.
 */
const enforceWalkingPaidInFull = (body, fallback = {}) => {
  const type = body?.customerType?.type ?? fallback?.customerType?.type;
  if (type !== "walking") return;

  const paid = Number(body.paid ?? fallback.paid ?? 0) || 0;
  const payable = Number(body.payable ?? fallback.payable ?? 0) || 0;
  const due = toPaisa(payable - paid);
  if (due <= 0) return;

  throw new customError(
    `A walking customer must pay in full — ${due} still due on a ${toPaisa(payable)} bill.`,
    statusCodes.BAD_REQUEST,
    "WALKING_DUE_NOT_ALLOWED",
  );
};

// Extract {account, amount} pairs the seller entered on the Paid field(s),
// whichever payment mode (single/multiple) is active. Zero/blank entries are
// skipped — they don't move any money.
const extractSalePayments = (paymentMethod) => {
  const payments = [];
  const single = paymentMethod?.singlePayment;
  if (single?.paymentTo && Number(single.amount) > 0) {
    payments.push({ account: single.paymentTo, amount: Number(single.amount) });
  }
  for (const mp of paymentMethod?.multiplePayment || []) {
    if (mp?.paymentTo && Number(mp.amount) > 0) {
      payments.push({ account: mp.paymentTo, amount: Number(mp.amount) });
    }
  }
  return payments;
};

// Add each sale payment to its account's balance and record a matching
// "cash recived" transaction (tagged with saleReference) inside the sale's
// own transaction/session — so it commits or rolls back together with the sale.
// Change handed back reduces what the accounts actually received, so the
// posted amounts are scaled down to netPaid. It comes off the last entries
// first — change is returned from the final tender, not spread pro rata — and
// an entry fully consumed by it posts nothing.
const applyChangeToPayments = (payments, changes) => {
  let remaining = Number(changes) || 0;
  if (remaining <= 0) return payments;

  const adjusted = [...payments];
  for (let i = adjusted.length - 1; i >= 0 && remaining > 0; i--) {
    const take = Math.min(adjusted[i].amount, remaining);
    // Snap to paisa: the subtraction is float, and this amount is $inc'd
    // straight onto an account balance where the error would accumulate.
    adjusted[i] = { ...adjusted[i], amount: toPaisa(adjusted[i].amount - take) };
    remaining = toPaisa(remaining - take);
  }
  return adjusted.filter((p) => p.amount > 0);
};

const applySalePayments = async (session, sale) => {
  const payments = applyChangeToPayments(
    extractSalePayments(sale.paymentMethod),
    sale.changes,
  );
  if (!payments.length) return;

  const category = await getSalesPaymentCategory(session);

  for (const { account, amount } of payments) {
    const updatedAccount = await Account.findByIdAndUpdate(
      account,
      { $inc: { balance: amount } },
      { new: true, session },
    );
    if (!updatedAccount) {
      throw new customError("Payment account not found", statusCodes.NOT_FOUND);
    }

    await CrateTransaction.create(
      [
        {
          date: sale.date || new Date(),
          transactionCategory: category._id,
          account,
          transactionDescription: `Sale payment — invoice ${sale.invoiceNumber || sale._id}`,
          transactionType: "cash recived",
          amount,
          balanceAfter: updatedAccount.balance,
          saleReference: sale._id,
        },
      ],
      { session },
    );
  }

  await bumpNsVersion("account");
};

// Reverse every sale-payment transaction tied to this sale — subtract each
// amount back out of its account and delete the audit records. Used on
// sale delete and re-run before re-applying on sale update.
const reverseSalePayments = async (session, saleId) => {
  const transactions = await CrateTransaction.find({ saleReference: saleId }).session(session);
  if (!transactions.length) return;

  for (const t of transactions) {
    await Account.findByIdAndUpdate(
      t.account,
      { $inc: { balance: -t.amount } },
      { session },
    );
  }

  await CrateTransaction.deleteMany({ saleReference: saleId }).session(session);
  await bumpNsVersion("account");
};

// Resolve the customer's phone + email from a sale, whether walking or listed.
const resolveCustomerContact = async (sale) => {
  const ct = sale.customerType || {};
  if (ct.type === "walking") {
    return {
      name: ct.walking?.customerName || "",
      phone: ct.walking?.mobileNumber || "",
      email: ct.walking?.email || "",
    };
  }
  const customer = await customerModel.findById(ct.customerId).lean();
  return {
    name: customer?.fullName || "",
    phone: customer?.mobileNumber || "",
    email: customer?.emailAddress || customer?.email || "",
  };
};

// Hand a sale's SMS + email off to their queues. The SMS is the short text
// receipt (per the store's template); the email carries the full HTML invoice
// mirroring the print design. Both are enqueued; the workers do the sending.
const enqueueSalesNotifications = async (createdSale) => {
  const { phone, email } = await resolveCustomerContact(createdSale);
  const store = await StoreInformation.findOne().lean();
  const storeName = store?.storeName || "";
  const hotline = store?.phone || "";

  const money = (v) => Number(v || 0).toFixed(2);

  // ── SMS (short text receipt) ──
  if (phone) {
    const smsText =
      `Dear Sir/Mam,\n\n` +
      `Thank you for shopping at ${storeName}. We truly appreciate your support and look forward to serving you again!\n\n` +
      `Invoice No: ${createdSale.invoiceNumber}\n` +
      `Total Payable: ${money(createdSale.payable)} Taka\n` +
      `Paid: ${money(createdSale.paid)} Taka\n` +
      `Due: ${money(createdSale.presentDue)}\n\n` +
      `${storeName}\n` +
      `HOTLINE: ${hotline}\n\n` +
      `If needed, you can return or exchange the product within 7 days. Thanks for shopping!`;

    // The SMS worker tracks delivery against an SmsLog, matching recipients by
    // array index — so create the log first, then enqueue with its id.
    const log = await SmsLog.create({
      type: "single",
      recipientType: "sales",
      message: smsText,
      totalCount: 1,
      status: "queued",
      recipients: [{ phone, status: "pending" }],
    });

    const job = await smsQueue.add(
      "send-sales-sms",
      {
        logId: log._id.toString(),
        message: smsText,
        recipients: [{ phone, index: 0 }],
      },
      { jobId: `sales-sms-${createdSale._id}` },
    );
    await SmsLog.updateOne({ _id: log._id }, { $set: { jobId: job.id } });
  }

  // ── Email (full HTML invoice) ──
  if (email) {
    // Re-fetch the sale fully populated so the invoice HTML has customer,
    // item and salesman details — the txn-created doc isn't populated.
    const populated = await salesModel
      .findById(createdSale._id)
      .populate("customerType.customerId")
      .populate("searchItem.productId")
      .populate("searchItem.variantId")
      .populate("salesMen")
      .populate("paymentMethod.singlePayment.paymentTo")
      .populate("paymentMethod.multiplePayment.paymentTo")
      .lean();

    const html = buildInvoiceHtml(populated || createdSale.toObject?.() || createdSale, store);

    await emailQueue.add(
      "send-sales-invoice",
      {
        to: email,
        subject: `Invoice ${createdSale.invoiceNumber} - ${storeName}`,
        html,
      },
      { jobId: `sales-email-${createdSale._id}` },
    );
  }
};

// @desc create a new sales
// @desc create a new sales (transaction safe + background notifications)
// What a sale leaves the customer owing: the bill less what was paid (net of
// change). `payable` is already net of the advance used (the sale forms take
// it off), the same "present due" the form shows.
const saleDue = (sale) =>
  Math.max(
    0,
    toPaisa((Number(sale.payable) || 0) - (Number(sale.netPaid ?? sale.paid) || 0)),
  );

/**
 * Move a listed customer's running due by `change` (a sale's due added, or
 * taken back). The due is worked out here, never taken from the request's
 * `balance`, and moved rather than set, so payments recorded in between
 * survive. Floored at 0 like the other due reversals.
 */
const moveCustomerDue = async (session, customerId, change) => {
  if (!customerId || !change) return;
  await customerModel.updateOne(
    { _id: customerId },
    [
      {
        $set: {
          openingDues: {
            $max: [0, { $round: [{ $add: [{ $ifNull: ["$openingDues", 0] }, change] }, 2] }],
          },
        },
      },
    ],
    { session },
  );
};

const listedCustomerId = (sale) =>
  sale?.customerType?.type === "listed" ? sale.customerType.customerId?.toString() || null : null;

/**
 * A listed customer's due limit (credit limit). The form shows it, but a
 * client can be bypassed, so it is checked here like the discount limit.
 * 0 means no limit. Only a sale that adds due is checked: `addedDue` is the
 * due this sale (or this edit) puts on top of what the customer owes now.
 */
const enforceDueLimit = async (session, customerId, addedDue) => {
  if (!customerId || addedDue <= 0) return;
  const customer = await customerModel.findById(customerId).session(session);
  const limit = Number(customer?.dueLimit || 0);
  if (!limit) return;
  const projected = toPaisa(Number(customer.openingDues || 0) + addedDue);
  if (projected > limit) {
    throw new customError(
      `This sale would take the customer's due to ${projected}, over their due limit of ${limit}`,
      statusCodes.BAD_REQUEST,
      "DUE_LIMIT_EXCEEDED",
    );
  }
};

// A customer's advance is spread over one record per advance payment. Each
// record's paidAmount is what is left of that payment (sales take from it,
// deleted sales give back to it), so their sum is the advance still available,
// and each record's `balance` is the running sum up to it: the newest record's
// balance is what the sale form shows as available.
const advanceRecords = (session, customerId) =>
  customerAdvancePaymentModel
    .find({ customer: customerId })
    .sort({ createdAt: 1, _id: 1 })
    .session(session);

const saveRunningBalances = async (session, records) => {
  let running = 0;
  for (const record of records) {
    running += Number(record.paidAmount || 0);
    record.balance = running;
    if (record.isModified()) await record.save({ session });
  }
};

// Take `amount` of a customer's advance for a sale, oldest payment first.
// Fails when the whole advance does not cover it. (Reading only the first
// record refused a sale that the customer's later advances did cover.)
const takeCustomerAdvance = async (session, customerId, amount) => {
  const records = await advanceRecords(session, customerId);
  const available = records.reduce((sum, r) => sum + Number(r.paidAmount || 0), 0);
  if (available < amount) {
    throw new customError(
      `Insufficient advance balance. Available: ${available}`,
      statusCodes.BAD_REQUEST,
    );
  }

  let left = amount;
  for (const record of records) {
    if (left <= 0) break;
    const take = Math.min(Number(record.paidAmount || 0), left);
    if (take <= 0) continue;
    record.paidAmount = Number(record.paidAmount || 0) - take;
    // Reset rule: a fully used payment keeps no cash-back either
    if (record.paidAmount === 0) record.advanceCashBack = 0;
    left -= take;
  }
  await saveRunningBalances(session, records);
};

// Give back advance a sale had used (sale deleted, or its advance lowered).
// It goes onto the oldest payment, where a sale takes from first.
const giveCustomerAdvance = async (session, customerId, amount) => {
  const records = await advanceRecords(session, customerId);
  if (!records.length) {
    // Every payment record was deleted since: recreate one, as before
    await customerAdvancePaymentModel.findOneAndUpdate(
      { customer: customerId },
      { $inc: { paidAmount: amount, balance: amount } },
      { session, upsert: true },
    );
    return;
  }
  records[0].paidAmount = Number(records[0].paidAmount || 0) + amount;
  await saveRunningBalances(session, records);
};

// The fields an edit may change: what the sale forms send, plus the ones the
// server works out itself above. `return` (the refund total, owned by sales
// returns), `invoiceNumber`, `createdBy` and any unknown key are never written
// from the request.
const EDITABLE_SALE_FIELDS = [
  "date",
  "deliveryDate",
  "customerType",
  "searchItem",
  "salesMen",
  "invoiceStatus",
  "remark",
  "sendSms",
  "total",
  "discountPercent",
  "vatPercent",
  "deliveryCost",
  "labourCost",
  "lessTaka",
  "customerAdvancePaymentAdjust",
  "payable",
  "paid",
  "changes",
  "netPaid",
  "presentDue",
  "previousDue",
  "balance",
  "paymentMethod",
  "paymentStatus",
  "salesType",
  "discountGivenBy",
];

const pickEditableSaleFields = (body) =>
  Object.fromEntries(
    EDITABLE_SALE_FIELDS.filter((field) => body[field] !== undefined).map((field) => [field, body[field]]),
  );

// Ids of the products/variants a sale's SalesReturns took units of
const returnedKeys = (returns) => {
  const keys = new Set();
  for (const ret of returns) {
    for (const line of ret.allproduct || []) {
      const key = String(line.variant || line.product || "");
      if (key) keys.add(key);
    }
  }
  return keys;
};

const lineKey = (it) => String(it?.variantId || it?.productId || "");

exports.createSales = asynchandeler(async (req, res) => {
  const customerRegular = await customerRegularDiscount(req.body?.customerType);
  normalizeNetPaid(req.body);
  enforceWalkingPaidInFull(req.body);
  // Stamp who is accountable for the discount.
  req.body.discountGivenBy = req.user?._id;
  // Who made the sale — from the session, never from the request.
  req.body.createdBy = req.user?._id;

  const session = await mongoose.startSession();
  let createdSale;

  try {
    await session.withTransaction(async () => {
      // The discount checks need to know which line discounts are the
      // catalogue's, so they run on the stamped lines.
      req.body.searchItem = await stampDiscountSource(req.body.searchItem, session);
      enforceDiscountLimit(req.user, req.body, customerRegular);
      enforceSingleDiscount(req.body);
      if (req.body.customerType?.type === "listed") {
        await enforceDueLimit(session, req.body.customerType.customerId, saleDue(req.body));
      }
      req.body.searchItem = await stampPurchasePrices(req.body.searchItem, session);

      // Create sales (must be inside txn)
      const docs = await salesModel.create([req.body], { session });
      createdSale = docs[0];

      if (!createdSale) {
        throw new customError("Sales not created", statusCodes.SERVER_ERROR);
      }

      // Paid amount(s) go straight to the selected account's balance,
      // regardless of draft/complete — the money was actually received.
      await applySalePayments(session, createdSale);

      // Stock is only committed for a completed sale. Pending/draft orders
      // (e.g. from the sale-order pages) save without touching stock, so they
      // can be created even when stock is short — the deduction happens later
      // when the order is marked complete via updateSales.
      const shouldApplyStock = createdSale.invoiceStatus === "complete";

      //  Build bulk stock operations (fast + atomic)
      const productOps = [];
      const variantOps = [];

      for (const item of shouldApplyStock ? createdSale.searchItem || [] : []) {
        const qty = Number(item.quantity || 0);
        if (qty <= 0) continue;

        // sale -> reduce stock, return -> increase stock
        const sign = item.salesStatus === "return" ? +1 : -1;
        const incBy = sign * qty;
        // posSold moves opposite to the stock effect of a sale:
        // sale (-qty stock) -> +qty posSold, return (+qty stock) -> -qty posSold
        const posSoldIncBy = -incBy;

        // Product
        if (item.productId) {
          // when reducing (incBy negative), ensure enough stock
          const filter =
            incBy < 0
              ? { _id: item.productId, stock: { $gte: Math.abs(incBy) } }
              : { _id: item.productId };

          productOps.push({
            updateOne: {
              filter,
              update: { $inc: { stock: incBy, posSold: posSoldIncBy } },
            },
          });
        }

        // Variant
        if (item.variantId) {
          const filter =
            incBy < 0
              ? {
                  _id: item.variantId,
                  stockVariant: { $gte: Math.abs(incBy) },
                }
              : { _id: item.variantId };

          variantOps.push({
            updateOne: {
              filter,
              update: { $inc: { stockVariant: incBy, posSold: posSoldIncBy } },
            },
          });
        }
      }

      // execute bulk updates inside txn
      if (productOps.length) {
        const result = await productModel.bulkWrite(productOps, { session });
        if (result.matchedCount !== productOps.length) {
          throw new customError(
            "Stock not enough for some items",
            // A business rule, not an internal error: same 400 as update-sales
            statusCodes.BAD_REQUEST,
          );
        }
      }

      if (variantOps.length) {
        const result = await variantModel.bulkWrite(variantOps, { session });
        if (result.matchedCount !== variantOps.length) {
          throw new customError(
            "Stock not enough for some items",
            // A business rule, not an internal error: same 400 as update-sales
            statusCodes.BAD_REQUEST,
          );
        }
      }

      // A listed customer now owes this sale's due on top of what they owed
      await moveCustomerDue(session, listedCustomerId(createdSale), saleDue(createdSale));

      // Adjust customer advance payment if applicable
      const advanceAdjust = Number(req.body.customerAdvancePaymentAdjust || 0);
      if (advanceAdjust > 0 && createdSale.customerType?.customerId) {
        await takeCustomerAdvance(session, createdSale.customerType.customerId, advanceAdjust);
      }
    });

    // commit done; rollback already handled automatically if error thrown
    session.endSession();

    // invalidate product/variant caches so stock & posSold changes are visible immediately
    await bumpNsVersion("product");
    await bumpNsVersion("variant");
    // and the sales list/invoice caches, so sales history shows this change
    await bumpNsVersion(NS);
    // listed customers had their opening dues/advance balance updated above —
    // bust the cached customer list so it reflects the new due immediately
    if (createdSale.customerType?.type === "listed") {
      await bumpNsVersion("customer");
    }

    // 3) Background notifications (AFTER commit) — SMS and email are both
    // handed off to their BullMQ queues, so the request returns immediately and
    // the dedicated workers (worker:sms / worker:email) do the sending with
    // retries. Enqueue failures are logged but never fail the sale.
    if (createdSale?.sendSms) {
      try {
        await enqueueSalesNotifications(createdSale);
      } catch (e) {
        console.log("Notification enqueue error:", e.message);
      }
    }

    return apiResponse.sendSuccess(
      res,
      statusCodes.CREATED,
      "Sales created successfully",
      createdSale,
    );
  } catch (err) {
    session.endSession();
    throw err;
  }
});

// get all sales order or get invoiceNumber wise sales
exports.getAllSales = asynchandeler(async (req, res) => {
  const { invoiceNumber, search, salesType, invoiceStatus } = req.query;

  // Optional list filters. salesType (e.g. ?salesType=retailsaleorder) lets the
  // order-list pages fetch only their own rows; invoiceStatus (e.g.
  // ?invoiceStatus=draft) powers the draft-order list. Both can combine.
  const listFilter = {};
  // salesType accepts one value or a comma-separated list
  // (e.g. ?salesType=retailsaleorder,wholesaleorder) so a single page can show
  // more than one order type.
  if (salesType && String(salesType).trim()) {
    const types = String(salesType)
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
    if (types.length > 1) listFilter.salesType = { $in: types };
    else if (types.length === 1) listFilter.salesType = types[0];
  }
  // invoiceStatus also accepts a comma-separated list
  // (e.g. ?invoiceStatus=complete,pending) so sales history can cover every
  // finished-or-awaiting invoice while the draft page keeps its own view.
  if (invoiceStatus && String(invoiceStatus).trim()) {
    const statuses = String(invoiceStatus)
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (statuses.length > 1) listFilter.invoiceStatus = { $in: statuses };
    else if (statuses.length === 1) listFilter.invoiceStatus = statuses[0];
  }

  // Exact invoice lookup — used by callers that need one specific invoice's full details
  if (invoiceNumber) {
    const cacheKey = await buildCacheKey(NS, `invoice:${invoiceNumber}`);
    const cached = await getCache(cacheKey);
    if (cached) {
      return apiResponse.sendSuccess(
        res,
        statusCodes.OK,
        "Sales fetched successfully",
        cached,
      );
    }

    const sales = await salesModel
      .find({ invoiceNumber })
      .sort({ createdAt: -1 })
      .populate("customerType.customerId")
      // The nested discount is populated so the edit form can tell whether an
      // item's discount is the product's own (and therefore locked) rather
      // than one the seller typed. Without it `discount` arrives as a bare
      // ObjectId and the lock cannot be restored.
      .populate({ path: "searchItem.productId", populate: { path: "discount" } })
      .populate({ path: "searchItem.variantId", populate: { path: "discount" } })
      .populate("salesMen")
      .populate("discountGivenBy", "name email discountLimit")
      .populate("paymentMethod.singlePayment.paymentTo")
      .populate("paymentMethod.multiplePayment.paymentTo");
    if (!sales || sales.length === 0) {
      throw new customError("No sales found", statusCodes.NOT_FOUND);
    }

    await setCache(cacheKey, sales, 300);
    return apiResponse.sendSuccess(
      res,
      statusCodes.OK,
      "Sales fetched successfully",
      sales,
    );
  }

  // The list is always paged (BUG-P2-005): the "everything" branch returned
  // and cached every sale of the shop, and ran the API out of memory.
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 50));
  const query = { ...listFilter, ...(await salesListFilters(req.query)) };

  // Keyset paging on the { tenantId, createdAt, _id } index (BUG-P2-006):
  // `after` is the last row the client has. `page` still works for the
  // page-numbered pickers; with the index it walks keys instead of sorting
  // every sale.
  const cursor = parseSalesCursor(req.query.after);
  if (cursor) {
    query.$and = [
      ...(query.$and || []),
      {
        $or: [
          { createdAt: { $lt: cursor.createdAt } },
          { createdAt: cursor.createdAt, _id: { $lt: cursor.id } },
        ],
      },
    ];
  }
  const page = cursor ? 1 : Math.max(1, parseInt(req.query.page) || 1);
  // Page numbers are for the pickers, which never go deep. Skipping costs one
  // index key per row skipped (a million rows: about a minute), so deep
  // paging goes through the cursor, which costs the same on every page.
  if ((page - 1) * limit > MAX_PAGE_SKIP) {
    throw new customError(
      `Page numbers reach the first ${MAX_PAGE_SKIP} sales; page further with the \`after\` cursor`,
      statusCodes.BAD_REQUEST,
      "USE_CURSOR",
    );
  }

  // One extra row says whether there is a next page; the exact total (a count
  // of every matching sale on each page) is not computed any more.
  // A page-number request skips inside the index: the page's ids are read
  // first (covered by { tenantId, createdAt, _id }, no documents loaded), then
  // only those sales. Skipping on the documents themselves fetched every
  // skipped sale (page 1000: 6 s).
  let pageFilter = query;
  if (page > 1) {
    const ids = await salesModel
      .find(query)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit + 1)
      .select({ _id: 1, createdAt: 1 })
      .lean();
    pageFilter = { _id: { $in: ids.map((r) => r._id) } };
  }

  const rows = await salesModel
    .find(pageFilter)
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit + 1)
    .select(SALES_LIST_FIELDS)
    .populate("customerType.customerId", "fullName mobileNumber openingDues")
    .populate("paymentMethod.singlePayment.paymentTo", "name")
    .populate("paymentMethod.multiplePayment.paymentTo", "name")
    .lean();

  const hasNextPage = rows.length > limit;
  const sales = hasNextPage ? rows.slice(0, limit) : rows;
  const last = sales[sales.length - 1];

  apiResponse.sendSuccess(res, statusCodes.OK, "Sales fetched successfully", {
    sales,
    page,
    limit,
    hasNextPage,
    nextCursor: hasNextPage && last ? `${new Date(last.createdAt).toISOString()}_${last._id}` : null,
  });
});

const MAX_PAGE_SKIP = 10000;

// What the sales list screens show of a sale; the line items, salesman and
// discount-giver were populated for every row and never displayed.
const SALES_LIST_FIELDS =
  "invoiceNumber date createdAt salesType customerType total payable paid presentDue paymentStatus invoiceStatus paymentMethod";

const escapeSalesRegex = (str = "") => str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// "<createdAt ISO>_<_id>" of the last row the client holds
const parseSalesCursor = (after) => {
  if (!after) return null;
  const [iso, id] = String(after).split("_");
  const createdAt = new Date(iso);
  if (Number.isNaN(createdAt.getTime()) || !mongoose.isValidObjectId(id)) {
    throw new customError("Invalid cursor", statusCodes.BAD_REQUEST);
  }
  return { createdAt, id: new mongoose.Types.ObjectId(id) };
};

/**
 * The list's own filters, applied on the server (the history table used to
 * load every sale and filter in the browser).
 *   search        invoice number by prefix (indexed). Digits alone also find
 *                 the invoice with that sequence number (INV-<prefix>-<NN>),
 *                 and a phone-like term matches a walking customer's mobile
 *   paymentStatus paid | partial | due
 *   paymentTo     an account id the sale was paid into
 */
const salesListFilters = async (q) => {
  const filter = {};
  const and = [];
  const search = String(q.search || "").trim();
  if (search) {
    const prefix = escapeSalesRegex(search);
    const or = [
      { invoiceNumber: { $regex: `^${prefix}` } },
      { invoiceNumber: { $regex: `^${escapeSalesRegex(search.toUpperCase())}` } },
    ];
    if (/^\d+$/.test(search)) {
      const invoicePrefix = escapeSalesRegex(await getInvoicePrefix());
      or.push({ invoiceNumber: { $regex: `^INV-${invoicePrefix}-${search.padStart(2, "0")}` } });
    }
    if (/^\+?\d{3,}$/.test(search)) {
      or.push({ "customerType.walking.mobileNumber": { $regex: `^${prefix}` } });
    }
    and.push({ $or: or });
  }
  if (q.paymentStatus) filter.paymentStatus = String(q.paymentStatus);
  if (q.paymentTo && mongoose.isValidObjectId(q.paymentTo)) {
    const account = new mongoose.Types.ObjectId(String(q.paymentTo));
    and.push({
      $or: [
        { "paymentMethod.singlePayment.paymentTo": account },
        { "paymentMethod.multiplePayment.paymentTo": account },
      ],
    });
  }
  if (and.length) filter.$and = and;
  return filter;
};

/**
 * The sales list's stat cards, worked out on the server for the same
 * salesType / invoiceStatus the list shows. Today's figures read the date
 * index; the paid/due counts and the due total each use an index on
 * paymentStatus.
 */
exports.getSalesStats = asynchandeler(async (req, res) => {
  const base = {};
  for (const field of ["salesType", "invoiceStatus"]) {
    const values = String(req.query[field] || "")
      .split(",")
      .map((v) => v.trim())
      .filter(Boolean);
    if (values.length) base[field] = values.length > 1 ? { $in: values } : values[0];
  }

  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const [today, paidCount, dueCount, due] = await Promise.all([
    salesModel.aggregate([
      { $match: { ...base, createdAt: { $gte: startOfToday } } },
      { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: { $ifNull: ["$payable", 0] } } } },
    ]),
    salesModel.countDocuments({ ...base, paymentStatus: "paid" }),
    salesModel.countDocuments({ ...base, paymentStatus: { $in: ["partial", "due"] } }),
    salesModel.aggregate([
      { $match: { ...base, paymentStatus: { $in: ["partial", "due"] } } },
      { $group: { _id: null, totalDue: { $sum: { $ifNull: ["$presentDue", 0] } } } },
    ]),
  ]);

  apiResponse.sendSuccess(res, statusCodes.OK, "Sales stats fetched successfully", {
    todayCount: today[0]?.count || 0,
    todayAmount: today[0]?.amount || 0,
    totalDue: due[0]?.totalDue || 0,
    paidCount,
    dueCount,
  });
});

// search by product name or barCode  sku and search also variant model variantName

// A discount applies on a sale only while it is active and within its dates
// (catalogDiscount.service — the storefront prices with the same rule)

// How many name matches a scrolling picker can page through
const PICKER_MAX_MATCHES = 1000;

// ?sellable=1 (the purchase, sale, order and purchase-return forms): leaves
// out an item with no barcode and no price at all (one barcode or any one of
// the three prices keeps it), and an item with no stock. The stock pages call
// without it and still see every item.
const HAS_CODE_OR_PRICE = {
  $or: [
    { barCode: { $nin: [null, ""] } },
    { purchasePrice: { $gt: 0 } },
    { retailPrice: { $gt: 0 } },
    { wholesalePrice: { $gt: 0 } },
  ],
};
// A product's stock is `stock`, a variant's `stockVariant`
const sellableMatch = (stockField) => ({ $and: [HAS_CODE_OR_PRICE, { [stockField]: { $gt: 0 } }] });

exports.searchProductsAndVariants = async (req, res) => {
  try {
    const q = String(req.query.q || "").trim();
    // 1–50; anything else (not a number, 0, negative) falls back to 20.
    // A NaN or non-positive value reached $limit and the driver answered 500.
    const requestedLimit = Math.floor(Number(req.query.limit));
    const limit = requestedLimit > 0 ? Math.min(requestedLimit, 50) : 20;
    // Before $limit, so a left-out item never takes a place in the list
    const sellableOnly = ["1", "true"].includes(String(req.query.sellable));
    const keep = (stockField) => (sellableOnly ? [{ $match: sellableMatch(stockField) }] : []);

    // A paged picker opened without typing lists everything; otherwise q is required
    const paged = req.query.page !== undefined;
    if (!q && !paged) {
      return apiResponse.sendError(
        res,
        statusCodes.BAD_REQUEST,
        "Query (q) is required",
      );
    }

    // A scanned code matches exactly, through an index. A typed name matches
    // any part of the name in any case ("shirt" finds "CASUALFULLSHIRT"), and
    // a variant is also found through its parent product's name. The name
    // match reads the store's catalogue, so each query is limited before
    // anything is joined to it.
    const exact = [
      { sku: q },
      { barCode: q },
      { qrCode: q },
      { slug: q.toLowerCase() },
    ];
    // Barcodes are digits: digits typed so far also find the codes that start
    // with them, listed after any exact match (a scan picks the exact one)
    const codePrefix = /^\d{3,}$/.test(q)
      ? [{ barCode: { $regex: `^${q}` } }, { sku: { $regex: `^${q}` } }]
      : null;
    const byName = nameContainsFilter(q, "name");
    const byVariantName = nameContainsFilter(q, "variantName");
    const discountPipeline = await applicableDiscountPipeline();

    // product discount populate — applicable discounts only (active and
    // within its dates). Deactivating or expiring a discount leaves the
    // product's reference in place, so the filter has to live here or the
    // sale form would still apply it.
    const withDiscount = [
      {
        $lookup: {
          from: "discounts",
          localField: "discount",
          foreignField: "_id",
          pipeline: discountPipeline,
          as: "discount",
        },
      },
      { $unwind: { path: "$discount", preserveNullAndEmptyArrays: true } },
    ];

    const productStages = (score) => [
      ...keep("stock"),
      { $limit: limit },
      ...withDiscount,
      { $addFields: { _type: "product", _score: score } },
      {
        $project: {
          _id: 1,
          _type: 1,
          _score: 1,
          name: 1,
          slug: 1,
          sku: 1,
          barCode: 1,
          groupUnit: 1,
          groupUnitQuantity: 1,
          unit: 1,
          qrCode: 1,
          image: 1,
          stock: 1,
          size: 1,
          color: 1,
          purchasePrice: 1,
          retailPrice: 1,
          wholesalePrice: 1,
          totalSales: 1,
          discount: 1,
        },
      },
    ];

    const variantStages = (score) => [
      ...keep("stockVariant"),
      { $limit: limit },
      ...withDiscount,
      {
        $lookup: {
          from: productModel.collection.name,
          localField: "product",
          foreignField: "_id",
          pipeline: [{ $project: { name: 1 } }],
          as: "productInfo",
        },
      },
      { $unwind: { path: "$productInfo", preserveNullAndEmptyArrays: true } },
      { $addFields: { _type: "variant", productName: "$productInfo.name", _score: score } },
      {
        $project: {
          _id: 1,
          _type: 1,
          _score: 1,
          product: 1,
          productName: 1,
          variantName: 1,
          slug: 1,
          sku: 1,
          barCode: 1,
          qrCode: 1,
          image: 1,
          stockVariant: 1,
          purchasePrice: 1,
          retailPrice: 1,
          totalSales: 1,
          wholesalePrice: 1,
          size: 1,
          color: 1,
          discount: 1,
          unit: 1,
          groupUnit: 1,
          groupUnitQuantity: 1,
        },
      },
    ];

    // Paged mode (?page=), for pickers that scroll through every match: one
    // ordered list — exact codes first, then single-variant products by name,
    // then variants by name — cut into pages; with no q, everything. Only the ids of the requested page are joined.
    // Without ?page the answer stays the plain array the sale forms read.
    if (paged) {
      const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
      const start = (page - 1) * limit;
      const idsOf = (rows) => rows.map((r) => r._id);
      // Nothing typed: every product and variant, by name
      const browse = !q;
      const [exactP, exactV, prefixP, prefixV, namedP, namedV] = await Promise.all([
        browse ? [] : idsMatchingAny(productModel, exact, limit),
        browse ? [] : idsMatchingAny(variantModel, exact, limit),
        codePrefix ? idsMatchingAny(productModel, codePrefix, PICKER_MAX_MATCHES) : [],
        codePrefix ? idsMatchingAny(variantModel, codePrefix, PICKER_MAX_MATCHES) : [],
        browse || byName
          ? productModel
              // A multi-variant product holds no stock itself; its variants are listed
              .find({ ...(browse ? {} : byName), variantType: { $ne: "multipleVariant" } })
              .sort({ name: 1, _id: 1 }).limit(PICKER_MAX_MATCHES).select("_id").lean().then(idsOf)
          : [],
        browse || byVariantName
          ? (browse ? Promise.resolve(null) : idsMatchingAny(productModel, [byName], 200)).then((productIds) =>
              variantModel
                .find(productIds ? { $or: [byVariantName, { product: { $in: productIds } }] } : {})
                .sort({ variantName: 1, _id: 1 })
                .limit(PICKER_MAX_MATCHES)
                .select("_id")
                .lean()
                .then(idsOf),
            )
          : [],
      ]);

      // One ordered list, each item once
      const seen = new Set();
      const ordered = [];
      const add = (ids, type) => {
        for (const id of ids) {
          const key = String(id);
          if (seen.has(key)) continue;
          seen.add(key);
          ordered.push({ id, type });
        }
      };
      add(exactP, "product");
      add(exactV, "variant");
      add(prefixP, "product");
      add(prefixV, "variant");
      add(namedP, "product");
      add(namedV, "variant");

      const slice = ordered.slice(start, start + limit);
      const exactKeys = new Set([...exactP, ...exactV].map(String));
      const pick = (type) => slice.filter((x) => x.type === type).map((x) => x.id);
      const [products, variants] = await Promise.all([
        pick("product").length
          ? productModel.aggregate([{ $match: { _id: { $in: pick("product") } } }, ...productStages(10)])
          : [],
        pick("variant").length
          ? variantModel.aggregate([{ $match: { _id: { $in: pick("variant") } } }, ...variantStages(10)])
          : [],
      ]);
      const byId = new Map([...products, ...variants].map((row) => [String(row._id), row]));
      const items = slice
        .map((x) => byId.get(String(x.id)))
        .filter(Boolean)
        .map((row) => (exactKeys.has(String(row._id)) ? { ...row, _score: 100 } : row));

      return apiResponse.sendSuccess(res, statusCodes.OK, "Search results", {
        items,
        page,
        hasMore: ordered.length > start + limit,
      });
    }

    // Exact codes: each field its own indexed query, then only those ids joined
    const [exactProductIds, exactVariantIds, prefixProductIds, prefixVariantIds] = await Promise.all([
      idsMatchingAny(productModel, exact, limit),
      idsMatchingAny(variantModel, exact, limit),
      codePrefix ? idsMatchingAny(productModel, codePrefix, limit) : [],
      codePrefix ? idsMatchingAny(variantModel, codePrefix, limit) : [],
    ]);
    const none = Promise.resolve([]);
    const [exactProducts, exactVariants, prefixProducts, prefixVariants, namedProducts, namedVariants] = await Promise.all([
      exactProductIds.length
        ? productModel.aggregate([{ $match: { _id: { $in: exactProductIds } } }, ...productStages(100)])
        : none,
      exactVariantIds.length
        ? variantModel.aggregate([{ $match: { _id: { $in: exactVariantIds } } }, ...variantStages(100)])
        : none,
      prefixProductIds.length
        ? productModel.aggregate([{ $match: { _id: { $in: prefixProductIds } } }, ...productStages(50)])
        : none,
      prefixVariantIds.length
        ? variantModel.aggregate([{ $match: { _id: { $in: prefixVariantIds } } }, ...variantStages(50)])
        : none,
      byName ? productModel.aggregate([{ $match: byName }, ...productStages(10)]) : none,
      byVariantName
        ? idsMatchingAny(productModel, [byName], 200).then((productIds) =>
            variantModel.aggregate([
              { $match: { $or: [byVariantName, { product: { $in: productIds } }] } },
              ...variantStages(10),
            ]),
          )
        : none,
    ]);

    // A scanned code first, then name matches; an item found both ways once
    const seen = new Set();
    const results = [...exactProducts, ...exactVariants, ...prefixProducts, ...prefixVariants, ...namedProducts, ...namedVariants]
      .filter((row) => {
        const key = String(row._id);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, limit);

    return apiResponse.sendSuccess(
      res,
      statusCodes.OK,
      "Search results",
      results,
    );
  } catch (err) {
    return apiResponse.sendError(res, statusCodes.SERVER_ERROR, err.message);
  }
};


// update sales
exports.updateSales = asynchandeler(async (req, res) => {
  const session = await mongoose.startSession();
  let updatedSale;

  try {
    await session.withTransaction(async () => {
      const saleId = req.params.saleId;

      // 1) Load old sale inside transaction
      const oldSale = await salesModel.findById(saleId).session(session).lean();
      if (!oldSale) {
        throw new customError("Sales not found", statusCodes.NOT_FOUND);
      }

      if (req.body.searchItem) {
        req.body.searchItem = await stampPurchasePrices(req.body.searchItem, session, oldSale.searchItem);
        req.body.searchItem = await stampDiscountSource(req.body.searchItem, session, oldSale.searchItem);
      }
      // Enforce the discount rules on the effective (merged) sale — an update
      // may only send some fields, so fall back to the stored values for
      // anything not supplied. Stored lines saved before discountSource
      // existed are stamped from the catalogue as it is now.
      const mergedDiscount = {
        searchItem:
          req.body.searchItem ??
          (await stampDiscountSource(oldSale.searchItem, session, oldSale.searchItem)),
        discountPercent: req.body.discountPercent ?? oldSale.discountPercent,
        lessTaka: req.body.lessTaka ?? oldSale.lessTaka,
      };
      enforceDiscountLimit(
        req.user,
        mergedDiscount,
        await customerRegularDiscount(req.body.customerType ?? oldSale.customerType),
      );
      enforceSingleDiscount(mergedDiscount);
      normalizeNetPaid(req.body, oldSale);
      // An edit must not be able to leave a walking sale with a due either.
      enforceWalkingPaidInFull(req.body, oldSale);
      // Record who applied the discount on this edit.
      req.body.discountGivenBy = req.user?._id;
      // The sale stays with whoever made it; an edit cannot reassign it.
      delete req.body.createdBy;

      // Due limit: only what the edit adds on top of the sale's current due
      // counts, since the customer's due already includes that.
      const editedSale = { ...oldSale, ...pickEditableSaleFields(req.body) };
      if (editedSale.customerType?.type === "listed") {
        const sameCustomer =
          String(editedSale.customerType.customerId) === String(oldSale.customerType?.customerId);
        const addedDue = saleDue(editedSale) - (sameCustomer ? saleDue(oldSale) : 0);
        await enforceDueLimit(session, editedSale.customerType.customerId, addedDue);
      }

      // A sales return flips the whole line to "return", yet the line was
      // still sold: its stock left at the sale and came back through the
      // SalesReturn. Only a "return" line with no SalesReturn behind it (saved
      // before new sales were refused such lines) ever added stock.
      const returned = returnedKeys(
        await SalesReturn.find({ invoiceNumber: saleId }).session(session).lean(),
      );

      // The client's salesStatus is not trusted: an edit only sells. A line
      // keeps its "return" flag when a SalesReturn explains it, so profit and
      // the return form still see it as returned.
      if (req.body.searchItem) {
        req.body.searchItem = req.body.searchItem.map((it) => ({
          ...it,
          salesStatus: returned.has(lineKey(it)) ? "return" : "sale",
        }));
      }

      // 2) Decide NEW state (if field not sent, keep old)
      const newInvoiceStatus = req.body.invoiceStatus ?? oldSale.invoiceStatus;
      const newItems = req.body.searchItem ?? oldSale.searchItem ?? [];
      const oldItems = oldSale.searchItem ?? [];

      const oldIsComplete = oldSale.invoiceStatus === "complete";
      const newIsComplete = newInvoiceStatus === "complete";

      // helpers
      const effectQty = (it) => {
        const qty = Number(it?.quantity || 0);
        if (qty <= 0) return 0;
        // sold -> reduce (-); an unexplained return line -> increase (+)
        const isReturnLine = it.salesStatus === "return" && !returned.has(lineKey(it));
        return (isReturnLine ? +1 : -1) * qty;
      };

      const addToMap = (map, id, val) => {
        if (!id || !val) return;
        const key = String(id);
        map.set(key, (map.get(key) || 0) + val);
      };

      const buildEffectMaps = (items) => {
        const productMap = new Map();
        const variantMap = new Map();

        for (const it of items || []) {
          const eff = effectQty(it);
          addToMap(productMap, it.productId, eff);
          addToMap(variantMap, it.variantId, eff);
        }

        return { productMap, variantMap };
      };

      // 3) Determine stock delta maps based on invoiceStatus transitions
      // delta = what to apply to stock NOW
      let productDelta = new Map();
      let variantDelta = new Map();

      if (oldIsComplete && newIsComplete) {
        // diff = new - old
        const oldMaps = buildEffectMaps(oldItems);
        const newMaps = buildEffectMaps(newItems);

        const mergeDelta = (newMap, oldMap) => {
          const out = new Map();
          const ids = new Set([...newMap.keys(), ...oldMap.keys()]);
          for (const id of ids) {
            const n = newMap.get(id) || 0;
            const o = oldMap.get(id) || 0;
            const d = n - o;
            if (d !== 0) out.set(id, d);
          }
          return out;
        };

        productDelta = mergeDelta(newMaps.productMap, oldMaps.productMap);
        variantDelta = mergeDelta(newMaps.variantMap, oldMaps.variantMap);
      } else if (!oldIsComplete && newIsComplete) {
        // apply FULL new effect (since previously no stock was applied)
        const newMaps = buildEffectMaps(newItems);
        productDelta = newMaps.productMap;
        variantDelta = newMaps.variantMap;
      } else if (oldIsComplete && !newIsComplete) {
        // revert FULL old effect (undo what was applied before)
        const oldMaps = buildEffectMaps(oldItems);

        // revert means: delta = -oldEffect
        productDelta = new Map(
          [...oldMaps.productMap.entries()].map(([id, v]) => [id, -v]),
        );
        variantDelta = new Map(
          [...oldMaps.variantMap.entries()].map(([id, v]) => [id, -v]),
        );
      }
      // else: !oldComplete && !newComplete => do nothing (no stock ops)

      // 4) Build bulk operations (with stock check on reductions)
      // posSold moves opposite to the stock delta (stock down => posSold up)
      const productOps = [];
      for (const [productId, d] of productDelta.entries()) {
        if (!d) continue;
        const reduce = d < 0;
        const filter = reduce
          ? { _id: productId, stock: { $gte: Math.abs(d) } }
          : { _id: productId };

        productOps.push({
          updateOne: { filter, update: { $inc: { stock: d, posSold: -d } } },
        });
      }

      const variantOps = [];
      for (const [variantId, d] of variantDelta.entries()) {
        if (!d) continue;
        const reduce = d < 0;
        const filter = reduce
          ? { _id: variantId, stockVariant: { $gte: Math.abs(d) } }
          : { _id: variantId };

        variantOps.push({
          updateOne: {
            filter,
            update: { $inc: { stockVariant: d, posSold: -d } },
          },
        });
      }

      // 5) Execute stock updates FIRST (only if needed)
      if (productOps.length) {
        const r = await productModel.bulkWrite(productOps, { session });
        if (r.matchedCount !== productOps.length) {
          throw new customError(
            "Product stock not enough for some items",
            statusCodes.BAD_REQUEST,
          );
        }
      }

      if (variantOps.length) {
        const r = await variantModel.bulkWrite(variantOps, { session });
        if (r.matchedCount !== variantOps.length) {
          throw new customError(
            "Variant stock not enough for some items",
            statusCodes.BAD_REQUEST,
          );
        }
      }

      // 6) Now update the sales doc (inside same transaction)
      // NOTE: if user didn't send invoiceStatus/searchItem we already handled stock using old values,
      // and $set will only change what they sent.
      updatedSale = await salesModel.findByIdAndUpdate(
        saleId,
        { $set: pickEditableSaleFields(req.body) },
        { new: true, session, runValidators: true },
      );

      if (!updatedSale) {
        throw new customError("Sales update failed", statusCodes.SERVER_ERROR);
      }

      // Re-sync account balances/transactions with the new payment split.
      // `changes` counts as payment info too: it scales the posted amounts, so
      // an edit touching only the change must re-post as well.
      if (
        req.body.paymentMethod ||
        req.body.paid !== undefined ||
        req.body.changes !== undefined ||
        req.body.payable !== undefined
      ) {
        await reverseSalePayments(session, saleId);
        await applySalePayments(session, updatedSale);
      }

      // 7) Move the listed customer's due by what the edit changed: the old
      // sale's due comes off, the new one goes on (onto another customer if
      // the sale was moved to one)
      const oldDueCustomer = listedCustomerId(oldSale);
      const newDueCustomer = listedCustomerId(updatedSale);
      if (oldDueCustomer && oldDueCustomer === newDueCustomer) {
        await moveCustomerDue(session, newDueCustomer, saleDue(updatedSale) - saleDue(oldSale));
      } else {
        await moveCustomerDue(session, oldDueCustomer, -saleDue(oldSale));
        await moveCustomerDue(session, newDueCustomer, saleDue(updatedSale));
      }

      // 8) Apply a change of the advance used. Delete gives the stored figure
      // back, so it must always be what was really taken from the advance.
      const oldAdvance = Number(oldSale.customerAdvancePaymentAdjust || 0);
      const newAdvance = Number(updatedSale.customerAdvancePaymentAdjust || 0);
      const oldCustomer = oldSale.customerType?.customerId?.toString() || null;
      const newCustomer = updatedSale.customerType?.customerId?.toString() || null;
      if (oldCustomer && oldCustomer === newCustomer) {
        const change = newAdvance - oldAdvance;
        if (change > 0) await takeCustomerAdvance(session, newCustomer, change);
        if (change < 0) await giveCustomerAdvance(session, newCustomer, -change);
      } else {
        if (oldCustomer && oldAdvance > 0) await giveCustomerAdvance(session, oldCustomer, oldAdvance);
        if (newCustomer && newAdvance > 0) await takeCustomerAdvance(session, newCustomer, newAdvance);
      }
    });

    session.endSession();

    // invalidate product/variant caches so stock & posSold changes are visible immediately
    await bumpNsVersion("product");
    await bumpNsVersion("variant");
    // and the sales list/invoice caches, so sales history shows this change
    await bumpNsVersion(NS);
    // listed customers had their opening dues updated above — bust the cached
    // customer list so it reflects the new due immediately
    if (updatedSale.customerType?.type === "listed") {
      await bumpNsVersion("customer");
    }

    // 7) Post-commit notifications (optional, same style as your createSales)
    if (updatedSale?.sendSms) {
      setImmediate(async () => {
        try {
          // const msgContent =
          //   `Customer Name: ${updatedSale.name}\n` +
          //   `Mobile Number: ${phone}\n` +
          //   (email ? `Email: ${email}\n` : "") +
          //   (address ? `Address: ${address}\n` : "") +
          //   `Invoice: ${updatedSale.invoiceNumber}`;

          // const smsResult = await sendSMS(phone, msgContent);
          console.log("SMS sent:", updatedSale);
        } catch (e) {
          console.log("Notification background error:", e);
        }
      });
    }

    return apiResponse.sendSuccess(
      res,
      statusCodes.OK,
      "Sales updated successfully",
      updatedSale,
    );
  } catch (err) {
    session.endSession();
    throw err;
  }
});

// delete  sales controller
exports.deleteSales = asynchandeler(async (req, res) => {
  const session = await mongoose.startSession();
  let wasListedCustomer = false;

  try {
    await session.withTransaction(async () => {
      const saleId = req.params.saleId;
      // 1️ Find sale inside transaction
      const sale = await salesModel.findById(saleId).session(session).lean();
      if (!sale) {
        throw new customError("Sales not found", statusCodes.NOT_FOUND);
      }
      wasListedCustomer = sale.customerType?.type === "listed";

      // Undo whatever this sale added to account balances before removing it.
      await reverseSalePayments(session, saleId);

      const isComplete = sale.invoiceStatus === "complete";
      const items = sale.searchItem || [];

      // Returns raised against this sale are cascaded below. They are loaded
      // up-front because their restock has to be undone as part of the same
      // stock revert — a return added +qty to stock and +qty to
      // salesReturnStock, and deleting the sale must take both back out.
      const relatedReturns = await SalesReturn.find({ invoiceNumber: saleId })
        .session(session)
        .lean();

      // A returned line is rewritten to salesStatus "return" on the sale, even
      // for a partial return. effectQty() would then read the whole line as a
      // return and invert the revert sign, so the original direction is
      // recovered here: any line this sale actually sold is treated as a sale.
      const returnedQtyByKey = new Map();
      for (const ret of relatedReturns) {
        for (const line of ret.allproduct || []) {
          const key = String(line.variant || line.product || "");
          if (!key) continue;
          returnedQtyByKey.set(
            key,
            (returnedQtyByKey.get(key) || 0) + Number(line.quantity || 0),
          );
        }
      }

      // helper: effect
      //
      // salesStatus alone is not trustworthy at delete time: creating a return
      // rewrites the matching sale line to "return" regardless of how much was
      // returned, so a 1-of-2 return marks the whole 2-unit line. Reading that
      // literally flipped the revert sign and pushed stock DOWN on delete
      // instead of up. A line is only genuinely a return line when the sale
      // itself recorded it that way and no SalesReturn explains it.
      const effectQty = (it) => {
        const qty = Number(it?.quantity || 0);
        if (qty <= 0) return 0;
        const key = String(it?.variantId || it?.productId || "");
        const wasReturnedSeparately = returnedQtyByKey.has(key);
        const isReturnLine = it.salesStatus === "return" && !wasReturnedSeparately;
        return (isReturnLine ? +1 : -1) * qty;
      };

      // 2️ If complete → revert stock
      if (isComplete) {
        const productMap = new Map();
        const variantMap = new Map();

        const addToMap = (map, id, val) => {
          if (!id || !val) return;
          const key = String(id);
          map.set(key, (map.get(key) || 0) + val);
        };

        for (const it of items) {
          const eff = effectQty(it);
          if (!eff) continue;

          // revert means: delta = -eff
          const revertDelta = -eff;

          addToMap(productMap, it.productId, revertDelta);
          addToMap(variantMap, it.variantId, revertDelta);
        }

        // Undo the restock each cascaded return performed. Creating a return
        // did `$inc { stock: +qty, salesReturnStock: +qty }`, and deleting the
        // sale removes that return, so both increments have to come back off.
        const productReturnMap = new Map();
        const variantReturnMap = new Map();
        for (const ret of relatedReturns) {
          for (const line of ret.allproduct || []) {
            const qty = Number(line.quantity || 0);
            if (qty <= 0) continue;
            if (line.variant) {
              addToMap(variantMap, line.variant, -qty);
              addToMap(variantReturnMap, line.variant, -qty);
            } else if (line.product) {
              addToMap(productMap, line.product, -qty);
              addToMap(productReturnMap, line.product, -qty);
            }
          }
        }

        // 3️⃣Build bulk ops
        // Deleting a completed sale undoes it: stock goes back up and posSold
        // comes back down by the same amount (a deleted sale sold nothing).
        // No stock floor is applied here, unlike the create path — a revert is
        // undoing history, not selling, so it must never be refused. Guarding
        // it would leave the sale undeletable whenever a return line is
        // involved and stock had since been drawn down elsewhere.
        // posSold tracks units sold, which a return never changed — so the
        // return-driven part of the delta must not move it. Only the sale's
        // own quantities do.
        const productOps = [];
        for (const [productId, d] of productMap.entries()) {
          const returnPart = productReturnMap.get(productId) || 0;
          const salePart = d - returnPart;
          const inc = { stock: d, posSold: -salePart };
          if (returnPart) inc.salesReturnStock = returnPart;
          productOps.push({
            updateOne: { filter: { _id: productId }, update: { $inc: inc } },
          });
        }

        const variantOps = [];
        for (const [variantId, d] of variantMap.entries()) {
          const returnPart = variantReturnMap.get(variantId) || 0;
          const salePart = d - returnPart;
          const inc = { stockVariant: d, posSold: -salePart };
          if (returnPart) inc.salesReturnStock = returnPart;
          variantOps.push({
            updateOne: { filter: { _id: variantId }, update: { $inc: inc } },
          });
        }

        // 4️ Execute stock revert
        // A row that no longer matches means the product/variant was deleted
        // from the catalogue after the sale was rung up. There is nothing left
        // to credit the stock back to, but that must not strand the sale as
        // undeletable — so this is logged, not thrown.
        if (productOps.length) {
          const r = await productModel.bulkWrite(productOps, { session });
          if (r.matchedCount !== productOps.length) {
            console.warn(
              `deleteSales: ${productOps.length - r.matchedCount} product(s) missing on stock revert for sale ${saleId}`,
            );
          }
        }

        if (variantOps.length) {
          const r = await variantModel.bulkWrite(variantOps, { session });
          if (r.matchedCount !== variantOps.length) {
            console.warn(
              `deleteSales: ${variantOps.length - r.matchedCount} variant(s) missing on stock revert for sale ${saleId}`,
            );
          }
        }
      }

      // 5️ Delete any sales returns raised against this sale, then the sale.
      //
      // A SalesReturn points at its parent sale by _id. Leaving them behind
      // orphaned the rows: every report resolves returns by first collecting
      // sale _ids in range and matching against those, so an orphan is counted
      // nowhere and the RETURN (-) line silently reads 0 while the money has
      // really moved.
      //
      // The restock these returns performed was already undone with the sale's
      // own stock revert above (see returnedQtyByKey).
      if (relatedReturns.length > 0) {
        // Each return may have minted a refund transaction; remove those too so
        // the account ledger does not keep a refund for a sale that is gone,
        // and put the refunds back on their accounts.
        const refundTxnIds = relatedReturns
          .map((r) => r.transaction)
          .filter(Boolean);

        if (refundTxnIds.length > 0) {
          await deleteRefundTransactions(refundTxnIds, session);
        }

        await SalesReturn.deleteMany({ invoiceNumber: saleId }, { session });
      }

      await salesModel.findByIdAndDelete(saleId, { session });

      // 6️ Take only this sale's due back off a listed customer. Restoring the
      // previousDue snapshot wiped every payment received since the sale.
      await moveCustomerDue(session, listedCustomerId(sale), -saleDue(sale));

      // 7️ Restore customer advance payment if applicable
      const advanceAdjust = Number(sale.customerAdvancePaymentAdjust || 0);
      if (advanceAdjust > 0 && sale.customerType?.customerId) {
        await giveCustomerAdvance(session, sale.customerType.customerId, advanceAdjust);
      }
    });

    session.endSession();

    // invalidate product/variant caches so stock & posSold changes are visible immediately
    await bumpNsVersion("product");
    await bumpNsVersion("variant");
    // and the sales list/invoice caches, so sales history shows this change
    await bumpNsVersion(NS);
    // Returns raised against this sale were cascaded above, so their own
    // cached lists are stale too.
    await bumpNsVersion("salesReturn");
    // the listed customer's opening dues were reverted above — bust the
    // cached customer list so it reflects the reverted due immediately
    if (wasListedCustomer) {
      await bumpNsVersion("customer");
    }

    return apiResponse.sendSuccess(
      res,
      statusCodes.OK,
      "Sales deleted successfully",
    );
  } catch (err) {
    session.endSession();
    throw err;
  }
});
