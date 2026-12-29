import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import BulkConfirmModal, { oneByOneText } from "./BulkConfirmModal";
import { courierApi } from "../api";
import type { ConnectedCourier, CourierCapabilities, ReadyOrder } from "../types";

vi.mock("../api", async (importActual) => {
  const actual = await importActual<typeof import("../api")>();
  return { ...actual, courierApi: { courierStores: vi.fn() } };
});
vi.mock("../../../hooks/useIsMobile", () => ({ default: () => false }));

const api = vi.mocked(courierApi);

const caps = (over: Partial<CourierCapabilities> = {}): CourierCapabilities => ({
  cancel: true, sandbox: false, bulk: "async", bulkMax: 500, returnRequest: "recall", chargeQuote: false, balance: true, payouts: true,
  webhookAuth: "urlToken", weightUnit: null, statusSource: "poll", locations: false, stores: false, invoiceLookup: true, ...over,
});
const pathao: ConnectedCourier = {
  provider: "pathao", label: "Pathao", environment: "live", isDefault: false,
  capabilities: caps({ bulk: "queued", bulkMax: 200, locations: true, stores: true, invoiceLookup: false, statusSource: "webhook" }),
  defaults: { storeId: "130820", weightKg: 0.5, itemType: "parcel", deliverySpeed: "normal" },
};
const steadfast: ConnectedCourier = { provider: "steadfast", label: "Steadfast", environment: null, isDefault: true, capabilities: caps(), defaults: null };

const row = (i: number): ReadyOrder => ({
  orderId: `o${i}`, invoiceId: `INV-${i}`, orderStatus: "Confirmed", paymentStatus: "pending",
  recipient: { name: "Rahima", phone: "01711000000", address: "Mirpur 10, Dhaka" }, codAmount: 1000, itemsCount: 1,
  createdAt: "2026-12-20T05:00:00.000Z", eligible: true, reasons: [], fields: {}, retryShipmentId: null,
});
const rows = (n: number) => Array.from({ length: n }, (_, i) => row(i + 1));

const setup = (props: Partial<React.ComponentProps<typeof BulkConfirmModal>> = {}) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onStart = vi.fn();
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={client}>
      <BulkConfirmModal rows={rows(2)} onCancel={() => {}} onStart={onStart} starting={false} {...props} />
    </QueryClientProvider>,
  );
  return { onStart, user };
};

describe("BulkConfirmModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.courierStores.mockResolvedValue({
      stores: [{ storeId: 130820, name: "Main Warehouse", address: "Mirpur 10", active: true, cityId: 1, zoneId: 298, isDefault: true, isDefaultReturn: true }],
      cachedAt: "2026-12-29T07:00:00.000Z",
    });
  });

  it("Pathao: shows the courier's defaults and the two notes", async () => {
    setup({ courier: pathao, rows: rows(200) });
    expect(screen.getByRole("dialog", { name: "Book 200 orders with Pathao" })).toBeInTheDocument();
    await screen.findByRole("option", { name: "Main Warehouse — Mirpur 10" });
    expect(screen.getByLabelText("Pickup store")).toHaveValue("130820");
    expect(screen.getByLabelText("Weight")).toHaveValue("0.5");
    expect(screen.getByRole("radio", { name: "Parcel" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Normal (48 h)" })).toBeChecked();
    expect(screen.getByText("Orders without a zone use Pathao's address matching.")).toBeInTheDocument();
    expect(screen.getByText("One by one at about 60 a minute: 200 orders take about 4 minutes.")).toBeInTheDocument();
    expect(api.courierStores).toHaveBeenCalledWith("pathao");
  });

  it("Start sends the store-wide options", async () => {
    const { onStart, user } = setup({ courier: pathao });
    await screen.findByRole("option", { name: "Main Warehouse — Mirpur 10" });
    await user.click(screen.getByRole("button", { name: "Start" }));
    expect(onStart).toHaveBeenCalledWith({ storeId: "130820", weightKg: 0.5, itemType: "parcel", deliverySpeed: "normal" });
  });

  it("a changed choice goes into the options", async () => {
    const { onStart, user } = setup({ courier: pathao });
    const weight = screen.getByLabelText("Weight");
    await user.clear(weight);
    await user.type(weight, "2");
    await user.click(screen.getByRole("radio", { name: "On demand (12 h)" }));
    await user.click(screen.getByRole("button", { name: "Start" }));
    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ weightKg: 2, deliverySpeed: "on_demand" }));
  });

  // Review L4: the same rule as one booking (and the server): under 0.5 kg is sent, the server raises it
  it("a weight under 0.5 kg is allowed and sent as typed", async () => {
    const { onStart, user } = setup({ courier: pathao });
    const weight = screen.getByLabelText("Weight");
    await user.clear(weight);
    await user.type(weight, "0.4");
    expect(screen.getByRole("button", { name: "Start" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Start" }));
    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ weightKg: 0.4 }));
  });

  it("a weight over 10 kg disables Start", async () => {
    const { user } = setup({ courier: pathao });
    const weight = screen.getByLabelText("Weight");
    await user.clear(weight);
    await user.type(weight, "11");
    expect(weight).toHaveAccessibleDescription(/Pathao takes up to 10 kg per parcel/);
    expect(screen.getByRole("button", { name: "Start" })).toBeDisabled();
  });

  it("Steadfast is unchanged: no Pathao fields, Start sends no options", async () => {
    const { onStart, user } = setup({ courier: steadfast });
    expect(screen.getByRole("dialog", { name: "Book 2 orders with Steadfast" })).toBeInTheDocument();
    expect(screen.getByText("We'll book them in groups. You can close this window; booking continues.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Weight")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Start" }));
    expect(onStart).toHaveBeenCalledWith();
    expect(api.courierStores).not.toHaveBeenCalled();
  });

  it("without a courier it reads as Steadfast, as before", () => {
    setup();
    expect(screen.getByRole("dialog", { name: "Book 2 orders with Steadfast" })).toBeInTheDocument();
  });

  it("time estimate", () => {
    expect(oneByOneText(1)).toBe("One by one at about 60 a minute: 1 order takes about 1 minute.");
    expect(oneByOneText(61)).toBe("One by one at about 60 a minute: 61 orders take about 2 minutes.");
  });
});
