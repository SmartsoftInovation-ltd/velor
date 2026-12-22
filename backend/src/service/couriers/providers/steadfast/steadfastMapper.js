// Pure mapper: BookingInput -> Steadfast create_order payload (S4 limits). No I/O.
// It refuses a value Steadfast would truncate; only the helpers that build our own text cut it.

const LIMITS = Object.freeze({
  invoice: 100, name: 100, address: 490, note: 480, itemDescription: 255, codMax: 1000000,
});
const INVOICE_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;
const BD_MOBILE = /^01[3-9]\d{8}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const len = (s) => [...s].length;
const cut = (s, n) => [...s].slice(0, n).join("");

// Steadfast turns these characters into spaces; doing it here keeps our copy equal to theirs.
const sanitizeText = (value) =>
  String(value ?? "").replace(/[{};<>$]/g, " ").replace(/\s+/g, " ").trim();

const normalizePhone = (value) => {
  const digits = String(value ?? "").replace(/[\s\-().]/g, "");
  return digits.replace(/^(\+880|880)/, "0");
};
const isValidPhone = (value) => BD_MOBILE.test(normalizePhone(value));

const roundMoney = (x) => Math.round(x * 100) / 100;

// A rebook after a Steadfast-side cancel needs a fresh invoice; retries reuse the same one.
const buildInvoice = (base, rebook = 0) => (rebook >= 1 ? `${base}-R${rebook}` : base);

const composeNote = (customerNote, defaultNote) => {
  const customer = sanitizeText(customerNote);
  let def = sanitizeText(defaultNote);
  if (!def) return customer;
  if (!customer) return cut(def, LIMITS.note).trim();
  const SEP = " | ";
  if (len(def) + SEP.length + len(customer) <= LIMITS.note) return `${def}${SEP}${customer}`;
  // The customer's words matter more than our default text, so the default is what gets shortened.
  const room = LIMITS.note - SEP.length - len(customer);
  if (room <= 0) return customer;
  def = cut(def, room).trim();
  return def ? `${def}${SEP}${customer}` : customer;
};

const buildItemDescription = (lines) => {
  const text = (Array.isArray(lines) ? lines : [])
    .map((l) => {
      const variant = sanitizeText(l && l.variant);
      return `${(l && l.quantity) || 1}x ${sanitizeText(l && l.name)}${variant ? ` (${variant})` : ""}`;
    })
    .join(", ");
  return len(text) > LIMITS.itemDescription ? `${cut(text, LIMITS.itemDescription - 3)}...` : text;
};

const buildAddress = ({ address, city, postalCode } = {}) => {
  let out = sanitizeText(address);
  for (const extra of [sanitizeText(city), sanitizeText(postalCode)]) {
    if (extra && !out.toLowerCase().includes(extra.toLowerCase())) out += out ? `, ${extra}` : extra;
  }
  return out;
};

const computeCodAmount = ({ paymentMethod, paymentStatus, finalAmount, paidAmount = 0 } = {}) => {
  let amount;
  if (paymentMethod === "cod") amount = roundMoney(finalAmount - paidAmount);
  else if (paymentMethod === "sslcommerz") {
    if (paymentStatus !== "success") return { ok: false, reason: "UNPAID_ONLINE_ORDER" };
    amount = 0;
  } else return { ok: false, reason: "INVALID_AMOUNT" };
  if (!Number.isFinite(amount) || amount < 0 || amount > LIMITS.codMax) return { ok: false, reason: "INVALID_AMOUNT" };
  return { ok: true, codAmount: amount };
};

// One pass builds both the payload and the errors, so validate() can never drift from the payload rules.
const build = (input) => {
  const fields = {};
  const warnings = [];
  const payload = {};
  const src = input && typeof input === "object" ? input : {};
  const rec = src.recipient && typeof src.recipient === "object" ? src.recipient : {};

  if (typeof src.invoice === "string" && INVOICE_PATTERN.test(src.invoice)) payload.invoice = src.invoice;
  else fields.invoice = 'Invoice must be 1-100 letters, digits, "-" or "_"';

  const name = sanitizeText(rec.name);
  if (!name) fields["recipient.name"] = "Recipient name is required";
  else if (len(name) > LIMITS.name) fields["recipient.name"] = "Recipient name must be at most 100 characters";
  else payload.recipient_name = name;

  const phone = normalizePhone(rec.phone);
  if (BD_MOBILE.test(phone)) payload.recipient_phone = phone;
  else fields["recipient.phone"] = "Recipient phone must be a Bangladeshi mobile number (11 digits starting 01)";

  const alt = normalizePhone(rec.altPhone);
  if (alt && alt !== phone) {
    if (BD_MOBILE.test(alt)) payload.alternative_phone = alt;
    else warnings.push("alternative phone dropped: not a Bangladeshi mobile number");
  }

  const email = String(rec.email ?? "").trim();
  if (email) {
    if (EMAIL_PATTERN.test(email)) payload.recipient_email = email;
    else warnings.push("email dropped: invalid address");
  }

  const address = sanitizeText(rec.address);
  if (!address) fields["recipient.address"] = "Recipient address is required";
  else if (len(address) > LIMITS.address) fields["recipient.address"] = "Recipient address must be at most 490 characters (Steadfast would cut it)";
  else {
    payload.recipient_address = address;
    if (len(address) < 10) warnings.push("address is shorter than 10 characters");
  }

  const cod = src.codAmount;
  if (typeof cod === "number" && Number.isFinite(cod) && cod >= 0 && cod <= LIMITS.codMax) payload.cod_amount = roundMoney(cod);
  else fields.codAmount = "COD amount must be a number from 0 to 1,000,000";

  const note = composeNote(src.note, src.defaultNote);
  if (len(note) > LIMITS.note) fields.note = "Note must be at most 480 characters";
  else if (note) payload.note = note;

  const item = String(src.itemDescription ?? "").trim();
  if (len(item) > LIMITS.itemDescription) fields.itemDescription = "Item description must be at most 255 characters";
  else if (item) payload.item_description = item;

  if (src.totalLot != null) {
    if (Number.isInteger(src.totalLot) && src.totalLot >= 1) payload.total_lot = src.totalLot;
    else fields.totalLot = "Total lot must be a whole number of at least 1";
  }

  if (src.deliveryType === undefined || src.deliveryType === "home") payload.delivery_type = 0;
  else if (src.deliveryType === "hub") payload.delivery_type = 1;
  else fields.deliveryType = "Delivery type must be home or hub";

  if (src.exchange === true) payload.exchange = true;

  return { ok: Object.keys(fields).length === 0, payload, fields, warnings };
};

const toCreateOrderPayload = (input) => {
  try {
    const r = build(input);
    return r.ok ? { ok: true, payload: r.payload, warnings: r.warnings } : { ok: false, fields: r.fields, warnings: r.warnings };
  } catch (e) {
    return { ok: false, fields: { input: "Booking input could not be read" }, warnings: [] };
  }
};

const validate = (input) => {
  const r = toCreateOrderPayload(input);
  return { ok: r.ok, fields: r.ok ? {} : r.fields, warnings: r.warnings };
};

module.exports = {
  LIMITS, INVOICE_PATTERN, BD_MOBILE, sanitizeText, normalizePhone, isValidPhone, roundMoney,
  buildInvoice, composeNote, buildItemDescription, buildAddress, computeCodAmount, validate, toCreateOrderPayload,
};
