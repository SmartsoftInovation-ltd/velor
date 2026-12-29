import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import NeedsAttentionTable from "./NeedsAttentionTable";
import { courierApi } from "../../courier/api";
import type { AttentionItem, AttentionReason } from "../../courier/types";
import { courierV2Routes } from "../../../routes/courierV2Routes";
import { AppWrapper } from "../../common/PageMeta";

vi.mock("../../courier/api", async (importActual) => ({
  ...(await importActual<typeof import("../../courier/api")>()),
  courierApi: { attention: vi.fn(), check: vi.fn(), refresh: vi.fn(), counts: vi.fn(), settings: vi.fn(() => new Promise(() => {})) },
}));

const perms = vi.hoisted(() => ({ add: true }));
vi.mock("../../../hooks/usePermission", () => ({
  usePermission: (_module: string, action: string) => (action === "add" ? perms.add : true),
}));

const mobile = vi.hoisted(() => ({ value: false }));
vi.mock("../../../hooks/useIsMobile", () => ({ default: () => mobile.value }));

const bookProps = vi.hoisted(() => vi.fn());
vi.mock("../../courier/booking/BookOrderModal", () => ({
  default: (props: { orderId: string; retryShipmentId?: string | null; onClose: () => void }) => {
    bookProps(props);
    return (
      <div role="dialog" aria-label={`Book ${props.orderId}`}>
        <button type="button" onClick={props.onClose}>Close booking</button>
      </div>
    );
  },
}));

const resolveProps = vi.hoisted(() => vi.fn());
vi.mock("../../courier/booking/ResolveBookingDialog", () => ({
  default: (props: { shipment: { id: string; invoice: string }; onClose: () => void; onResolved: (s: unknown) => void }) => {
    resolveProps(props);
    return <div role="dialog" aria-label={`Resolve ${props.shipment.invoice}`} />;
  },
}));

vi.mock("../../courier/ShipmentDetailModal", () => ({
  default: (props: { shipmentId: string; onClose: () => void }) => (
    <div role="dialog" aria-label={`Shipment ${props.shipmentId}`}>
      <button type="button" onClick={props.onClose}>Escape</button>
    </div>
  ),
}));

const auth = vi.hoisted(() => ({ courierV2: true, edit: true }));
vi.mock("../../../context/AuthContext", async (importActual) => {
  const actual = await importActual<typeof import("../../../context/AuthContext")>();
  return {
    ...actual,
    useAuth: () => ({
      features: { courierV2: auth.courierV2, couriers: { pathao: false, steadfast: true } },
      isSuperAdmin: false,
      isLoading: false,
      user: { _id: "u1" },
      can: (module: string, action: string) => module === "courier-delivery" && (action === "view" || (action === "edit" && auth.edit)),
    }),
  };
});

const api = vi.mocked(courierApi);

const item = (reason: AttentionReason, over: Partial<AttentionItem> = {}): AttentionItem => ({
  id: `s-${reason}`,
  orderId: `o-${reason}`,
  invoice: `SL-${reason}`,
  provider: "steadfast",
  status: "failed",
  bucket: null,
  providerStatus: null,
  consignmentId: null,
  trackingCode: null,
  trackingUrl: null,
  recipient: { name: `Cust ${reason}`, phone: "01711000000", address: "Dhaka" },
  codAmount: 500,
  codCollected: null,
  deliveryCharge: null,
  deliveryType: "home",
  flags: { cancelRequested: false, providerCancelRequest: null, returnStatus: null, returnProgress: null, stale: false },
  serviceAlert: null,
  error: null,
  actions: { canRefresh: true, canRetry: true, canCancelRequest: false, canRecall: false, canReceive: false },
  lastSyncedAt: "2026-10-01T05:00:00.000Z",
  createdAt: "2026-12-19T05:00:00.000Z",
  createdBy: null,
  returnReceivedAt: null,
  reason,
  since: "2026-12-20T05:00:00.000Z",
  tries: 3,
  ...over,
});

