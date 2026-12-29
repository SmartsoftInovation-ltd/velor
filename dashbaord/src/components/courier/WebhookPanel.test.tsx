import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import WebhookPanel from "./WebhookPanel";
import { courierApi } from "./api";
import { ck } from "./queryKeys";
import type { CourierSettingsView } from "./types";

vi.mock("./api", async (importActual) => {
  const actual = await importActual<typeof import("./api")>();
  return { ...actual, courierApi: { rotateWebhookToken: vi.fn(), settings: vi.fn() } };
});
const api = vi.mocked(courierApi);

const TOKEN = "tok_SECRET_value_ABCDEFGH1234567890Qx8P";
const health = { authStatus: "ok", lastSuccessAt: null, lastWebhookAt: null, lastSignedWebhookAt: null, pausedUntil: null, pauseReason: null, providerSuspended: null, alerts: [] };
const view = (over: Record<string, unknown> = {}) =>
  ({
    schema: { key: "steadfast", path: "x", testable: true, fields: [] }, values: {}, connected: true, capabilities: {}, editable: [],
    webhookUrl: "https://api.shop.test/hooks/steadfast/K1",
    webhookToken: { isSet: true, last4: "Qx8P", updatedAt: "2026-12-20T05:07:09.000Z" },
    health: { ...health, ...((over.health as object) ?? {}) },
    ...Object.fromEntries(Object.entries(over).filter(([k]) => k !== "health")),
  }) as unknown as CourierSettingsView;

let client: QueryClient;
let user: ReturnType<typeof userEvent.setup>;
const setup = (v: CourierSettingsView = view(), canEdit = true) => {
  user = userEvent.setup();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(ck.settings(), v);
  return render(<QueryClientProvider client={client}><WebhookPanel view={v} canEdit={canEdit} /></QueryClientProvider>);
};

beforeEach(() => {
  vi.clearAllMocks();
  api.rotateWebhookToken.mockResolvedValue({ token: TOKEN, previousValidUntil: "2026-12-27T05:07:09.000Z" });
});

describe("WebhookPanel", () => {
  it("shows the callback URL and copies it", async () => {
    setup();
    expect(screen.getByText("https://api.shop.test/hooks/steadfast/K1")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Copy callback URL" }));
    expect(await navigator.clipboard.readText()).toBe("https://api.shop.test/hooks/steadfast/K1");
    expect(await screen.findByText("Copied")).toBeInTheDocument();
  });

  it("shows the token status and the last signed webhook", () => {
    const { unmount } = setup();
    expect(screen.getByText("Set (…Qx8P)")).toBeInTheDocument();
    expect(screen.getByText("None yet")).toBeInTheDocument();
    unmount();
    setup(view({ webhookToken: { isSet: false, last4: "", updatedAt: null }, webhookUrl: null, health: { lastSignedWebhookAt: "2026-12-20T05:07:09.000Z" } }));
    expect(screen.getByText("Not set")).toBeInTheDocument();
    expect(screen.getByText(/^\d\d:\d\d:\d\d (AM|PM)$/)).toBeInTheDocument();
    expect(screen.queryByText("None yet")).not.toBeInTheDocument();
  });

  it("confirms, rotates once on a double click, shows the token once and forgets it on close", async () => {
    setup();
    await user.click(screen.getByRole("button", { name: "Generate token" }));
    const confirm = await screen.findByRole("dialog");
    expect(within(confirm).getByText(/The old token keeps working for 48 hours\. Paste the new one into Steadfast now\./)).toBeInTheDocument();
    expect(api.rotateWebhookToken).not.toHaveBeenCalled();

    await user.dblClick(within(confirm).getByRole("button", { name: "Generate token" }));
    const shown = await screen.findByLabelText("New webhook token");
    expect(api.rotateWebhookToken).toHaveBeenCalledTimes(1);
    expect(shown).toHaveValue(TOKEN);
    expect(shown).toHaveAttribute("readonly");
    expect(screen.getByText("You won't see this token again.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Copy token" }));
    expect(await navigator.clipboard.readText()).toBe(TOKEN);

    // the cache holds the masked view only
    expect(JSON.stringify(client.getQueryCache().getAll().map((q) => q.state.data))).not.toContain(TOKEN);
    expect(JSON.stringify(client.getMutationCache().getAll().map((m) => m.state.data))).not.toContain(TOKEN);

    await user.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(document.body.innerHTML).not.toContain(TOKEN);
    expect(JSON.stringify(client.getQueryData(ck.settings()))).not.toContain(TOKEN);
  });

  it("final M2: while the token is shown only Done closes it; Esc and the backdrop do nothing", async () => {
    setup();
    await user.click(screen.getByRole("button", { name: "Generate token" }));
    // The confirm step still closes on Esc
    await screen.findByRole("dialog");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "Generate token" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Generate token" }));
    const shown = await screen.findByLabelText("New webhook token");
    await user.keyboard("{Escape}");
    expect(screen.getByLabelText("New webhook token")).toBe(shown);
    const backdrop = document.querySelector(".modal > div.fixed.inset-0");
    expect(backdrop).not.toBeNull();
    await user.click(backdrop as Element);
    expect(screen.getByLabelText("New webhook token")).toHaveValue(TOKEN);
    expect(within(screen.getByRole("dialog")).queryByRole("button", { name: "Close" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("refreshes the masked settings after a rotation", async () => {
    setup();
    const spy = vi.spyOn(client, "invalidateQueries");
    await user.click(screen.getByRole("button", { name: "Generate token" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Generate token" }));
    await screen.findByLabelText("New webhook token");
    expect(spy).toHaveBeenCalledWith({ queryKey: ck.settings() });
  });

  it("shows a failed rotation and lets the seller retry", async () => {
    api.rotateWebhookToken.mockRejectedValueOnce(new Error("down"));
    setup();
    await user.click(screen.getByRole("button", { name: "Generate token" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Generate token" }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByRole("alert")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Generate token" }));
    expect(await screen.findByLabelText("New webhook token")).toHaveValue(TOKEN);
  });

  it("has no Generate button without edit, and the steps say one callback URL per account", () => {
    setup(view(), false);
    expect(screen.queryByRole("button", { name: "Generate token" })).not.toBeInTheDocument();
    expect(screen.getByText(/one callback URL per account/i)).toBeInTheDocument();
  });

  it("renders the webhook alerts", () => {
    setup(view({ health: { alerts: [{ code: "WEBHOOK_UNSIGNED", at: "t" }, { code: "WEBHOOK_SILENT", at: "t" }, { code: "NO_SUCCESS_2H", at: "t" }] } }));
    expect(screen.getByText("Steadfast's last webhooks failed the signature check. Generate a new token and paste it into Steadfast.")).toBeInTheDocument();
    expect(screen.getByText("No signed webhooks for 24 hours. Polling keeps statuses current.")).toBeInTheDocument();
    expect(screen.queryByText(/No answer from Steadfast/)).not.toBeInTheDocument();
  });
});
