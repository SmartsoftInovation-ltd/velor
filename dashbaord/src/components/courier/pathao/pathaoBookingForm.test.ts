import { describe, expect, it } from "vitest";
import { codRoundingNote, initialPathaoForm, pathaoErrors, pathaoOverrides, type PathaoForm } from "./pathaoBookingForm";
import type { PathaoBookingDefaults } from "../types";

const defaults: PathaoBookingDefaults = {
  storeId: "130820", weightKg: 0.5, itemType: "parcel", deliverySpeed: "normal", itemQuantity: 1,
  destination: { cityId: 1, zoneId: null, areaId: null, cityName: "Dhaka", zoneName: null, areaName: null, source: "auto" },
};
const initial = initialPathaoForm(defaults);
const form = (o: Partial<PathaoForm>): PathaoForm => ({ ...initial, ...o });

describe("initialPathaoForm", () => {
  it("turns the preview's booking block into form strings", () => {
    expect(initial).toEqual({
      storeId: "130820", weightKg: "0.5", itemType: "parcel", deliverySpeed: "normal", itemQuantity: "1", destination: defaults.destination,
    });
  });

  it("an unset store is an empty choice", () => {
    expect(initialPathaoForm({ ...defaults, storeId: null }).storeId).toBe("");
  });
});

describe("pathaoErrors", () => {
  it("passes the defaults", () => {
    expect(pathaoErrors(initial)).toEqual({});
  });

  it("asks for a pickup store", () => {
    expect(pathaoErrors(form({ storeId: "" }))).toEqual({ storeId: "Choose a pickup store" });
  });

  it.each([
    ["10", undefined],
    ["10.01", "Pathao takes up to 10 kg per parcel"],
    ["0.4", undefined],
    ["1.234", "Use at most 2 decimals"],
    ["", "Enter a weight in kg"],
    ["abc", "Enter a weight in kg"],
    ["-1", "Enter a weight in kg"],
    ["2.5", undefined],
    [" 2.25 ", undefined],
  ])("weight %j → %s", (weightKg, message) => {
    expect(pathaoErrors(form({ weightKg })).weightKg).toBe(message);
  });

  it.each([["0"], [""], ["1.5"], ["x"], ["-2"]])("quantity %j is refused", (itemQuantity) => {
    expect(pathaoErrors(form({ itemQuantity })).itemQuantity).toBe("Enter a whole number of at least 1");
  });

  it("a missing zone is not an error (Pathao matches it from the address)", () => {
    expect(pathaoErrors(form({ destination: null }))).toEqual({});
  });
});

describe("pathaoOverrides", () => {
  // Review M2: the destination shown (even the suggestion) is always sent, so it is what is booked
  it("an unchanged form sends only the destination it shows", () => {
    expect(pathaoOverrides(initial, initial)).toEqual({ destination: defaults.destination });
    expect(pathaoOverrides(form({ weightKg: "0.50" }), initial)).toEqual({ destination: defaults.destination });
    const none = form({ destination: null });
    expect(pathaoOverrides(none, none)).toEqual({});
  });

  it("a cleared suggestion is sent as null (Pathao matches the address)", () => {
    expect(pathaoOverrides(form({ destination: null }), initial)).toEqual({ destination: null });
  });

  it("sends only the changed keys, as numbers where the server wants numbers", () => {
    const shown = { destination: defaults.destination };
    expect(pathaoOverrides(form({ weightKg: "2" }), initial)).toEqual({ weightKg: 2, ...shown });
    expect(pathaoOverrides(form({ itemQuantity: "3", itemType: "document", deliverySpeed: "on_demand", storeId: "7" }), initial))
      .toEqual({ itemQuantity: 3, itemType: "document", deliverySpeed: "on_demand", storeId: "7", ...shown });
  });

  it("sends a weight under 0.5 as typed (the server raises it)", () => {
    expect(pathaoOverrides(form({ weightKg: "0.3" }), initial)).toEqual({ weightKg: 0.3, destination: defaults.destination });
  });

  it("sends a changed destination with source staff", () => {
    const destination = { cityId: 1, zoneId: 52, areaId: null, cityName: "Dhaka", zoneName: "Banani", areaName: null, source: "staff" as const };
    expect(pathaoOverrides(form({ destination }), initial)).toEqual({ destination });
  });
});

describe("codRoundingNote", () => {
  it("names the original amount when it is not whole", () => {
    expect(codRoundingNote(1249.5)).toBe("Rounded from ৳1,249.50");
  });

  it("is null for a whole amount", () => {
    expect(codRoundingNote(1250)).toBeNull();
  });
});
