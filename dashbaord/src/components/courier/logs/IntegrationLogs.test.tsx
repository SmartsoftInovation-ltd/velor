import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import IntegrationLogs from "./IntegrationLogs";
import { courierApi } from "../api";
import type { ApiLog, Paged, WebhookLog } from "../types";
import { courierV2Routes } from "../../../routes/courierV2Routes";
import { AppWrapper } from "../../common/PageMeta";

vi.mock("../api", async (importActual) => {
  const actual = await importActual<typeof import("../api")>();
  return { ...actual, courierApi: { logs: vi.fn(), settings: vi.fn(() => new Promise(() => {})), health: vi.fn(() => new Promise(() => {})) } };
});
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
      can: (m: string, a: string) => auth.allowed && m === "courier-merchant" && a === "view",
    }),
  };
});

const api = vi.mocked(courierApi);

const apiLog = (over: Partial<ApiLog> = {}): ApiLog => ({
  id: "a1", operation: "create_order", method: "POST", path: "/create_order", httpStatus: 200, ok: true, durationMs: 412,
  errorCode: null, shipmentId: "s1", invoice: "SL-1001", createdAt: "2026-12-20T05:07:09.000Z",
  request: { invoice: "SL-1001", recipient_name: "<redacted>" }, response: { status: 200 }, ...over,
});
const hook = (over: Partial<WebhookLog> = {}): WebhookLog => ({
  id: "w1", receivedAt: "2026-12-20T06:00:00.000Z", authOk: true, signatureOk: true, result: "applied",
  parsed: { notificationType: "delivery_status", consignmentId: "1", invoice: "SL-2002", status: "delivered", updatedAt: null },
  shipmentId: "s2", body: { status: "delivered", recipient_name: "<redacted>" }, ...over,
});
const page = <T,>(items: T[], nextCursor: string | null = null): Paged<T> => ({ items, nextCursor });

const Probe = () => <output data-testid="loc">{useLocation().search}</output>;
const setup = (entry = "/courier/logs") => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[entry]}>
        <IntegrationLogs /><Probe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { user };
};
const lastQuery = () => api.logs.mock.calls[api.logs.mock.calls.length - 1][0];

beforeEach(() => {
  vi.clearAllMocks();
  mobile.value = false;
  api.logs.mockResolvedValue(page([apiLog()]));
});

