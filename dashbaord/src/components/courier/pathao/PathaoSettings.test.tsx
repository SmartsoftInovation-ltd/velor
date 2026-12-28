import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import PathaoSettings from "./PathaoSettings";
import { ck } from "../queryKeys";

const get = vi.fn();
const patch = vi.fn();
const post = vi.fn();
const refreshAuth = vi.fn(() => Promise.resolve());
const perms = vi.hoisted(() => ({ canEdit: true }));

vi.mock("../../../hooks/useAxiosSecure", () => ({
  default: {
    get: (...a: unknown[]) => get(...a),
    patch: (...a: unknown[]) => patch(...a),
    post: (...a: unknown[]) => post(...a),
  },
}));
vi.mock("../../../hooks/usePermission", () => ({ usePermission: () => perms.canEdit }));
vi.mock("../../../context/AuthContext", () => ({ useAuth: () => ({ refreshAuth }) }));
vi.mock("react-hot-toast", () => ({ default: { success: vi.fn(), error: vi.fn() } }));

const f = (name: string, type: string, extra: Record<string, unknown> = {}) => ({ name, type, required: false, ...extra });
const schema = {
  key: "pathao",
  path: "couriers/pathao",
  testable: true,
  fields: [
    f("enabled", "boolean", { default: false }),
    f("environment", "enum", { values: ["sandbox", "live"], default: "live", required: true }),
    f("clientId", "string", { required: true }),
    f("clientSecret", "secret", { required: true }),
    f("username", "email", { required: true }),
    f("password", "secret", { required: true }),
    f("storeId", "string"),
    f("webhookSecret", "secret"),
    f("webhookIntegrationSecret", "secret"),
    f("defaultWeightKg", "number", { min: 0.5, max: 10, default: 0.5 }),
    f("defaultItemType", "enum", { values: ["parcel", "document"], default: "parcel" }),
    f("defaultDeliverySpeed", "enum", { values: ["normal", "on_demand"], default: "normal" }),
    f("goLiveReturnEvents", "boolean", { default: false }),
    f("goLiveTestPressed", "boolean", { default: false }),
  ],
};

// Masked values only, the way the server sends them
const values = {
  enabled: true,
  environment: "sandbox",
  clientId: "client-7",
  clientSecret: { isSet: true, last4: "c9Zq", updatedAt: null },
  username: "owner@shop.test",
  password: { isSet: true, updatedAt: null },
  storeId: "130820",
  webhookSecret: { isSet: true, last4: "w4Ab", updatedAt: null },
  webhookIntegrationSecret: { isSet: false, last4: "", updatedAt: null },
  defaultWeightKg: 0.5,
  defaultItemType: "parcel",
  defaultDeliverySpeed: "normal",
  goLiveReturnEvents: false,
  goLiveTestPressed: true,
};

const DAY = 24 * 60 * 60 * 1000;
type Over = { values?: Record<string, unknown>; health?: Record<string, unknown> };
const settingsView = ({ values: v = {}, health = {} }: Over = {}) => ({
  schema,
  values: { ...values, ...v },
  connected: true,
  health: {
    authStatus: "ok", lastSuccessAt: null, lastWebhookAt: null, lastSignedWebhookAt: null, pausedUntil: null,
    pauseReason: null, providerSuspended: null, alerts: [], tokenExpiresAt: new Date(Date.now() + 4 * DAY + 60000).toISOString(),
    ...health,
  },
  capabilities: {},
  editable: schema.fields.map((x) => x.name),
  webhookUrl: "https://api.shop.test/api/v1/hooks/pathao/K1",
  webhookToken: { isSet: false, last4: "", updatedAt: null },
});
const res = (data: unknown) => ({ data: { data } });
const store = (o: Record<string, unknown>) => ({ storeId: 130820, name: "Main", address: "Mirpur 10", active: true, cityId: 1, zoneId: 1, isDefault: true, isDefaultReturn: false, ...o });

const serve = (view: unknown, stores: unknown[] = [store({})]) =>
  get.mockImplementation((url: string) =>
    Promise.resolve(url.endsWith("/stores") ? res({ stores, cachedAt: "2026-12-20T00:00:00Z" }) : res(view)));

