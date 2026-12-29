import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import CourierAuthBanner from "./CourierAuthBanner";
import { ck } from "./queryKeys";

const health = vi.fn();
const settings = vi.fn();
const perms = vi.hoisted(() => ({ delivery: true, merchant: true }));

vi.mock("./api", () => ({
  courierApi: { health: (...a: unknown[]) => health(...a), settings: (...a: unknown[]) => settings(...a) },
}));
vi.mock("../../hooks/usePermission", () => ({
  usePermission: (module: string, action: string) =>
    action === "view" && (module === "courier-delivery" ? perms.delivery : module === "courier-merchant" ? perms.merchant : false),
}));

const okHealth = {
  authStatus: "ok", lastSuccessAt: null, lastWebhookAt: null, lastSignedWebhookAt: null,
  pausedUntil: null, pauseReason: null, providerSuspended: null, alerts: [],
};
const view = (over: Record<string, unknown> = {}) => ({ ...okHealth, ...over });

let client: QueryClient;
const mount = () =>
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter><CourierAuthBanner /></MemoryRouter>
    </QueryClientProvider>,
  );

beforeEach(() => {
  perms.delivery = true;
  perms.merchant = true;
  health.mockReset();
  settings.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => vi.useRealTimers());

describe("CourierAuthBanner", () => {
  it("renders nothing for a healthy store", async () => {
    health.mockResolvedValue(view());
    const { container } = mount();
    await vi.waitFor(() => expect(health).toHaveBeenCalled());
    await act(async () => {});
    expect(container).toBeEmptyDOMElement();
  });

  it("provider suspended is a warning with the provider's text", async () => {
    health.mockResolvedValue(view({ providerSuspended: "maintenance until Monday", authStatus: "failed" }));
    mount();
    const el = await screen.findByRole("status");
    expect(el).toHaveTextContent("Steadfast has paused bookings: \"maintenance until Monday\". We'll retry automatically.");
  });

  it("cuts a long suspension message at 160 characters and keeps the full text in the title", async () => {
    const long = "x".repeat(400);
    health.mockResolvedValue(view({ providerSuspended: long }));
    mount();
    const el = await screen.findByRole("status");
    const quoted = within(el).getByTitle(long);
    expect(quoted.textContent).toBe(`${"x".repeat(160)}\u2026`);
    expect(el).toHaveTextContent(`Steadfast has paused bookings: "${"x".repeat(160)}\u2026". We'll retry automatically.`);
  });

  it("auth failed is a danger alert", async () => {
    health.mockResolvedValue(view({ authStatus: "failed" }));
    mount();
    const el = await screen.findByRole("alert");
    expect(el).toHaveTextContent("Steadfast rejected your API keys, so bookings and tracking are paused.");
  });

  it("restricted is a warning", async () => {
    health.mockResolvedValue(view({ authStatus: "restricted" }));
    mount();
    const el = await screen.findByRole("status");
    expect(el).toHaveTextContent("Steadfast has restricted this account; finish KYC in the Steadfast portal, then test again.");
  });

  it("lockout shows its end time and hides when it passes", async () => {
    const until = new Date();
    until.setHours(15, 15, 0, 0);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(until.getTime() - 60_000));
    health.mockResolvedValue(view({ pauseReason: "lockout", pausedUntil: until.toISOString() }));
    mount();
    const el = await screen.findByRole("status");
    expect(el).toHaveTextContent("Steadfast blocked these keys after too many failed attempts, and booking resumes at 03:15 PM.");
    await act(async () => { vi.advanceTimersByTime(61_000); });
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("a past lockout shows nothing", async () => {
    health.mockResolvedValue(view({ pauseReason: "lockout", pausedUntil: new Date(Date.now() - 1000).toISOString() }));
    const { container } = mount();
    await vi.waitFor(() => expect(health).toHaveBeenCalled());
    await act(async () => {});
    expect(container).toBeEmptyDOMElement();
  });

  it("a socket-style cache patch shows the banner without a refetch", async () => {
    health.mockResolvedValue(view());
    mount();
    await vi.waitFor(() => expect(health).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    act(() => { client.setQueryData(ck.health(), view({ authStatus: "failed" })); });
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(health).toHaveBeenCalledTimes(1);
  });

  it("is one sentence: no separate title repeats the body", async () => {
    health.mockResolvedValue(view({ authStatus: "failed" }));
    mount();
    const el = await screen.findByRole("alert");
    const sentence = "Steadfast rejected your API keys, so bookings and tracking are paused.";
    expect(el.textContent?.split(sentence).length).toBe(2);
    expect(el.querySelector(".font-semibold")).toBeNull();
  });

  it("NO_SUCCESS_2H alone is a warning", async () => {
    health.mockResolvedValue(view({ alerts: [{ code: "NO_SUCCESS_2H", at: "2026-12-25T01:00:00.000Z" }] }));
    mount();
    const el = await screen.findByRole("status");
    expect(el).toHaveTextContent("No answer from Steadfast for 2 hours, so tracking may be out of date.");
  });

  it("BULK_FAILURE_RATE alone is a warning", async () => {
    health.mockResolvedValue(view({ alerts: [{ code: "BULK_FAILURE_RATE", at: "t" }] }));
    mount();
    expect(await screen.findByRole("status")).toHaveTextContent("Many orders in the last bulk booking failed, so check Needs Attention.");
  });

  it("webhook alerts stay off the banner", async () => {
    health.mockResolvedValue(view({ alerts: [{ code: "WEBHOOK_UNSIGNED", at: "t" }, { code: "WEBHOOK_SILENT", at: "t" }] }));
    const { container } = mount();
    await vi.waitFor(() => expect(health).toHaveBeenCalled());
    await act(async () => {});
    expect(container).toBeEmptyDOMElement();
  });

  it("a blocking state wins over an alert", async () => {
    health.mockResolvedValue(view({ authStatus: "failed", alerts: [{ code: "NO_SUCCESS_2H", at: "t" }] }));
    mount();
    const el = await screen.findByRole("alert");
    expect(el).not.toHaveTextContent("No answer from Steadfast");
  });

  it("booking staff without courier-merchant:view still see health, with no settings link and no settings call", async () => {
    perms.merchant = false;
    health.mockResolvedValue(view({ authStatus: "failed" }));
    mount();
    expect(await screen.findByRole("alert")).toHaveTextContent("Steadfast rejected your API keys");
    expect(health).toHaveBeenCalledTimes(1);
    expect(settings).not.toHaveBeenCalled();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("without courier-delivery:view there is no request and no banner", async () => {
    perms.delivery = false;
    health.mockResolvedValue(view({ authStatus: "failed" }));
    const { container } = mount();
    await act(async () => {});
    expect(health).not.toHaveBeenCalled();
    expect(container).toBeEmptyDOMElement();
  });

  it("links to Courier Settings", async () => {
    health.mockResolvedValue(view({ authStatus: "failed" }));
    mount();
    expect(await screen.findByRole("link", { name: "Go to settings" })).toHaveAttribute("href", "/courier/settings");
  });

  it("a lockout has no settings link: nothing to fix until it ends", async () => {
    health.mockResolvedValue(view({ pauseReason: "lockout", pausedUntil: new Date(Date.now() + 600_000).toISOString() }));
    mount();
    await screen.findByRole("status");
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});
