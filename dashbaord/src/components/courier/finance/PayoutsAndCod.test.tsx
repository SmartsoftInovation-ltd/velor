import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router";
import PayoutsAndCod from "./PayoutsAndCod";
import { courierApi } from "../api";
import type { CodReport, CodRow, Payout, PayoutDetail, Shipment } from "../types";
import { courierV2Routes } from "../../../routes/courierV2Routes";
import { AppWrapper } from "../../common/PageMeta";

vi.mock("../api", () => ({
  courierApi: {
    balance: vi.fn(), payouts: vi.fn(), payout: vi.fn(), codReport: vi.fn(), codReportCsv: vi.fn(),
    health: vi.fn(() => new Promise(() => {})),
  },
  courierErrorOf: (e: unknown) => ({ status: null, code: null, message: String((e as Error)?.message ?? "failed"), data: null }),
}));
vi.mock("../overview/CourierOverview", () => ({ default: () => <p>overview body</p> }));
const mobile = vi.hoisted(() => ({ value: false }));
vi.mock("../../../hooks/useIsMobile", () => ({ default: () => mobile.value }));
vi.mock("../../tables/OrderTable/OrderDateFilter", () => ({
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
      can: (m: string, a: string) => auth.allowed && m === "courier-delivery" && a === "view",
    }),
  };
});

const api = vi.mocked(courierApi);

const payout = (over: Partial<Payout> = {}): Payout => ({
  paymentId: "PAY-1001", amount: 5000.4, charges: 120, total: 4880.4, method: "bKash", statusLabel: "Paid", status: "paid",
  readyAt: "2026-12-20T05:00:00.000Z", paidAt: "2026-12-21T12:30:15.000Z", matchedShipments: 2, ...over,
});
const codRow = (over: Partial<CodRow> = {}): CodRow => ({
  id: "c1", invoice: "SL-1A2B", consignmentId: "9", status: "delivered", cod: 1060.75, collected: 1060.75, deliveryCharge: null,
  payment: "PAY-9000", paidAt: null, ...over,
});
const report = (items: CodRow[] = [codRow()], nextCursor: string | null = null): CodReport => ({
  summary: {
    booked: 2000.4, awaitingApproval: 300.6, delivered: 1060.75, paidOut: 500.2, outstanding: 560.55, deliveryCharges: 100, unreconciled: 0,
    counts: { booked: 3, delivered: 2, paidOut: 1 },
  },
  items, nextCursor,
});
const shipment = { id: "s1", invoice: "SL-1A2B", status: "delivered" } as Shipment;
const detail = (): PayoutDetail => ({
  payout: payout(),
  parcels: [
    { invoice: "SL-1A2B", consignmentId: "9", codAmount: 1060.4, charge: 60, shipment },
    { invoice: "SL-XXXX", consignmentId: "10", codAmount: 500, charge: null, shipment: null },
  ],
});

const setup = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter><PayoutsAndCod /></MemoryRouter>
    </QueryClientProvider>,
  );
  return { user };
};

beforeEach(() => {
  vi.clearAllMocks();
  mobile.value = false;
  api.balance.mockResolvedValue({ balance: 4820, cachedAt: "2026-12-25T00:00:00.000Z" });
  api.payouts.mockResolvedValue({ items: [payout()], nextCursor: null, lastSyncedAt: "2026-12-25T12:00:00.000Z" });
  api.codReport.mockResolvedValue(report());
  api.payout.mockResolvedValue(detail());
});