const failed = () => item("failed", { error: { code: "COURIER_VALIDATION_FAILED", message: "Phone number is invalid" } });
const stalled = () => item("stalled", { status: "unknown_booking", error: { code: "COURIER_UNAVAILABLE", message: "Steadfast has this invoice but sent no consignment id." } });
const unknown = () => item("unknown", { status: "unknown_booking" });
const exception = () => item("exception", { status: "exception", providerStatus: "exceptional" });
const cancel = () => item("provider-cancel-request", {
  flags: { cancelRequested: false, stale: false, returnStatus: null, returnProgress: null,
    providerCancelRequest: { reason: "Customer not reachable", note: "Called twice", verifyStatus: null, requestedAt: null } },
});
const stale = () => item("stale", { status: "in_transit" });

const page = (items: AttentionItem[], nextCursor: string | null = null) => ({ items, nextCursor });

// The group totals come from the counts endpoint, not from the rows loaded so far
const countsOf = (byReason: Partial<Record<AttentionReason, number>>) => ({
  all: 0, byStatus: {}, attention: 0,
  attentionByReason: { failed: 0, stalled: 0, unknown: 0, exception: 0, "provider-cancel-request": 0, stale: 0, ...byReason },
}) as never;

const LocationProbe = () => <output data-testid="location">{useLocation().search}</output>;

const setup = (entry = "/courier/attention") => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <NeedsAttentionTable />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
};

