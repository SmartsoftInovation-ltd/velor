import type { BookOverrides, BookingPreview, DeliveryType, FieldErrors } from "../types";

// Steadfast's limits (S4), mirrored from the backend mapper so the form can stop a request it would reject
export const COD_MAX = 1_000_000;
export const COD_REASON_MAX = 250;
export const NOTE_MAX = 480;
export const ADDRESS_MAX = 490;

export type BookingForm = { codAmount: string; codReason: string; note: string; deliveryType: DeliveryType };

export const initialForm = (p: BookingPreview): BookingForm => {
  const payload = p.payload ?? {};
  return {
    codAmount: p.codAmount == null ? "" : String(p.codAmount),
    codReason: "",
    note: typeof payload.note === "string" ? payload.note : "",
    deliveryType: payload.delivery_type === 1 ? "hub" : "home",
  };
};

// "" would read as 0 through Number(), so an empty box is not a number here
const toAmount = (value: string): number | null => {
  const text = value.trim();
  if (text === "") return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
};

// "1060" and "1060.00" are the same amount; only a real change is an override
export const codChanged = (form: BookingForm, initial: BookingForm): boolean => {
  const now = toAmount(form.codAmount);
  const was = toAmount(initial.codAmount);
  if (now !== null && was !== null) return now !== was;
  return form.codAmount.trim() !== initial.codAmount.trim();
};

export const overridesFrom = (form: BookingForm, initial: BookingForm): BookOverrides => {
  const out: BookOverrides = {};
  const amount = toAmount(form.codAmount);
  if (codChanged(form, initial) && amount !== null) {
    out.codAmount = amount;
    out.codReason = form.codReason.trim();
  }
  if (form.note !== initial.note) out.note = form.note;
  if (form.deliveryType !== initial.deliveryType) out.deliveryType = form.deliveryType;
  return out;
};

export const clientErrors = (form: BookingForm, initial: BookingForm): FieldErrors => {
  const errors: FieldErrors = {};
  const amount = toAmount(form.codAmount);
  if (amount === null || amount < 0 || amount > COD_MAX) errors.codAmount = "Enter an amount from 0 to 1,000,000";
  if (codChanged(form, initial)) {
    const reason = form.codReason.trim();
    if (!reason) errors.codReason = "Say why the amount changed";
    else if (reason.length > COD_REASON_MAX) errors.codReason = `Keep the reason under ${COD_REASON_MAX} characters`;
  }
  if (form.note.length > NOTE_MAX) errors.note = "Note is too long for Steadfast (max 480 characters)";
  return errors;
};

export const fieldMessage = (fields: FieldErrors, key: string): string | null => {
  const value = fields[key];
  if (Array.isArray(value)) return typeof value[0] === "string" ? value[0] : null;
  return typeof value === "string" && value ? value : null;
};
