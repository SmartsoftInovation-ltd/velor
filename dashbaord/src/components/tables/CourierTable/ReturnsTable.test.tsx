import { Suspense } from "react";
import moment from "moment";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import ReturnsTable from "./ReturnsTable";
import { courierApi } from "../../courier/api";
import type { ReturnItem, ReturnsView } from "../../courier/types";
import { courierV2Routes } from "../../../routes/courierV2Routes";
import { AppWrapper } from "../../common/PageMeta";

vi.mock("../../courier/api", () => ({
  courierApi: { returns: vi.fn(), settings: vi.fn(() => new Promise(() => {})) },
}));
const mobile = vi.hoisted(() => ({ value: false }));
vi.mock("../../../hooks/useIsMobile", () => ({ default: () => mobile.value }));
vi.mock("../../courier/ShipmentDetailModal", () => ({
  default: (p: { shipmentId: string }) => <div role="dialog" aria-label={`Shipment ${p.shipmentId}`} />,
}));
vi.mock("../../courier/returns/ReceiveReturnModal", () => ({
  default: (p: { shipment: { id: string }; onDone: (t: string) => void }) => (
    <div role="dialog" aria-label={`Receive ${p.shipment.id}`}><button type="button" onClick={() => p.onDone("2 items added to stock")}>done</button></div>
  ),
}));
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
      isSuperAdmin: false, isLoading: false, user: { _id: "u1" },
      can: (m: string, a: string) => auth.allowed && m === "courier-return" && a === "view",
    }),
  };
});

const api = vi.mocked(courierApi);

const item = (over: Partial<ReturnItem> = {}): ReturnItem => ({
  id: "s1", orderId: "o1", invoice: "SL-1001", provider: "steadfast", status: "cancelled", bucket: "returning",
  providerStatus: "cancelled", consignmentId: "1", trackingCode: "T1", trackingUrl: null,
  recipient: { name: "Rahima Akter", phone: "017", address: "Dhaka" }, codAmount: 0, codCollected: null, deliveryCharge: null,
  deliveryType: "home",
  flags: { cancelRequested: false, providerCancelRequest: null, returnStatus: null, returnProgress: null, stale: false },
  serviceAlert: null, error: null,
  actions: { canRefresh: false, canRetry: false, canCancelRequest: false, canRecall: false, canReceive: true },
  lastSyncedAt: "2026-12-20T05:00:00.000Z", createdAt: "2026-12-19T05:00:00.000Z", createdBy: null, returnReceivedAt: null,
  type: "cancelled", stage: "to-receive", ...over,
});
const view = (items: ReturnItem[], nextCursor: string | null = null): ReturnsView => ({
  items, nextCursor, counts: { recalls: 1, "coming-back": 2, "to-receive": 3, received: 4 },
});

const Probe = () => <output data-testid="loc">{useLocation().search}</output>;
const setup = (entry = "/courier/returns") => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[entry]}>
        <ReturnsTable /><Probe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { user };
};

beforeEach(() => {
  vi.clearAllMocks();
  mobile.value = false;
  api.returns.mockResolvedValue(view([item()]));
});