describe("PayoutsAndCod", () => {
  it("rounds the summary cards and keeps Awaiting confirmation apart with its help text", async () => {
    setup();
    const delivered = await screen.findByRole("group", { name: "Delivered" });
    expect(within(delivered).getByText("৳1,061")).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "COD booked" })).getByText("৳2,000")).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "Paid out" })).getByText("৳500")).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "Outstanding" })).getByText("৳561")).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "Balance" })).getByText("৳4,820")).toBeInTheDocument();
    const awaiting = screen.getByRole("group", { name: "Awaiting confirmation" });
    expect(within(awaiting).getByText("৳301")).toBeInTheDocument();
    expect(within(awaiting).getByText("Not counted as delivered until Steadfast confirms")).toBeInTheDocument();
    // apart: not inside the row of the other cards
    expect(awaiting.parentElement).not.toBe(delivered.parentElement);
  });

  it("T16 double border: Awaiting confirmation is one bordered card, not a box inside a box, and the payouts table keeps its role with a single border", async () => {
    setup();
    const awaiting = await screen.findByRole("group", { name: "Awaiting confirmation" });
    const border = (el: Element | null) => /(^|\s)border(\s|$)/.test(el?.className ?? "");
    expect(border(awaiting)).toBe(true);
    expect(border(awaiting.parentElement)).toBe(false);
    const table = await screen.findByRole("table", { name: "Payouts" });
    expect(border(table)).toBe(false);
    expect(border(table.parentElement)).toBe(true);
    expect(within(table).getAllByRole("columnheader").length).toBeGreaterThan(0);
  });

  it("round 2 N2: says what Outstanding leaves out only when there is an unreconciled amount", async () => {
    setup();
    const outstanding = await screen.findByRole("group", { name: "Outstanding" });
    expect(within(outstanding).getByText("Delivered, not yet paid out")).toBeInTheDocument();
    expect(screen.queryByText(/before payout tracking started/)).toBeNull();
  });

  it("round 2 N2: names the left-out amount from parcels delivered before payout tracking started", async () => {
    const r = report();
    api.codReport.mockResolvedValue({ ...r, summary: { ...r.summary, unreconciled: 125000.4 } });
    setup();
    const outstanding = await screen.findByRole("group", { name: "Outstanding" });
    expect(await within(outstanding).findByText("Delivered, not yet paid out. Excludes ৳1,25,000 from parcels delivered before payout tracking started.")).toBeInTheDocument();
  });

  describe("Export CSV", () => {
    const createObjectURL = vi.fn(() => "blob:csv");
    const revokeObjectURL = vi.fn();
    let click: ReturnType<typeof vi.spyOn>;
    let download = "";
    beforeEach(() => {
      Object.assign(URL, { createObjectURL, revokeObjectURL });
      createObjectURL.mockClear(); revokeObjectURL.mockClear();
      click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { download = this.download; });
    });
    afterEach(() => click.mockRestore());

    it("calls the export once on a double click, downloads through an object URL and revokes it", async () => {
      let resolve!: (v: { blob: Blob; truncated: boolean; unreconciled: number | null }) => void;
      api.codReportCsv.mockReturnValue(new Promise((r) => { resolve = r; }));
      const { user } = setup();
      await user.click(await screen.findByRole("button", { name: "Pick dates" }));
      const button = await screen.findByRole("button", { name: "Export CSV" });
      await user.dblClick(button);
      expect(api.codReportCsv).toHaveBeenCalledTimes(1);
      expect(button).toBeDisabled();
      resolve({ blob: new Blob(["x"]), truncated: false, unreconciled: null });
      await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      expect(download).toBe("steadfast-cod-2026-12-01-2026-12-05.csv");
      await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith("blob:csv"));
      expect(button).toBeEnabled();
      expect(screen.queryByText(/narrow the date range/)).toBeNull();
    });

    it("names the file from the picked dates and tells the user when the export was cut short", async () => {
      api.codReportCsv.mockResolvedValue({ blob: new Blob(["x"]), truncated: true, unreconciled: null });
      const { user } = setup();
      await user.click(await screen.findByRole("button", { name: "Export CSV" }));
      await waitFor(() => expect(click).toHaveBeenCalled());
      expect(download).toBe("steadfast-cod-all-all.csv");
      expect(await screen.findByRole("status", { name: "Export result" })).toHaveTextContent("Truncated: the file stops at the row limit, so narrow the date range and export again.");
    });

    it("T6 case 7: announces the note the file ends with when the server left an amount out", async () => {
      api.codReportCsv.mockResolvedValue({ blob: new Blob(["x"]), truncated: false, unreconciled: 9000 });
      const { user } = setup();
      await user.click(await screen.findByRole("button", { name: "Export CSV" }));
      expect(await screen.findByRole("status", { name: "Export result" })).toHaveTextContent(
        "The file ends with a note: it excludes ৳9,000 from parcels delivered before payout tracking started.",
      );
    });

    it("T6: says nothing about a note when nothing was left out", async () => {
      api.codReportCsv.mockResolvedValue({ blob: new Blob(["x"]), truncated: false, unreconciled: 0 });
      const { user } = setup();
      await user.click(await screen.findByRole("button", { name: "Export CSV" }));
      await waitFor(() => expect(click).toHaveBeenCalled());
      expect(screen.queryByText(/The file ends with a note/)).toBeNull();
    });

    it("shows an alert when the export fails", async () => {
      api.codReportCsv.mockRejectedValue(new Error("Server said no"));
      const { user } = setup();
      await user.click(await screen.findByRole("button", { name: "Export CSV" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Server said no");
      expect(click).not.toHaveBeenCalled();
      expect(screen.getByRole("button", { name: "Export CSV" })).toBeEnabled();
    });
  });

  it("filters by status and appends on Load more", async () => {
    api.payouts.mockResolvedValueOnce({ items: [payout()], nextCursor: "c1", lastSyncedAt: null })
      .mockResolvedValue({ items: [payout({ paymentId: "PAY-2002" })], nextCursor: null, lastSyncedAt: null });
    const { user } = setup();
    await screen.findByText("PAY-1001");
    await user.click(screen.getByRole("button", { name: "Load more payouts" }));
    expect(await screen.findByText("PAY-2002")).toBeInTheDocument();
    expect(screen.getByText("PAY-1001")).toBeInTheDocument();
    expect(api.payouts).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: "c1" }));
    api.payouts.mockClear();
    await user.selectOptions(screen.getByLabelText("Status"), "paid");
    await waitFor(() => expect(api.payouts).toHaveBeenCalledWith(expect.objectContaining({ status: "paid" })));
  });

  it("shows payout columns, Ready as text, a dash for no paid date, and the sync footer", async () => {
    api.payouts.mockResolvedValue({
      items: [payout(), payout({ paymentId: "PAY-3003", status: "ready", paidAt: null, method: null })],
      nextCursor: null, lastSyncedAt: "2026-12-25T12:00:00.000Z",
    });
    setup();
    const ready = (await screen.findByText("PAY-3003")).closest('[role="row"]')! as HTMLElement;
    expect(within(ready).getByText("Ready")).toBeInTheDocument();
    expect(within(ready).getAllByText("—").length).toBeGreaterThan(0);
    const paid = screen.getByText("PAY-1001").closest('[role="row"]')! as HTMLElement;
    expect(within(paid).getByText("Paid")).toBeInTheDocument();
    expect(within(paid).getByText("৳5,000")).toBeInTheDocument();
    expect(paid.querySelector("time")).toHaveTextContent(/21 Dec 2026\d{2}:\d{2}:\d{2} [AP]M/);
    expect(screen.getByText(/Synced nightly at 02:30 and when Steadfast sends a payment webhook\. Last sync 25 Dec 2026/)).toBeInTheDocument();
  });

  it("Open shows the payout parcels with matched shipment pills and Not matched", async () => {
    const { user } = setup();
    await user.click(await screen.findByRole("button", { name: "Open PAY-1001" }));
    const dialog = await screen.findByRole("dialog", { name: /PAY-1001/ });
    expect(api.payout).toHaveBeenCalledWith("PAY-1001");
    const rows = await within(dialog).findAllByRole("row");
    expect(within(rows[1]).getByText("SL-1A2B")).toBeInTheDocument();
    expect(within(rows[1]).getByText("Delivered")).toBeInTheDocument();
    expect(within(rows[2]).getByText("Not matched")).toBeInTheDocument();
    expect(within(rows[2]).getByText("—")).toBeInTheDocument();
  });

  it("renders the COD report with a dash for an unreported charge, and loads more of it", async () => {
    api.codReport.mockResolvedValueOnce(report([codRow()], "k1")).mockResolvedValue(report([codRow({ id: "c2", invoice: "SL-3C4D", deliveryCharge: 60 })]));
    const { user } = setup();
    const row = (await screen.findByText("SL-1A2B", { selector: "td, p" })).closest('[role="row"], tr')!;
    expect(within(row as HTMLElement).getByText("—")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Load more COD rows" }));
    expect(await screen.findByText("SL-3C4D")).toBeInTheDocument();
    expect(api.codReport).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: "k1" }));
  });

  it("keeps the Balance card when the COD report fails", async () => {
    api.codReport.mockRejectedValue(new Error("boom"));
    setup();
    expect(within(await screen.findByRole("group", { name: "Balance" })).findByText("৳4,820")).resolves.toBeInTheDocument();
    expect(await screen.findByText("Could not load the COD summary.")).toBeInTheDocument();
  });

  it("shows an error when Load more fails", async () => {
    api.payouts.mockResolvedValueOnce({ items: [payout()], nextCursor: "c1", lastSyncedAt: null }).mockRejectedValue(new Error("down"));
    const { user } = setup();
    await user.click(await screen.findByRole("button", { name: "Load more payouts" }));
    expect(await screen.findByText("Could not load more payouts.")).toBeInTheDocument();
    expect(screen.getByText("PAY-1001")).toBeInTheDocument();
  });

  it("clears the truncation note when the dates change", async () => {
    api.codReportCsv.mockResolvedValue({ blob: new Blob(["x"]), truncated: true, unreconciled: null });
    Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => {} });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const { user } = setup();
    await user.click(await screen.findByRole("button", { name: "Export CSV" }));
    expect(await screen.findByText(/narrow the date range/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Pick dates" }));
    await waitFor(() => expect(screen.queryByText(/narrow the date range/)).toBeNull());
    click.mockRestore();
  });

  it("shows the empty copy when nothing is synced", async () => {
    api.payouts.mockResolvedValue({ items: [], nextCursor: null, lastSyncedAt: null });
    setup();
    expect(await screen.findByText("No payouts synced yet (synced nightly)")).toBeInTheDocument();
  });

  it("renders payouts as cards on mobile", async () => {
    mobile.value = true;
    const { user } = setup();
    const card = await screen.findByRole("article", { name: "Payout PAY-1001" });
    await user.click(within(card).getByRole("button", { name: "Open PAY-1001" }));
    expect(await screen.findByRole("dialog", { name: /PAY-1001/ })).toBeInTheDocument();
  });
});

