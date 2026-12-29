import moment from "moment";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import CourierOverview from "./CourierOverview";
import { courierApi } from "../api";
import type { AttentionItem, Overview } from "../types";

vi.mock("../api", () => ({
  courierApi: { overview: vi.fn(), balance: vi.fn(), attention: vi.fn() },
  courierErrorOf: (e: { response?: { status?: number; data?: { message?: string; data?: unknown } } }) => ({
    status: e?.response?.status ?? null, code: null, message: e?.response?.data?.message ?? "failed",
    data: (e?.response?.data?.data as Record<string, unknown>) ?? null,
  }),
}));
vi.mock("react-apexcharts", () => ({ default: () => <div data-testid="chart" /> }));
vi.mock("../../../context/ThemeContext", () => ({ useTheme: () => ({ theme: "light" }) }));
vi.mock("../../tables/OrderTable/OrderDateFilter", () => ({
  default: ({ onChange }: { onChange: (v: { from: string; to: string }) => void }) => (
    <>
      <button type="button" onClick={() => onChange({ from: "2026-12-01", to: "2026-12-05" })}>Pick dates</button>
      <button type="button" onClick={() => onChange({ from: "2024-12-01", to: "2026-12-05" })}>Pick two years</button>
    </>
  ),
}));
const auth = vi.hoisted(() => ({ edit: true }));
vi.mock("../../../hooks/usePermission", () => ({
  usePermission: (m: string, a: string) => m === "courier-delivery" && (a === "view" || auth.edit),
}));

const api = vi.mocked(courierApi);

const overview = (over: Partial<Overview> = {}): Overview => ({
  counts: { booked: 10, inTransit: 5, awaitingApproval: 2, delivered: 20, partiallyDelivered: 1, cancelled: 3, exception: 1, failed: 4 },
  successRate: 94.6, avgHoursToDeliver: 31,
  cod: { booked: 500000, awaitingApproval: 9000, delivered: 300000, paidOut: 175700, outstanding: 124300.4, deliveryCharges: 3000, unreconciled: 0 },
  daily: [
    { date: "2026-12-01", booked: 3, delivered: 1, cancelled: 0 },
    { date: "2026-12-02", booked: 4, delivered: 2, cancelled: 1 },
    { date: "2026-12-03", booked: 0, delivered: 0, cancelled: 0 },
  ],
  attention: 4,
  recentDelivered: [{ id: "s1", invoice: "SL-1A2B", recipientName: "Rahim Uddin", codAmount: 1060.4, finalAt: "2026-12-24T10:00:00.000Z" }],
  ...over,
});
const attentionItem = { id: "a1", invoice: "SL-9F1A", reason: "failed", since: "2026-12-24T00:00:00.000Z", tries: 1 } as AttentionItem;

const setup = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter><CourierOverview /></MemoryRouter>
    </QueryClientProvider>,
  );
  return { user };
};
const card = (name: string) => screen.getByRole("group", { name });

beforeEach(() => {
  vi.clearAllMocks();
  auth.edit = true;
  api.overview.mockResolvedValue(overview());
  api.balance.mockResolvedValue({ balance: 4820, cachedAt: "2026-12-25T00:00:00.000Z" });
  api.attention.mockResolvedValue({ items: [attentionItem], nextCursor: null });
});

