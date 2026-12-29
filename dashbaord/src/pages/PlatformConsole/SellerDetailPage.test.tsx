import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router";
import SellerDetailPage from "./SellerDetailPage";

const tenant = { _id: "t1", name: "Pizza Shop", slug: "pizzashop", status: "active", plan: "standard", limits: { maxStaff: 5 }, webhookKey: "K", createdAt: "2026-09-17T00:00:00Z" };
const features = { sms: true, email: false, sslcommerz: false, couriers: { pathao: false, steadfast: false }, cloudinary: true, ai: false, courierEnabled: true };

const tenants = {
  get: vi.fn(async () => tenant),
  suspend: vi.fn(async () => ({ ...tenant, status: "suspended" })),
  activate: vi.fn(),
  update: vi.fn(async () => tenant),
  audit: vi.fn(async () => ({ items: [{ _id: "a1", action: "TENANT_SETTINGS_UPDATED", actorEmail: "owner@platform.test", changes: ["sms.apiKey"], createdAt: "2026-09-17T00:00:00Z" }], total: 1, page: 1, limit: 20 })),
};
const settings = {
  schema: vi.fn(async () => [
    { key: "general", path: "general", testable: false, fields: [{ name: "invoicePrefix", type: "string", required: false, default: "INV", pattern: "^[A-Z0-9]{2,8}$" }] },
    { key: "sms", path: "sms", testable: true, fields: [{ name: "enabled", type: "boolean", required: false, default: false }, { name: "senderId", type: "string", required: true, default: "" }] },
    { key: "sslcommerz", path: "payment/sslcommerz", testable: true, fields: [{ name: "enabled", type: "boolean", required: false, default: false }, { name: "storeId", type: "string", required: true, default: "" }] },
  ]),
  get: vi.fn(async () => ({ settings: { general: { invoicePrefix: "PIZZAS" }, sms: { enabled: true, senderId: "880" }, sslcommerz: { enabled: false, storeId: "" } }, features, version: 3 })),
  update: vi.fn(async () => ({ changes: ["x"], version: 4 })),
  test: vi.fn(async () => ({ ok: true })),
  webhooks: vi.fn(async () => ({ sslcommerz: { ipn: "https://api/hooks/sslcommerz/K/ipn" }, pathao: "https://api/hooks/pathao/K", steadfast: "https://api/hooks/steadfast/K" })),
};

const logo = {
  get: vi.fn(async () => ({ url: "https://x/old.png", status: "uploaded", lastError: "", hasSiteInformation: true })),
  upload: vi.fn(async () => ({ url: "https://x/old.png", status: "pending", lastError: "", hasSiteInformation: true })),
};

const courier = {
  health: vi.fn(async () => ({
    health: {
      authStatus: "failed", lastSuccessAt: "2026-12-20T05:07:09.000Z", lastWebhookAt: "2026-12-20T05:07:09.000Z", lastSignedWebhookAt: null,
      pausedUntil: "2026-12-25T09:00:00.000Z", pauseReason: "lockout", providerSuspended: "Account under review",
      alerts: [{ code: "WEBHOOK_UNSIGNED", at: "2026-12-20T05:07:09.000Z" }, { code: "NO_SUCCESS_2H", at: "2026-12-20T05:07:09.000Z" }],
    },
    webhook: { lastWebhookAt: "2026-12-20T05:07:09.000Z", lastSignedWebhookAt: null, rejected24h: 7 },
    counts: { active: 42, attention: 3, unknownBooking: 1 },
    lastPollAt: "2026-12-20T05:00:00.000Z", courierV2: true, enabled: true,
  })),
  logs: vi.fn(async () => ({
    items: [{
      id: "w1", receivedAt: "2026-12-20T06:00:00.000Z", authOk: false, signatureOk: false, result: "unauthorized",
      parsed: { notificationType: "delivery_status", consignmentId: "1", invoice: "SL-9", status: "delivered", updatedAt: null },
      shipmentId: "s2", body: { status: "delivered" },
    }],
    nextCursor: null,
  })),
};

vi.mock("../../platform/endpoints", () => {
  // Resolved lazily: the mock factory is hoisted above the mocks it forwards to
  const forward = (pick: () => Record<string, (...a: unknown[]) => unknown>) =>
    new Proxy({}, { get: (_, key: string) => (...args: unknown[]) => pick()[key](...args) });
  return {
    tenantsApi: forward(() => tenants as never),
    settingsApi: forward(() => settings as never),
    domainsApi: { list: async () => [] },
    logoApi: forward(() => logo as never),
    tenantCourierApi: forward(() => courier as never),
  };
});
vi.mock("../../platform/PlatformAuthContext", () => ({ usePlatformAuth: () => ({ isSuperadmin: true }) }));
vi.mock("react-hot-toast", () => ({ default: { success: vi.fn(), error: vi.fn() } }));

