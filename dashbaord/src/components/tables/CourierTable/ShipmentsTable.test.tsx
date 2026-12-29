import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import ShipmentsTable from "./ShipmentsTable";
import { courierApi } from "../../courier/api";
import type { Shipment, ShipmentCounts } from "../../courier/types";
import { courierV2Routes } from "../../../routes/courierV2Routes";
import { AppWrapper } from "../../common/PageMeta";

vi.mock("../../courier/api", () => ({
  courierApi: { shipments: vi.fn(), counts: vi.fn(), ready: vi.fn(), settings: vi.fn(() => new Promise(() => {})) },
}));

const perms = vi.hoisted(() => ({ edit: true }));
vi.mock("../../../hooks/usePermission", () => ({
  usePermission: (_module: string, action: string) => (action === "edit" ? perms.edit : true),
}));

const mobile = vi.hoisted(() => ({ value: false }));
vi.mock("../../../hooks/useIsMobile", () => ({ default: () => mobile.value }));

// The real panel has its own tests; here only the id and onClose matter
const modalProps = vi.hoisted(() => vi.fn());
vi.mock("../../courier/ShipmentDetailModal", () => ({
  default: (props: { shipmentId: string; onClose: () => void }) => {
    modalProps(props);
    return (
      <div role="dialog" aria-label={`Shipment ${props.shipmentId}`}>
        <button type="button" onClick={props.onClose}>Escape</button>
      </div>
    );
  },
}));

// flatpickr cannot be driven from jsdom; a stand-in reports a picked range
vi.mock("../OrderTable/OrderDateFilter", () => ({
  default: ({ onChange }: { onChange: (v: { from: string; to: string }) => void }) => (
    <button type="button" onClick={() => onChange({ from: "2026-12-01", to: "2026-12-05" })}>Pick dates</button>
  ),
}));

const auth = vi.hoisted(() => ({ courierV2: true, allowed: true }));
vi.mock("../../../context/AuthContext", async (importActual) => {
  const actual = await importActual<typeof import("../../../context/AuthContext")>();
  return {
    ...actual,
    useAuth: () => ({
      features: { courierEnabled: true, courierV2: auth.courierV2, couriers: { pathao: false, steadfast: true } },
      isSuperAdmin: false,
      isLoading: false,
      user: { _id: "u1" },
      can: (module: string, action: string) => auth.allowed && module === "courier-delivery" && action === "view",
    }),
  };
});

const api = vi.mocked(courierApi);

const ship = (over: Partial<Shipment> = {}): Shipment => ({
  id: "s1",
  orderId: "o1",
  invoice: "SL-1001",
  provider: "steadfast",
  status: "booked",
  bucket: "booked",
  providerStatus: "in_review",
  consignmentId: "1424107",
  trackingCode: "15BAEB8A",
  trackingUrl: "https://steadfast.com.bd/t/15BAEB8A",
  recipient: { name: "Rahima Akter", phone: "01711000000", address: "Dhanmondi, Dhaka" },
  codAmount: 1060.4,
  codCollected: null,
  deliveryCharge: null,
  deliveryType: "home",
  flags: { cancelRequested: false, providerCancelRequest: null, returnStatus: null, returnProgress: null, stale: false },
  serviceAlert: null,
  error: null,
  actions: { canRefresh: true, canRetry: false, canCancelRequest: false, canRecall: false, canReceive: false },
  lastSyncedAt: "2026-12-20T05:00:00.000Z",
  createdAt: "2026-12-19T05:00:00.000Z",
  createdBy: null,
  returnReceivedAt: null,
  ...over,
});

const counts = (over: Partial<ShipmentCounts["byStatus"]> = {}, attention = 4): ShipmentCounts => ({
  all: 60,
  byStatus: {
    booking: 1, booked: 23, unknown_booking: 2, failed: 3, in_transit: 10, on_hold: 2, awaiting_approval: 1,
    delivered: 12, partially_delivered: 1, cancelled: 4, exception: 1, ...over,
  },
  attention,
  attentionByReason: { failed: 0, stalled: 0, unknown: 0, exception: 0, "provider-cancel-request": 0, stale: 0 },
});

const page = (items: Shipment[], nextCursor: string | null = null) => ({ items, nextCursor });

const LocationProbe = () => {
  const location = useLocation();
  return <output data-testid="location">{location.search}</output>;
};

const setup = (entry = "/courier/shipments") => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <ShipmentsTable />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
};