const setup = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const utils = render(
    <QueryClientProvider client={client}>
      <PathaoSettings />
    </QueryClientProvider>,
  );
  return { ...utils, client };
};
const ready = () => screen.findByRole("heading", { name: "Connection" });
const connection = () => screen.getByRole("region", { name: "Connection" });

beforeEach(() => {
  vi.clearAllMocks();
  perms.canEdit = true;
  serve(settingsView());
  patch.mockImplementation((_url: string, body: Record<string, unknown>) => Promise.resolve(res(settingsView({ values: body }))));
});

describe("PathaoSettings", () => {
  it("shows a loading state, then every section", async () => {
    const { container } = setup();
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    await ready();
    for (const name of ["Connection", "Pickup store", "Booking defaults", "Webhook secrets", "Webhook", "Go live"]) {
      expect(screen.getByRole("heading", { name })).toBeInTheDocument();
    }
    expect(screen.getByLabelText(/^Client ID/)).toHaveValue("client-7");
    expect(screen.getByLabelText(/^Environment/)).toHaveValue("sandbox");
    expect(await screen.findByRole("option", { name: "Main — Mirpur 10" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Pickup store" })).toHaveValue("130820");
    expect(screen.getByLabelText("Default weight (kg)")).toHaveValue(0.5);
    expect(screen.getByLabelText("Callback URL")).toHaveValue("https://api.shop.test/api/v1/hooks/pathao/K1");
    expect(screen.getByText("1 of 4 done")).toBeInTheDocument();
  });

  it("shows the error state with a retry", async () => {
    get.mockImplementation(() => Promise.reject({ response: { status: 500, data: { message: "x" } } }));
    setup();
    expect(await screen.findByText("Could not load the Pathao settings.")).toBeInTheDocument();
    serve(settingsView());
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await ready();
  });

  it.each([
    [{ authStatus: "ok" }, "Connected"],
    [{ authStatus: "failed" }, "Auth failed"],
    [{ authStatus: "ok", pausedUntil: new Date(Date.now() + DAY).toISOString(), pauseReason: "manual" }, "Paused"],
    [{ authStatus: "unknown", tokenExpiresAt: null }, "Not tested yet"],
  ])("health %o shows %s", async (health, label) => {
    serve(settingsView({ health }));
    setup();
    await ready();
    expect(within(connection()).getByText(label)).toBeInTheDocument();
  });

  it("says how long the token is valid for", async () => {
    setup();
    await ready();
    expect(within(connection()).getByText("Token valid for 4 days")).toBeInTheDocument();
  });

  it("saves only the changed fields", async () => {
    setup();
    await ready();
    const id = screen.getByLabelText(/^Client ID/);
    await userEvent.clear(id);
    await userEvent.type(id, "client-8");
    await userEvent.click(within(connection()).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith("/courier/settings/pathao", { clientId: "client-8" }));
    expect(refreshAuth).toHaveBeenCalled();
  });

  it("saves booking defaults on their own", async () => {
    setup();
    await ready();
    await userEvent.selectOptions(screen.getByLabelText("Default item type"), "document");
    const card = screen.getByRole("region", { name: "Booking defaults" });
    await userEvent.click(within(card).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith("/courier/settings/pathao", { defaultItemType: "document" }));
  });

  it("saves the picked store as storeId", async () => {
    serve(settingsView(), [store({}), store({ storeId: 2, name: "Uttara", address: "Sector 7" })]);
    setup();
    await screen.findByRole("option", { name: "Uttara — Sector 7" });
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Pickup store" }), "2");
    await userEvent.click(screen.getByRole("button", { name: "Save store" }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith("/courier/settings/pathao", { storeId: "2" }));
  });

  it("asks to pick again when the saved store is not on the account", async () => {
    serve(settingsView({ values: { storeId: "999" } }));
    setup();
    await screen.findByRole("option", { name: "Main — Mirpur 10" });
    expect(screen.getByText("The saved store is no longer on this Pathao account. Pick a store again.")).toBeInTheDocument();
  });

  it("an environment change asks first; confirming also clears the store and turns Pathao off", async () => {
    setup();
    await ready();
    await userEvent.selectOptions(screen.getByLabelText(/^Environment/), "live");
    await userEvent.click(within(connection()).getByRole("button", { name: "Save changes" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Switching to Live drops the sandbox token and the store choice. Pick a store again, then turn Pathao back on.")).toBeInTheDocument();
    expect(patch).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole("button", { name: "Switch to Live" }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith("/courier/settings/pathao", { environment: "live", storeId: null, enabled: false }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("mirrors the wording for Sandbox", async () => {
    serve(settingsView({ values: { environment: "live" } }));
    setup();
    await ready();
    await userEvent.selectOptions(screen.getByLabelText(/^Environment/), "sandbox");
    await userEvent.click(within(connection()).getByRole("button", { name: "Save changes" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Switching to Sandbox drops the live token and the store choice. Pick a store again, then turn Pathao back on.")).toBeInTheDocument();
  });

  it("cancelling the environment change sends nothing", async () => {
    setup();
    await ready();
    await userEvent.selectOptions(screen.getByLabelText(/^Environment/), "live");
    await userEvent.click(within(connection()).getByRole("button", { name: "Save changes" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(patch).not.toHaveBeenCalled();
    // The typed change is kept, so the seller can still save it later
    expect(screen.getByLabelText(/^Environment/)).toHaveValue("live");
  });

  const testWith = async (outcome: () => void) => {
    outcome();
    const { client } = setup();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    await ready();
    await userEvent.click(within(connection()).getByRole("button", { name: "Test connection" }));
    return invalidate;
  };

  it.each([
    ["AUTH_FAILED", "Pathao refused the login. Check the client ID, secret, login email and password."],
    ["RESTRICTED", "Pathao has restricted this account."],
    ["RATE_LIMITED", "Pathao is limiting requests. Try again later."],
    ["NO_STORE", "Connected. Choose a pickup store."],
    ["STORE_MISSING", "That store is not on this Pathao account."],
    ["STORE_INACTIVE", "That store is awaiting Pathao approval."],
  ])("test reason %s shows its copy", async (reason, copy) => {
    await testWith(() => post.mockResolvedValue(res({ ok: false, error: "server text", reason })));
    expect(await screen.findByText(copy)).toBeInTheDocument();
  });

  it("a failure without a reason shows the server's text", async () => {
    await testWith(() => post.mockResolvedValue(res({ ok: false, error: "Fill in the client ID first" })));
    expect(await screen.findByText("Fill in the client ID first")).toBeInTheDocument();
  });

  it("a passing test shows the store count and refreshes settings and stores", async () => {
    const invalidate = await testWith(() =>
      post.mockResolvedValue(res({ ok: true, detail: { tokenIssued: true, storeFound: true, storeActive: true, storeCount: 3 } })));
    expect(await screen.findByText("Connected — store active · 3 stores")).toBeInTheDocument();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ck.pathaoSettings() });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ck.pathaoStores() });
  });

  it("our own 429 says to wait", async () => {
    await testWith(() => post.mockRejectedValue({ response: { status: 429, data: { message: "Too many requests" } } }));
    expect(await screen.findByText("Too many tests. Try again in a few minutes.")).toBeInTheDocument();
  });

  it("a go-live tick saves that field", async () => {
    setup();
    await ready();
    await userEvent.click(screen.getByRole("checkbox", { name: "3 return events ticked in Pathao" }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith("/courier/settings/pathao", { goLiveReturnEvents: true }));
  });

  it("never renders a secret, only masks", async () => {
    const { container } = setup();
    await ready();
    expect(screen.getByText("•••• c9Zq")).toBeInTheDocument();
    expect(container.querySelectorAll('input[type="password"]').length).toBeGreaterThan(0);
    for (const input of container.querySelectorAll('input[type="password"]')) expect(input).toHaveValue("");
    // The view carries masks only; nothing like a real secret reaches the page
    expect(container.textContent).not.toMatch(/sandbox-secret|real-password/);
    expect(JSON.stringify(get.mock.calls)).not.toMatch(/password":"/);
  });

  it("a read-only user sees no Save and cannot change anything", async () => {
    perms.canEdit = false;
    setup();
    await ready();
    await screen.findByRole("option", { name: "Main — Mirpur 10" });
    expect(screen.queryByRole("button", { name: /Save/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Test connection" })).not.toBeInTheDocument();
    expect(screen.getByLabelText(/^Client ID/)).toBeDisabled();
    expect(screen.getByRole("combobox", { name: "Pickup store" })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "3 return events ticked in Pathao" })).toBeDisabled();
  });
});