describe("IntegrationLogs", () => {
  it("lists API calls with the time to the second", async () => {
    setup();
    const row = (await screen.findByText("create_order")).closest('[role="row"]')! as HTMLElement;
    expect(within(row).getByText("SL-1001")).toBeInTheDocument();
    expect(within(row).getByText("412 ms")).toBeInTheDocument();
    expect(within(row).getByText(/^\d\d:\d\d:\d\d (AM|PM)$/)).toBeInTheDocument();
    expect(lastQuery()).toMatchObject({ type: "api", limit: 50 });
  });

  it("sends ok=false for Failed only and type=webhook from the Webhooks tab", async () => {
    const { user } = setup();
    await screen.findByText("create_order");
    await user.click(screen.getByRole("checkbox", { name: "Failed only" }));
    await waitFor(() => expect(lastQuery()).toMatchObject({ type: "api", ok: false }));

    api.logs.mockResolvedValue(page([hook()]));
    await user.click(screen.getByRole("tab", { name: "Webhooks" }));
    await screen.findByText("delivery_status");
    expect(lastQuery()).toMatchObject({ type: "webhook" });
    expect(screen.getByTestId("loc")).toHaveTextContent("type=webhook");
    expect(screen.getByText("Signed")).toBeInTheDocument();
    expect(screen.getByText("applied")).toBeInTheDocument();
  });

  it("shows a rejected webhook as Rejected", async () => {
    api.logs.mockResolvedValue(page([hook({ authOk: false, result: "unauthorized" })]));
    setup("/courier/logs?type=webhook");
    expect(await screen.findByText("Rejected")).toBeInTheDocument();
  });

  it("opens a read-only JSON view that copies and announces", async () => {
    const { user } = setup();
    await screen.findByText("create_order");
    await user.click(screen.getByRole("button", { name: "View create_order call" }));
    const dialog = await screen.findByRole("dialog");
    const pre = within(dialog).getByTestId("log-json");
    expect(pre.tagName).toBe("PRE");
    expect(pre).toHaveTextContent('"invoice": "SL-1001"');
    await user.click(within(dialog).getByRole("button", { name: "Copy" }));
    expect(await navigator.clipboard.readText()).toContain('"invoice": "SL-1001"');
    expect(await within(dialog).findByText("Copied")).toBeInTheDocument();
  });

  it("says only the owner can see a webhook body when it is null", async () => {
    api.logs.mockResolvedValue(page([hook({ body: null })]));
    const { user } = setup("/courier/logs?type=webhook");
    await user.click(await screen.findByRole("button", { name: /^View delivery_status/ }));
    expect(await screen.findByText("Only the store owner can see webhook bodies.")).toBeInTheDocument();
  });

  it("debounces the shipment id filter into one call", async () => {
    const { user } = setup();
    await screen.findByText("create_order");
    api.logs.mockClear();
    await user.type(screen.getByLabelText("Shipment id"), "64b0c0ffee0000000000abcd");
    await waitFor(() => expect(api.logs).toHaveBeenCalledTimes(1));
    expect(lastQuery()).toMatchObject({ shipmentId: "64b0c0ffee0000000000abcd" });
  });

  it("loads 50 more with the cursor", async () => {
    api.logs.mockResolvedValueOnce(page([apiLog()], "c1")).mockResolvedValueOnce(page([apiLog({ id: "a2", operation: "status_by_cid" })]));
    const { user } = setup();
    await screen.findByText("create_order");
    await user.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByText("status_by_cid")).toBeInTheDocument();
    expect(lastQuery()).toMatchObject({ cursor: "c1" });
  });

  it("shows the empty state", async () => {
    api.logs.mockResolvedValue(page([]));
    setup();
    expect(await screen.findByText("No calls yet")).toBeInTheDocument();
  });

  it("shows an error with Try again", async () => {
    api.logs.mockRejectedValueOnce(new Error("boom"));
    const { user } = setup();
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("create_order")).toBeInTheDocument();
  });

  it("renders cards on a phone", async () => {
    mobile.value = true;
    setup();
    const card = await screen.findByRole("article", { name: "create_order call" });
    expect(within(card).getByRole("button", { name: "View create_order call" })).toBeInTheDocument();
  });
});

describe("/courier/logs route", () => {
  const renderRoute = () => {
    localStorage.setItem("accessToken", "t");
    return render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <AppWrapper>
          <MemoryRouter initialEntries={["/courier/logs"]}>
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

  it("renders with courier-merchant:view", async () => {
    renderRoute();
    expect(await screen.findByRole("heading", { name: "Integration Logs" })).toBeInTheDocument();
  });
  it("lands on the 403 view without it", async () => {
    auth.allowed = false;
    renderRoute();
    expect(await screen.findByText("403 Unauthorized")).toBeInTheDocument();
  });
  it("shows the FeatureGate text with the flag off", async () => {
    auth.courierV2 = false;
    renderRoute();
    expect(await screen.findByText("Steadfast shipping is not configured")).toBeInTheDocument();
    expect(api.logs).not.toHaveBeenCalled();
  });
});

describe("IntegrationLogs table semantics", () => {
  it("exposes a named table for each tab, and links the tab to its panel", async () => {
    const { user } = setup();
    const table = await screen.findByRole("table", { name: "Integration logs" });
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent))
      .toEqual(["Time", "Operation", "Status", "Duration", "Shipment", "Action"]);
    expect(within(within(table).getAllByRole("row")[1]).getAllByRole("cell")).toHaveLength(6);
    const tab = screen.getByRole("tab", { selected: true });
    const panel = screen.getByRole("tabpanel");
    expect(tab).toHaveAttribute("aria-controls", panel.id);
    expect(panel).toHaveAttribute("aria-labelledby", tab.id);

    api.logs.mockResolvedValue(page([hook()]));
    await user.click(screen.getByRole("tab", { name: "Webhooks" }));
    const hooks = await screen.findByRole("table", { name: "Integration logs" });
    await within(hooks).findByText("delivery_status");
    expect(within(hooks).getAllByRole("columnheader").map((h) => h.textContent))
      .toEqual(["Received", "Event", "Auth", "Result", "Shipment", "Action"]);
  });
});
