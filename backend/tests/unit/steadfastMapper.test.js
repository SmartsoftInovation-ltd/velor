const { loadFixture } = require("../fixtures/steadfast");
const m = require("../../src/service/couriers/providers/steadfast/steadfastMapper");

const base = (over = {}) => ({
  invoice: "SL-1A2B3C4D",
  recipient: { name: "Rahim Uddin", phone: "01712345678", address: "House 12, Road 5, Dhanmondi, Dhaka-1209" },
  codAmount: 1060,
  ...over,
});
const withRecipient = (r) => base({ recipient: { ...base().recipient, ...r } });

describe("steadfastMapper", () => {
  it("1 matches the create_order fixture", () => {
    const r = m.toCreateOrderPayload(loadFixture("booking_input.sample").body);
    expect(r.ok).toBe(true);
    expect(r.warnings).toEqual([]);
    expect(r.payload).toEqual(loadFixture("create_order.request").body);
  });

  it("2 normalises phones", () => {
    for (const p of ["+8801712345678", "8801712345678", "017-1234 5678", "(017) 1234.5678"]) {
      expect(m.normalizePhone(p)).toBe("01712345678");
      expect(m.isValidPhone(p)).toBe(true);
    }
    for (const p of ["01212345678", "0171234567", "1712345678"]) expect(m.isValidPhone(p)).toBe(false);
    expect(m.normalizePhone(null)).toBe("");
  });

  it("3 address limits and stripping", () => {
    expect(m.toCreateOrderPayload(withRecipient({ address: "a".repeat(490) })).ok).toBe(true);
    const r = m.toCreateOrderPayload(withRecipient({ address: "a".repeat(491) }));
    expect(r.ok).toBe(false);
    expect(r.payload).toBeUndefined();
    expect(r.fields["recipient.address"]).toBe("Recipient address must be at most 490 characters (Steadfast would cut it)");
    const s = m.toCreateOrderPayload(withRecipient({ address: "House 1 <b>; Road $2 {x}" }));
    expect(s.payload.recipient_address).toBe("House 1 b Road 2 x");
    expect(s.warnings).toEqual([]);
    expect(m.toCreateOrderPayload(withRecipient({ address: "Dhaka" })).warnings).toContain("address is shorter than 10 characters");
  });

  it("4 name limits", () => {
    const r = m.toCreateOrderPayload(withRecipient({ name: "<>" }));
    expect(r.fields["recipient.name"]).toBe("Recipient name is required");
    expect(m.toCreateOrderPayload(withRecipient({ name: "a".repeat(101) })).fields["recipient.name"])
      .toBe("Recipient name must be at most 100 characters");
    expect(m.toCreateOrderPayload(withRecipient({ name: "অ".repeat(100) })).ok).toBe(true);
  });

  it("5 invoice", () => {
    expect(m.toCreateOrderPayload(base({ invoice: "SL#12" })).fields.invoice).toBe('Invoice must be 1-100 letters, digits, "-" or "_"');
    expect(m.toCreateOrderPayload(base({ invoice: "a".repeat(101) })).ok).toBe(false);
    expect(m.toCreateOrderPayload(base({ invoice: "SL-1A2B_3" })).ok).toBe(true);
    expect(m.buildInvoice("SL-1A2B3C4D", 2)).toBe("SL-1A2B3C4D-R2");
    expect(m.buildInvoice("SL-1A2B3C4D")).toBe("SL-1A2B3C4D");
  });

  it("6 note", () => {
    expect(m.composeNote("Call me", "Fragile")).toBe("Fragile | Call me");
    const c = "c".repeat(300);
    const out = m.composeNote(c, "d".repeat(300));
    expect([...out].length).toBeLessThanOrEqual(480);
    expect(out.endsWith(c)).toBe(true);
    expect(m.composeNote("c".repeat(481), "x")).toBe("c".repeat(481));
    expect(m.toCreateOrderPayload(base({ note: "c".repeat(481) })).fields.note).toBe("Note must be at most 480 characters");
    expect(m.composeNote(null, null)).toBe("");
    expect("note" in m.toCreateOrderPayload(base()).payload).toBe(false);
  });

  it("7 item description", () => {
    expect(m.buildItemDescription([{ name: "T-Shirt", quantity: 2, variant: "L" }, { name: "Cap" }])).toBe("2x T-Shirt (L), 1x Cap");
    const long = m.buildItemDescription(Array.from({ length: 50 }, (_, i) => ({ name: `Product number ${i}` })));
    expect([...long].length).toBe(255);
    expect(long.endsWith("...")).toBe(true);
    expect(m.toCreateOrderPayload(base({ itemDescription: "x".repeat(256) })).fields.itemDescription)
      .toBe("Item description must be at most 255 characters");
    expect("item_description" in m.toCreateOrderPayload(base()).payload).toBe(false);
  });

  it("8 COD", () => {
    expect(m.toCreateOrderPayload(base({ codAmount: 1060.456 })).payload.cod_amount).toBe(1060.46);
    expect(m.toCreateOrderPayload(base({ codAmount: 0 })).ok).toBe(true);
    expect(m.toCreateOrderPayload(base({ codAmount: 1000000 })).ok).toBe(true);
    for (const v of [-1, 1000000.01, "1060", NaN]) {
      expect(m.toCreateOrderPayload(base({ codAmount: v })).fields.codAmount).toBe("COD amount must be a number from 0 to 1,000,000");
    }
  });

  it("9 computeCodAmount", () => {
    expect(m.computeCodAmount({ paymentMethod: "cod", paymentStatus: "Pending", finalAmount: 1500, paidAmount: 60 })).toEqual({ ok: true, codAmount: 1440 });
    expect(m.computeCodAmount({ paymentMethod: "sslcommerz", paymentStatus: "success", finalAmount: 1500 })).toEqual({ ok: true, codAmount: 0 });
    expect(m.computeCodAmount({ paymentMethod: "sslcommerz", paymentStatus: "Pending", finalAmount: 1500 })).toEqual({ ok: false, reason: "UNPAID_ONLINE_ORDER" });
    expect(m.computeCodAmount({ paymentMethod: "cod", paymentStatus: "Pending", finalAmount: 100, paidAmount: 200 })).toEqual({ ok: false, reason: "INVALID_AMOUNT" });
    expect(m.computeCodAmount({ paymentMethod: "cod", finalAmount: NaN })).toEqual({ ok: false, reason: "INVALID_AMOUNT" });
    expect(m.computeCodAmount({ paymentMethod: "cod", finalAmount: 2000000 })).toEqual({ ok: false, reason: "INVALID_AMOUNT" });
  });

  it("10 delivery type", () => {
    expect(m.toCreateOrderPayload(base({ deliveryType: "hub" })).payload.delivery_type).toBe(1);
    expect(m.toCreateOrderPayload(base({ deliveryType: "express" })).fields.deliveryType).toBe("Delivery type must be home or hub");
    expect(m.toCreateOrderPayload(base()).payload.delivery_type).toBe(0);
  });

  it("11 alt phone", () => {
    expect("alternative_phone" in m.toCreateOrderPayload(withRecipient({ altPhone: "+8801712345678" })).payload).toBe(false);
    const bad = m.toCreateOrderPayload(withRecipient({ altPhone: "123" }));
    expect("alternative_phone" in bad.payload).toBe(false);
    expect(bad.warnings).toContain("alternative phone dropped: not a Bangladeshi mobile number");
    expect(m.toCreateOrderPayload(withRecipient({ altPhone: "01812345678" })).payload.alternative_phone).toBe("01812345678");
  });

  it("12 email", () => {
    const bad = m.toCreateOrderPayload(withRecipient({ email: "rahim@example" }));
    expect("recipient_email" in bad.payload).toBe(false);
    expect(bad.warnings).toContain("email dropped: invalid address");
    expect(m.toCreateOrderPayload(withRecipient({ email: "rahim@example.com" })).payload.recipient_email).toBe("rahim@example.com");
  });

  it("13 total lot", () => {
    for (const v of [0, 1.5]) expect(m.toCreateOrderPayload(base({ totalLot: v })).fields.totalLot).toBe("Total lot must be a whole number of at least 1");
    expect("total_lot" in m.toCreateOrderPayload(base()).payload).toBe(false);
    expect("total_lot" in m.toCreateOrderPayload(base({ totalLot: null })).payload).toBe(false);
  });

  it("14 collects all errors", () => {
    const r = m.toCreateOrderPayload(base({ recipient: { name: "A", phone: "123", address: "a".repeat(500) }, codAmount: -5 }));
    expect(Object.keys(r.fields).sort()).toEqual(["codAmount", "recipient.address", "recipient.phone"]);
    expect(r.fields["recipient.phone"]).toBe("Recipient phone must be a Bangladeshi mobile number (11 digits starting 01)");
  });

  it("15 never throws on missing input", () => {
    for (const v of [undefined, {}, null]) {
      const r = m.toCreateOrderPayload(v);
      expect(r.ok).toBe(false);
      expect(Object.keys(r.fields).sort()).toEqual(["codAmount", "invoice", "recipient.address", "recipient.name", "recipient.phone"]);
    }
  });

  it("16 buildAddress", () => {
    expect(m.buildAddress({ address: "House 12, Road 5, Dhanmondi", city: "Dhaka", postalCode: "1209" })).toBe("House 12, Road 5, Dhanmondi, Dhaka, 1209");
    expect(m.buildAddress({ address: "House 12, Dhaka-1209", city: "dhaka", postalCode: "1209" })).toBe("House 12, Dhaka-1209");
  });

  it("17 validate matches toCreateOrderPayload", () => {
    const bad = base({ codAmount: -1, recipient: { name: "x", phone: "1", address: "short" } });
    const v = m.validate(bad);
    const t = m.toCreateOrderPayload(bad);
    expect(v.ok).toBe(false);
    expect(v.fields).toEqual(t.fields);
    expect(v.warnings).toEqual(t.warnings);
    expect(v.payload).toBeUndefined();
    const good = m.validate(base());
    expect(good.ok).toBe(true);
    expect(good.fields).toEqual({});
  });

  it("composeNote drops the default note when no room is left", () => {
    expect(m.composeNote("c".repeat(479), "default")).toBe("c".repeat(479));
  });

  it("exchange true is sent, false is omitted", () => {
    expect(m.toCreateOrderPayload(base({ exchange: true })).payload.exchange).toBe(true);
    expect("exchange" in m.toCreateOrderPayload(base({ exchange: false })).payload).toBe(false);
  });
});
