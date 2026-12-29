const {
  BOOKABLE_ORDER_STATUSES, bookableStatuses, invoiceFor, itemLines, totalLotOf, eligibilityReasons,
  buildBookingInput, snapshotFromPayload, inputFromSnapshot,
} = require("../../src/service/couriers/bookingInput");
const { toCreateOrderPayload } = require("../../src/service/couriers/providers/steadfast/steadfastMapper");
const { loadFixture } = require("../fixtures/steadfast");

// The Global Constraints fixture order: with default settings it must map to the S4 request fixture exactly
const fixtureOrder = () => ({
  items: [{ name: "T-Shirt", quantity: 2, size: "L" }],
  totalAmount: 1000,
  finalAmount: 1060,
  paymentMethod: "cod",
  orderStatus: "Confirmed",
  invoiceId: "SL-1A2B3C4D",
  shippingInfo: {
    fullName: "Rahim Uddin",
    phone: "+880 1712-345678",
    address: "House 12, Road 5, Dhanmondi, Dhaka-1209",
    note: "Call before delivery",
  },
});
const defaults = { defaultNote: null, defaultDeliveryType: "home", bookableFrom: "confirmed" };
const bookable = bookableStatuses("confirmed");
const codes = (reasons) => reasons.map((r) => r.code);