beforeEach(() => {
  api.attention.mockReset();
  api.counts.mockReset();
  api.counts.mockResolvedValue(countsOf({}));
  api.check.mockReset();
  api.refresh.mockReset();
  bookProps.mockReset();
  perms.add = true;
  mobile.value = false;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("NeedsAttentionTable", () => {
  it("1. groups rows under labelled headings with counts, in the H18 order", async () => {
    api.attention.mockResolvedValue(page([stale(), cancel(), failed(), exception(), unknown(), stalled(), item("failed", { id: "s2", invoice: "SL-2" })]));
    api.counts.mockResolvedValue(countsOf({ failed: 2, stalled: 1, unknown: 1, exception: 1, "provider-cancel-request": 1, stale: 1 }));
    setup();

    await screen.findByText("SL-stalled");
    await screen.findByRole("heading", { name: "Booking failed (2)" });
    const headings = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual([
      "Booking failed (2)",
      "Stalled (1)",
      "Checking with Steadfast (1)",
      "Exception (1)",
      "Customer or hub asked to cancel (1)",
      "Not updated for 45+ days (1)",
    ]);
    const section = screen.getByRole("rowgroup", { name: "Stalled (1)" });
    expect(within(section).getByText("SL-stalled")).toBeInTheDocument();
    expect(api.attention.mock.lastCall![0]).toMatchObject({ limit: 50 });
  });

  it("6. group counts come from attentionByReason: no +, even with another page behind it", async () => {
    api.attention.mockResolvedValue(page([failed(), stalled()], "c2"));
    api.counts.mockResolvedValue(countsOf({ failed: 3, stalled: 1, exception: 40 }));
    setup();
    expect(await screen.findByRole("heading", { name: "Booking failed (3)" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Stalled (1)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Load more" })).toBeInTheDocument();
    for (const h of screen.getAllByRole("heading", { level: 2 })) expect(h.textContent).not.toContain("+");
    expect(api.counts).toHaveBeenCalledWith({});
  });

  it("6b. while the totals load, a group heading shows no number rather than a wrong one", async () => {
    api.attention.mockResolvedValue(page([failed()], "c2"));
    api.counts.mockReturnValue(new Promise(() => {}));
    setup();
    expect(await screen.findByRole("heading", { name: "Booking failed" })).toBeInTheDocument();
  });

  it("2. Failed: Fix links to the order, Retry opens the booking modal for the shipment", async () => {
    api.attention.mockResolvedValue(page([failed()]));
    setup();

    const fix = await screen.findByRole("link", { name: /^Fix/ });
    expect(fix).toHaveAttribute("href", "/orderdetails/o-failed");
    expect(screen.getByText("Phone number is invalid")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Retry/ }));
    expect(bookProps).toHaveBeenCalledWith(expect.objectContaining({ orderId: "o-failed", retryShipmentId: "s-failed" }));
  });

  it("2b. no Retry without canRetry or without add permission", async () => {
    api.attention.mockResolvedValue(page([item("failed", { actions: { canRefresh: false, canRetry: false, canCancelRequest: false, canRecall: false, canReceive: false } })]));
    setup();
    await screen.findByRole("link", { name: /^Fix/ });
    expect(screen.queryByRole("button", { name: /^Retry/ })).toBeNull();
  });

  it("2c. no Retry without add permission", async () => {
    perms.add = false;
    api.attention.mockResolvedValue(page([failed()]));
    setup();
    await screen.findByRole("link", { name: /^Fix/ });
    expect(screen.queryByRole("button", { name: /^Retry/ })).toBeNull();
  });

  it("3. Check again calls check once, announces Booked and refetches", async () => {
    api.attention.mockResolvedValue(page([stalled()]));
    api.check.mockResolvedValue({ result: "adopted", httpStatus: 200, message: "ok", shipment: stalled() });
    setup();

    const btn = await screen.findByRole("button", { name: /^Check again/ });
    fireEvent.click(btn);
    fireEvent.click(btn);
    expect(await screen.findByText(/Booked/)).toBeInTheDocument();
    expect(api.check).toHaveBeenCalledTimes(1);
    expect(api.check).toHaveBeenCalledWith("s-stalled");
    await waitFor(() => expect(api.attention).toHaveBeenCalledTimes(2));
  });

  it("3b. a 202 announces Already being checked", async () => {
    api.attention.mockResolvedValue(page([unknown()]));
    api.check.mockResolvedValue({ result: "checking", httpStatus: 202, message: "busy" });
    setup();
    fireEvent.click(await screen.findByRole("button", { name: /^Check again/ }));
    expect(await screen.findByText(/Already being checked/)).toBeInTheDocument();
  });

  it("3d. a 202 starts no countdown, so Check again stays usable", async () => {
    api.attention.mockResolvedValue(page([unknown()]));
    api.check.mockResolvedValue({ result: "checking", httpStatus: 202, message: "busy" });
    setup();
    fireEvent.click(await screen.findByRole("button", { name: /^Check again/ }));
    await screen.findByText(/Already being checked/);
    expect(screen.getByRole("button", { name: /^Check again/ })).toBeEnabled();
    expect(screen.queryByRole("button", { name: / in \d+ s/ })).toBeNull();
  });

  it("3e. a failed action is announced as an alert", async () => {
    api.attention.mockResolvedValue(page([unknown()]));
    api.check.mockRejectedValue({ response: { status: 502, data: { code: "COURIER_UNAVAILABLE", message: "down" } } });
    setup();
    fireEvent.click(await screen.findByRole("button", { name: /^Check again/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("SL-unknown");
  });

  it("3f. while a check is in flight the disabled button says so", async () => {
    api.attention.mockResolvedValue(page([unknown()]));
    api.check.mockReturnValue(new Promise(() => {}));
    setup();
    fireEvent.click(await screen.findByRole("button", { name: /^Check again/ }));
    const busy = await screen.findByRole("button", { name: /^Checking/ });
    expect(busy).toBeDisabled();
    expect(busy).toHaveTextContent("Checking…");
  });

  it("3c. a 429 disables the button with a countdown", async () => {
    api.attention.mockResolvedValue(page([unknown()]));
    api.check.mockRejectedValue({
      response: { status: 429, data: { code: "REFRESH_TOO_SOON", message: "soon", data: { retryAt: new Date(Date.now() + 42_000).toISOString() } } },
    });
    setup();
    fireEvent.click(await screen.findByRole("button", { name: /^Check again/ }));
    const waiting = await screen.findByRole("button", { name: /Check again.* in \d+ s/ });
    expect(waiting).toBeDisabled();
  });

  it("3d. the local rate limit uses its own sentence", async () => {
    api.attention.mockResolvedValue(page([unknown()]));
    api.check.mockRejectedValue({ response: { status: 503, data: { code: "RATE_LIMITED_LOCAL", message: "raw" } } });
    setup();
    fireEvent.click(await screen.findByRole("button", { name: /^Check again/ }));
    expect(await screen.findByText(/Too many Steadfast requests at once/)).toBeInTheDocument();
  });

  it("3e. unknown rows show the time and the tries", async () => {
    api.attention.mockResolvedValue(page([unknown()]));
    setup();
    await screen.findByText("SL-unknown");
    expect(screen.getByText(/3 tries/)).toBeInTheDocument();
  });

  it("4. Exception: Refresh calls refresh; without canRefresh there is no button", async () => {
    api.attention.mockResolvedValue(page([exception()]));
    api.refresh.mockResolvedValue({ shipment: exception(), eventsAdded: 0, trackingFetchedAt: null });
    setup();
    fireEvent.click(await screen.findByRole("button", { name: /^Refresh/ }));
    expect(api.refresh).toHaveBeenCalledWith("s-exception");
    expect(await screen.findByText(/Updated just now/)).toBeInTheDocument();
  });

  it("4b. no Refresh without canRefresh", async () => {
    api.attention.mockResolvedValue(page([item("exception", { actions: { canRefresh: false, canRetry: false, canCancelRequest: false, canRecall: false, canReceive: false } })]));
    setup();
    await screen.findByText("SL-exception");
    expect(screen.queryByRole("button", { name: /^Refresh/ })).toBeNull();
  });

  it("5. the provider cancel request links to the portal safely", async () => {
    api.attention.mockResolvedValue(page([cancel()]));
    setup();
    const link = await screen.findByRole("link", { name: /Open Steadfast portal/ });
    expect(link).toHaveAttribute("href", "https://steadfast.com.bd/login");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link).toHaveAccessibleName(/opens in a new tab/);
    expect(screen.getByText(/Customer not reachable/)).toBeInTheDocument();
    expect(screen.getByText(/Called twice/)).toBeInTheDocument();
  });

  it("6. the reason filter has a name and sends reason", async () => {
    api.attention.mockResolvedValue(page([unknown()]));
    setup();
    await screen.findByText("SL-unknown");
    fireEvent.change(screen.getByRole("combobox", { name: "Reason" }), { target: { value: "unknown" } });
    await waitFor(() => expect(api.attention.mock.lastCall![0]).toMatchObject({ reason: "unknown" }));
    expect(screen.getByTestId("location").textContent).toContain("reason=unknown");
  });

  it("7. empty says All clear; the error offers Try again", async () => {
    api.attention.mockResolvedValueOnce(page([]));
    setup();
    expect(await screen.findByText("All clear")).toBeInTheDocument();
    expect(screen.getByText(/Nothing needs attention/)).toBeInTheDocument();
  });

  it("7b. a load error shows Try again that refetches", async () => {
    api.attention.mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce(page([failed()]));
    setup();
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("SL-failed")).toBeInTheDocument();
  });

  it("7c. a refetch error keeps the rows", async () => {
    api.attention.mockResolvedValueOnce(page([failed()])).mockRejectedValueOnce(new Error("boom"));
    setup();
    await screen.findByText("SL-failed");
    fireEvent.click(screen.getByRole("button", { name: "Reload the list" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByText("SL-failed")).toBeInTheDocument();
  });

  it("8. Open sets ?shipment= and shows the detail modal", async () => {
    api.attention.mockResolvedValue(page([stalled()]));
    setup();
    fireEvent.click(await screen.findByRole("button", { name: /^Open/ }));
    expect(screen.getByTestId("location").textContent).toContain("shipment=s-stalled");
    expect(await screen.findByRole("dialog", { name: "Shipment s-stalled" })).toBeInTheDocument();
  });

  it("11. mobile renders cards with the reason chip and the same actions", async () => {
    mobile.value = true;
    api.attention.mockResolvedValue(page([failed(), stalled(), exception(), cancel()]));
    setup();
    const card = (await screen.findByText("SL-failed")).closest("article")!;
    expect(within(card).getByText("Booking failed")).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: /^Fix/ })).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: /^Retry/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Check again/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Refresh SL-exception/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open Steadfast portal/ })).toBeInTheDocument();
  });
});

