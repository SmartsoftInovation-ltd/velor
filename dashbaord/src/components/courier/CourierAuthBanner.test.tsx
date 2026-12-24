import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import CourierAuthBanner from "./CourierAuthBanner";
import { ck } from "./queryKeys";

const settings = vi.fn();
const perms = vi.hoisted(() => ({ canView: true }));

vi.mock("./api", () => ({ courierApi: { settings: (...a: unknown[]) => settings(...a) } }));
vi.mock("../../hooks/usePermission", () => ({ usePermission: () => perms.canView }));

const okHealth = {
  authStatus: "ok", lastSuccessAt: null, lastWebhookAt: null, lastSignedWebhookAt: null,
  pausedUntil: null, pauseReason: null, providerSuspended: null,
};
const view = (health: Record<string, unknown> = {}) => ({ health: { ...okHealth, ...health } });

let client: QueryClient;
const mount = () =>
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter><CourierAuthBanner /></MemoryRouter>
    </QueryClientProvider>,
  );

beforeEach(() => {
  perms.canView = true;
  settings.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => vi.useRealTimers());

describe("CourierAuthBanner", () => {
  it("renders nothing for a healthy store", async () => {
    settings.mockResolvedValue(view());
    const { container } = mount();
    await vi.waitFor(() => expect(settings).toHaveBeenCalled());
    await act(async () => {});
    expect(container).toBeEmptyDOMElement();
  });

  it("provider suspended is a warning with the provider's text", async () => {
    settings.mockResolvedValue(view({ providerSuspended: "maintenance until Monday", authStatus: "failed" }));
    mount();
    const el = await screen.findByRole("status");
    expect(el).toHaveTextContent("Steadfast has paused its service: maintenance until Monday");
  });

  it("auth failed is a danger alert", async () => {
    settings.mockResolvedValue(view({ authStatus: "failed" }));
    mount();
    const el = await screen.findByRole("alert");
    expect(el).toHaveTextContent("Steadfast rejected the API keys. Bookings are paused.");
  });

  it("restricted is a warning", async () => {
    settings.mockResolvedValue(view({ authStatus: "restricted" }));
    mount();
    const el = await screen.findByRole("status");
    expect(el).toHaveTextContent("Steadfast has restricted this account (KYC). Finish verification in the Steadfast portal.");
  });

  it("lockout shows its end time and hides when it passes", async () => {
    const until = new Date();
    until.setHours(15, 15, 0, 0);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(until.getTime() - 60_000));
    settings.mockResolvedValue(view({ pauseReason: "lockout", pausedUntil: until.toISOString() }));
    mount();
    const el = await screen.findByRole("status");
    expect(el).toHaveTextContent("Steadfast locked bookings until 03:15 PM after too many requests.");
    await act(async () => { vi.advanceTimersByTime(61_000); });
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("a past lockout shows nothing", async () => {
    settings.mockResolvedValue(view({ pauseReason: "lockout", pausedUntil: new Date(Date.now() - 1000).toISOString() }));
    const { container } = mount();
    await vi.waitFor(() => expect(settings).toHaveBeenCalled());
    await act(async () => {});
    expect(container).toBeEmptyDOMElement();
  });

  it("a socket-style cache patch shows the banner without a refetch", async () => {
    settings.mockResolvedValue(view());
    mount();
    await vi.waitFor(() => expect(settings).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    act(() => { client.setQueryData(ck.settings(), view({ authStatus: "failed" })); });
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(settings).toHaveBeenCalledTimes(1);
  });

  it("without courier-merchant:view there is no request and no banner", async () => {
    perms.canView = false;
    settings.mockResolvedValue(view({ authStatus: "failed" }));
    const { container } = mount();
    await act(async () => {});
    expect(settings).not.toHaveBeenCalled();
    expect(container).toBeEmptyDOMElement();
  });

  it("links to Courier Settings", async () => {
    settings.mockResolvedValue(view({ authStatus: "failed" }));
    mount();
    expect(await screen.findByRole("link", { name: "Go to settings" })).toHaveAttribute("href", "/courier/settings");
  });
});