describe("bookingInput", () => {
  it("1. bookableStatuses slices from the configured starting status", () => {
    expect(BOOKABLE_ORDER_STATUSES).toEqual(["Confirmed", "Packaging", "CourierPending"]);
    expect(bookableStatuses()).toEqual(["Confirmed", "Packaging", "CourierPending"]);
    expect(bookableStatuses("packaging")).toEqual(["Packaging", "CourierPending"]);
    expect(bookableStatuses("courier_pending")).toEqual(["CourierPending"]);
    expect(bookableStatuses("nonsense")).toEqual(["Confirmed", "Packaging", "CourierPending"]);
  });

  it("2. invoiceFor sanitises the invoice and adds -R<n> on a rebook", () => {
    expect(invoiceFor({ invoiceId: "SL-1A2B3C4D" })).toBe("SL-1A2B3C4D");
    expect(invoiceFor({ invoiceId: "INV/2026#7" })).toBe("INV-2026-7");
    expect(invoiceFor({ invoiceId: "SL-1A2B3C4D" }, 2)).toBe("SL-1A2B3C4D-R1");
    expect(invoiceFor({ invoiceId: "SL-1A2B3C4D" }, 3)).toBe("SL-1A2B3C4D-R2");
    expect(invoiceFor({})).toBeNull();
    expect(invoiceFor({ invoiceId: null })).toBeNull();
    expect(invoiceFor({ invoiceId: "" })).toBeNull();
  });

  it("item lines and total lot come from the order items", () => {
    const order = {
      items: [
        { product: { name: "Polo" }, name: "ignored", quantity: "3", size: "M", color: "Red" },
        { quantity: 0 },
      ],
    };
    expect(itemLines(order)).toEqual([
      { name: "Polo", quantity: 3, variant: "M / Red" },
      { name: "Item", quantity: 1, variant: undefined },
    ]);
    expect(totalLotOf(order)).toBe(4);
    expect(totalLotOf({ items: [] })).toBeUndefined();
    expect(totalLotOf({})).toBeUndefined();
    expect(itemLines({})).toEqual([]);
  });

  it("3. the fixture order maps to the S4 create_order request byte for byte", () => {
    const { input, codOriginal } = buildBookingInput(fixtureOrder(), defaults);
    expect(codOriginal).toBeNull();
    const mapped = toCreateOrderPayload(input);
    expect(mapped.ok).toBe(true);
    expect(mapped.payload).toEqual(loadFixture("create_order.request").body);
    expect(JSON.stringify(mapped.payload)).toBe(JSON.stringify(loadFixture("create_order.request").body));
  });

  describe("4. eligibility reasons", () => {
    it("a Pending order is not bookable yet", () => {
      const reasons = eligibilityReasons({ ...fixtureOrder(), orderStatus: "Pending" }, { bookable });
      expect(codes(reasons)).toEqual(["ORDER_STATUS"]);
      expect(reasons[0].message).toBe("Orders in Pending can't be booked (bookable: Confirmed, Packaging, CourierPending).");
    });

    it("an unpaid online order must be paid first; a paid one ships with COD 0 (FR-SH-8)", () => {
      const unpaid = { ...fixtureOrder(), paymentMethod: "sslcommerz", paymentStatus: "Pending" };
      const reasons = eligibilityReasons(unpaid, { bookable });
      expect(reasons).toEqual([{ code: "UNPAID_ONLINE_ORDER", message: "An online-payment order must be paid before it ships." }]);

      const paid = { ...unpaid, paymentStatus: "success" };
      expect(eligibilityReasons(paid, { bookable })).toEqual([]);
      expect(buildBookingInput(paid, defaults).input.codAmount).toBe(0);
    });

    it("a negative amount is not a valid COD amount", () => {
      expect(eligibilityReasons({ ...fixtureOrder(), finalAmount: -5 }, { bookable })).toEqual([
        { code: "INVALID_AMOUNT", message: "The order's amount is not a valid COD amount." },
      ]);
    });

    it("an order without an invoice number", () => {
      expect(codes(eligibilityReasons({ ...fixtureOrder(), invoiceId: null }, { bookable }))).toEqual(["NO_INVOICE"]);
    });

    it("an active shipment comes first; a failed one alone asks for a retry", () => {
      const order = { ...fixtureOrder(), orderStatus: "Pending" };
      const withActive = eligibilityReasons(order, { bookable, activeShipment: { _id: "a" }, failedShipment: { _id: "f" } });
      expect(codes(withActive)).toEqual(["ALREADY_SHIPPED", "ORDER_STATUS"]);
      expect(withActive[0].message).toBe("This order already has an active shipment.");

      const withFailed = eligibilityReasons(fixtureOrder(), { bookable, failedShipment: { _id: "f" } });
      expect(withFailed).toEqual([{ code: "RETRY_EXISTING", message: "This order has a failed booking. Retry it instead." }]);
    });

    it("the fixture order is eligible", () => {
      expect(eligibilityReasons(fixtureOrder(), { bookable })).toEqual([]);
    });
  });

  describe("5. overrides and options", () => {
    it("a COD override keeps the computed amount as codOriginal", () => {
      const { input, codOriginal } = buildBookingInput(fixtureOrder(), defaults, { codAmount: 1000, codReason: "x" });
      expect(input.codAmount).toBe(1000);
      expect(codOriginal).toBe(1060);
    });

    it("delivery type, phone, address and note can be overridden", () => {
      const { input } = buildBookingInput(fixtureOrder(), defaults, {
        deliveryType: "hub", phone: "01812345678", address: "New address, Dhaka", note: "Ring twice",
      });
      expect(input.deliveryType).toBe("hub");
      expect(input.recipient.phone).toBe("01812345678");
      expect(input.recipient.address).toBe("New address, Dhaka");
      expect(input.note).toBe("Ring twice");
      expect(toCreateOrderPayload(input).payload.delivery_type).toBe(1);
    });

    it("the store's default delivery type applies without an override, and home without either", () => {
      expect(buildBookingInput(fixtureOrder(), { ...defaults, defaultDeliveryType: "hub" }).input.deliveryType).toBe("hub");
      expect(buildBookingInput(fixtureOrder(), {}).input.deliveryType).toBe("home");
    });

    it("the default note is composed before the customer's note", () => {
      const { input } = buildBookingInput(fixtureOrder(), { ...defaults, defaultNote: "Fragile" });
      expect(toCreateOrderPayload(input).payload.note).toBe("Fragile | Call before delivery");
    });

    it("an override note is the complete final note: the default note is not composed again", () => {
      const options = { ...defaults, defaultNote: "Fragile" };
      const { input } = buildBookingInput(fixtureOrder(), options, { note: "Call first | Fragile" });
      expect(input.defaultNote).toBeNull();
      expect(toCreateOrderPayload(input).payload.note).toBe("Call first | Fragile");
      // A cleared note sends no note at all, not the default
      const cleared = buildBookingInput(fixtureOrder(), options, { note: "" }).input;
      expect(toCreateOrderPayload(cleared).payload.note).toBeUndefined();
      // Without an override the composition is unchanged
      expect(toCreateOrderPayload(buildBookingInput(fixtureOrder(), options).input).payload.note)
        .toBe("Fragile | Call before delivery");
    });

    it("an override note is still checked against Steadfast's limit", () => {
      const { input } = buildBookingInput(fixtureOrder(), { ...defaults, defaultNote: "Fragile" }, { note: "n".repeat(481) });
      expect(toCreateOrderPayload(input).fields.note).toEqual(expect.any(String));
    });

    it("the attempt number reaches the invoice; city and postal code join the address", () => {
      const order = fixtureOrder();
      order.shippingInfo = { ...order.shippingInfo, city: "Chattogram", postalCode: "4000", email: "r@example.com" };
      const { input } = buildBookingInput(order, defaults, {}, { attempt: 2 });
      expect(input.invoice).toBe("SL-1A2B3C4D-R1");
      expect(input.recipient).toEqual({
        name: "Rahim Uddin", phone: "+880 1712-345678", altPhone: null, email: "r@example.com",
        address: "House 12, Road 5, Dhanmondi, Dhaka-1209, Chattogram, 4000",
      });
      expect(input.exchange).toBe(false);
    });

    it("an order without items or a note sends neither", () => {
      const order = { ...fixtureOrder(), items: [] };
      order.shippingInfo = { ...order.shippingInfo, note: undefined };
      const { input } = buildBookingInput(order, defaults);
      expect(input.itemDescription).toBeUndefined();
      expect(input.totalLot).toBeUndefined();
      expect(input.note).toBeNull();
    });
  });

  it("6. a stored snapshot re-sends exactly the same parcel", () => {
    const { input } = buildBookingInput(fixtureOrder(), { ...defaults, defaultNote: "Fragile" }, { deliveryType: "hub" });
    const { payload } = toCreateOrderPayload(input);
    const snapshot = snapshotFromPayload(payload, input);
    expect(snapshot).toEqual({
      recipient: { name: "Rahim Uddin", phone: "01712345678", altPhone: null, email: null, address: payload.recipient_address },
      codAmount: 1060,
      note: "Fragile | Call before delivery",
      itemDescription: "2x T-Shirt (L)",
      totalLot: 2,
      deliveryType: "hub",
    });
    const again = inputFromSnapshot({ invoice: payload.invoice, ...snapshot });
    expect(again.defaultNote).toBeNull();
    expect(toCreateOrderPayload(again).payload).toEqual(payload);
  });

  it("6b. a minimal snapshot (no note, items, lot or alt phone) round-trips too", () => {
    const order = { ...fixtureOrder(), items: [] };
    order.shippingInfo = { ...order.shippingInfo, note: undefined };
    const { input } = buildBookingInput(order, defaults);
    const { payload } = toCreateOrderPayload(input);
    const snapshot = snapshotFromPayload(payload, { ...input, deliveryType: undefined });
    expect(snapshot).toMatchObject({ note: null, itemDescription: null, totalLot: null, deliveryType: "home" });
    expect(toCreateOrderPayload(inputFromSnapshot({ invoice: payload.invoice, ...snapshot })).payload).toEqual(payload);
  });

  describe("7. Pathao fields from capabilities (Sprint 3 Task 5)", () => {
    const PATHAO_CAPS = { stores: true, weightUnit: "kg", locations: true };
    const STEADFAST_CAPS = { stores: false, weightUnit: null, locations: false };
    const PATHAO_KEYS = ["storeId", "weightKg", "itemType", "deliverySpeed", "itemQuantity", "destination"];

    it("Pathao caps + store defaults fill weight, type, speed, quantity and a null destination", () => {
      const order = { ...fixtureOrder(), items: [{ name: "A", quantity: 2 }, { name: "B", quantity: 3 }] };
      const { input } = buildBookingInput(order, { ...defaults, defaultWeightKg: 1.5 }, {}, { capabilities: PATHAO_CAPS });
      expect(input).toMatchObject({
        storeId: null, weightKg: 1.5, itemType: "parcel", deliverySpeed: "normal", itemQuantity: 5, destination: null,
      });
    });

    it("without store defaults: 0.5 kg, parcel, normal; no items means quantity 1", () => {
      const { input } = buildBookingInput({ ...fixtureOrder(), items: [] }, {}, {}, { capabilities: PATHAO_CAPS });
      expect(input).toMatchObject({ weightKg: 0.5, itemType: "parcel", deliverySpeed: "normal", itemQuantity: 1 });
    });

    it("the store's own item type and speed defaults apply", () => {
      const { input } = buildBookingInput(fixtureOrder(), { defaultItemType: "document", defaultDeliverySpeed: "on_demand" }, {}, { capabilities: PATHAO_CAPS });
      expect(input).toMatchObject({ itemType: "document", deliverySpeed: "on_demand" });
    });

    it("overrides win over every default", () => {
      const destination = { cityId: 1, zoneId: 298, areaId: null, cityName: "Dhaka", zoneName: null, areaName: null, source: "staff" };
      const { input } = buildBookingInput(fixtureOrder(), { ...defaults, defaultWeightKg: 1.5 }, {
        storeId: "99", weightKg: 2, itemType: "document", deliverySpeed: "on_demand", itemQuantity: 7, destination,
      }, { capabilities: PATHAO_CAPS });
      expect(input).toMatchObject({ storeId: "99", weightKg: 2, itemType: "document", deliverySpeed: "on_demand", itemQuantity: 7, destination });
    });

    it("Steadfast caps (or none) add no Pathao keys, only prepaid and district", () => {
      for (const caps of [STEADFAST_CAPS, undefined]) {
        const opts = caps ? { capabilities: caps } : {};
        const { input } = buildBookingInput(fixtureOrder(), defaults, {}, opts);
        for (const k of PATHAO_KEYS) expect(input).not.toHaveProperty(k);
        expect(input.prepaid).toBe(false);
        expect(input.district).toBeNull();
        expect(toCreateOrderPayload(input).payload).toEqual(loadFixture("create_order.request").body);
      }
    });

    it("a paid order is prepaid; the district is the shipping city", () => {
      const order = { ...fixtureOrder(), paymentMethod: "sslcommerz", paymentStatus: "success" };
      order.shippingInfo = { ...order.shippingInfo, city: "Dhaka" };
      const { input } = buildBookingInput(order, defaults, {}, { capabilities: PATHAO_CAPS });
      expect(input.prepaid).toBe(true);
      expect(input.district).toBe("Dhaka");
    });

    it("inputFromSnapshot round-trips the six Pathao fields; a Steadfast document has none", () => {
      const pathao = {
        invoice: "INV-1", recipient: { name: "Rahim", phone: "01712345678", address: "House 1, Dhaka" }, codAmount: 100,
        storeId: "130820", weightKg: 1.5, itemType: "document", deliverySpeed: "on_demand", itemQuantity: 3,
        destination: { cityId: 1, zoneId: 298, areaId: 5, cityName: "Dhaka", zoneName: "Z", areaName: "A", source: "staff" },
      };
      const again = inputFromSnapshot(pathao);
      for (const k of PATHAO_KEYS) expect(again[k]).toEqual(pathao[k]);

      const steadfast = inputFromSnapshot({ invoice: "INV-2", recipient: {}, codAmount: 1, storeId: null, weightKg: null, itemQuantity: null });
      for (const k of PATHAO_KEYS) expect(steadfast).not.toHaveProperty(k);
    });

    it("a failed shipment asks for a retry only on the same provider (D8)", () => {
      const failedShipment = { _id: "f", provider: "steadfast" };
      expect(eligibilityReasons(fixtureOrder(), { bookable, failedShipment, provider: "pathao" })).toEqual([]);
      expect(codes(eligibilityReasons(fixtureOrder(), { bookable, failedShipment, provider: "steadfast" }))).toEqual(["RETRY_EXISTING"]);
    });
  });
});