describe("ReturnsTable", () => {
  it("defaults to To receive, shows counts and the row's columns", async () => {
    setup();
    expect(await screen.findByText("SL-1001")).toBeInTheDocument();
    expect(api.returns).toHaveBeenCalledWith(expect.objectContaining({ tab: "to-receive" }));
    const selected = screen.getByRole("tab", { selected: true });
    expect(selected).toHaveTextContent("To receive");
    expect(selected).toHaveTextContent("3");
    expect(screen.getByRole("tab", { name: /Coming back/ })).toHaveTextContent("2");
    const row = screen.getByText("SL-1001").closest('[role="row"]')! as HTMLElement;
    expect(within(row).getByText("Cancelled parcel")).toBeInTheDocument();
    expect(within(row).getByText("To receive")).toBeInTheDocument();
    expect(within(row).getByText("20 Dec 2026")).toBeInTheDocument();
    expect(within(row).getByText(moment("2026-12-20T05:00:00.000Z").format("hh:mm:ss A"))).toBeInTheDocument();
  });

  it("moves between tabs with the arrow keys, writes ?tab= and fetches that tab", async () => {
    const { user } = setup();
    await screen.findByText("SL-1001");
    screen.getByRole("tab", { selected: true }).focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: /Received/ })).toHaveFocus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.getByTestId("loc")).toHaveTextContent("tab=received"));
    await waitFor(() => expect(api.returns).toHaveBeenCalledWith(expect.objectContaining({ tab: "received" })));
    expect(screen.getByRole("tab", { name: /Received/ })).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("tab", { name: /To receive/ })).toHaveAttribute("tabindex", "-1");
    await user.click(screen.getByRole("tab", { name: /Recalls/ }));
    await waitFor(() => expect(api.returns).toHaveBeenCalledWith(expect.objectContaining({ tab: "recalls" })));
  });

  it("Receive opens the receive modal for that shipment and its result is announced; Open sets ?shipment=", async () => {
    const { user } = setup();
    await user.click(await screen.findByRole("button", { name: "Receive SL-1001" }));
    expect(screen.getByRole("dialog", { name: "Receive s1" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "done" }));
    expect(screen.getByText("2 items added to stock")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Open SL-1001" }));
    expect(screen.getByTestId("loc")).toHaveTextContent("shipment=s1");
  });

  it("offers no Receive when the parcel cannot be received yet", async () => {
    api.returns.mockResolvedValue(view([item({ stage: "coming-back", actions: { ...item().actions, canReceive: false } })]));
    setup();
    await screen.findByText("SL-1001");
    expect(screen.queryByRole("button", { name: /Receive/ })).toBeNull();
    expect(screen.getByText("Coming back", { selector: "span.rounded-full" })).toBeInTheDocument();
  });

  it("filters by date and passes it to the query", async () => {
    const { user } = setup();
    await screen.findByText("SL-1001");
    await user.click(screen.getByRole("button", { name: "Pick dates" }));
    await waitFor(() => expect(api.returns).toHaveBeenCalledWith(expect.objectContaining({ from: expect.any(String), to: expect.any(String) })));
  });

  it("shows the empty state of a tab", async () => {
    api.returns.mockResolvedValue(view([]));
    const { user } = setup("/courier/returns?tab=coming-back");
    expect(await screen.findByText("Nothing on its way back")).toBeInTheDocument();
    expect(user).toBeTruthy();
  });

  it("shows an error with Try again", async () => {
    api.returns.mockRejectedValueOnce(new Error("boom"));
    const { user } = setup();
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("SL-1001")).toBeInTheDocument();
  });

  it("loads more with the cursor", async () => {
    api.returns.mockResolvedValueOnce(view([item()], "c1")).mockResolvedValueOnce(view([item({ id: "s2", invoice: "SL-1002" })]));
    const { user } = setup();
    await user.click(await screen.findByRole("button", { name: "Load more" }));
    expect(await screen.findByText("SL-1002")).toBeInTheDocument();
    expect(api.returns).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: "c1" }));
  });

  it("renders cards on mobile with the same action names", async () => {
    mobile.value = true;
    const { user } = setup();
    const card = await screen.findByRole("article", { name: "Return SL-1001" });
    expect(within(card).getByText("Cancelled parcel")).toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: "Receive SL-1001" }));
    expect(screen.getByRole("dialog", { name: "Receive s1" })).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Open SL-1001" })).toBeInTheDocument();
  });
});

describe("/courier/returns route", () => {
  const renderRoute = () => {
    localStorage.setItem("accessToken", "t");
    return render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <AppWrapper>
          <MemoryRouter initialEntries={["/courier/returns"]}>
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
  beforeEach(() => { auth.courierV2 = true; auth.allowed = true; });
  afterEach(() => localStorage.removeItem("accessToken"));

  it("renders the Returns page with courier-return:view", async () => {
    renderRoute();
    expect(await screen.findByRole("heading", { name: "Returns" })).toBeInTheDocument();
  });
  it("lands on the 403 view without the permission", async () => {
    auth.allowed = false;
    renderRoute();
    expect(await screen.findByText("403 Unauthorized")).toBeInTheDocument();
  });
  it("shows the FeatureGate text with the flag off", async () => {
    auth.courierV2 = false;
    renderRoute();
    expect(await screen.findByText("Steadfast shipping is not configured")).toBeInTheDocument();
    expect(api.returns).not.toHaveBeenCalled();
  });
});

describe("ReturnsTable table semantics", () => {
  it("exposes a named table with column headers and cells on the first row", async () => {
    setup();
    const table = await screen.findByRole("table", { name: "Returns" });
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent))
      .toEqual(["Invoice", "Customer", "Type", "Status", "Updated", "Action"]);
    const first = within(table).getAllByRole("row")[1];
    expect(within(first).getAllByRole("cell")).toHaveLength(6);
    for (const r of within(table).getAllByRole("row")) {
      for (const child of Array.from(r.children)) expect(["cell", "columnheader"]).toContain(child.getAttribute("role"));
    }
  });
});
