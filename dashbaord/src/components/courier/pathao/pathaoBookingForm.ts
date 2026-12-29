import type { BookOverrides, FieldErrors, PathaoBookingDefaults, PathaoDeliverySpeed, PathaoDestination, PathaoItemType } from "../types";

// Pathao's limits (field-validation.md), mirrored so the form can stop a request the server would refuse
export const WEIGHT_MIN = 0.5;
export const WEIGHT_MAX = 10;

export type PathaoForm = {
  storeId: string; weightKg: string; itemType: PathaoItemType; deliverySpeed: PathaoDeliverySpeed; itemQuantity: string;
  destination: PathaoDestination | null;
};

export const initialPathaoForm = (b: PathaoBookingDefaults): PathaoForm => ({
  storeId: b.storeId ?? "",
  weightKg: String(b.weightKg),
  itemType: b.itemType,
  deliverySpeed: b.deliverySpeed,
  itemQuantity: String(b.itemQuantity),
  destination: b.destination,
});

// A plain decimal ("2", "2.5", ".5"); "", "1e3" and "-1" are not a weight
const DECIMAL = /^(\d+(\.\d*)?|\.\d+)$/;
const toWeight = (value: string): number | null => {
  const text = value.trim();
  return DECIMAL.test(text) ? Number(text) : null;
};
const toQuantity = (value: string): number | null => {
  const text = value.trim();
  return /^\d+$/.test(text) && Number(text) >= 1 ? Number(text) : null;
};

export const pathaoErrors = (f: PathaoForm): FieldErrors => {
  const errors: FieldErrors = {};
  if (!f.storeId.trim()) errors.storeId = "Choose a pickup store";
  const weight = toWeight(f.weightKg);
  if (weight === null) errors.weightKg = "Enter a weight in kg";
  else if (weight > WEIGHT_MAX) errors.weightKg = "Pathao takes up to 10 kg per parcel";
  else if (/\.\d{3,}$/.test(f.weightKg.trim())) errors.weightKg = "Use at most 2 decimals";
  // under 0.5 is not an error: the server raises it to Pathao's minimum
  if (toQuantity(f.itemQuantity) === null) errors.itemQuantity = "Enter a whole number of at least 1";
  // no zone is allowed: Pathao matches it from the address
  return errors;
};

const samePlace = (a: PathaoDestination | null, b: PathaoDestination | null) =>
  (a?.cityId ?? null) === (b?.cityId ?? null) && (a?.zoneId ?? null) === (b?.zoneId ?? null) && (a?.areaId ?? null) === (b?.areaId ?? null);

// Only what staff changed; "0.50" and "0.5" are the same weight
export const pathaoOverrides = (f: PathaoForm, initial: PathaoForm): BookOverrides => {
  const out: BookOverrides = {};
  if (f.storeId.trim() !== initial.storeId.trim() && f.storeId.trim()) out.storeId = f.storeId.trim();
  const weight = toWeight(f.weightKg);
  if (weight !== null && weight !== toWeight(initial.weightKg)) out.weightKg = weight;
  if (f.itemType !== initial.itemType) out.itemType = f.itemType;
  if (f.deliverySpeed !== initial.deliverySpeed) out.deliverySpeed = f.deliverySpeed;
  const quantity = toQuantity(f.itemQuantity);
  if (quantity !== null && quantity !== toQuantity(initial.itemQuantity)) out.itemQuantity = quantity;
  // a cleared destination is not sent: the server then uses Pathao's address matching
  if (f.destination && !samePlace(f.destination, initial.destination)) out.destination = f.destination;
  return out;
};

// Pathao takes whole taka for COD; say what the order's amount was before rounding
export const codRoundingNote = (cod: number): string | null => {
  if (!Number.isFinite(cod) || Number.isInteger(cod)) return null;
  return `Rounded from ৳${cod.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};
