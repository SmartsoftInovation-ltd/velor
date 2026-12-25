import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import toast from "react-hot-toast";
import SteadfastSettings from "./SteadfastSettings";
import { ck } from "./queryKeys";

const get = vi.fn();
const patch = vi.fn();
const post = vi.fn();
const refreshAuth = vi.fn(() => Promise.resolve());
const perms = vi.hoisted(() => ({ canEdit: true }));

vi.mock("../../hooks/useAxiosSecure", () => ({
  default: {
    get: (...a: unknown[]) => get(...a),
    patch: (...a: unknown[]) => patch(...a),
    post: (...a: unknown[]) => post(...a),
  },
}));
vi.mock("../../hooks/usePermission", () => ({ usePermission: () => perms.canEdit }));
vi.mock("../../context/AuthContext", () => ({ useAuth: () => ({ refreshAuth }) }));
vi.mock("react-hot-toast", () => ({ default: { success: vi.fn(), error: vi.fn() } }));

// The settings endpoint now returns six owner-editable fields (Task 7)
const schema = {
  key: "steadfast",
  path: "couriers/steadfast",
  testable: true,
  fields: [
    { name: "enabled", type: "boolean", required: false, default: false },
    { name: "apiKey", type: "secret", required: true },
    { name: "secretKey", type: "secret", required: true },
    { name: "defaultNote", type: "string", required: false, default: "" },
    { name: "defaultDeliveryType", type: "enum", required: false, values: ["home", "hub"], default: "home" },
    { name: "bookableFrom", type: "enum", required: false, values: ["confirmed", "packaging", "courier_pending"], default: "confirmed" },
  ],
};
const editable = ["enabled", "apiKey", "secretKey", "defaultNote", "defaultDeliveryType", "bookableFrom", "autoUpdateOrderStatus"];
const unset = { isSet: false, last4: "", updatedAt: null };
const keys = { apiKey: { isSet: true, last4: "0001" }, secretKey: { isSet: true, last4: "0002" } };
const defaults = { defaultNote: "", defaultDeliveryType: "home", bookableFrom: "confirmed", autoUpdateOrderStatus: false };
const okHealth = {
  authStatus: "ok", lastSuccessAt: null, lastWebhookAt: null, lastSignedWebhookAt: null,
  pausedUntil: null, pauseReason: null, providerSuspended: null,
};

type Over = { connected?: boolean; values?: Record<string, unknown>; health?: Record<string, unknown> };
const settingsView = ({ connected = true, values = {}, health = {} }: Over = {}) => ({
  schema,
  connected,
  values: { enabled: true, ...keys, ...defaults, ...values },
  health: { ...okHealth, ...health },
  capabilities: {},
  editable,
  webhookUrl: "https://api.shop.test/hooks/steadfast/K1",
  webhookToken: { isSet: true, last4: "Qx8P", updatedAt: null },
});
const res = (data: unknown) => ({ data: { data } });
const view = (connected: boolean, values: Record<string, unknown>) => res(settingsView({ connected, values, health: { authStatus: "unknown" } }));

const setup = (props: { showV2Cards?: boolean } = {}) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const utils = render(
    <QueryClientProvider client={client}>
      <SteadfastSettings {...props} />
    </QueryClientProvider>,
  );
  return { ...utils, client };
};
const setupV2 = () => setup({ showV2Cards: true });

// Local-time dates so "13:41" holds in any machine time zone
const NOW = new Date(2026, 11, 24, 13, 0, 0);
const LOCK_END = new Date(2026, 11, 24, 13, 41, 0);

