import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import ShipmentDetailModal from "./ShipmentDetailModal";
import ShipmentPanel from "./ShipmentPanel";
import { courierApi } from "./api";
import type { Shipment } from "./types";

vi.mock("./api", async (importActual) => {
  const actual = await importActual<typeof import("./api")>();
  return {
    ...actual,
    courierApi: { shipment: vi.fn(), events: vi.fn(), refresh: vi.fn(), check: vi.fn(), byOrder: vi.fn() },
  };
});
const flags = vi.hoisted(() => ({ edit: true, add: true }));
vi.mock("../../hooks/usePermission", () => ({
  usePermission: (_m: string, action: string) => (action === "edit" ? flags.edit : action === "add" ? flags.add : true),
}));
vi.mock("./booking/BookOrderModal", () => ({
  default: (p: { orderId: string; retryShipmentId?: string }) => (
    <div role="dialog" aria-label="book-modal" data-order={p.orderId} data-retry={p.retryShipmentId ?? ""} />
  ),
}));

vi.mock("./returns/CancelRequestModal", () => ({
  default: (p: { shipment: { id: string }; onDone: (t: string) => void; onClose: () => void }) => (
    <div role="dialog" aria-label="cancel-modal" data-id={p.shipment.id}>
      <button type="button" onClick={() => p.onDone("Cancel request recorded")}>done</button>
    </div>
  ),
}));
vi.mock("./returns/RecallModal", () => ({ default: () => <div role="dialog" aria-label="recall-modal" /> }));
vi.mock("./booking/ResolveBookingDialog", () => ({
  default: (p: { shipment: { id: string }; onResolved: (s: unknown) => void }) => (
    <div role="dialog" aria-label="resolve-dialog" data-id={p.shipment.id} />
  ),
}));
vi.mock("./returns/ReceiveReturnModal", () => ({ default: () => <div role="dialog" aria-label="receive-modal" /> }));

const api = vi.mocked(courierApi);
const ID = "ship-1";
const ORDER = "order-1";

const shipment = (over: Partial<Shipment> = {}): Shipment => ({
  id: ID, orderId: ORDER, invoice: "SL-1001", provider: "steadfast", status: "booked", bucket: "booked",
  providerStatus: "in_review", consignmentId: "1424107", trackingCode: "15BAEB8A",
  trackingUrl: "https://steadfast.com.bd/t/15BAEB8A",
  recipient: { name: "Rahima Akter", phone: "01711000000", address: "House 4, Road 2, Dhanmondi" },
  codAmount: 1060.4, codCollected: null, deliveryCharge: null, deliveryType: "home",
  flags: { cancelRequested: false, providerCancelRequest: null, returnStatus: null, returnProgress: null, stale: false },
  serviceAlert: null, error: null,
  actions: { canRefresh: true, canRetry: false, canCancelRequest: false, canRecall: false, canReceive: false },
  lastSyncedAt: null, createdAt: "2026-12-24T07:00:00.000Z", createdBy: { id: "u1", name: "Karim" }, returnReceivedAt: null,
  ...over,
});

const NO_ACTIONS = { canRefresh: false, canRetry: false, canCancelRequest: false, canRecall: false, canReceive: false };

const axiosError = (status: number, code: string | null, data: Record<string, unknown> | null = null, message = "Request failed") =>
  Object.assign(new Error(message), { response: { status, data: { statusCode: status, message, code, data } } });

const setup = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onClose = vi.fn();
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <button type="button">outside</button>
        <ShipmentDetailModal shipmentId={ID} onClose={onClose} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { user, onClose, qc };
};