describe("Needs Attention route", () => {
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
    api.attention.mockResolvedValue(page([]));
    auth.courierV2 = true;
    auth.edit = true;
  });
  afterEach(() => localStorage.removeItem("accessToken"));

  it("9. courierV2 off shows the FeatureGate text", async () => {
    auth.courierV2 = false;
    renderRoute("/courier/attention");
    expect(await screen.findByText("Steadfast shipping is not configured")).toBeInTheDocument();
    expect(api.attention).not.toHaveBeenCalled();
  });

  it("9b. view-only lands on the 403 view", async () => {
    auth.edit = false;
    renderRoute("/courier/attention");
    expect(await screen.findByText("403 Unauthorized")).toBeInTheDocument();
  });

  it("9c. with edit it renders the Needs Attention page", async () => {
    renderRoute("/courier/attention");
    expect(await screen.findByRole("heading", { name: "Needs Attention" })).toBeInTheDocument();
  });
});

describe("NeedsAttentionTable table semantics", () => {
  it("one named table: column headers, a rowgroup per reason, and only cells inside rows", async () => {
    api.attention.mockResolvedValue(page([failed(), stalled()]));
    api.counts.mockResolvedValue(countsOf({ failed: 1, stalled: 1 }));
    setup();
    const table = await screen.findByRole("table", { name: "Needs attention" });
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Invoice", "Customer", "Reason", "Action"]);
    const group = within(table).getByRole("rowgroup", { name: "Booking failed (1)" });
    expect(within(table).getByRole("rowgroup", { name: "Stalled (1)" })).toBeInTheDocument();
    const rows = within(group).getAllByRole("row");
    // the group's heading row, then the data row
    expect(within(rows[0]).getByRole("heading", { level: 2, name: "Booking failed (1)" })).toBeInTheDocument();
    expect(within(rows[1]).getAllByRole("cell")).toHaveLength(4);
    for (const r of within(table).getAllByRole("row")) {
      for (const child of Array.from(r.children)) {
        expect(["cell", "columnheader"]).toContain(child.getAttribute("role"));
      }
    }
  });
});

