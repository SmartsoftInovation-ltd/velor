import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import toast from "react-hot-toast";
import ReadyToShipTable from "./ReadyToShipTable";
import { courierApi } from "../../courier/api";
import { ck } from "../../courier/queryKeys";
import type { ReadyOrder } from "../../courier/types";

vi.mock("../../courier/api", async (importActual) => {
  const actual = await importActual<typeof import("../../courier/api")>();
  return {
    ...actual,
    courierApi: {
      ready: vi.fn(), bulk: vi.fn(), settings: vi.fn(() => new Promise(() => {})),
      // One courier (no answer) unless a case connects two
      couriers: vi.fn(() => Promise.reject(new Error("none"))), courierStores: vi.fn(() => new Promise(() => {})),
    },
  };
});

const perms = vi.hoisted(() => ({ add: true }));
vi.mock("../../../hooks/usePermission", () => ({
  usePermission: (_module: string, action: string) => (action === "add" ? perms.add : true),
}));

const mobile = vi.hoisted(() => ({ value: false }));
vi.mock("../../../hooks/useIsMobile", () => ({ default: () => mobile.value }));

vi.mock("react-hot-toast", () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() }) }));

// The progress modal has its own tests; here only its props matter
const progressProps = vi.hoisted(() => vi.fn());
vi.mock("../../courier/bulk/BulkProgressModal", () => ({
  default: (props: { batchId: string; onClose: () => void; onReopen?: () => void }) => {
    progressProps(props);
    return <div role="dialog" aria-label="Bulk progress">batch {props.batchId}</div>;
  },
}));
vi.mock("../../courier/booking/BookOrderModal", () => ({ default: () => null }));
vi.mock("../OrderTable/OrderStickerModal", () => ({ default: () => null }));
vi.mock("../OrderTable/OrderDateFilter", () => ({ default: () => null }));

const api = vi.mocked(courierApi);
const toastFn = vi.mocked(toast);

const row = (over: Partial<ReadyOrder> = {}): ReadyOrder => ({
  orderId: "o1",
  invoiceId: "INV-1",
  orderStatus: "Confirmed",
  paymentStatus: "pending",
  recipient: { name: "Rahima Akter", phone: "01711000000", address: "House 12, Road 5, Dhanmondi, Dhaka" },
  codAmount: 1000.4,
  itemsCount: 1,
  createdAt: "2026-12-20T05:00:00.000Z",
  eligible: true,
  reasons: [],
  fields: {},
  retryShipmentId: null,
  ...over,
});

const eligible = row({ orderId: "o1", invoiceId: "INV-1", codAmount: 1000.4 });
const retry = row({ orderId: "o2", invoiceId: "INV-2", codAmount: 560.3, eligible: false, retryShipmentId: "ship-9",
  reasons: [{ code: "RETRY_EXISTING", message: "This order has a failed booking. Retry it instead." }] });
const invalid = row({ orderId: "o3", invoiceId: "INV-3", eligible: false,
  reasons: [{ code: "INVALID_FIELDS", message: "Fix the highlighted shipping details first." }],
  fields: { "recipient.phone": "Phone must be 11 digits" } });

const page = (items: ReadyOrder[], nextCursor: string | null = null) => ({ items, nextCursor });

const setup = (entry = "/courier/ready") => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <ReadyToShipTable />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { client, invalidate };
};

const box = (invoice: string) => screen.getByRole("checkbox", { name: `Select order ${invoice}` });
const bar = () => screen.queryByRole("region", { name: "Bulk booking" });

const apiError = (status: number, body: Record<string, unknown>) =>
  Object.assign(new Error("request failed"), { response: { status, data: body } });

beforeEach(() => {
  api.ready.mockReset();
  api.bulk.mockReset();
  progressProps.mockReset();
  toastFn.mockClear();
  perms.add = true;
  mobile.value = false;
});

