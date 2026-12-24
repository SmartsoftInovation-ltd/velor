import { describe, expect, it } from "vitest";
import { clientErrors, fieldMessage, initialForm, overridesFrom } from "./bookingForm";
import type { BookingPreview } from "../types";

const preview = (over: Partial<BookingPreview> = {}): BookingPreview => ({
  eligible: true,
  reasons: [],
  invoice: "INV-1001",
  codAmount: 1060,
  codOriginal: null,
  payload: { invoice: "INV-1001", cod_amount: 1060, note: "Call first", delivery_type: 0 },
  fields: {},
  warnings: [],
  ...over,
});

describe("initialForm", () => {
  it("maps delivery_type 1 to hub and reads COD and note from the preview", () => {
    expect(initialForm(preview({ payload: { delivery_type: 1, note: "Fragile" } }))).toEqual({
      codAmount: "1060", codReason: "", note: "Fragile", deliveryType: "hub",
    });
  });

  it("gives the defaults for a null payload", () => {
    expect(initialForm(preview({ payload: null, codAmount: null }))).toEqual({
      codAmount: "", codReason: "", note: "", deliveryType: "home",
    });
  });
});

describe("overridesFrom", () => {
  const initial = initialForm(preview());

  it("returns {} when nothing changed", () => {
    expect(overridesFrom({ ...initial }, initial)).toEqual({});
  });

  it("sends a changed COD as a number with its trimmed reason", () => {
    expect(overridesFrom({ ...initial, codAmount: "1000", codReason: "  bKash advance " }, initial))
      .toEqual({ codAmount: 1000, codReason: "bKash advance" });
  });

  it("treats the same amount written differently as unchanged", () => {
    expect(overridesFrom({ ...initial, codAmount: "1060.00" }, initial)).toEqual({});
  });

  it("sends a changed note alone as {note}", () => {
    expect(overridesFrom({ ...initial, note: "Leave at the gate" }, initial)).toEqual({ note: "Leave at the gate" });
  });

  it("sends a changed delivery type", () => {
    expect(overridesFrom({ ...initial, deliveryType: "hub" }, initial)).toEqual({ deliveryType: "hub" });
  });
});

describe("clientErrors", () => {
  const initial = initialForm(preview());
  const withReason = { ...initial, codReason: "bKash advance" };

  it("has no errors for the untouched form", () => {
    expect(clientErrors(initial, initial)).toEqual({});
  });

  it.each(["-1", "1000001", "abc", ""])("rejects the COD %j", (codAmount) => {
    expect(clientErrors({ ...withReason, codAmount }, initial).codAmount).toBe("Enter an amount from 0 to 1,000,000");
  });

  it("accepts 0 and 1,000,000", () => {
    expect(clientErrors({ ...withReason, codAmount: "0" }, initial)).toEqual({});
    expect(clientErrors({ ...withReason, codAmount: "1000000" }, initial)).toEqual({});
  });

  it("needs a reason when the COD changed", () => {
    expect(clientErrors({ ...initial, codAmount: "1000" }, initial).codReason).toBeTruthy();
    expect(clientErrors({ ...initial, codAmount: "1000", codReason: "   " }, initial).codReason).toBeTruthy();
    expect(clientErrors({ ...initial, codAmount: "1000", codReason: "bKash advance" }, initial)).toEqual({});
  });

  it("rejects a reason longer than 250 characters", () => {
    expect(clientErrors({ ...initial, codAmount: "1000", codReason: "a".repeat(251) }, initial).codReason).toBeTruthy();
    expect(clientErrors({ ...initial, codAmount: "1000", codReason: "a".repeat(250) }, initial)).toEqual({});
  });

  it("rejects a note longer than 480 characters", () => {
    expect(clientErrors({ ...initial, note: "n".repeat(481) }, initial).note)
      .toBe("Note is too long for Steadfast (max 480 characters)");
    expect(clientErrors({ ...initial, note: "n".repeat(480) }, initial)).toEqual({});
  });
});

describe("fieldMessage", () => {
  it("returns the first message for a key, or null", () => {
    const fields = { "recipient.phone": ["Phone must be 11 digits", "second"], note: "Too long" };
    expect(fieldMessage(fields, "recipient.phone")).toBe("Phone must be 11 digits");
    expect(fieldMessage(fields, "note")).toBe("Too long");
    expect(fieldMessage(fields, "codAmount")).toBeNull();
    expect(fieldMessage({ x: [] }, "x")).toBeNull();
  });
});