beforeEach(() => {
  vi.clearAllMocks();
  flags.edit = true;
  flags.add = true;
  vi.useFakeTimers({ shouldAdvanceTime: true });
  api.events.mockResolvedValue({
    trackingFetchedAt: null,
    items: [{ id: "e1", type: "tracking", source: "tracking", status: null, providerStatus: null,
      text: "Parcel received at the hub", occurredAt: "2026-12-24T08:00:00.000Z", actor: null }],
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ShipmentDetailModal", () => {
  it("shows a booked shipment: title, pill, tracking code with Copy, Steadfast link, COD, order link and timeline", async () => {
    api.shipment.mockResolvedValue(shipment());
    const { user } = setup();
    const dialog = await screen.findByRole("dialog", { name: "Shipment SL-1001" });
    expect(within(dialog).getByText("Booked")).toBeInTheDocument();
    expect(within(dialog).getByText("15BAEB8A")).toBeInTheDocument();
    expect(within(dialog).getByText("1424107")).toBeInTheDocument();

    const writeText = vi.spyOn(navigator.clipboard, "writeText");
    await user.click(within(dialog).getByRole("button", { name: "Copy tracking code" }));
    expect(writeText).toHaveBeenCalledWith("15BAEB8A");
    expect(await within(dialog).findByText("Copied")).toBeInTheDocument();

    const link = within(dialog).getByRole("link", { name: /Open in Steadfast/ });
    expect(link).toHaveAttribute("href", "https://steadfast.com.bd/t/15BAEB8A");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(within(dialog).getByText("৳1,060")).toBeInTheDocument();
    expect(within(dialog).getByText("— (reported on delivery)")).toBeInTheDocument();
    expect(within(dialog).getByRole("link", { name: /Open order/ })).toHaveAttribute("href", `/orderdetails/${ORDER}`);
    expect(await within(dialog).findByRole("list", { name: "Shipment timeline" })).toBeInTheDocument();
    expect(within(dialog).getByText("Parcel received at the hub")).toBeInTheDocument();
  });

  it("refreshes once, updates the pill, announces it and counts down 60 s before Refresh works again", async () => {
    api.shipment.mockResolvedValue(shipment());
    api.refresh.mockResolvedValue({ shipment: shipment({ status: "in_transit", bucket: "in_transit", providerStatus: "pending" }),
      eventsAdded: 1, trackingFetchedAt: "2026-12-24T09:00:00.000Z" });
    const { user } = setup();
    await user.click(await screen.findByRole("button", { name: "Refresh" }));
    expect(api.refresh).toHaveBeenCalledTimes(1);
    expect(api.refresh).toHaveBeenCalledWith(ID);
    expect(await screen.findByText("In transit")).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Result" })).toHaveTextContent("Updated just now");

    const waiting = screen.getByRole("button", { name: "Refresh in 60 s" });
    expect(waiting).toBeDisabled();
    await user.click(waiting);
    expect(api.refresh).toHaveBeenCalledTimes(1);

    act(() => { vi.advanceTimersByTime(60000); });
    expect(screen.getByRole("button", { name: "Refresh" })).toBeEnabled();
  });

  it("shows the server's wait on REFRESH_TOO_SOON without an alert, and the courier copy on a 502", async () => {
    api.shipment.mockResolvedValue(shipment());
    api.refresh.mockRejectedValueOnce(axiosError(429, "REFRESH_TOO_SOON", { retryAt: new Date(Date.now() + 30000).toISOString() }));
    const { user } = setup();
    await user.click(await screen.findByRole("button", { name: "Refresh" }));
    expect(await screen.findByRole("button", { name: "Refresh in 30 s" })).toBeDisabled();
    expect(screen.queryByRole("alert")).toBeNull();

    act(() => { vi.advanceTimersByTime(30000); });
    api.refresh.mockRejectedValueOnce(axiosError(502, "COURIER_UNAVAILABLE"));
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Steadfast didn't answer.");
  });

  it("shows the reasons the server gives when the shipment can't be refreshed", async () => {
    api.shipment.mockResolvedValue(shipment());
    api.refresh.mockRejectedValueOnce(axiosError(422, "SHIPMENT_NOT_ELIGIBLE",
      { reasons: [{ code: "NOT_REFRESHABLE", message: "Only booked shipments can be refreshed." }] }));
    const { user } = setup();
    await user.click(await screen.findByRole("button", { name: "Refresh" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Only booked shipments can be refreshed.");
  });

  it("has no Refresh without canRefresh; a failed shipment with canRetry opens the booking modal as a retry", async () => {
    api.shipment.mockResolvedValue(shipment({ status: "failed", bucket: null, consignmentId: null, trackingCode: null,
      trackingUrl: null, error: { code: "COURIER_VALIDATION_FAILED", message: "Phone number is invalid." },
      actions: { ...NO_ACTIONS, canRetry: true } }));
    const { user } = setup();
    await screen.findByRole("dialog", { name: "Shipment SL-1001" });
    expect(screen.getByText("Phone number is invalid.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Refresh/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    const book = screen.getByRole("dialog", { name: "book-modal" });
    expect(book).toHaveAttribute("data-order", ORDER);
    expect(book).toHaveAttribute("data-retry", ID);
  });

  it("offers Check again on unknown_booking with edit permission, never shows it as booked, and announces a 202", async () => {
    api.shipment.mockResolvedValue(shipment({ status: "unknown_booking", bucket: null, actions: NO_ACTIONS }));
    api.check.mockResolvedValue({ result: "checking", httpStatus: 202, message: "Already being checked",
      shipment: shipment({ status: "unknown_booking", bucket: null, actions: NO_ACTIONS }) });
    const { user } = setup();
    const dialog = await screen.findByRole("dialog", { name: "Shipment SL-1001" });
    expect(within(dialog).getByText("Checking with Steadfast")).toBeInTheDocument();
    expect(within(dialog).queryByText("Booked")).toBeNull();
    expect(within(dialog).queryByText("15BAEB8A")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Check again" }));
    expect(api.check).toHaveBeenCalledWith(ID);
    expect(await screen.findByText("Already being checked")).toBeInTheDocument();
  });

  it("announces the check's result on a 200", async () => {
    api.shipment.mockResolvedValue(shipment({ status: "unknown_booking", bucket: null, actions: NO_ACTIONS }));
    api.check.mockResolvedValue({ result: "adopted", httpStatus: 200, message: "Shipment checked", shipment: shipment() });
    const { user } = setup();
    await user.click(await screen.findByRole("button", { name: "Check again" }));
    expect(await screen.findByRole("status", { name: "Result" })).toHaveTextContent("Booked");
  });

  it("a Pathao shipment awaiting confirmation offers Resolve, not Check again", async () => {
    api.shipment.mockResolvedValue(shipment({ provider: "pathao", status: "unknown_booking", bucket: null,
      actions: { ...NO_ACTIONS, canCheck: false, canResolve: true } }));
    const { user } = setup();
    const dialog = await screen.findByRole("dialog", { name: "Shipment SL-1001" });
    expect(within(dialog).getByText("Checking with Pathao")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Check again" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Resolve" }));
    expect(screen.getByRole("dialog", { name: "resolve-dialog" })).toHaveAttribute("data-id", ID);
  });

  it("has no Check again without edit permission", async () => {
    flags.edit = false;
    api.shipment.mockResolvedValue(shipment({ status: "unknown_booking", bucket: null, actions: NO_ACTIONS }));
    setup();
    await screen.findByRole("dialog", { name: "Shipment SL-1001" });
    expect(screen.queryByRole("button", { name: "Check again" })).toBeNull();
  });

  it("starts focus inside, closes on Escape", async () => {
    api.shipment.mockResolvedValue(shipment());
    const { user, onClose } = setup();
    const dialog = await screen.findByRole("dialog", { name: "Shipment SL-1001" });
    expect(dialog.contains(document.activeElement)).toBe(true);
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalled();
  });

  it("T9: Escape closes the panel only when it is the top-most dialog; with a child modal open, Escape leaves it alone", async () => {
    api.shipment.mockResolvedValue(shipment({ actions: { ...NO_ACTIONS, canCancelRequest: true } }));
    const { user, onClose } = setup();
    await user.click(await screen.findByRole("button", { name: "Shipment actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Cancel shipment" }));
    await screen.findByRole("dialog", { name: "cancel-modal" });
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("T9: the booking error and a refused action use the kit Alert (a title and the message), the refusal still announced as an alert", async () => {
    api.shipment.mockResolvedValue(shipment({ status: "failed", bucket: null, consignmentId: null, trackingCode: null,
      trackingUrl: null, error: { code: "COURIER_VALIDATION_FAILED", message: "Phone number is invalid." } }));
    const first = setup();
    const dialog = await screen.findByRole("dialog", { name: "Shipment SL-1001" });
    const failure = (await within(dialog).findByText("Phone number is invalid.")).closest("div.rounded-xl") as HTMLElement;
    expect(within(failure).getByRole("heading", { level: 4, name: "Booking failed" })).toBeInTheDocument();
    first.qc.clear();
  });

  it("T9: a refused Refresh shows the kit Alert inside role=alert", async () => {
    api.shipment.mockResolvedValue(shipment());
    api.refresh.mockRejectedValueOnce(axiosError(502, "COURIER_UNAVAILABLE"));
    const { user } = setup();
    await user.click(await screen.findByRole("button", { name: "Refresh" }));
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByRole("heading", { level: 4, name: "Could not finish that" })).toBeInTheDocument();
    expect(alert).toHaveTextContent("Steadfast didn't answer.");
  });

  it("shows Shipment not found on a 404", async () => {
    api.shipment.mockRejectedValue(axiosError(404, null, null, "Shipment not found"));
    const { user, onClose } = setup();
    expect(await screen.findByText("Shipment not found")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Close shipment" }));
    expect(onClose).toHaveBeenCalled();
  });
});

describe("ShipmentPanel View timeline", () => {
  const Search = () => <span data-testid="search">{useLocation().search}</span>;
  const renderPanel = () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/orderdetails/order-1"]}>
          <Routes>
            <Route path="/orderdetails/:id" element={<><ShipmentPanel orderId={ORDER} orderStatus="Confirmed" /><Search /></>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    return { user };
  };

  it("opens the detail for the latest shipment through ?shipment=, and closing returns focus", async () => {
    api.byOrder.mockResolvedValue({ items: [shipment()] });
    api.shipment.mockResolvedValue(shipment());
    const { user } = renderPanel();
    const button = await screen.findByRole("button", { name: "View timeline" });
    await user.click(button);
    expect(await screen.findByRole("dialog", { name: "Shipment SL-1001" })).toBeInTheDocument();
    expect(api.shipment).toHaveBeenCalledWith(ID);
    expect(screen.getByTestId("search")).toHaveTextContent(`?shipment=${ID}`);

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Shipment SL-1001" })).toBeNull();
    expect(screen.getByTestId("search")).toBeEmptyDOMElement();
    expect(screen.getByRole("button", { name: "View timeline" })).toHaveFocus();
  });

  it("closes a pasted ?shipment= link in place, keeping the page", async () => {
    api.byOrder.mockResolvedValue({ items: [shipment()] });
    api.shipment.mockResolvedValue(shipment());
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[`/orderdetails/order-1?shipment=${ID}&tab=info`]}>
          <Routes>
            <Route path="/orderdetails/:id" element={<><ShipmentPanel orderId={ORDER} orderStatus="Confirmed" /><Search /></>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole("dialog", { name: "Shipment SL-1001" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Shipment SL-1001" })).toBeNull();
    expect(screen.getByTestId("search")).toHaveTextContent("?tab=info");
  });

  it("has no View timeline without a shipment", async () => {
    api.byOrder.mockResolvedValue({ items: [] });
    renderPanel();
    await screen.findByText("Not booked with Steadfast yet.");
    expect(screen.queryByRole("button", { name: "View timeline" })).toBeNull();
  });

  describe("return actions and details", () => {
    const withActions = (over: Partial<Shipment["actions"]>) => ({ ...NO_ACTIONS, ...over });
    const openMenu = async (user: ReturnType<typeof userEvent.setup>) =>
      user.click(await screen.findByRole("button", { name: "Shipment actions" }));

    it("Cancel shipment opens the cancel modal and the result is announced in the panel", async () => {
      api.shipment.mockResolvedValue(shipment({ actions: withActions({ canCancelRequest: true }) }));
      const { user } = setup();
      await openMenu(user);
      expect(screen.queryByRole("menuitem", { name: "Recall parcel" })).toBeNull();
      await user.click(screen.getByRole("menuitem", { name: "Cancel shipment" }));
      expect(await screen.findByRole("dialog", { name: "cancel-modal" })).toHaveAttribute("data-id", ID);
      await user.click(screen.getByRole("button", { name: "done" }));
      expect(screen.getByRole("status", { name: "Result" })).toHaveTextContent("Cancel request recorded");
    });

    it("an in-transit parcel offers Recall parcel", async () => {
      api.shipment.mockResolvedValue(shipment({ status: "in_transit", bucket: "in_transit", actions: withActions({ canRecall: true }) }));
      const { user } = setup();
      await openMenu(user);
      await user.click(screen.getByRole("menuitem", { name: "Recall parcel" }));
      expect(await screen.findByRole("dialog", { name: "recall-modal" })).toBeInTheDocument();
    });

    it("a delivered parcel shows the help text and no Recall", async () => {
      api.shipment.mockResolvedValue(shipment({ status: "delivered", bucket: "final", actions: withActions({}) }));
      const { user } = setup();
      expect(await screen.findByText(/Delivered parcels can't be recalled/)).toBeInTheDocument();
      await openMenu(user);
      expect(screen.queryByRole("menuitem", { name: "Recall parcel" })).toBeNull();
    });

    it("canReceive offers Receive return", async () => {
      api.shipment.mockResolvedValue(shipment({ status: "cancelled", bucket: "returning", actions: withActions({ canReceive: true }) }));
      const { user } = setup();
      await openMenu(user);
      await user.click(screen.getByRole("menuitem", { name: "Receive return" }));
      expect(await screen.findByRole("dialog", { name: "receive-modal" })).toBeInTheDocument();
    });

    it("shows the delivery charge, or that it is reported on delivery", async () => {
      api.shipment.mockResolvedValue(shipment({ deliveryCharge: 100.4 }));
      setup();
      expect(await screen.findByText("৳100")).toBeInTheDocument();
    });

    it("shows return progress, the Steadfast cancel request with the portal link, and a deleted order", async () => {
      api.shipment.mockResolvedValue(shipment({
        status: "cancelled", bucket: "returning", orderDeleted: true,
        flags: { cancelRequested: false, returnStatus: "approved", returnProgress: "cancelled_return_rider_assigned", stale: false,
          providerCancelRequest: { reason: "Customer is unreachable", note: "Called twice", verifyStatus: null, requestedAt: null } },
      }));
      const { user } = setup();
      const dialog = await screen.findByRole("dialog", { name: "Shipment SL-1001" });
      expect(within(dialog).getByText("Coming back")).toBeInTheDocument();
      expect(within(dialog).getByText(/Customer is unreachable/)).toBeInTheDocument();
      const link = within(dialog).getByRole("link", { name: /Answer in Steadfast portal/ });
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
      expect(within(dialog).getByText("Order deleted")).toBeInTheDocument();
      expect(within(dialog).queryByRole("link", { name: /Open order/ })).toBeNull();
      await openMenu(user);
      expect(screen.queryByRole("menuitem", { name: "Open order" })).toBeNull();
    });
  });
});
