import { describe, expect, it } from "vitest";
import {
  SHIPMENT_STATUSES, SHIPMENT_STATUS_LABELS, SHIPMENT_STATUS_TONES, SHIPMENT_BUCKET_LABELS, TONE_CLASSES,
  PROVIDER_STATUS_LABELS, RETURN_PROGRESS_LABELS, shipmentStatusMeta, bucketMeta, providerStatusLabel,
  returnProgressLabel, courierErrorText, providerName, unknownBookingLabel,
} from "./shipmentMeta";

describe("shipmentMeta", () => {
  it("labels and tones every shipment status", () => {
    expect(SHIPMENT_STATUSES).toHaveLength(11);
    for (const s of SHIPMENT_STATUSES) {
      expect(SHIPMENT_STATUS_LABELS[s]).toBeTruthy();
      expect(Object.keys(TONE_CLASSES)).toContain(SHIPMENT_STATUS_TONES[s]);
    }
  });

  it("resolves a known status", () => {
    const m = shipmentStatusMeta("awaiting_approval");
    expect(m.label).toBe("Awaiting confirmation");
    expect(m.tone).toBe("warning");
    expect(m.pill).toBe(TONE_CLASSES.warning.pill);
  });

  it("falls back to exception for unknown status", () => {
    for (const v of ["teleported", undefined, null]) {
      const m = shipmentStatusMeta(v);
      expect(m.label).toBe("Needs attention");
      expect(m.tone).toBe("attention");
    }
  });

  it("labels all 7 buckets", () => {
    expect(Object.keys(SHIPMENT_BUCKET_LABELS)).toHaveLength(7);
    for (const l of Object.values(SHIPMENT_BUCKET_LABELS)) expect(l).toBeTruthy();
    expect(bucketMeta("final").label).toBe("Completed");
    expect(bucketMeta("nope").label).toBe("Needs attention");
  });

  it("provider status labels", () => {
    const keys = Object.keys(PROVIDER_STATUS_LABELS);
    expect(keys).toHaveLength(12);
    for (const k of keys.filter((k) => k.endsWith("_approval_pending")))
      expect(PROVIDER_STATUS_LABELS[k as keyof typeof PROVIDER_STATUS_LABELS]).toContain("awaiting confirmation");
    expect(providerStatusLabel("weird")).toBe("Needs attention");
    expect(providerStatusLabel("")).toBe("Needs attention");
  });

  it("return progress labels", () => {
    const keys = Object.keys(RETURN_PROGRESS_LABELS);
    expect(keys).toHaveLength(6);
    for (const k of keys) {
      expect(/proccessing|rider_assigned|received/.test(k)).toBe(true);
      expect(RETURN_PROGRESS_LABELS[k as keyof typeof RETURN_PROGRESS_LABELS]).toBeTruthy();
    }
    expect(returnProgressLabel("cancelled_return_processing")).toBeNull();
    expect(returnProgressLabel("cancelled_return_received")).toContain("stock-in");
  });

  it("error text", () => {
    expect(courierErrorText("COURIER_RATE_LIMITED")).toContain("60 minutes");
    expect(courierErrorText("NOPE", "Fallback")).toBe("Fallback");
    expect(courierErrorText(undefined)).toBe("Something went wrong with the courier. Try again.");
  });

  it("names the courier provider", () => {
    expect(providerName("steadfast")).toBe("Steadfast");
    expect(providerName("pathao")).toBe("Pathao");
    expect(providerName("other")).toBe("the courier");
    expect(providerName(null)).toBe("the courier");
  });

  it("injects the provider into the unknown-booking text", () => {
    expect(unknownBookingLabel("steadfast")).toBe("Checking with Steadfast");
    expect(unknownBookingLabel("pathao")).toBe("Checking with Pathao");
    expect(unknownBookingLabel(undefined)).toBe("Checking with the courier");
  });
});
