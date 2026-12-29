const nock = require("nock");
const fx = require("../fixtures/pathao");
const m = require("../../src/service/couriers/providers/pathao/pathaoMapper");
const { useLogScan } = require("../helpers/pathaoLogScan");

// Fails a test whose console output holds a Pathao secret, token or full phone number
useLogScan();

beforeAll(() => nock.disableNetConnect());
afterAll(() => nock.enableNetConnect());

const base = () => ({
  storeId: 130820,
  invoice: "ORD-TEST-0001",
  recipient: { name: "Test Recipient", phone: "01712345678", altPhone: "01812345678", address: "House 1, Road 2, Dhanmondi, Dhaka" },
  codAmount: 1250,
  note: "Handle with care",
  itemDescription: "1x Test item",
  deliverySpeed: "normal",
  itemType: "parcel",
  itemQuantity: 1,
  weightKg: 0.5,
  destination: { cityId: 1, zoneId: 1, areaId: 1 },
});
const ok = (over) => m.toCreateOrderPayload({ ...base(), ...over });
const bad = (over) => {
  const r = ok(over);
  expect(r.ok).toBe(false);
  return r.fields;
};
const rec = (o) => ({ ...base().recipient, ...o });
const chars = (n) => "a".repeat(n);

describe("pathaoMapper", () => {
  it("deep-equals the create-order request fixture", () => {
    const r = ok();
    expect(r.ok).toBe(true);
    expect(r.payload).toEqual(fx.loadFixture("create-order").request);
    expect(r.codOverride).toBeUndefined();
  });

  it("validate returns ok/fields", () => {
    expect(m.validate(base())).toEqual({ ok: true, fields: {}, warnings: [] });
    expect(m.validate({ ...base(), codAmount: -1 }).ok).toBe(false);
    expect(m.validate(null).ok).toBe(false);
    expect(m.validate(undefined).fields.storeId).toBeTruthy();
  });

  it("never throws on odd input", () => {
    const r = m.toCreateOrderPayload({ get recipient() { throw new Error("x"); } });
    expect(r.ok).toBe(false);
    expect(r.fields.input).toBeTruthy();
  });

  describe("storeId and invoice", () => {
    it("needs a positive integer store", () => {
      for (const s of [0, -1, 1.5, "1", undefined]) expect(bad({ storeId: s }).storeId).toBeTruthy();
    });
    it("invoice pattern edges", () => {
      expect(ok({ invoice: "a" }).ok).toBe(true);
      expect(ok({ invoice: chars(100) }).ok).toBe(true);
      expect(bad({ invoice: chars(101) }).invoice).toBeTruthy();
      expect(bad({ invoice: "" }).invoice).toBeTruthy();
      expect(bad({ invoice: "a b" }).invoice).toBeTruthy();
      expect(bad({ invoice: 5 }).invoice).toBeTruthy();
    });
  });

  describe("name", () => {
    it("3-100 chars", () => {
      expect(bad({ recipient: rec({ name: "ab" }) })["recipient.name"]).toBeTruthy();
      expect(ok({ recipient: rec({ name: "abc" }) }).payload.recipient_name).toBe("abc");
      expect(ok({ recipient: rec({ name: chars(100) }) }).ok).toBe(true);
      expect(bad({ recipient: rec({ name: chars(101) }) })["recipient.name"]).toBeTruthy();
      expect(bad({ recipient: rec({ name: undefined }) })["recipient.name"]).toBeTruthy();
    });
    it("counts unicode characters, trims and collapses whitespace", () => {
      expect(ok({ recipient: rec({ name: "  রহিম   উদ্দিন " }) }).payload.recipient_name).toBe("রহিম উদ্দিন");
      expect(ok({ recipient: rec({ name: "😀".repeat(100) }) }).ok).toBe(true);
      expect(bad({ recipient: rec({ name: "😀".repeat(101) }) })["recipient.name"]).toBeTruthy();
    });
  });

  describe("phones", () => {
    it("normalises +880 / 880 / separators", () => {
      expect(ok({ recipient: rec({ phone: "+8801712345678" }) }).payload.recipient_phone).toBe("01712345678");
      expect(ok({ recipient: rec({ phone: "8801712345678" }) }).payload.recipient_phone).toBe("01712345678");
      expect(ok({ recipient: rec({ phone: "017-1234 (5678)" }) }).payload.recipient_phone).toBe("01712345678");
    });
    it("rejects bad primary phone", () => {
      for (const p of ["01212345678", "0171234567", "017123456789", "", null, undefined, "abc"]) {
        expect(bad({ recipient: rec({ phone: p }) })["recipient.phone"]).toBeTruthy();
      }
      expect(ok({ recipient: rec({ phone: "01312345678" }) }).ok).toBe(true);
      expect(ok({ recipient: rec({ phone: "01912345678" }) }).ok).toBe(true);
    });
    it("secondary phone is optional and refused when malformed", () => {
      expect(ok({ recipient: rec({ altPhone: null }) }).payload).not.toHaveProperty("recipient_secondary_phone");
      expect(ok({ recipient: rec({ altPhone: "" }) }).payload).not.toHaveProperty("recipient_secondary_phone");
      expect(ok({ recipient: rec({ altPhone: "+8801912345678" }) }).payload.recipient_secondary_phone).toBe("01912345678");
      expect(bad({ recipient: rec({ altPhone: "123" }) })["recipient.altPhone"]).toBeTruthy();
    });
  });

  describe("address", () => {
    it("10-220 chars", () => {
      expect(ok({ recipient: rec({ address: chars(10) }) }).ok).toBe(true);
      expect(ok({ recipient: rec({ address: chars(220) }) }).ok).toBe(true);
      const f = bad({ recipient: rec({ address: chars(221) }) });
      expect(f["recipient.address"]).toMatch(/220/);
      expect(bad({ recipient: rec({ address: undefined }) })["recipient.address"]).toBeTruthy();
    });
    it("short address gets the district appended", () => {
      const r = ok({ district: "Dhaka", recipient: rec({ address: "Road 5" }) });
      expect(r.payload.recipient_address).toBe("Road 5, Dhaka");
    });
    it("short address stays short without a usable district", () => {
      expect(bad({ recipient: rec({ address: "Road 5" }) })["recipient.address"]).toBeTruthy();
      expect(bad({ district: "  ", recipient: rec({ address: "Road 5" }) })["recipient.address"]).toBeTruthy();
      expect(bad({ district: "Dhaka", recipient: rec({ address: "a" }) })["recipient.address"]).toBeTruthy();
    });
    it("a 9-char address with district reaching 10 is accepted; a 10-char one is untouched", () => {
      expect(ok({ district: "X", recipient: rec({ address: "123456789" }) }).payload.recipient_address).toBe("123456789, X");
      expect(ok({ district: "X", recipient: rec({ address: "1234567890" }) }).payload.recipient_address).toBe("1234567890");
    });
    it("district pushing past 220 is refused", () => {
      expect(bad({ district: chars(300), recipient: rec({ address: "Road 5" }) })["recipient.address"]).toBeTruthy();
    });
  });

  describe("destination ids", () => {
    it("null, 0, undefined, negatives and non-integers leave the key absent", () => {
      const p = ok({ destination: { cityId: null, zoneId: 0, areaId: undefined } }).payload;
      expect(p).not.toHaveProperty("recipient_city");
      expect(p).not.toHaveProperty("recipient_zone");
      expect(p).not.toHaveProperty("recipient_area");
      const q = ok({ destination: { cityId: -3, zoneId: 1.5, areaId: "2" } }).payload;
      expect(Object.keys(q).some((k) => /city|zone|area/.test(k))).toBe(false);
      expect(Object.values(ok({ destination: undefined }).payload)).not.toContain(null);
    });
    it("positive integers are sent", () => {
      const p = ok({ destination: { cityId: 5, zoneId: 6, areaId: 7 } }).payload;
      expect([p.recipient_city, p.recipient_zone, p.recipient_area]).toEqual([5, 6, 7]);
    });
  });

  describe("enums", () => {
    it("delivery speed", () => {
      expect(ok({ deliverySpeed: "normal" }).payload.delivery_type).toBe(48);
      expect(ok({ deliverySpeed: "on_demand" }).payload.delivery_type).toBe(12);
      expect(ok({ deliverySpeed: undefined }).payload.delivery_type).toBe(48);
      expect(bad({ deliverySpeed: "fast" }).deliverySpeed).toBeTruthy();
    });
    it("item type", () => {
      expect(ok({ itemType: "document" }).payload.item_type).toBe(1);
      expect(ok({ itemType: "parcel" }).payload.item_type).toBe(2);
      expect(ok({ itemType: undefined }).payload.item_type).toBe(2);
      expect(bad({ itemType: "box" }).itemType).toBeTruthy();
    });
  });

  describe("item quantity", () => {
    it("integer >= 1, default 1", () => {
      expect(ok({ itemQuantity: undefined }).payload.item_quantity).toBe(1);
      expect(ok({ itemQuantity: 3 }).payload.item_quantity).toBe(3);
      for (const q of [0, -1, 1.5, "2"]) expect(bad({ itemQuantity: q }).itemQuantity).toBeTruthy();
    });
  });

  describe("weight", () => {
    it("default 0.5; 0.3 raised to 0.5 with a note", () => {
      expect(ok({ weightKg: undefined }).payload.item_weight).toBe(0.5);
      const r = ok({ weightKg: 0.3 });
      expect(r.payload.item_weight).toBe(0.5);
      expect(r.warnings.join(" ")).toMatch(/0\.5/);
      expect(ok({ weightKg: 0.5 }).warnings).toEqual([]);
    });
    it("max 10, 10.01 refused", () => {
      expect(ok({ weightKg: 10 }).payload.item_weight).toBe(10);
      expect(bad({ weightKg: 10.01 }).weightKg).toMatch(/10 kg/);
    });
    it("rounds to 2 decimals; rejects junk", () => {
      expect(ok({ weightKg: 1.234 }).payload.item_weight).toBe(1.23);
      for (const w of [NaN, "1", -2, Infinity]) expect(bad({ weightKg: w }).weightKg).toBeTruthy();
      expect(ok({ weightKg: 0 }).payload.item_weight).toBe(0.5);
    });
  });

  describe("COD", () => {
    it("prepaid is 0", () => {
      const r = ok({ codAmount: 0 });
      expect(r.payload.amount_to_collect).toBe(0);
      expect(r.codOverride).toBeUndefined();
    });
    it("1249.5 rounds to 1250 with codOverride", () => {
      const r = ok({ codAmount: 1249.5 });
      expect(r.payload.amount_to_collect).toBe(1250);
      expect(r.codOverride).toEqual({ original: 1249.5, reason: "rounded to integer" });
    });
    it("integers carry no override", () => {
      expect(ok({ codAmount: 99 }).codOverride).toBeUndefined();
    });
    it("max edges follow PATHAO_MAX_COD default 100000", () => {
      expect(ok({ codAmount: 100000 }).payload.amount_to_collect).toBe(100000);
      expect(bad({ codAmount: 100001 }).codAmount).toBeTruthy();
      expect(bad({ codAmount: 100000.6 }).codAmount).toBeTruthy();
      expect(ok({ codAmount: 100000.4 }).payload.amount_to_collect).toBe(100000);
    });
    it("rejects negatives and non-numbers", () => {
      for (const c of [-1, -0.6, NaN, "100", undefined, null, Infinity]) expect(bad({ codAmount: c }).codAmount).toBeTruthy();
      expect(bad({ codAmount: -0.4 }).codAmount).toBeTruthy();
    });
    it("honours PATHAO_MAX_COD from the environment", () => {
      const old = process.env.PATHAO_MAX_COD;
      process.env.PATHAO_MAX_COD = "500";
      try {
        expect(ok({ codAmount: 500 }).ok).toBe(true);
        expect(bad({ codAmount: 501 }).codAmount).toBeTruthy();
        process.env.PATHAO_MAX_COD = "junk";
        expect(ok({ codAmount: 100000 }).ok).toBe(true);
      } finally {
        if (old === undefined) delete process.env.PATHAO_MAX_COD;
        else process.env.PATHAO_MAX_COD = old;
      }
    });
  });

  describe("free text", () => {
    it("item description and instruction up to 255, refused beyond", () => {
      expect(ok({ itemDescription: chars(255) }).ok).toBe(true);
      expect(bad({ itemDescription: chars(256) }).itemDescription).toBeTruthy();
      expect(ok({ note: chars(255) }).ok).toBe(true);
      expect(bad({ note: chars(256) }).note).toBeTruthy();
    });
    it("empty text keys are absent", () => {
      const p = ok({ note: "", itemDescription: undefined }).payload;
      expect(p).not.toHaveProperty("special_instruction");
      expect(p).not.toHaveProperty("item_description");
    });
    it("default note is joined to the customer note", () => {
      expect(ok({ note: "Call first", defaultNote: "Fragile" }).payload.special_instruction).toBe("Fragile | Call first");
      expect(ok({ note: "", defaultNote: "Fragile" }).payload.special_instruction).toBe("Fragile");
      expect(ok({ note: "Call first", defaultNote: null }).payload.special_instruction).toBe("Call first");
    });
  });

  it("non-object input is refused cleanly", () => {
    expect(m.toCreateOrderPayload("x").ok).toBe(false);
    expect(m.toCreateOrderPayload({ ...base(), recipient: null }).ok).toBe(false);
  });
});
