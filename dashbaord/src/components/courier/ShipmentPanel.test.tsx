import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router";
import ShipmentPanel from "./ShipmentPanel";
import OrderView from "../../pages/Order/OrderView";
import { courierApi } from "./api";
import { ck } from "./queryKeys";
import axiosSecure from "../../hooks/useAxiosSecure";
import type { Shipment } from "./types";

vi.mock("./api", async (importActual) => {
  const actual = await importActual<typeof import("./api")>();
  return { ...actual, courierApi: { byOrder: vi.fn() } };
});
const flags = vi.hoisted(() => ({ add: true, courierV2: true }));
vi.mock("../../hooks/usePermission", () => ({
  usePermission: (_m: string, action: string) => (action === "add" ? flags.add : true),
}));
vi.mock("../routes/FeatureGate", () => ({ useFeature: (name: string) => name === "courierEnabled" || flags.courierV2 }));
vi.mock("./booking/BookOrderModal", () => ({
  default: (p: { orderId: string; retryShipmentId?: string; onBooked?: () => void; onClose: () => void }) => (
    <div role="dialog" aria-label="book-modal" data-order={p.orderId} data-retry={p.retryShipmentId ?? ""}>
      <button type="button" onClick={p.onBooked}>mock booked</button>
    </div>
  ),
}));
vi.mock("../../hooks/useAxiosSecure", () => ({ default: { get: vi.fn(), patch: vi.fn() } }));
vi.mock("../common/PageMeta", () => ({ default: () => null }));
vi.mock("../common/PageBreadCrumb", () => ({ default: () => null }));
vi.mock("../tables/OrderTable/OrderStatus", () => ({ default: () => <span>order-status</span> }));
vi.mock("../tables/OrderTable/OrderStickerModal", () => ({ default: () => null }));

const api = vi.mocked(courierApi);
const ORDER = "order-1";

const shipment = (over: Partial<Shipment> = {}): Shipment => ({
  id: "ship-1", orderId: ORDER, invoice: "INV-1001", provider: "steadfast", status: "booked", bucket: "booked",
  providerStatus: "in_review", consignmentId: "1424107", trackingCode: "15BAEB8A",
  trackingUrl: "https://steadfast.com.bd/t/15BAEB8A",
  recipient: { name: "Rahima Akter", phone: "01711000000", address: "Dhanmondi" }, codAmount: 1060, codCollected: null,
  deliveryCharge: null, deliveryType: "home",
  flags: { cancelRequested: false, providerCancelRequest: null, returnStatus: null, returnProgress: null, stale: false },
  serviceAlert: null, error: null,
  actions: { canRefresh: true, canRetry: false, canCancelRequest: false, canRecall: false, canReceive: false },
  lastSyncedAt: null, createdAt: "2026-12-24T07:00:00.000Z", createdBy: null, returnReceivedAt: null,
  ...over,
});

const setup = (props: Partial<React.ComponentProps<typeof ShipmentPanel>> = {}, client?: QueryClient) => {
  const qc = client ?? new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onPrintSticker = vi.fn();
  const user = userEvent.setup();
  const utils = render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <ShipmentPanel orderId={ORDER} invoiceId="INV-1001" orderStatus="Confirmed" onPrintSticker={onPrintSticker} {...props} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...utils, qc, user, onPrintSticker };
};

beforeEach(() => {
  vi.clearAllMocks();
  flags.add = true;
  flags.courierV2 = true;
});