describe("SteadfastSettings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    perms.canEdit = true;
    get.mockResolvedValue(view(false, { enabled: false, apiKey: unset, secretKey: unset }));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("saves the typed keys, then shows the store as connected", async () => {
    patch.mockResolvedValue(view(true, { enabled: true, ...keys }));
    setup();
    expect(await screen.findByText("Not connected")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("switch", { name: /enable steadfast/i }));
    await userEvent.type(screen.getByLabelText(/^api key/i), "seller-api-key-0001");
    await userEvent.type(screen.getByLabelText(/^secret key/i), "seller-secret-0002");
    await userEvent.click(screen.getByRole("button", { name: /save changes/i }));

    expect(patch).toHaveBeenCalledWith("/courier/settings/steadfast", {
      enabled: true,
      apiKey: "seller-api-key-0001",
      secretKey: "seller-secret-0002",
    });
    expect(await screen.findByText("Connected")).toBeInTheDocument();
    expect(refreshAuth).toHaveBeenCalled();
  });

  it("tests the saved keys and shows Steadfast's reason when they fail", async () => {
    get.mockResolvedValue(view(true, { enabled: true, ...keys }));
    post.mockResolvedValue({ data: { data: { ok: false, error: "Steadfast rejected the API key or secret key." } } });
    setup();

    await userEvent.click(await screen.findByRole("button", { name: /test connection/i }));
    expect(post).toHaveBeenCalledWith("/courier/settings/steadfast/test");
    expect(await screen.findByText("Steadfast rejected the API key or secret key.")).toBeInTheDocument();
  });

  it("shows the limiter's message when the seller tests too often", async () => {
    get.mockResolvedValue(view(true, { enabled: true, ...keys }));
    post.mockRejectedValue({ response: { status: 429, data: { message: "Too many connection tests. Please wait 10 minutes and try again." } } });
    setup();

    await userEvent.click(await screen.findByRole("button", { name: /test connection/i }));
    expect(await screen.findByText(/wait 10 minutes/i)).toBeInTheDocument();
  });

  it("is read-only without the edit permission", async () => {
    perms.canEdit = false;
    setup();
    expect(await screen.findByRole("switch", { name: /enable steadfast/i })).toBeDisabled();
    expect(screen.queryByRole("button", { name: /save changes/i })).not.toBeInTheDocument();
  });

  // Case 1: the connection form keeps to the three connection fields
  it("shows only the API key, secret key and enable switch in the connection form", async () => {
    setupV2();
    const form = (await screen.findByRole("switch", { name: /enable steadfast/i })).closest("form") as HTMLFormElement;
    expect(within(form).getByLabelText(/^api key/i)).toBeInTheDocument();
    expect(within(form).getByLabelText(/^secret key/i)).toBeInTheDocument();
    expect(within(form).queryByLabelText(/default note/i)).not.toBeInTheDocument();
    expect(within(form).queryByLabelText(/book orders from/i)).not.toBeInTheDocument();
    expect(within(form).queryByText(/defaultDeliveryType|delivery type/i)).not.toBeInTheDocument();
  });

  // Ruling F3: the legacy /courier page keeps its old card
  it("renders neither the health badge nor the booking defaults on the legacy page", async () => {
    get.mockResolvedValue(res(settingsView({ health: { authStatus: "failed" } })));
    setup();
    expect(await screen.findByRole("switch", { name: /enable steadfast/i })).toBeInTheDocument();
    expect(screen.queryByText("Auth failed")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /booking defaults/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/default note/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /health/i })).not.toBeInTheDocument();
  });

  // Case 2: health labels by precedence
  it.each([
    [{ connected: false }, "Not connected"],
    [{ values: { enabled: false } }, "Disabled"],
    [{ health: { providerSuspended: "Steadfast paused bookings" } }, "Steadfast suspended"],
    [{ health: { authStatus: "failed" } }, "Auth failed"],
    [{ health: { authStatus: "restricted" } }, "Restricted (KYC)"],
    [{ health: { authStatus: "ok" } }, "Connected"],
    [{ health: { authStatus: "unknown" } }, "Not tested yet"],
  ] as [Over, string][])("health badge for %j reads %s", async (over, label) => {
    get.mockResolvedValue(res(settingsView(over)));
    setupV2();
    const region = await screen.findByTestId("courier-health");
    expect(region).toHaveAttribute("aria-live", "polite");
    expect(await within(region).findByText(label)).toBeInTheDocument();
  });

  it("shows the lock-out end time and the last successful call", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    get.mockResolvedValue(res(settingsView({
      health: { authStatus: "ok", pauseReason: "lockout", pausedUntil: LOCK_END.toISOString(), lastSuccessAt: NOW.toISOString() },
    })));
    setupV2();
    const region = await screen.findByTestId("courier-health");
    expect(within(region).getByText("Paused")).toBeInTheDocument();
    expect(within(region).getByText(/last successful call/i)).toBeInTheDocument();
  });

  it("during a lock-out the badge says Paused with the reason as a tooltip, not Auth failed", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    get.mockResolvedValue(res(settingsView({
      health: { authStatus: "failed", pauseReason: "lockout", pausedUntil: LOCK_END.toISOString() },
    })));
    setupV2();
    const region = await screen.findByTestId("courier-health");
    const badge = within(region).getByText("Paused");
    expect(within(region).queryByText("Auth failed")).toBeNull();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await user.hover(badge);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Steadfast paused this key after failed attempts. It reopens at 13:41.");
  });

  // Case 3: Test is blocked while the lock-out lasts
  it("disables Test during the lock-out and says why", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    get.mockResolvedValue(res(settingsView({ health: { pauseReason: "lockout", pausedUntil: LOCK_END.toISOString() } })));
    setupV2();
    const button = await screen.findByRole("button", { name: /test connection/i });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(/Locked by Steadfast until 13:41\. Testing now would extend the lock-out/);
    await userEvent.click(button);
    expect(post).not.toHaveBeenCalled();
  });

  // Case 4: test result copy
  it("shows the KYC copy in an alert when Steadfast restricted the account", async () => {
    get.mockResolvedValue(res(settingsView()));
    post.mockResolvedValue(res({ ok: false, error: "x", reason: "RESTRICTED" }));
    const { client } = setupV2();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    await userEvent.click(await screen.findByRole("button", { name: /test connection/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Steadfast has restricted this account (inactive or KYC needed). Finish KYC in the Steadfast portal.",
    );
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ck.settings() });
  });

  it("shows the bad-keys copy for AUTH_FAILED", async () => {
    get.mockResolvedValue(res(settingsView()));
    post.mockResolvedValue(res({ ok: false, error: "x", reason: "AUTH_FAILED" }));
    setupV2();
    await userEvent.click(await screen.findByRole("button", { name: /test connection/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Steadfast rejected these keys. Re-copy them from the portal. Repeated failures can lock the key for an hour.",
    );
  });

  it("shows the lock-out time for RATE_LIMITED", async () => {
    get.mockResolvedValue(res(settingsView()));
    post.mockResolvedValue(res({ ok: false, error: "x", reason: "RATE_LIMITED", retryAt: LOCK_END.toISOString() }));
    setupV2();
    await userEvent.click(await screen.findByRole("button", { name: /test connection/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Locked by Steadfast until 13:41");
  });

  it("shows the limiter copy for the express 429", async () => {
    get.mockResolvedValue(res(settingsView()));
    post.mockRejectedValue({ response: { status: 429, data: { message: "Too many connection tests." } } });
    setupV2();
    await userEvent.click(await screen.findByRole("button", { name: /test connection/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many tests. Try again in a few minutes.");
  });

  it("shows the balance when the test passes", async () => {
    get.mockResolvedValue(res(settingsView()));
    post.mockResolvedValue(res({ ok: true, detail: { current_balance: 4820.4 } }));
    setupV2();
    await userEvent.click(await screen.findByRole("button", { name: /test connection/i }));
    expect(await screen.findByText("Connected · Balance ৳4,820")).toBeInTheDocument();
  });

  // Case 5: booking defaults
  it("saves only the changed booking defaults", async () => {
    get.mockResolvedValue(res(settingsView()));
    const saved = settingsView({ values: { defaultNote: "Handle with care", defaultDeliveryType: "hub", bookableFrom: "packaging" } });
    patch.mockResolvedValue(res(saved));
    setupV2();

    const save = await screen.findByRole("button", { name: /save defaults/i });
    expect(save).toBeDisabled();

    await userEvent.type(screen.getByLabelText(/default note/i), "Handle with care");
    expect(screen.getByText("16/200")).toBeInTheDocument();

    const group = screen.getByRole("radiogroup", { name: /delivery type/i });
    within(group).getByRole("radio", { name: /home delivery/i }).focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(within(group).getByRole("radio", { name: /hub pick-up/i })).toBeChecked();

    await userEvent.selectOptions(screen.getByLabelText(/book orders from/i), "packaging");
    expect(save).toBeEnabled();
    await userEvent.click(save);

    expect(patch).toHaveBeenCalledWith("/courier/settings/steadfast", {
      defaultNote: "Handle with care",
      defaultDeliveryType: "hub",
      bookableFrom: "packaging",
    });
    expect(toast.success).toHaveBeenCalledWith("Booking defaults saved");
  });

  // Fix round 1: the server trims the note; the card must settle on what was saved
  it("is clean after saving a note with a trailing space", async () => {
    get.mockResolvedValue(res(settingsView()));
    patch.mockResolvedValue(res(settingsView({ values: { defaultNote: "Fragile" } })));
    setupV2();

    await userEvent.type(await screen.findByLabelText(/default note/i), "Fragile ");
    await userEvent.click(screen.getByRole("button", { name: /save defaults/i }));

    expect(patch).toHaveBeenCalledWith("/courier/settings/steadfast", { defaultNote: "Fragile" });
    expect(await screen.findByDisplayValue("Fragile")).toBeInTheDocument();
    expect(screen.queryByText(/unsaved changes/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /save defaults/i })).toBeDisabled();
  });

  it("does not send a whitespace-only note change", async () => {
    get.mockResolvedValue(res(settingsView()));
    setupV2();
    await userEvent.type(await screen.findByLabelText(/default note/i), "   ");
    expect(screen.getByRole("button", { name: /save defaults/i })).toBeDisabled();
  });

  it("follows an outside change to fields the seller has not touched", async () => {
    get.mockResolvedValue(res(settingsView()));
    const { client } = setupV2();
    const note = await screen.findByLabelText(/default note/i);

    act(() => {
      client.setQueryData(ck.settings(), settingsView({ values: { defaultNote: "From another admin", bookableFrom: "packaging" } }));
    });
    expect(await screen.findByDisplayValue("From another admin")).toBe(note);
    expect(screen.getByLabelText(/book orders from/i)).toHaveValue("packaging");
    expect(screen.queryByText(/unsaved changes/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /save defaults/i })).toBeDisabled();

    // A field the seller is editing keeps their text; Save sends only that field
    await userEvent.selectOptions(screen.getByLabelText(/book orders from/i), "courier_pending");
    act(() => {
      client.setQueryData(ck.settings(), settingsView({ values: { defaultNote: "Newer note", bookableFrom: "packaging" } }));
    });
    expect(await screen.findByDisplayValue("Newer note")).toBe(note);
    expect(screen.getByLabelText(/book orders from/i)).toHaveValue("courier_pending");
    patch.mockResolvedValue(res(settingsView({ values: { defaultNote: "Newer note", bookableFrom: "courier_pending" } })));
    await userEvent.click(screen.getByRole("button", { name: /save defaults/i }));
    expect(patch).toHaveBeenCalledWith("/courier/settings/steadfast", { bookableFrom: "courier_pending" });
  });

  // Case 6
  it("caps the note at 200 characters and shows a server 400 as an alert", async () => {
    get.mockResolvedValue(res(settingsView()));
    patch.mockRejectedValue({ response: { status: 400, data: { message: "defaultNote must be one line" } } });
    setupV2();

    const note = await screen.findByLabelText(/default note/i);
    expect(note).toHaveAttribute("maxLength", "200");
    await userEvent.click(note);
    await userEvent.paste("a".repeat(201));
    expect((note as HTMLInputElement).value).toHaveLength(200);
    expect(screen.getByText("200/200")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /save defaults/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent("defaultNote must be one line");
  });

  // Case 7
  it("makes the defaults read-only without the edit permission", async () => {
    perms.canEdit = false;
    get.mockResolvedValue(res(settingsView()));
    setupV2();
    expect(await screen.findByLabelText(/default note/i)).toBeDisabled();
    for (const radio of within(screen.getByRole("radiogroup", { name: /delivery type/i })).getAllByRole("radio")) {
      expect(radio).toBeDisabled();
    }
    expect(screen.getByLabelText(/book orders from/i)).toBeDisabled();
    expect(screen.queryByRole("button", { name: /save defaults/i })).not.toBeInTheDocument();
  });

  it("hides the defaults card when the server does not let the seller edit them", async () => {
    get.mockResolvedValue(res({ ...settingsView(), editable: ["enabled", "apiKey", "secretKey"] }));
    setupV2();
    expect(await screen.findByRole("switch", { name: /enable steadfast/i })).toBeInTheDocument();
    expect(screen.queryByLabelText(/default note/i)).not.toBeInTheDocument();
  });

  // Case 8: a socket patch to the cached view moves the badge
  it("updates the badge when the cached settings change", async () => {
    get.mockResolvedValue(res(settingsView()));
    const { client } = setupV2();
    const region = await screen.findByTestId("courier-health");
    expect(await within(region).findByText("Connected")).toBeInTheDocument();
    act(() => {
      client.setQueryData(ck.settings(), settingsView({ health: { authStatus: "failed" } }));
    });
    expect(await within(region).findByText("Auth failed")).toBeInTheDocument();
  });

  // Case 9 is covered by the getByLabelText / getByRole name queries above; this
  // checks the note's helper and counter are tied to the input.
  it("describes the note input with its helper and counter", async () => {
    get.mockResolvedValue(res(settingsView()));
    setupV2();
    const note = await screen.findByLabelText(/default note/i);
    expect(note).toHaveAccessibleDescription(/Added before the order's own note/);
    expect(note).toHaveAccessibleDescription(/0\/200/);
    expect(screen.getByRole("radiogroup", { name: /delivery type/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/book orders from/i)).toBeInTheDocument();
  });

  it("offers Try again when the settings cannot load", async () => {
    get.mockRejectedValueOnce(new Error("boom")).mockResolvedValue(res(settingsView()));
    setupV2();
    expect(await screen.findByText("Could not load the Steadfast settings.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(await screen.findByRole("switch", { name: /enable steadfast/i })).toBeInTheDocument();
  });

  // Task 17 case 9: the auto-status switch
  it("shows the auto-status switch off by default with its mapping, and saves it alone", async () => {
    get.mockResolvedValue(res(settingsView()));
    patch.mockResolvedValue(res(settingsView({ values: { autoUpdateOrderStatus: true } })));
    setupV2();
    const toggle = await screen.findByRole("switch", { name: "Update order status from Steadfast" });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText(/In transit or on hold → Shipped · Delivered \/ partly delivered → Delivered/)).toBeInTheDocument();
    expect(screen.getByText(/Only moves an order forward, never to Cancelled, and never changes one your staff changed/)).toBeInTheDocument();
    // Booking itself never moves the order (final M3)
    expect(screen.queryByText(/Booked → With Courier/)).toBeNull();
    await userEvent.click(toggle);
    expect(patch).toHaveBeenCalledWith("/courier/settings/steadfast", { autoUpdateOrderStatus: true });
    expect(await screen.findByRole("switch", { name: "Update order status from Steadfast" })).toHaveAttribute("aria-checked", "true");
    // it does not make the booking defaults form dirty
    expect(screen.getByRole("button", { name: /save defaults/i })).toBeDisabled();
  });

  it("disables the auto-status switch without edit permission", async () => {
    perms.canEdit = false;
    get.mockResolvedValue(res(settingsView()));
    setupV2();
    expect(await screen.findByRole("switch", { name: "Update order status from Steadfast" })).toBeDisabled();
  });

  it("shows a failed auto-status save as an alert and leaves the switch as it was", async () => {
    get.mockResolvedValue(res(settingsView()));
    patch.mockRejectedValue({ response: { status: 500, data: { message: "Server down" } } });
    setupV2();
    await userEvent.click(await screen.findByRole("switch", { name: "Update order status from Steadfast" }));
    expect(await screen.findByText("Server down")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Update order status from Steadfast" })).toHaveAttribute("aria-checked", "false");
  });

  // Task 17 carry-in: the banner reads ck.health(), so a save or a test must refresh it
  it("invalidates the health cache after saving keys and after a test", async () => {
    get.mockResolvedValue(res(settingsView()));
    patch.mockResolvedValue(res(settingsView()));
    post.mockResolvedValue(res({ ok: true, detail: { current_balance: 10 } }));
    const { client } = setupV2();
    const spy = vi.spyOn(client, "invalidateQueries");
    await userEvent.click(await screen.findByRole("switch", { name: /enable steadfast/i }));
    await userEvent.click(screen.getByRole("button", { name: /save changes/i }));
    await waitFor(() => expect(spy).toHaveBeenCalledWith({ queryKey: ck.health() }));
    spy.mockClear();
    await userEvent.click(screen.getByRole("button", { name: /test connection/i }));
    await waitFor(() => expect(spy).toHaveBeenCalledWith({ queryKey: ck.health() }));
  });

  it("renders the webhook panel on the settings page", async () => {
    get.mockResolvedValue(res(settingsView()));
    setupV2();
    expect(await screen.findByText("Set (…Qx8P)")).toBeInTheDocument();
    expect(screen.getByText("https://api.shop.test/hooks/steadfast/K1")).toBeInTheDocument();
  });
});
