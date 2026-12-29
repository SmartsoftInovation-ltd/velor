import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import TrackingTimeline from "./TrackingTimeline";
import { courierApi } from "./api";
import type { ShipmentEvent } from "./types";

vi.mock("./api", async (importActual) => {
  const actual = await importActual<typeof import("./api")>();
  return { ...actual, courierApi: { events: vi.fn() } };
});

const api = vi.mocked(courierApi);

// Local wall-clock times, so the expected text holds in any time zone
const at = (h: number, m: number, s: number, day = 24) => new Date(2026, 11, day, h, m, s).toISOString();

const event = (over: Partial<ShipmentEvent> = {}): ShipmentEvent => ({
  id: "e1", type: "tracking", source: "tracking", status: null, providerStatus: null,
  text: "Parcel picked up", occurredAt: at(10, 0, 0), actor: null, ...over,
});

const setup = (limit?: number) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={qc}>
      <TrackingTimeline shipmentId="ship-1" limit={limit} />
    </QueryClientProvider>,
  );
  return { user, qc };
};

beforeEach(() => vi.clearAllMocks());

describe("TrackingTimeline", () => {
  it("lists rows newest first with the date over the time (seconds shown) and a source chip", async () => {
    api.events.mockResolvedValue({
      trackingFetchedAt: null,
      items: [
        event({ id: "old", text: "Booked with Steadfast", type: "status", source: "poll", status: "booked",
          providerStatus: "in_review", occurredAt: at(9, 0, 0), actor: { id: "u1", name: "Karim" } }),
        event({ id: "new", text: "Rider picked up the parcel", occurredAt: at(15, 12, 9) }),
      ],
    });
    setup();
    const list = await screen.findByRole("list", { name: "Shipment timeline" });
    expect(list.tagName).toBe("OL");
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Rider picked up the parcel");
    expect(rows[1]).toHaveTextContent("Booked with Steadfast");

    const time = within(rows[0]).getByText("03:12:09 PM");
    const date = within(rows[0]).getByText("24 Dec 2026");
    expect(time).not.toBe(date);
    expect(rows[0].querySelector("time")).toHaveAttribute("datetime", at(15, 12, 9));

    expect(within(rows[0]).getByText("tracking")).toBeInTheDocument();
    expect(within(rows[1]).getByText("poll")).toBeInTheDocument();
    expect(within(rows[1]).getByText("Booked")).toBeInTheDocument();
    expect(within(rows[1]).getByText("In review")).toBeInTheDocument();
    expect(within(rows[1]).getByText(/Karim/)).toBeInTheDocument();
  });

  it("hides internal events until the labelled checkbox is ticked", async () => {
    api.events.mockResolvedValue({
      trackingFetchedAt: null,
      items: [
        event({ id: "t", text: "In transit to Dhaka hub" }),
        event({ id: "n", type: "note", source: "dashboard", text: "Customer asked for evening delivery" }),
        event({ id: "b", type: "booking", source: "bulk", text: "Queued in a bulk batch" }),
      ],
    });
    const { user } = setup();
    await screen.findByText("In transit to Dhaka hub");
    expect(screen.queryByText("Customer asked for evening delivery")).toBeNull();
    expect(screen.queryByText("Queued in a bulk batch")).toBeNull();

    await user.click(screen.getByRole("checkbox", { name: "Show internal events" }));
    expect(screen.getByText("Customer asked for evening delivery")).toBeInTheDocument();
    expect(screen.getByText("Queued in a bulk batch")).toBeInTheDocument();
  });

  it("shows 20 of 25 rows, then Show all (25) reveals the rest", async () => {
    api.events.mockResolvedValue({
      trackingFetchedAt: null,
      items: Array.from({ length: 25 }, (_, i) => event({ id: `e${i}`, text: `Update ${i}`, occurredAt: at(8, i, 0) })),
    });
    const { user } = setup();
    const list = await screen.findByRole("list", { name: "Shipment timeline" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(20);
    await user.click(screen.getByRole("button", { name: "Show all (25)" }));
    expect(within(list).getAllByRole("listitem")).toHaveLength(25);
    expect(screen.queryByRole("button", { name: /Show all/ })).toBeNull();
  });

  it("shows the empty state", async () => {
    api.events.mockResolvedValue({ trackingFetchedAt: null, items: [] });
    setup();
    expect(await screen.findByText("No updates from Steadfast yet")).toBeInTheDocument();
  });

  it("shows a busy skeleton while loading", () => {
    api.events.mockReturnValue(new Promise(() => undefined));
    setup();
    const busy = document.querySelector("[aria-busy='true']");
    expect(busy).not.toBeNull();
    expect(busy?.querySelectorAll("[data-skeleton-row]")).toHaveLength(3);
  });

  it("shows an error with Try again that refetches", async () => {
    api.events.mockRejectedValueOnce(new Error("boom")).mockResolvedValue({ trackingFetchedAt: null, items: [event()] });
    const { user } = setup();
    expect(await screen.findByText("Could not load the timeline.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Parcel picked up")).toBeInTheDocument();
    expect(api.events).toHaveBeenCalledTimes(2);
  });
});