describe("ShipmentPanel", () => {
  it("T9: the panel's buttons name the properties they transition, never transition-all", async () => {
    api.byOrder.mockResolvedValue({ items: [shipment({ status: "failed", bucket: null, consignmentId: null, trackingCode: null,
      trackingUrl: null, actions: { canRefresh: false, canRetry: true, canCancelRequest: false, canRecall: false, canReceive: false } })] });
    setup();
    const retry = await screen.findByRole("button", { name: "Retry" });
    expect(retry.className).not.toMatch(/transition-all/);
    expect(retry.className).toMatch(/transition-\[/);
  });

  it("T9: renders inside a router like the real order page, so View timeline is offered", async () => {
    api.byOrder.mockResolvedValue({ items: [shipment()] });
    setup();
    expect(await screen.findByRole("button", { name: "View timeline" })).toBeInTheDocument();
  });

  it("offers Book on a bookable order with no shipment, and opens the modal with the order id", async () => {
    api.byOrder.mockResolvedValue({ items: [] });
    const { user } = setup();
    expect(await screen.findByText("Not booked with Steadfast yet.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Book with Steadfast" }));
    const dialog = screen.getByRole("dialog", { name: "book-modal" });
    expect(dialog).toHaveAttribute("data-order", ORDER);
    expect(dialog).toHaveAttribute("data-retry", "");
  });

  it("hides Book without the add permission", async () => {
    flags.add = false;
    api.byOrder.mockResolvedValue({ items: [] });
    setup();
    await screen.findByText("Not booked with Steadfast yet.");
    expect(screen.queryByRole("button", { name: "Book with Steadfast" })).toBeNull();
  });

  it("shows the hint and no button for a Pending order", async () => {
    api.byOrder.mockResolvedValue({ items: [] });
    setup({ orderStatus: "Pending" });
    expect(await screen.findByText("Confirm the order to book it.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Book with Steadfast" })).toBeNull();
  });

  it("shows no Book button for an order below the bookable statuses", async () => {
    api.byOrder.mockResolvedValue({ items: [] });
    setup({ orderStatus: "Processing" });
    await screen.findByText("Not booked with Steadfast yet.");
    expect(screen.queryByRole("button", { name: "Book with Steadfast" })).toBeNull();
  });

  it("keeps ids and last update outside the live region", async () => {
    api.byOrder.mockResolvedValue({ items: [shipment({ lastSyncedAt: "2026-12-24T07:00:00.000Z" })] });
    setup();
    await screen.findByText("Booked");
    const live = screen.getByTestId("shipment-panel").querySelector("[aria-live='polite']") as HTMLElement;
    expect(within(live).queryByText("1424107")).toBeNull();
    expect(within(live).queryByText("Last update")).toBeNull();
  });

  it("clears Copied after 2 s so the next copy is announced", async () => {
    api.byOrder.mockResolvedValue({ items: [shipment()] });
    const { user } = setup();
    vi.spyOn(navigator.clipboard, "writeText");
    await user.click(await screen.findByRole("button", { name: "Copy tracking code" }));
    expect(await screen.findByText("Copied")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("Copied")).toBeNull(), { timeout: 3000 });
  });

  it("shows a booked shipment with ids, copy, link and COD", async () => {
    api.byOrder.mockResolvedValue({ items: [shipment()] });
    const { user } = setup();
    // user-event installs its own clipboard stub; spy on it
    const writeText = vi.spyOn(navigator.clipboard, "writeText");
    expect(await screen.findByText("Booked")).toBeInTheDocument();
    expect(screen.getByText("1424107")).toBeInTheDocument();
    expect(screen.getByText("15BAEB8A")).toBeInTheDocument();
    expect(screen.getByText("৳1,060")).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /Open in Steadfast/ });
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link).toHaveAttribute("target", "_blank");
    await user.click(screen.getByRole("button", { name: "Copy tracking code" }));
    expect(writeText).toHaveBeenCalledWith("15BAEB8A");
    expect(await screen.findByText("Copied")).toBeInTheDocument();
  });

  it("omits the link without a trackingUrl, and shows the delivery charge when set", async () => {
    api.byOrder.mockResolvedValue({ items: [shipment({ trackingUrl: null, deliveryCharge: 60 })] });
    setup();
    await screen.findByText("Booked");
    expect(screen.queryByRole("link", { name: /Open in Steadfast/ })).toBeNull();
    expect(screen.getByText("৳60")).toBeInTheDocument();
  });

  it("shows unknown_booking as being checked, with the stalled message in an alert, never as booked", async () => {
    api.byOrder.mockResolvedValue({
      items: [shipment({ status: "unknown_booking", bucket: null, consignmentId: null, trackingCode: null, trackingUrl: null,
        error: { code: "STALLED", message: "Steadfast has not confirmed this booking." } })],
    });
    setup();
    expect((await screen.findAllByText(/Checking with Steadfast/)).length).toBeGreaterThan(0);
    expect(screen.getByText("Checking with Steadfast. This finishes by itself.")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Steadfast has not confirmed this booking.");
    expect(screen.queryByText("Booked")).toBeNull();
    expect(screen.queryByRole("button", { name: "Book with Steadfast" })).toBeNull();
  });

  it("shows the error on a failed shipment and Retry opens the modal with retryShipmentId", async () => {
    api.byOrder.mockResolvedValue({
      items: [shipment({ status: "failed", bucket: null, consignmentId: null, trackingCode: null, trackingUrl: null,
        error: { code: "COURIER_VALIDATION_FAILED", message: "Phone number is invalid." },
        actions: { canRefresh: false, canRetry: true, canCancelRequest: false, canRecall: false, canReceive: false } })],
    });
    const { user } = setup();
    expect(await screen.findByRole("alert")).toHaveTextContent("Phone number is invalid.");
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(screen.getByRole("dialog", { name: "book-modal" })).toHaveAttribute("data-retry", "ship-1");
  });

  it("has no Retry when canRetry is false", async () => {
    api.byOrder.mockResolvedValue({
      items: [shipment({ status: "failed", bucket: null, error: { code: "X", message: "Nope." } })],
    });
    setup();
    await screen.findByRole("alert");
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("shows the Steadfast service alert", async () => {
    api.byOrder.mockResolvedValue({ items: [shipment({ serviceAlert: { code: null, message: "Delays in Dhaka." } })] });
    setup();
    expect(await screen.findByText("Steadfast says: Delays in Dhaka.")).toBeInTheDocument();
  });

  it("prints the sticker when there is a tracking code", async () => {
    api.byOrder.mockResolvedValue({ items: [shipment()] });
    const { user, onPrintSticker } = setup();
    await user.click(await screen.findByRole("button", { name: "Print sticker" }));
    expect(onPrintSticker).toHaveBeenCalled();
  });

  it("offers Book again when the latest shipment is cancelled", async () => {
    api.byOrder.mockResolvedValue({ items: [shipment({ status: "cancelled", bucket: null })] });
    setup();
    expect(await screen.findByText("Not booked with Steadfast yet.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Book with Steadfast" })).toBeInTheDocument();
  });

  it("shows a busy skeleton while loading", () => {
    api.byOrder.mockReturnValue(new Promise(() => undefined));
    setup();
    expect(screen.getByTestId("shipment-panel").querySelector("[aria-busy='true']")).not.toBeNull();
  });

  it("shows an error with Try again that refetches", async () => {
    api.byOrder.mockRejectedValueOnce(new Error("boom")).mockResolvedValue({ items: [shipment()] });
    const { user } = setup();
    expect(await screen.findByText("Could not load the shipment.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Booked")).toBeInTheDocument();
    expect(api.byOrder).toHaveBeenCalledTimes(2);
  });

  it("keeps the shown shipment when a refetch fails", async () => {
    api.byOrder.mockResolvedValueOnce({ items: [shipment()] }).mockRejectedValue(new Error("boom"));
    const { qc } = setup();
    await screen.findByText("Booked");
    await act(async () => { await qc.refetchQueries({ queryKey: ck.byOrder(ORDER) }); });
    expect(screen.getByText("1424107")).toBeInTheDocument();
    expect(screen.queryByText("Could not load the shipment.")).toBeNull();
  });

  it("follows a socket-style cache update inside the live region", async () => {
    api.byOrder.mockResolvedValue({ items: [shipment({ status: "booking", bucket: null, consignmentId: null, trackingCode: null, trackingUrl: null })] });
    const { qc } = setup();
    await screen.findByText("Booking…");
    act(() => { qc.setQueryData(ck.byOrder(ORDER), { items: [shipment({ status: "booked" })] }); });
    expect(await screen.findByText("Booked")).toBeInTheDocument();
    const live = screen.getByTestId("shipment-panel").querySelector("[aria-live='polite']") as HTMLElement;
    expect(within(live).getByText("Booked")).toBeInTheDocument();
  });
});