const lastQuery = () => api.shipments.mock.lastCall![0];
const lastCounts = () => api.counts.mock.lastCall![0];
const search = () => screen.getByTestId("location").textContent!;

beforeEach(() => {
  api.shipments.mockReset();
  api.counts.mockReset();
  api.counts.mockResolvedValue(counts());
  modalProps.mockReset();
  perms.edit = true;
  mobile.value = false;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ShipmentsTable", () => {
  it("T10: when the counts request fails the tabs show no number and the tab list says Counts unavailable (visually hidden)", async () => {
    api.counts.mockRejectedValue(new Error("boom"));
    api.shipments.mockResolvedValue(page([ship()]));
    setup();
    await screen.findByText("SL-1001");
    const tablist = screen.getByRole("tablist", { name: "Shipment status" });
    const note = await screen.findByText("Counts unavailable");
    expect(note).toHaveClass("sr-only");
    expect(tablist).toHaveAccessibleDescription("Counts unavailable");
    for (const tab of within(tablist).getAllByRole("tab")) expect(tab.textContent).not.toMatch(/\d/);
    expect(within(tablist).getByRole("tab", { name: "Booked" })).toBeInTheDocument();
  });

  it("1. loads 25 a page and Load more appends with the cursor", async () => {
    api.shipments
      .mockResolvedValueOnce(page([ship({ id: "s1", invoice: "SL-1" }), ship({ id: "s2", invoice: "SL-2" })], "c2"))
      .mockResolvedValueOnce(page([ship({ id: "s3", invoice: "SL-3" })], null));
    setup();

    await screen.findByText("SL-1");
    expect(api.shipments).toHaveBeenCalledTimes(1);
    expect(api.shipments.mock.calls[0][0]).toMatchObject({ limit: 25 });
    expect(api.shipments.mock.calls[0][0].cursor).toBeUndefined();
    expect(api.shipments.mock.calls[0][0].status).toBeUndefined();

    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await screen.findByText("SL-3");
    expect(api.shipments.mock.calls[1][0]).toMatchObject({ cursor: "c2", limit: 25 });
    const rows = within(screen.getByRole("table")).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(3);
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
  });

  it("2. tabs carry counts, select by click or keyboard, and live in the URL", async () => {
    api.shipments.mockResolvedValue(page([ship()]));
    setup();
    await screen.findByText("SL-1001");

    const tablist = screen.getByRole("tablist", { name: "Shipment status" });
    expect(await within(tablist).findByRole("tab", { name: "Booked 23" })).toBeInTheDocument();
    // grouped tabs add their statuses up
    expect(within(tablist).getByRole("tab", { name: "In transit 12" })).toBeInTheDocument();
    expect(within(tablist).getByRole("tab", { name: "Booking 3" })).toBeInTheDocument();
    expect(within(tablist).getByRole("tab", { name: "All 60" })).toHaveAttribute("aria-selected", "true");

    fireEvent.click(within(tablist).getByRole("tab", { name: /^In transit/ }));
    await waitFor(() => expect(lastQuery()).toMatchObject({ status: "in_transit,on_hold" }));
    expect(search()).toContain("tab=in_transit");
    expect(within(tablist).getByRole("tab", { name: /^In transit/ })).toHaveAttribute("aria-selected", "true");

    // Roving focus: arrows move focus only; Enter or Space selects
    const inTransit = within(tablist).getByRole("tab", { name: /^In transit/ });
    expect(inTransit).toHaveAttribute("tabindex", "0");
    inTransit.focus();
    fireEvent.keyDown(inTransit, { key: "ArrowRight" });
    const awaiting = within(tablist).getByRole("tab", { name: /^Awaiting approval/ });
    expect(awaiting).toHaveFocus();
    expect(awaiting).toHaveAttribute("tabindex", "0");
    expect(inTransit).toHaveAttribute("tabindex", "-1");
    expect(awaiting).toHaveAttribute("aria-selected", "false");
    fireEvent.keyDown(awaiting, { key: "Enter" });
    await waitFor(() => expect(lastQuery()).toMatchObject({ status: "awaiting_approval" }));

    fireEvent.keyDown(awaiting, { key: "ArrowLeft" });
    fireEvent.keyDown(document.activeElement!, { key: "ArrowLeft" });
    const booked = within(tablist).getByRole("tab", { name: /^Booked/ });
    expect(booked).toHaveFocus();
    fireEvent.keyDown(booked, { key: " " });
    await waitFor(() => expect(lastQuery()).toMatchObject({ status: "booked" }));
    expect(search()).toContain("tab=booked");

    // All drops the status filter (its first page is still cached, so no new request)
    fireEvent.click(within(tablist).getByRole("tab", { name: /^All/ }));
    await waitFor(() => expect(search()).not.toContain("tab="));
    expect(within(tablist).getByRole("tab", { name: /^All/ })).toHaveAttribute("aria-selected", "true");
    // the unfiltered list is the one fetched first, and no status was ever sent for it
    expect(api.shipments.mock.calls[0][0].status).toBeUndefined();
  });

  it("2b. the Attention link shows its count only with courier-delivery:edit", async () => {
    api.shipments.mockResolvedValue(page([ship()]));
    const { unmount } = setup();
    expect(await screen.findByRole("link", { name: "Attention 4" })).toHaveAttribute("href", "/courier/attention");
    unmount();
    perms.edit = false;
    setup();
    await screen.findByText("SL-1001");
    expect(screen.queryByRole("link", { name: /^Attention/ })).not.toBeInTheDocument();
  });

  it("3. search is debounced and the date filter refetches list and counts", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.shipments.mockResolvedValue(page([ship()]));
    setup();
    await screen.findByText("SL-1001");
    api.shipments.mockClear();

    const box = screen.getByLabelText("Search invoice, tracking, consignment, phone or name");
    for (const text of ["1", "15", "15BA", "15BAEB", "15BAEB8A"]) fireEvent.change(box, { target: { value: text } });
    expect(api.shipments).not.toHaveBeenCalled();
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    await waitFor(() => expect(api.shipments).toHaveBeenCalledTimes(1));
    expect(lastQuery()).toMatchObject({ q: "15BAEB8A", limit: 25 });
    // counts ignore the search
    expect(lastCounts()).not.toHaveProperty("q");

    api.counts.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Pick dates" }));
    await waitFor(() => expect(lastQuery().from).toBeDefined());
    await waitFor(() => expect(api.counts).toHaveBeenCalled());
    expect(lastCounts().from).toBe(lastQuery().from);
    expect(lastCounts().to).toBe(lastQuery().to);
    expect(new Date(lastQuery().from!).toISOString()).toBe(lastQuery().from);
    expect(search()).toContain("from=2026-12-01");
  });

  it("4. ?batch= shows a chip, sends batch, and clearing removes it", async () => {
    api.shipments.mockResolvedValue(page([ship()]));
    setup("/courier/shipments?batch=665f1c2ab3c4d5e6f7a8b9c0");
    await screen.findByText("SL-1001");
    expect(api.shipments.mock.calls[0][0]).toMatchObject({ batch: "665f1c2ab3c4d5e6f7a8b9c0" });
    expect(api.counts.mock.calls[0][0]).toMatchObject({ batch: "665f1c2ab3c4d5e6f7a8b9c0" });
    expect(screen.getByText("Batch …a8b9c0")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Clear batch filter" }));
    await waitFor(() => expect(lastQuery().batch).toBeUndefined());
    expect(search()).not.toContain("batch=");
    expect(screen.queryByText(/^Batch …/)).not.toBeInTheDocument();
  });

  it("5. View opens the detail through ?shipment= and closing removes it", async () => {
    api.shipments.mockResolvedValue(page([ship({ id: "s9", invoice: "SL-9" })]));
    setup();
    await screen.findByText("SL-9");
    fireEvent.click(screen.getByRole("button", { name: "View shipment SL-9" }));
    expect(await screen.findByRole("dialog", { name: "Shipment s9" })).toBeInTheDocument();
    expect(modalProps).toHaveBeenLastCalledWith(expect.objectContaining({ shipmentId: "s9" }));
    expect(search()).toContain("shipment=s9");

    fireEvent.click(screen.getByRole("button", { name: "Escape" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(search()).not.toContain("shipment=");

    // Enter on a focused row opens it too
    const row = within(screen.getByRole("table")).getAllByRole("row")[1];
    row.focus();
    fireEvent.keyDown(row, { key: "Enter" });
    expect(await screen.findByRole("dialog", { name: "Shipment s9" })).toBeInTheDocument();
  });

  it("5b. a pasted ?shipment= link opens the detail on load", async () => {
    api.shipments.mockResolvedValue(page([ship()]));
    setup("/courier/shipments?shipment=s5");
    expect(await screen.findByRole("dialog", { name: "Shipment s5" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Escape" }));
    await waitFor(() => expect(search()).not.toContain("shipment="));
  });

  it("6. Copy writes the tracking code and announces it", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    api.shipments.mockResolvedValue(page([ship()]));
    setup();
    await screen.findByText("SL-1001");
    fireEvent.click(screen.getByRole("button", { name: "Copy tracking code 15BAEB8A" }));
    expect(writeText).toHaveBeenCalledWith("15BAEB8A");
    expect(await screen.findByText("Copied")).toBeInTheDocument();
    // the live region empties after 2 s, so a second Copy is announced again
    await waitFor(() => expect(screen.queryByText("Copied")).toBeNull(), { timeout: 3500 });
  });

  it("6b. the row shows invoice, tracking, consignment, customer, rounded COD, status and stacked date", async () => {
    api.shipments.mockResolvedValue(page([ship(), ship({ id: "s2", invoice: "SL-2", status: "unknown_booking", trackingCode: null, consignmentId: null, providerStatus: null })]));
    setup();
    await screen.findByText("SL-1001");
    const [first, second] = within(screen.getByRole("table")).getAllByRole("row").slice(1);
    expect(within(first).getByText("15BAEB8A")).toBeInTheDocument();
    expect(within(first).getByText("#1424107")).toBeInTheDocument();
    expect(within(first).getByText("Rahima Akter")).toBeInTheDocument();
    expect(within(first).getByText("01711000000")).toBeInTheDocument();
    expect(within(first).getByText("৳1,060")).toBeInTheDocument();
    expect(within(first).getByText("Booked")).toBeInTheDocument();
    expect(within(first).getByText("In review")).toBeInTheDocument();
    expect(within(first).getByText("20 Dec 2026")).toBeInTheDocument();
    // An unknown booking is never shown as booked
    expect(within(second).getByText("Checking with Steadfast")).toBeInTheDocument();
    expect(within(second).queryByText("Booked")).not.toBeInTheDocument();
    expect(within(second).queryByRole("button", { name: /^Copy/ })).not.toBeInTheDocument();
  });

  it("6c. the options menu links the order, the sticker and Steadfast", async () => {
    api.shipments.mockResolvedValue(page([ship()]));
    setup();
    await screen.findByText("SL-1001");
    fireEvent.click(screen.getByRole("button", { name: "More actions for SL-1001" }));
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: /Open order/ })).toHaveAttribute("href", "/orderdetails/o1");
    expect(within(menu).getByRole("menuitem", { name: /Print sticker/ })).toHaveAttribute("href", "/orderdetails/o1");
    const steadfast = within(menu).getByRole("menuitem", { name: /Open in Steadfast/ });
    expect(steadfast).toHaveAttribute("href", "https://steadfast.com.bd/t/15BAEB8A");
    expect(steadfast).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("7a. empty without filters points at Ready to Ship", async () => {
    api.shipments.mockResolvedValue(page([]));
    setup();
    expect(await screen.findByText("No shipments yet")).toBeInTheDocument();
    expect(screen.getByText("Book orders from Ready to Ship.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to Ready to Ship" })).toHaveAttribute("href", "/courier/ready");
  });

  it("7b. empty with filters offers clearing them", async () => {
    api.shipments.mockResolvedValue(page([]));
    setup("/courier/shipments?q=nobody&tab=delivered");
    fireEvent.click(await screen.findByRole("button", { name: "Clear search" }));
    await waitFor(() => expect(lastQuery().q).toBeUndefined());
    expect(lastQuery().status).toBeUndefined();
    expect(screen.getByLabelText("Search invoice, tracking, consignment, phone or name")).toHaveValue("");
  });

  it("7c. an error shows the message and Try again refetches", async () => {
    api.shipments.mockRejectedValueOnce(Object.assign(new Error("boom"), { response: { status: 500, data: { message: "Server is down" } } }));
    setup();
    expect(await screen.findByRole("alert")).toHaveTextContent("Server is down");
    api.shipments.mockResolvedValueOnce(page([ship()]));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("SL-1001")).toBeInTheDocument();
  });

  it("7d. a failed refresh keeps the loaded rows", async () => {
    api.shipments.mockResolvedValueOnce(page([ship()]));
    setup();
    await screen.findByText("SL-1001");
    api.shipments.mockRejectedValueOnce(Object.assign(new Error("boom"), { response: { status: 502, data: { message: "Refresh failed" } } }));
    fireEvent.click(screen.getByRole("button", { name: "Refresh list" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Refresh failed");
    expect(screen.getByText("SL-1001")).toBeInTheDocument();
    api.shipments.mockResolvedValueOnce(page([ship()]));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  });

  it("7e. loading shows skeleton rows marked busy", () => {
    api.shipments.mockReturnValue(new Promise(() => {}));
    setup();
    expect(screen.getByLabelText("Loading shipments")).toHaveAttribute("aria-busy", "true");
  });

  it("8. mobile shows a Status select and cards that open the detail", async () => {
    mobile.value = true;
    api.shipments.mockResolvedValue(page([ship({ id: "s1", invoice: "SL-1" }), ship({ id: "s2", invoice: "SL-2" })]));
    setup();
    await screen.findByText("SL-1");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
    const select = screen.getByRole("combobox", { name: "Status" });
    await waitFor(() => expect(within(select).getByRole("option", { name: "Booked (23)" })).toBeInTheDocument());
    fireEvent.change(select, { target: { value: "delivered" } });
    await waitFor(() => expect(lastQuery()).toMatchObject({ status: "delivered,partially_delivered" }));

    const cards = await screen.findAllByRole("article");
    expect(cards).toHaveLength(2);
    expect(within(cards[0]).getByRole("button", { name: "Copy tracking code 15BAEB8A" })).toBeInTheDocument();
    fireEvent.click(cards[1]);
    expect(await screen.findByRole("dialog", { name: "Shipment s2" })).toBeInTheDocument();
  });

  it("9. accessibility: column headers, named icon buttons, one selected tab", async () => {
    api.shipments.mockResolvedValue(page([ship()]));
    setup();
    await screen.findByText("SL-1001");
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent))
      .toEqual(["Invoice", "Tracking", "Customer", "COD", "Status", "Updated", "Actions"]);
    expect(screen.getByRole("button", { name: "Refresh list" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "View shipment SL-1001" })).toBeInTheDocument();
    expect(screen.getByRole("searchbox", { name: "Search invoice, tracking, consignment, phone or name" })).toBeInTheDocument();
    const selected = screen.getAllByRole("tab").filter((t) => t.getAttribute("aria-selected") === "true");
    expect(selected).toHaveLength(1);
    expect(screen.getByRole("tabpanel")).toBeInTheDocument();
  });
});

describe("Shipments route", () => {
  const renderRoute = (path: string) => {
    localStorage.setItem("accessToken", "t");
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={client}>
        <AppWrapper>
          <MemoryRouter initialEntries={[path]}>
            <Suspense fallback={<p>loading page</p>}>
              <Routes>
                {courierV2Routes}
                <Route path="/unauthorized" element={<p>403 Unauthorized</p>} />
              </Routes>
            </Suspense>
          </MemoryRouter>
        </AppWrapper>
      </QueryClientProvider>,
    );
  };

  beforeEach(() => {
    api.shipments.mockResolvedValue(page([]));
    auth.courierV2 = true;
    auth.allowed = true;
  });
  afterEach(() => localStorage.removeItem("accessToken"));

  it("courierV2 off shows the FeatureGate text", async () => {
    auth.courierV2 = false;
    renderRoute("/courier/shipments");
    expect(await screen.findByText("Steadfast shipping is not configured")).toBeInTheDocument();
    expect(api.shipments).not.toHaveBeenCalled();
  });

  it("courierV2 on with courier-delivery:view renders the page", async () => {
    renderRoute("/courier/shipments");
    expect(await screen.findByRole("heading", { name: "Shipments" })).toBeInTheDocument();
  });

  it("no permission lands on the 403 view", async () => {
    auth.allowed = false;
    renderRoute("/courier/shipments");
    expect(await screen.findByText("403 Unauthorized")).toBeInTheDocument();
  });
});

describe("ShipmentsTable table semantics", () => {
  it("exposes a named table with column headers and cells on the first row", async () => {
    api.shipments.mockResolvedValue(page([ship()]));
    setup();
    const table = await screen.findByRole("table", { name: "Shipments" });
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent))
      .toEqual(["Invoice", "Tracking", "Customer", "COD", "Status", "Updated", "Actions"]);
    const first = within(table).getAllByRole("row")[1];
    expect(within(first).getAllByRole("cell")).toHaveLength(7);
  });
});