describe("NeedsAttentionTable unconfirmed Pathao bookings", () => {
  const pathaoUnknown = () => item("unknown", {
    id: "s-p", invoice: "INV-P1", provider: "pathao", status: "unknown_booking",
    actions: { canRefresh: false, canRetry: false, canCancelRequest: false, canRecall: false, canReceive: false, canCheck: false, canResolve: true },
  });

  it("a Pathao row says Checking with Pathao and offers Resolve, not Check again", async () => {
    api.attention.mockResolvedValue(page([pathaoUnknown()]));
    api.counts.mockResolvedValue(countsOf({ unknown: 1 }));
    setup();
    expect(await screen.findByRole("heading", { name: "Checking with Pathao (1)" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Check again/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Resolve INV-P1" }));
    expect(screen.getByRole("dialog", { name: "Resolve INV-P1" })).toBeInTheDocument();
    expect(resolveProps).toHaveBeenLastCalledWith(expect.objectContaining({ shipment: expect.objectContaining({ id: "s-p" }) }));
  });

  it("the mobile card names the courier on its chip", async () => {
    mobile.value = true;
    api.attention.mockResolvedValue(page([pathaoUnknown()]));
    setup();
    const card = await screen.findByRole("article", { name: "Shipment INV-P1" });
    expect(within(card).getByText("Checking with Pathao")).toBeInTheDocument();
  });

  it("no Resolve without add permission", async () => {
    perms.add = false;
    api.attention.mockResolvedValue(page([pathaoUnknown()]));
    setup();
    await screen.findByText("INV-P1");
    expect(screen.queryByRole("button", { name: /^Resolve/ })).toBeNull();
  });

  it("a Steadfast unknown row is unchanged: Check again, no Resolve", async () => {
    api.attention.mockResolvedValue(page([unknown()]));
    setup();
    expect(await screen.findByRole("button", { name: /^Check again/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Resolve/ })).toBeNull();
    expect(screen.getByRole("heading", { name: /^Checking with Steadfast/ })).toBeInTheDocument();
  });
});
