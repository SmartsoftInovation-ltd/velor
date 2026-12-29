import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import FeatureGate, { isFeatureEnabled } from "./FeatureGate";

const features = { sms: true, email: true, sslcommerz: false, couriers: { pathao: false, steadfast: true }, cloudinary: false, ai: false, courierEnabled: true };
let current: typeof features | null = features;
vi.mock("../../context/AuthContext", () => ({ useAuth: () => ({ features: current }) }));

describe("FeatureGate", () => {
  it("reads nested feature flags", () => {
    expect(isFeatureEnabled(features, "sms")).toBe(true);
    expect(isFeatureEnabled(features, "couriers.pathao")).toBe(false);
    expect(isFeatureEnabled(features, "couriers.steadfast")).toBe(true);
  });

  it("couriers means at least one courier is configured", () => {
    expect(isFeatureEnabled(features, "couriers")).toBe(true);
    expect(isFeatureEnabled({ ...features, couriers: { pathao: false, steadfast: false } }, "couriers")).toBe(false);
  });

  it("treats a missing feature list (older API) as enabled", () => {
    expect(isFeatureEnabled(null, "sms")).toBe(true);
  });

  it("courierV2 is on only when the flag is exactly true, and off without a feature list", () => {
    expect(isFeatureEnabled({ ...features, courierV2: true }, "courierV2")).toBe(true);
    expect(isFeatureEnabled(features, "courierV2")).toBe(false);
    expect(isFeatureEnabled({ ...features, courierV2: false }, "courierV2")).toBe(false);
    expect(isFeatureEnabled(null, "courierV2")).toBe(false);
  });

  it("the courier switch (courierEnabled) turns every courier flag off unless it is exactly true", () => {
    const on = { ...features, courierV2: true, couriers: { pathao: true, steadfast: true } };
    for (const off of [{ ...on, courierEnabled: false }, { ...on, courierEnabled: undefined }]) {
      expect(isFeatureEnabled(off, "courierEnabled")).toBe(false);
      expect(isFeatureEnabled(off, "couriers")).toBe(false);
      expect(isFeatureEnabled(off, "couriers.steadfast")).toBe(false);
      expect(isFeatureEnabled(off, "courierV2")).toBe(false);
      expect(isFeatureEnabled(off, "sms")).toBe(true);
    }
    expect(isFeatureEnabled(null, "courierEnabled")).toBe(false);
    expect(isFeatureEnabled(on, "courierEnabled")).toBe(true);
    expect(isFeatureEnabled(on, "courierV2")).toBe(true);
  });

  it("renders the page when the integration is configured", () => {
    current = features;
    render(<FeatureGate feature="sms" label="SMS"><p>send sms page</p></FeatureGate>);
    expect(screen.getByText("send sms page")).toBeInTheDocument();
  });

  it("explains instead of rendering when the integration is not configured", () => {
    current = features;
    render(<FeatureGate feature="couriers.pathao" label="Pathao courier"><p>courier page</p></FeatureGate>);
    expect(screen.queryByText("courier page")).not.toBeInTheDocument();
    expect(screen.getByText(/pathao courier is not configured/i)).toBeInTheDocument();
  });
});