describe("courier finance routes", () => {
  const renderRoute = (path: string) => {
    localStorage.setItem("accessToken", "t");
    return render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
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
  beforeEach(() => { auth.courierV2 = true; auth.allowed = true; });
  afterEach(() => localStorage.removeItem("accessToken"));

  it.each([
    ["/courier/overview", "Overview"],
    ["/courier/payouts", "Payouts & COD"],
  ])("%s renders with courier-delivery:view", async (path, heading) => {
    renderRoute(path);
    expect(await screen.findByRole("heading", { name: heading })).toBeInTheDocument();
  });
  it.each(["/courier/overview", "/courier/payouts"])("%s lands on 403 without the permission", async (path) => {
    auth.allowed = false;
    renderRoute(path);
    expect(await screen.findByText("403 Unauthorized")).toBeInTheDocument();
  });
  it.each(["/courier/overview", "/courier/payouts"])("%s shows the FeatureGate text with the flag off", async (path) => {
    auth.courierV2 = false;
    renderRoute(path);
    expect(await screen.findByText("Steadfast shipping is not configured")).toBeInTheDocument();
    expect(api.payouts).not.toHaveBeenCalled();
  });
});

describe("PayoutsAndCod table semantics", () => {
  it("exposes the payouts and COD lists as named tables", async () => {
    setup();
    const payouts = await screen.findByRole("table", { name: "Payouts" });
    expect(within(payouts).getAllByRole("columnheader").map((h) => h.textContent))
      .toEqual(["Payment", "Method", "Amount", "Charges", "Status", "Paid at", "Action"]);
    expect(within(within(payouts).getAllByRole("row")[1]).getAllByRole("cell")).toHaveLength(7);
    const cod = await screen.findByRole("table", { name: "COD report" });
    expect(within(cod).getAllByRole("columnheader").map((h) => h.textContent))
      .toEqual(["Invoice", "Status", "COD", "Collected", "Delivery charge", "Payment"]);
    expect(within(within(cod).getAllByRole("row")[1]).getAllByRole("cell")).toHaveLength(6);
  });
});
