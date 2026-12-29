import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import ChargeQuote from "./ChargeQuote";
import { courierApi } from "../api";
import type { ChargeQuote as Quote, QuoteInput } from "../types";

vi.mock("../api", async (importActual) => {
  const actual = await importActual<typeof import("../api")>();
  return { ...actual, courierApi: { quote: vi.fn() } };
});

const api = vi.mocked(courierApi);

const input = (over: Partial<QuoteInput> = {}): QuoteInput => ({
  provider: "pathao", storeId: "130820", itemType: "parcel", deliverySpeed: "normal", weightKg: 0.5, cityId: 1, zoneId: 298,
  codAmount: 1250, ...over,
});

const quote = (over: Partial<Quote> = {}): Quote => ({
  finalPrice: 70, price: 70, discount: 0, promoDiscount: 0, additionalCharge: 0, codPercentage: 0.01, codEnabled: true,
  planId: 1, codFeeEstimate: 12.5, cachedAt: "2026-12-29T07:00:00.000Z", ...over,
});

const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

const setup = (value: QuoteInput | null) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrap = (v: QuoteInput | null) => (
    <QueryClientProvider client={client}><ChargeQuote input={v} /></QueryClientProvider>
  );
  const utils = render(wrap(value));
  return { ...utils, rerenderWith: (v: QuoteInput | null) => utils.rerender(wrap(v)) };
};

const live = () => screen.getByRole("status");

describe("ChargeQuote", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // No shouldAdvanceTime: real time passing under load must not fire the 500 ms debounce early
    vi.useFakeTimers();
    api.quote.mockResolvedValue(quote());
  });
  afterEach(() => vi.useRealTimers());

  it("asks nothing before 500 ms and once after, then shows the charge and the COD fee", async () => {
    setup(input());
    await tick(499);
    expect(api.quote).not.toHaveBeenCalled();
    expect(live()).toHaveTextContent("Getting the delivery charge…");
    await tick(1);
    expect(api.quote).toHaveBeenCalledTimes(1);
    expect(api.quote).toHaveBeenCalledWith(input());
    await tick(0);
    expect(screen.getByText("Delivery charge ৳70 · COD fee ~৳12.50 (1%)")).toBeInTheDocument();
    expect(live()).toHaveAttribute("aria-live", "polite");
  });

  it("sends one request for two changes within 500 ms", async () => {
    const { rerenderWith } = setup(input());
    await tick(300);
    rerenderWith(input({ weightKg: 2 }));
    await tick(300);
    expect(api.quote).not.toHaveBeenCalled();
    await tick(200);
    expect(api.quote).toHaveBeenCalledTimes(1);
    expect(api.quote).toHaveBeenCalledWith(input({ weightKg: 2 }));
  });

  it("leaves the COD part out when there is no cash to collect", async () => {
    setup(input({ codAmount: 0 }));
    await tick(500);
    await tick(0);
    expect(screen.getByText("Delivery charge ৳70")).toBeInTheDocument();
    expect(live()).not.toHaveTextContent("COD fee");
  });

  it("leaves the COD part out when the plan has no COD", async () => {
    api.quote.mockResolvedValue(quote({ codEnabled: false }));
    setup(input());
    await tick(500);
    await tick(0);
    expect(screen.getByText("Delivery charge ৳70")).toBeInTheDocument();
  });

  it("says Quote unavailable when the quote fails", async () => {
    api.quote.mockRejectedValue(Object.assign(new Error("down"), { response: { status: 503, data: { code: "COURIER_UNAVAILABLE" } } }));
    setup(input());
    await tick(500);
    await tick(0);
    expect(screen.getByText("Quote unavailable")).toBeInTheDocument();
  });

  it("without a zone shows the hint and asks nothing", async () => {
    setup(null);
    await tick(1000);
    expect(live()).toHaveTextContent("Quote shows after you pick a zone. Pathao can also match the zone from the address.");
    expect(api.quote).not.toHaveBeenCalled();
  });
});