describe("OrderView delivery section", () => {
  const order = {
    _id: ORDER, invoiceId: "INV-1001", orderStatus: "Confirmed", createdAt: "2026-12-24T07:00:00.000Z",
    deliveryCharge: { name: "Inside Dhaka", deliveryCharge: 60 },
    courier: { name: "Pathao", trackingId: "PTH-777", status: "pending" },
    items: [], shippingInfo: {},
  };
  const renderView = () => {
    vi.mocked(axiosSecure.get).mockResolvedValue({ data: { data: order } });
    api.byOrder.mockResolvedValue({ items: [] });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[`/order/${ORDER}`]}>
          <Routes><Route path="/order/:id" element={<OrderView />} /></Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  };

  it("keeps the old Courier fields when courierV2 is off", async () => {
    flags.courierV2 = false;
    renderView();
    expect(await screen.findByText("Tracking ID")).toBeInTheDocument();
    expect(screen.getByText("PTH-777")).toBeInTheDocument();
    expect(screen.queryByTestId("shipment-panel")).toBeNull();
  });

  it("swaps them for the Shipment panel when courierV2 is on", async () => {
    flags.courierV2 = true;
    renderView();
    expect(await screen.findByTestId("shipment-panel")).toBeInTheDocument();
    expect(screen.queryByText("Tracking ID")).toBeNull();
    expect(screen.getByText("Inside Dhaka")).toBeInTheDocument();
  });
});
