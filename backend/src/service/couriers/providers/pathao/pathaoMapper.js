// Pure mapper: BookingInput -> Pathao create-order payload (S4 limits). No I/O.
// It refuses a value Pathao would reject; only the weight floor is raised (with a note).

const LIMITS = Object.freeze({
  name: [3, 100], address: [10, 220], weight: [0.5, 10], text: 255, invoice: 100, codMaxDefault: 100000,
});
const BD_MOBILE = /^01[3-9]\d{8}$/;
const INVOICE_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;
const DELIVERY_TYPE = Object.freeze({ normal: 48, on_demand: 12 });
const ITEM_TYPE = Object.freeze({ document: 1, parcel: 2 });

const len = (s) => [...s].length;
const clean = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
const normalizePhone = (v) => String(v ?? "").replace(/[\s\-().]/g, "").replace(/^(\+880|880)/, "0");
const positiveInt = (v) => Number.isInteger(v) && v > 0;

const maxCod = () => {
  const n = Number(process.env.PATHAO_MAX_COD);
  return Number.isFinite(n) && n > 0 ? n : LIMITS.codMaxDefault;
};

const composeNote = (customerNote, defaultNote) =>
  [clean(defaultNote), clean(customerNote)].filter(Boolean).join(" | ");

const build = (input) => {
  const fields = {};
  const warnings = [];
  const payload = {};
  let codOverride;
  const src = input && typeof input === "object" ? input : {};
  const rec = src.recipient && typeof src.recipient === "object" ? src.recipient : {};

  if (positiveInt(src.storeId)) payload.store_id = src.storeId;
  else fields.storeId = "A Pathao store must be selected";

  if (typeof src.invoice === "string" && INVOICE_PATTERN.test(src.invoice)) payload.merchant_order_id = src.invoice;
  else fields.invoice = 'Invoice must be 1-100 letters, digits, "-" or "_"';

  const name = clean(rec.name);
  if (len(name) < LIMITS.name[0] || len(name) > LIMITS.name[1]) fields["recipient.name"] = "Recipient name must be 3 to 100 characters";
  else payload.recipient_name = name;

  const phone = normalizePhone(rec.phone);
  if (BD_MOBILE.test(phone)) payload.recipient_phone = phone;
  else fields["recipient.phone"] = "Recipient phone must be a Bangladeshi mobile number (11 digits starting 01)";

  const alt = normalizePhone(rec.altPhone);
  if (alt) {
    if (BD_MOBILE.test(alt)) payload.recipient_secondary_phone = alt;
    else fields["recipient.altPhone"] = "Secondary phone must be a Bangladeshi mobile number (11 digits starting 01)";
  }

  let address = clean(rec.address);
  const district = clean(src.district);
  if (len(address) < LIMITS.address[0] && district) address = `${address}, ${district}`;
  if (len(address) < LIMITS.address[0]) fields["recipient.address"] = "Address must be at least 10 characters";
  else if (len(address) > LIMITS.address[1]) fields["recipient.address"] = "Shorten the address to 220 characters";
  else payload.recipient_address = address;

  const dest = src.destination && typeof src.destination === "object" ? src.destination : {};
  if (positiveInt(dest.cityId)) payload.recipient_city = dest.cityId;
  if (positiveInt(dest.zoneId)) payload.recipient_zone = dest.zoneId;
  if (positiveInt(dest.areaId)) payload.recipient_area = dest.areaId;

  const speed = src.deliverySpeed ?? "normal";
  if (Object.hasOwn(DELIVERY_TYPE, speed)) payload.delivery_type = DELIVERY_TYPE[speed];
  else fields.deliverySpeed = "Delivery speed must be normal or on_demand";

  const kind = src.itemType ?? "parcel";
  if (Object.hasOwn(ITEM_TYPE, kind)) payload.item_type = ITEM_TYPE[kind];
  else fields.itemType = "Item type must be document or parcel";

  const qty = src.itemQuantity ?? 1;
  if (Number.isInteger(qty) && qty >= 1) payload.item_quantity = qty;
  else fields.itemQuantity = "Item quantity must be a whole number of at least 1";

  const w = src.weightKg ?? LIMITS.weight[0];
  if (typeof w !== "number" || !Number.isFinite(w) || w < 0) fields.weightKg = "Weight must be a number of kilograms";
  else if (w > LIMITS.weight[1]) fields.weightKg = "Pathao takes up to 10 kg per parcel";
  else if (w < LIMITS.weight[0]) {
    payload.item_weight = LIMITS.weight[0];
    warnings.push("weight raised to Pathao's 0.5 kg minimum");
  } else payload.item_weight = Math.round(w * 100) / 100;

  const desc = clean(src.itemDescription);
  if (len(desc) > LIMITS.text) fields.itemDescription = "Item description must be at most 255 characters";
  else if (desc) payload.item_description = desc;

  const note = composeNote(src.note, src.defaultNote);
  if (len(note) > LIMITS.text) fields.note = "Note must be at most 255 characters";
  else if (note) payload.special_instruction = note;

  const cod = src.codAmount;
  const rounded = typeof cod === "number" ? Math.round(cod) : NaN;
  if (typeof cod !== "number" || !Number.isFinite(cod) || cod < 0 || rounded > maxCod()) {
    fields.codAmount = `COD amount must be a number from 0 to ${maxCod()}`;
  } else {
    payload.amount_to_collect = rounded;
    if (rounded !== cod) codOverride = { original: cod, reason: "rounded to integer" };
  }

  return { ok: Object.keys(fields).length === 0, payload, fields, warnings, codOverride };
};

const toCreateOrderPayload = (input) => {
  try {
    const r = build(input);
    if (!r.ok) return { ok: false, fields: r.fields, warnings: r.warnings };
    const out = { ok: true, payload: r.payload, warnings: r.warnings };
    if (r.codOverride) out.codOverride = r.codOverride;
    return out;
  } catch (e) {
    return { ok: false, fields: { input: "Booking input could not be read" }, warnings: [] };
  }
};

const validate = (input) => {
  const r = toCreateOrderPayload(input);
  return { ok: r.ok, fields: r.ok ? {} : r.fields, warnings: r.warnings };
};

module.exports = { LIMITS, BD_MOBILE, normalizePhone, composeNote, validate, toCreateOrderPayload };