describe("CourierOverview", () => {
  it("asks for this month by default and renders the counts, rates and COD line", async () => {
    setup();
    expect(await within(await screen.findByRole("group", { name: "Booked" })).findByText("42")).toBeInTheDocument();
    const q = api.overview.mock.calls[0][0];
    expect(moment(q.from).isSame(moment().startOf("month"))).toBe(true);
    expect(within(card("In transit")).getByText("5")).toBeInTheDocument();
    expect(within(card("Delivered")).getByText("21")).toBeInTheDocument();
    expect(within(card("Cancelled")).getByText("3")).toBeInTheDocument();
    expect(within(card("Balance")).getByText("৳4,820")).toBeInTheDocument();
    const line = screen.getByTestId("summary-line");
    expect(line).toHaveTextContent("Success rate 94.6%");
    expect(line).toHaveTextContent("Avg. time to deliver 31 h");
    expect(line).toHaveTextContent("COD outstanding ৳1,24,300");
  });

  it("round 2 N2: explains a non-zero unreconciled amount under the COD line, and says nothing when it is zero", async () => {
    setup();
    await screen.findByTestId("summary-line");
    expect(screen.queryByText(/before payout tracking started/)).toBeNull();
  });

  it("round 2 N2: shows the left-out amount when there is one", async () => {
    const base = overview();
    api.overview.mockResolvedValue(overview({ cod: { ...base.cod, unreconciled: 9000 } }));
    setup();
    expect(await screen.findByText("COD outstanding excludes ৳9,000 from parcels delivered before payout tracking started.")).toBeInTheDocument();
  });

  it("shows null rates as a dash with screen reader text, never NaN or 0%", async () => {
    api.overview.mockResolvedValue(overview({ successRate: null, avgHoursToDeliver: null }));
    setup();
    const line = await screen.findByTestId("summary-line");
    expect(line).toHaveTextContent("Success rate —");
    expect(line).toHaveTextContent("Avg. time to deliver —");
    expect(within(line).getAllByText("not available yet")).toHaveLength(2);
    expect(line).not.toHaveTextContent(/NaN|0%/);
  });

  it("shows a negative balance in red with the minus sign", async () => {
    api.balance.mockResolvedValue({ balance: -1200, cachedAt: "2026-12-25T00:00:00.000Z" });
    setup();
    const value = await within(await screen.findByRole("group", { name: "Balance" })).findByText("-৳1,200");
    expect(value.className).toMatch(/error/);
  });

  it("says Balance unavailable on a 502 and still renders the other cards", async () => {
    api.balance.mockRejectedValue({ response: { status: 502, data: { message: "bad gateway" } } });
    setup();
    expect(await within(await screen.findByRole("group", { name: "Balance" })).findByText("Balance unavailable")).toBeInTheDocument();
    expect(await within(card("Booked")).findByText("42")).toBeInTheDocument();
  });

  it("refetches the overview with the picked dates", async () => {
    const { user } = setup();
    await screen.findByText("Daily shipments");
    await user.click(screen.getByRole("button", { name: "Pick dates" }));
    await waitFor(() => expect(api.overview).toHaveBeenCalledTimes(2));
    const q = api.overview.mock.calls[1][0];
    expect(moment(q.from).format("YYYY-MM-DD")).toBe("2026-12-01");
    expect(moment(q.to).format("YYYY-MM-DD")).toBe("2026-12-05");
  });

  it("rejects a range over 366 days with a message and sends no request", async () => {
    const { user } = setup();
    await screen.findByText("Daily shipments");
    await user.click(screen.getByRole("button", { name: "Pick two years" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The range can be at most 366 days");
    expect(api.overview).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Pick dates" }));
    await waitFor(() => expect(api.overview).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(/at most 366 days/)).toBeNull();
  });

  it("shows the backend's reason, bounded, on a 400 and offers no useless retry", async () => {
    api.overview.mockRejectedValue({ response: { status: 400, data: { message: "Invalid date range", data: { reason: "x".repeat(500) } } } });
    setup();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent!.length).toBeLessThan(260);
    expect(alert).toHaveTextContent("xxx");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("describes the chart in words and gives a hidden table with one row per day", async () => {
    setup();
    const wrapper = await screen.findByRole("group", { name: "Daily shipments chart" });
    const table = document.getElementById(wrapper.getAttribute("aria-describedby")!)!;
    expect(table.tagName).toBe("TABLE");
    expect(within(table).getAllByRole("row")).toHaveLength(1 + 3);
    expect(within(table).getByRole("row", { name: /02 Dec 2026/ })).toHaveTextContent("4");
    // the two counting bases are said out loud
    expect(screen.getByText(/Booked counts parcels by the day they were booked/)).toBeInTheDocument();
    expect(screen.getByText(/Attention covers the whole store/)).toBeInTheDocument();
  });

  it("hides the attention list without edit and links the Attention card with edit", async () => {
    auth.edit = false;
    setup();
    await within(await screen.findByRole("group", { name: "Attention" })).findByText("4");
    expect(screen.queryByRole("link", { name: /Attention/ })).toBeNull();
    expect(screen.queryByText("Needs attention")).toBeNull();
    expect(api.attention).not.toHaveBeenCalled();
  });

  it("with edit links Attention to the queue and lists the first five", async () => {
    setup();
    const link = await screen.findByRole("link", { name: /Attention/ });
    expect(link).toHaveAttribute("href", "/courier/attention");
    expect(await screen.findByText("SL-9F1A")).toBeInTheDocument();
    expect(api.attention).toHaveBeenCalledWith({ limit: 5 });
  });

  it("lists recent deliveries with rounded COD and the full time in a title", async () => {
    setup();
    const row = await screen.findByText("SL-1A2B");
    const item = row.closest("li")!;
    expect(item).toHaveTextContent("Rahim Uddin");
    expect(item).toHaveTextContent("৳1,060");
    expect(item.querySelector("time")).toHaveAttribute("title", expect.stringMatching(/\d{2} Dec 2026, \d{2}:\d{2}:\d{2} [AP]M/));
  });

  it("shows the empty copy for a range with no shipments", async () => {
    api.overview.mockResolvedValue(overview({
      counts: { booked: 0, inTransit: 0, awaitingApproval: 0, delivered: 0, partiallyDelivered: 0, cancelled: 0, exception: 0, failed: 0 },
      daily: [], recentDelivered: [], successRate: null, avgHoursToDeliver: null,
    }));
    setup();
    expect(await screen.findByText("No shipments in this range")).toBeInTheDocument();
  });

  it("shows busy skeleton cards while loading", () => {
    api.overview.mockReturnValue(new Promise(() => {}));
    setup();
    expect(screen.getByRole("status", { name: "Loading overview" })).toHaveAttribute("aria-busy", "true");
  });
});