const renderPage = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={["/platform/sellers/t1"]}>
        <Routes><Route path="/platform/sellers/:tenantId" element={<SellerDetailPage />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );

describe("SellerDetailPage (Platform Console)", () => {
  it("suspends a seller with a reason", async () => {
    renderPage();
    await screen.findByRole("heading", { name: "Pizza Shop" });

    await userEvent.click(screen.getByRole("button", { name: /^suspend seller$/i }));
    const dialog = await screen.findByRole("dialog", { name: /suspend pizza shop/i });
    await userEvent.type(within(dialog).getByLabelText(/reason/i), "Unpaid");
    await userEvent.click(within(dialog).getByRole("button", { name: /^suspend seller$/i }));

    await waitFor(() => expect(tenants.suspend).toHaveBeenCalledWith("t1", "Unpaid"));
  });

  it("updates the seller information", async () => {
    renderPage();
    await screen.findByRole("heading", { name: "Pizza Shop" });

    const name = screen.getByLabelText(/seller name/i);
    await userEvent.clear(name);
    await userEvent.type(name, "Pizza Palace");
    await userEvent.click(screen.getByRole("button", { name: /save seller info/i }));

    await waitFor(() => expect(tenants.update).toHaveBeenCalledWith("t1", { name: "Pizza Palace" }));
  });

  it("configures a seller integration through the platform API", async () => {
    renderPage();
    await userEvent.click(await screen.findByRole("tab", { name: /integrations/i }));

    const card = await screen.findByRole("article", { name: "SSLCommerz" });
    await userEvent.click(within(card).getByRole("button", { name: /configure/i }));
    const panel = await screen.findByRole("dialog", { name: /sslcommerz/i });
    await userEvent.type(within(panel).getByLabelText(/store id/i), "pizza_live");
    await userEvent.click(within(panel).getByRole("button", { name: /save changes/i }));

    await waitFor(() => expect(settings.update).toHaveBeenCalledWith("t1", "payment/sslcommerz", { storeId: "pizza_live" }));
  });

  it("lets the platform change the invoice prefix", async () => {
    renderPage();
    await userEvent.click(await screen.findByRole("tab", { name: /integrations/i }));

    const prefix = await screen.findByLabelText(/invoice prefix/i);
    await userEvent.clear(prefix);
    await userEvent.type(prefix, "PZS");
    await userEvent.click(screen.getByRole("button", { name: /save prefix/i }));

    await waitFor(() => expect(settings.update).toHaveBeenCalledWith("t1", "general", { invoicePrefix: "PZS" }));
  });

  it("lets the platform pick a suggested website color", async () => {
    renderPage();
    await userEvent.click(await screen.findByRole("tab", { name: /website color/i }));

    await userEvent.click(await screen.findByRole("button", { name: /^use color #0f9d63/i }));
    expect(screen.getAllByLabelText(/color code$/i)[0]).toHaveValue("#0f9d63");
    await userEvent.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() =>
      expect(settings.update).toHaveBeenCalledWith("t1", "general", { primaryColor: "#0f9d63", secondaryColor: "", footerColor: "" }),
    );
  });

  it("saves a secondary color beside the primary one", async () => {
    renderPage();
    await userEvent.click(await screen.findByRole("tab", { name: /website color/i }));

    await userEvent.click(await screen.findByRole("button", { name: /^use secondary color #dc2626/i }));
    expect(screen.getAllByLabelText(/color code$/i)[1]).toHaveValue("#dc2626");
    await userEvent.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() =>
      expect(settings.update).toHaveBeenCalledWith("t1", "general", { primaryColor: "", secondaryColor: "#dc2626", footerColor: "" }),
    );
  });

  it("lets the platform set the website color, and refuses anything but a hex value", async () => {
    renderPage();
    await userEvent.click(await screen.findByRole("tab", { name: /website color/i }));

    const [color] = await screen.findAllByLabelText(/color code$/i);
    const save = screen.getByRole("button", { name: /^save$/i });

    await userEvent.type(color, "green");
    expect(save).toBeDisabled();

    await userEvent.clear(color);
    await userEvent.type(color, "#0F9D63");
    await userEvent.click(save);

    await waitFor(() =>
      expect(settings.update).toHaveBeenCalledWith("t1", "general", { primaryColor: "#0F9D63", secondaryColor: "", footerColor: "" }),
    );
  });

  it("saves the website design the platform picks", async () => {
    renderPage();
    await userEvent.click(await screen.findByRole("tab", { name: /website design/i }));

    const save = await screen.findByRole("button", { name: /save design/i });
    expect(save).toBeDisabled();

    // Header part opens first; the others are one tab away
    await userEvent.click(screen.getByRole("button", { name: /menu color: color/i }));

    const parts = within(screen.getByRole("tablist", { name: "Design parts" }));
    await userEvent.click(parts.getByRole("tab", { name: /^home$/i }));
    await userEvent.click(screen.getByRole("button", { name: /banner: full image/i }));

    await userEvent.click(parts.getByRole("tab", { name: /^products$/i }));
    await userEvent.click(screen.getByRole("button", { name: /product card: overlay/i }));
    await userEvent.click(screen.getByRole("button", { name: /product grid: 5 per row/i }));
    await userEvent.click(screen.getByRole("button", { name: /shop filters: popup/i }));
    await userEvent.click(save);

    await waitFor(() =>
      expect(settings.update).toHaveBeenCalledWith(
        "t1",
        "general",
        expect.objectContaining({
          bannerLayout: "full",
          cardLayout: "overlay",
          gridColumns: "5",
          menuColor: "brand",
          filterLayout: "popup",
          footerLayout: "full",
        }),
      ),
    );
  });

  it("shows webhook URLs and the audit trail", async () => {
    renderPage();
    await userEvent.click(await screen.findByRole("tab", { name: /webhooks/i }));
    expect(await screen.findByText("https://api/hooks/pathao/K")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("tab", { name: /audit/i }));
    expect(await screen.findByText("TENANT_SETTINGS_UPDATED")).toBeInTheDocument();
  });

  it("uploads a new seller logo from the overview tab, and shows it in the header", async () => {
    // jsdom has no object URLs; the card previews the chosen file with one
    URL.createObjectURL = vi.fn(() => "blob:logo");
    URL.revokeObjectURL = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={["/platform/sellers/t1"]}>
          <Routes><Route path="/platform/sellers/:tenantId" element={<SellerDetailPage />} /></Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByAltText("Seller logo")).toHaveAttribute("src", "https://x/old.png");
    expect(await screen.findByAltText("Pizza Shop logo")).toHaveAttribute("src", "https://x/old.png");

    const file = new File(["png"], "logo.png", { type: "image/png" });
    await userEvent.upload(screen.getByLabelText(/choose logo image/i), file);
    await userEvent.click(screen.getByRole("button", { name: /save logo/i }));

    await waitFor(() => expect(logo.upload).toHaveBeenCalledWith("t1", file));
    expect(await screen.findByText(/uploading to the seller's image storage/i)).toBeInTheDocument();
  });

  it("shows the courier health card and logs on the Integrations tab", async () => {
    renderPage();
    await userEvent.click(await screen.findByRole("tab", { name: /integrations/i }));

    const card = await screen.findByRole("region", { name: "Steadfast health" });
    expect(courier.health).toHaveBeenCalledWith("t1");
    expect(within(card).getByText("Auth failed")).toBeInTheDocument();
    expect(within(card).getByText("Account under review")).toBeInTheDocument();
    expect(within(card).getByText(/Steadfast's last webhooks failed the signature check/)).toBeInTheDocument();
    expect(within(card).getByText(/No answer from Steadfast for 2 hours/)).toBeInTheDocument();
    expect(within(card).getByText("7")).toBeInTheDocument();
    expect(within(card).getByText("42")).toBeInTheDocument();
    expect(within(card).getByText("Paused until")).toBeInTheDocument();

    const logs = await screen.findByRole("region", { name: "Courier logs" });
    expect(courier.logs).toHaveBeenCalledWith("t1", expect.objectContaining({ type: "api" }));
    const apiTab = within(logs).getByRole("tab", { name: "API calls" });
    const panel = within(logs).getByRole("tabpanel");
    expect(apiTab).toHaveAttribute("aria-controls", panel.id);
    expect(panel).toHaveAttribute("aria-labelledby", apiTab.id);
    await userEvent.click(within(logs).getByRole("tab", { name: "Webhooks" }));
    expect(courier.logs).toHaveBeenLastCalledWith("t1", expect.objectContaining({ type: "webhook" }));
    const view = await within(logs).findByRole("button", { name: /^View delivery_status/ });
    expect(view.className).toContain("focus-visible:ring-2");
    await userEvent.click(view);
    expect(await screen.findByTestId("log-json")).toHaveTextContent('"status": "delivered"');
  });

  it("shows Try again when the courier health cannot load", async () => {
    courier.health.mockRejectedValueOnce(new Error("down"));
    renderPage();
    await userEvent.click(await screen.findByRole("tab", { name: /integrations/i }));
    const card = await screen.findByRole("region", { name: "Steadfast health" });
    const retry = await within(card).findByRole("button", { name: "Try again" });
    await userEvent.click(retry);
    expect(await within(card).findByText("Auth failed")).toBeInTheDocument();
  });
});