describe("Ready to Ship bulk selection", () => {
  it("1. selectable rows get named checkboxes; ineligible rows a disabled one with the reason; none without add", async () => {
    api.ready.mockResolvedValue(page([eligible, retry, invalid]));
    setup();
    await screen.findByText("INV-1");

    expect(box("INV-1")).toBeEnabled();
    expect(box("INV-2")).toBeEnabled();
    const disabled = box("INV-3");
    expect(disabled).toBeDisabled();
    expect(disabled).toHaveAccessibleDescription("Phone must be 11 digits");
    expect(screen.getByRole("checkbox", { name: "Select all loaded" })).toBeInTheDocument();
    expect(bar()).not.toBeInTheDocument();
  });

  it("1b. without courier-delivery:add there are no checkboxes and no bar", async () => {
    perms.add = false;
    api.ready.mockResolvedValue(page([eligible, retry, invalid]));
    setup();
    await screen.findByText("INV-1");
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    expect(bar()).not.toBeInTheDocument();
  });

  it("2. selecting two rows shows the bar; Clear empties it", async () => {
    api.ready.mockResolvedValue(page([eligible, retry, invalid]));
    setup();
    await screen.findByText("INV-1");

    fireEvent.click(box("INV-1"));
    fireEvent.click(box("INV-2"));
    const region = bar()!;
    expect(region).toHaveTextContent("2 selected (max 500)");
    expect(within(region).getByRole("button", { name: "Book 2 with Steadfast" })).toBeInTheDocument();

    fireEvent.click(within(region).getByRole("button", { name: "Clear" }));
    expect(bar()).not.toBeInTheDocument();
    expect(box("INV-1")).not.toBeChecked();
    expect(box("INV-2")).not.toBeChecked();
  });

  it("3. Select all loaded picks only selectable rows and turns indeterminate when one is unticked", async () => {
    api.ready.mockResolvedValue(page([eligible, retry, invalid]));
    setup();
    await screen.findByText("INV-1");
    const all = screen.getByRole("checkbox", { name: "Select all loaded" }) as HTMLInputElement;

    fireEvent.click(all);
    expect(box("INV-1")).toBeChecked();
    expect(box("INV-2")).toBeChecked();
    expect(box("INV-3")).not.toBeChecked();
    expect(all).toBeChecked();
    expect(all.indeterminate).toBe(false);
    expect(bar()).toHaveTextContent("2 selected (max 500)");

    fireEvent.click(box("INV-2"));
    expect(all.indeterminate).toBe(true);
    expect(all).toBePartiallyChecked();

    // From partial, the header selects everything again; from all, it clears
    fireEvent.click(all);
    expect(bar()).toHaveTextContent("2 selected");
    fireEvent.click(all);
    expect(bar()).not.toBeInTheDocument();
  });

  it("3b. with 520 selectable rows loaded, Select all stops at 500 and says so", async () => {
    const many = Array.from({ length: 520 }, (_, i) => row({ orderId: `m${i}`, invoiceId: `BIG-${i}` }));
    api.ready.mockResolvedValue(page(many));
    setup();
    await screen.findByText("BIG-0");

    fireEvent.click(screen.getByRole("checkbox", { name: "Select all loaded" }));
    expect(bar()).toHaveTextContent("500 selected (max 500)");
    expect(box("BIG-499")).toBeChecked();
    expect(box("BIG-500")).not.toBeChecked();
    expect(toastFn).toHaveBeenCalledWith("Only the first 500 can be booked at once", expect.anything());

    // A 501st tick is refused with the same message
    toastFn.mockClear();
    fireEvent.click(box("BIG-510"));
    expect(box("BIG-510")).not.toBeChecked();
    expect(toastFn).toHaveBeenCalledWith("Only the first 500 can be booked at once", expect.anything());
    expect(bar()).toHaveTextContent("500 selected");
  }, 20_000);

  it("4. Book opens the confirm with counts and the COD total; Start sends one request even on a double click", async () => {
    api.ready.mockResolvedValue(page([eligible, retry, invalid]));
    let resolve!: (v: unknown) => void;
    api.bulk.mockReturnValue(new Promise((r) => { resolve = r; }) as never);
    setup();
    await screen.findByText("INV-1");
    fireEvent.click(box("INV-1"));
    fireEvent.click(box("INV-2"));
    fireEvent.click(within(bar()!).getByRole("button", { name: "Book 2 with Steadfast" }));

    const dialog = screen.getByRole("dialog", { name: "Book 2 orders with Steadfast" });
    expect(dialog).toHaveTextContent("1 new booking · 1 retry of a failed booking");
    expect(dialog).toHaveTextContent("৳1,561");
    // M4: no number; the grouping is the server's business
    expect(dialog).toHaveTextContent("We'll book them in groups. You can close this window; booking continues.");
    expect(dialog).not.toHaveTextContent("100");

    const start = within(dialog).getByRole("button", { name: "Start" });
    fireEvent.click(start);
    fireEvent.click(start);
    expect(api.bulk).toHaveBeenCalledTimes(1);
    expect(api.bulk).toHaveBeenCalledWith(["o1", "o2"]);
    await waitFor(() => expect(within(dialog).getByRole("button", { name: /Start/ })).toBeDisabled());
    fireEvent.click(within(dialog).getByRole("button", { name: /Start/ }));
    expect(api.bulk).toHaveBeenCalledTimes(1);
    await act(async () => { resolve({ batchId: "b1", total: 2, accepted: 2, skipped: [], round: 1 }); });
  });

  it("5. a 202 opens the progress modal, unselects the queued order, refreshes the list and reports skips", async () => {
    api.ready.mockResolvedValue(page([eligible, retry, invalid]));
    api.bulk.mockResolvedValue({ batchId: "b1", total: 2, accepted: 1, skipped: [{ orderId: "o2", reason: "ALREADY_SHIPPED" }], round: 1 });
    const { invalidate } = setup();
    await screen.findByText("INV-1");
    fireEvent.click(box("INV-1"));
    fireEvent.click(box("INV-2"));
    fireEvent.click(within(bar()!).getByRole("button", { name: "Book 2 with Steadfast" }));
    fireEvent.click(screen.getByRole("button", { name: "Start" }));

    expect(await screen.findByRole("dialog", { name: "Bulk progress" })).toHaveTextContent("batch b1");
    expect(progressProps).toHaveBeenLastCalledWith(expect.objectContaining({ batchId: "b1", onReopen: expect.any(Function) }));
    expect(screen.queryByRole("dialog", { name: /Book 2 orders/ })).not.toBeInTheDocument();
    // o1 was queued and leaves the selection; o2 was skipped and stays selected (T13)
    expect(box("INV-1")).not.toBeChecked();
    expect(box("INV-2")).toBeChecked();
    expect(bar()).toHaveTextContent("1 selected");
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ck.readyAll() });
    expect(toastFn).toHaveBeenCalledWith("1 was skipped (already booked or not ready)", expect.anything());

    // Closing and reopening from the toast brings the same batch back
    const { onClose, onReopen } = progressProps.mock.lastCall![0];
    act(() => onClose());
    expect(screen.queryByRole("dialog", { name: "Bulk progress" })).not.toBeInTheDocument();
    act(() => onReopen());
    expect(screen.getByRole("dialog", { name: "Bulk progress" })).toHaveTextContent("batch b1");
  });

  it("6. a 422 shows the alert with the first reasons in the confirm and keeps the selection", async () => {
    api.ready.mockResolvedValue(page([eligible, retry, invalid]));
    api.bulk.mockRejectedValue(apiError(422, {
      code: "SHIPMENT_NOT_ELIGIBLE",
      message: "This order can't be booked yet.",
      data: { reasons: [], skipped: [
        { orderId: "o1", reason: "ALREADY_SHIPPED", message: "This order already has an active shipment." },
        { orderId: "o2", reason: "ORDER_STATUS", message: "Orders in Pending can't be booked (bookable: Confirmed, Packaging)." },
      ] },
    }));
    setup();
    await screen.findByText("INV-1");
    fireEvent.click(box("INV-1"));
    fireEvent.click(box("INV-2"));
    fireEvent.click(within(bar()!).getByRole("button", { name: "Book 2 with Steadfast" }));
    fireEvent.click(screen.getByRole("button", { name: "Start" }));

    const alert = await within(screen.getByRole("dialog")).findByRole("alert");
    expect(alert).toHaveTextContent("None of these orders can be booked now.");
    expect(alert).toHaveTextContent("INV-1");
    expect(alert).toHaveTextContent("This order already has an active shipment.");
    expect(alert).toHaveTextContent("INV-2");
    expect(alert).toHaveTextContent("Orders in Pending can't be booked (bookable: Confirmed, Packaging).");
    expect(progressProps).not.toHaveBeenCalled();
    expect(bar()).toHaveTextContent("2 selected");
    expect(within(screen.getByRole("dialog")).getByRole("button", { name: "Start" })).toBeEnabled();
  });

  it("6b. only pre-queue refusals say nothing was booked; a 502, a 504 or no answer may have started", async () => {
    api.ready.mockResolvedValue(page([eligible]));
    api.bulk
      .mockRejectedValueOnce(apiError(503, { code: "RATE_LIMITED_LOCAL", message: "Courier rate limit reached locally" }))
      .mockRejectedValueOnce(apiError(502, { code: "COURIER_UNAVAILABLE", message: "Could not queue the booking. Try again." }))
      .mockRejectedValueOnce(apiError(503, { code: "COURIER_DISABLED", message: "Courier booking is switched off right now." }))
      .mockRejectedValueOnce(apiError(504, {}))
      .mockRejectedValueOnce(Object.assign(new Error("Network Error"), { request: {} }));
    setup();
    await screen.findByText("INV-1");
    fireEvent.click(box("INV-1"));
    fireEvent.click(within(bar()!).getByRole("button", { name: "Book 1 with Steadfast" }));
    const dialog = screen.getByRole("dialog");

    fireEvent.click(within(dialog).getByRole("button", { name: "Start" }));
    let alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent("Too many Steadfast requests at once. Try again in a few seconds.");
    expect(alert).toHaveTextContent("Nothing was booked.");

    fireEvent.click(within(dialog).getByRole("button", { name: "Start" }));
    await waitFor(() => expect(within(dialog).getByRole("alert")).toHaveTextContent("Could not queue the booking. Try again."));
    alert = within(dialog).getByRole("alert");
    expect(alert).not.toHaveTextContent("retry automatically");
    // H4 may have queued chunk 0 before a later chunk's enqueue failed
    expect(alert).toHaveTextContent("Some orders may have been sent. Check Shipments before booking again.");
    expect(alert).not.toHaveTextContent("Nothing was booked");

    fireEvent.click(within(dialog).getByRole("button", { name: "Start" }));
    await waitFor(() => expect(within(dialog).getByRole("alert")).toHaveTextContent("Courier booking is switched off right now."));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Nothing was booked.");

    // An uncoded gateway answer may have reached H4 after it queued: never claim nothing was booked
    fireEvent.click(within(dialog).getByRole("button", { name: "Start" }));
    await waitFor(() => expect(within(dialog).getByRole("alert")).toHaveTextContent("Check Shipments before booking again."));
    expect(within(dialog).getByRole("alert")).not.toHaveTextContent("Nothing was booked");

    fireEvent.click(within(dialog).getByRole("button", { name: "Start" }));
    await waitFor(() => expect(within(dialog).getByRole("alert")).toHaveTextContent("No answer from the server."));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Check Shipments before booking again.");
    expect(within(dialog).getByRole("alert")).not.toHaveTextContent("Nothing was booked");
    expect(api.bulk).toHaveBeenCalledTimes(5);
  });

  it("M5: a 502 from H4 leads with the may-have-started note; the server's message sits below it", async () => {
    api.ready.mockResolvedValue(page([eligible]));
    api.bulk.mockRejectedValue(apiError(502, { code: "COURIER_UNAVAILABLE", message: "Could not queue the booking. Try again." }));
    setup();
    await screen.findByText("INV-1");
    fireEvent.click(box("INV-1"));
    fireEvent.click(within(bar()!).getByRole("button", { name: "Book 1 with Steadfast" }));
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    const alert = await within(screen.getByRole("dialog")).findByRole("alert");
    const lines = [...alert.querySelectorAll("p")].map((p) => p.textContent);
    expect(lines[0]).toBe("Some orders may have been sent. Check Shipments before booking again.");
    expect(lines[1]).toBe("Could not queue the booking. Try again.");
    expect(alert).not.toHaveTextContent("Nothing was booked");
  });

  it("T13: after a 202 the queued orders leave the selection and the skipped ones stay selected", async () => {
    api.ready.mockResolvedValue(page([eligible, retry]));
    api.bulk.mockResolvedValue({ batchId: "b9", total: 2, accepted: 1, round: 0,
      skipped: [{ orderId: "o2", reason: "ALREADY_SHIPPED" }] });
    setup();
    await screen.findByText("INV-1");
    fireEvent.click(box("INV-1"));
    fireEvent.click(box("INV-2"));
    fireEvent.click(within(bar()!).getByRole("button", { name: "Book 2 with Steadfast" }));
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    await waitFor(() => expect(progressProps).toHaveBeenCalled());
    expect(box("INV-1")).not.toBeChecked();
    expect(box("INV-2")).toBeChecked();
    expect(bar()).toHaveTextContent("1 selected");
  });

  it("6c. a skipped entry without a message falls back to the local reason text", async () => {
    api.ready.mockResolvedValue(page([eligible]));
    api.bulk.mockRejectedValue(apiError(422, {
      code: "SHIPMENT_NOT_ELIGIBLE", message: "None of these orders can be booked.",
      data: { reasons: [], skipped: [{ orderId: "o1", reason: "NO_INVOICE" }] },
    }));
    setup();
    await screen.findByText("INV-1");
    fireEvent.click(box("INV-1"));
    fireEvent.click(within(bar()!).getByRole("button", { name: "Book 1 with Steadfast" }));
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    const alert = await within(screen.getByRole("dialog")).findByRole("alert");
    expect(alert).toHaveTextContent("INV-1: This order has no invoice number.");
  });

  it("6d. the confirm can't be closed while Start is in flight, so its answer is always seen", async () => {
    api.ready.mockResolvedValue(page([eligible]));
    let reject!: (e: unknown) => void;
    api.bulk.mockReturnValue(new Promise((_r, j) => { reject = j; }) as never);
    const user = userEvent.setup();
    setup();
    await screen.findByText("INV-1");
    fireEvent.click(box("INV-1"));
    fireEvent.click(within(bar()!).getByRole("button", { name: "Book 1 with Steadfast" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "Close" })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Start" }));

    expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(within(dialog).queryByRole("button", { name: "Close" })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await act(async () => { reject(apiError(504, {})); });
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Check Shipments before booking again.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("6e. the selected count is announced politely", async () => {
    api.ready.mockResolvedValue(page([eligible, retry]));
    setup();
    await screen.findByText("INV-1");
    fireEvent.click(box("INV-1"));
    const live = within(bar()!).getByText((_, el) => el?.getAttribute("aria-live") === "polite");
    expect(live).toHaveTextContent("1 selected (max 500)");
    expect(within(live).queryByRole("button")).not.toBeInTheDocument();
    fireEvent.click(box("INV-2"));
    expect(live).toHaveTextContent("2 selected (max 500)");
  });

  it("7. selection survives Load more and clears on a filter change", async () => {
    api.ready
      .mockResolvedValueOnce(page([eligible, retry], "c2"))
      .mockResolvedValueOnce(page([row({ orderId: "o4", invoiceId: "INV-4" })]))
      .mockResolvedValue(page([eligible, retry]));
    setup();
    await screen.findByText("INV-1");
    fireEvent.click(box("INV-1"));
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await screen.findByText("INV-4");
    expect(box("INV-1")).toBeChecked();
    expect(bar()).toHaveTextContent("1 selected");

    fireEvent.click(box("INV-4"));
    expect(bar()).toHaveTextContent("2 selected");

    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "Packaging" } });
    await waitFor(() => expect(bar()).not.toBeInTheDocument());
    await screen.findByText("INV-1");
    expect(box("INV-1")).not.toBeChecked();
  });

  it("7b. a selected row that disappears after a refetch drops out of the selection", async () => {
    api.ready.mockResolvedValueOnce(page([eligible, retry])).mockResolvedValue(page([retry]));
    setup();
    await screen.findByText("INV-1");
    fireEvent.click(box("INV-1"));
    fireEvent.click(box("INV-2"));
    expect(bar()).toHaveTextContent("2 selected");
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(screen.queryByText("INV-1")).not.toBeInTheDocument());
    expect(bar()).toHaveTextContent("1 selected");
  });

  it("8. keyboard: Space toggles, Tab reaches the bar, Escape closes the confirm, arrows move the payment radios", async () => {
    api.ready.mockResolvedValue(page([eligible, retry]));
    const user = userEvent.setup();
    setup();
    await screen.findByText("INV-1");

    box("INV-2").focus();
    await user.keyboard(" ");
    expect(box("INV-2")).toBeChecked();

    const book = within(bar()!).getByRole("button", { name: "Book 1 with Steadfast" });
    const clear = within(bar()!).getByRole("button", { name: "Clear" });
    let reached = false;
    for (let i = 0; i < 12 && !reached; i += 1) {
      await user.tab();
      reached = document.activeElement === clear;
    }
    expect(reached).toBe(true);
    await user.tab();
    expect(book).toHaveFocus();

    await user.keyboard("{Enter}");
    expect(screen.getByRole("dialog", { name: "Book 1 order with Steadfast" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(bar()).toHaveTextContent("1 selected");

    const group = screen.getByRole("radiogroup", { name: "Payment" });
    const [allRadio, cod, paid] = within(group).getAllByRole("radio");
    expect(allRadio).toHaveAttribute("tabindex", "0");
    expect(cod).toHaveAttribute("tabindex", "-1");
    allRadio.focus();
    await user.keyboard("{ArrowRight}");
    expect(cod).toHaveFocus();
    expect(cod).toHaveAttribute("aria-checked", "true");
    expect(cod).toHaveAttribute("tabindex", "0");
    await user.keyboard("{ArrowRight}");
    expect(paid).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(allRadio).toHaveFocus();
    await user.keyboard("{ArrowLeft}");
    expect(paid).toHaveFocus();
  });

  it("9. mobile: card checkboxes and the fixed bottom bar carry the same names", async () => {
    mobile.value = true;
    api.ready.mockResolvedValue(page([eligible, retry, invalid]));
    setup();
    await screen.findByText("INV-1");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    const cards = screen.getAllByRole("article");
    expect(within(cards[0]).getByRole("checkbox", { name: "Select order INV-1" })).toBeEnabled();
    expect(within(cards[2]).getByRole("checkbox", { name: "Select order INV-3" })).toBeDisabled();

    fireEvent.click(screen.getByRole("checkbox", { name: "Select all loaded" }));
    const region = bar()!;
    expect(region).toHaveTextContent("2 selected (max 500)");
    expect(region.className).toContain("fixed");
    expect(within(region).getByRole("button", { name: "Book 2 with Steadfast" })).toBeInTheDocument();
    expect(within(region).getByRole("button", { name: "Clear" })).toBeInTheDocument();
  });
});

describe("Ready to Ship bulk with Pathao", () => {
  const caps = { cancel: false, sandbox: false, bulk: "queued", bulkMax: 200, returnRequest: "none", chargeQuote: true, balance: false,
    payouts: false, webhookAuth: "sharedSecret", weightUnit: "kg", statusSource: "webhook", locations: true, stores: true, invoiceLookup: false } as const;
  beforeEach(() => {
    localStorage.clear();
    api.couriers.mockResolvedValue([
      { provider: "steadfast", label: "Steadfast", capabilities: { ...caps, bulk: "async", bulkMax: 500, locations: false, stores: false, invoiceLookup: true }, environment: null, isDefault: true, defaults: null },
      { provider: "pathao", label: "Pathao", capabilities: caps, environment: "live", isDefault: false,
        defaults: { storeId: "130820", weightKg: 0.5, itemType: "parcel", deliverySpeed: "normal" } },
    ]);
  });
  afterEach(() => {
    api.couriers.mockReset();
    api.couriers.mockImplementation(() => Promise.reject(new Error("none")));
  });

  it("books the selection with Pathao and its store-wide options, capped at Pathao's bulkMax", async () => {
    api.ready.mockResolvedValue(page([eligible, row({ orderId: "o5", invoiceId: "INV-5" })]));
    api.bulk.mockResolvedValue({ batchId: "b-p", total: 2, accepted: 2, skipped: [], round: 0 });
    setup();
    fireEvent.click(await screen.findByRole("radio", { name: /Pathao/ }));
    await waitFor(() => expect(api.ready.mock.lastCall![0]).toEqual(expect.objectContaining({ provider: "pathao" })));
    await screen.findByText("INV-1");
    fireEvent.click(box("INV-1"));
    fireEvent.click(box("INV-5"));
    expect(within(bar()!).getByText(/max 200/)).toBeInTheDocument();
    fireEvent.click(within(bar()!).getByRole("button", { name: "Book 2 with Pathao" }));
    const dialog = screen.getByRole("dialog", { name: "Book 2 orders with Pathao" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Start" }));
    await waitFor(() => expect(api.bulk).toHaveBeenCalledWith(["o1", "o5"], "pathao",
      { storeId: "130820", weightKg: 0.5, itemType: "parcel", deliverySpeed: "normal" }));
  });
});
