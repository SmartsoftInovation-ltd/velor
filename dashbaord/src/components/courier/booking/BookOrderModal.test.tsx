import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { Modal } from "../../ui/modal";
import toast from "react-hot-toast";
import BookOrderModal from "./BookOrderModal";
import { courierApi } from "../api";
import { ck } from "../queryKeys";
import type { BookingPreview, ConnectedCourier, CourierCapabilities, Shipment } from "../types";

vi.mock("../api", async (importActual) => {
  const actual = await importActual<typeof import("../api")>();
  return {
    ...actual,
    courierApi: { preview: vi.fn(), book: vi.fn(), retry: vi.fn(), couriers: vi.fn(), courierStores: vi.fn(), locations: vi.fn(), quote: vi.fn() },
  };
});
const perms = vi.hoisted(() => ({ edit: false }));
vi.mock("../../../hooks/usePermission", () => ({
  usePermission: (_module: string, action: string) => (action === "edit" ? perms.edit : true),
}));
vi.mock("react-hot-toast", () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock("../../../hooks/useIsMobile", () => ({ default: () => false }));

const api = vi.mocked(courierApi);
const ORDER = "order-1";
const FAILED = "ship-failed-1";

const preview = (over: Partial<BookingPreview> = {}): BookingPreview => ({
  eligible: true,
  reasons: [],
  invoice: "INV-1001",
  codAmount: 1060,
  codOriginal: null,
  payload: {
    invoice: "INV-1001", recipient_name: "Rahima Akter", recipient_phone: "01711000000",
    recipient_address: "House 12, Road 5, Dhanmondi, Dhaka", cod_amount: 1060, delivery_type: 0, total_lot: 3,
  },
  fields: {},
  warnings: [],
  ...over,
});

const shipment = (over: Partial<Shipment> = {}): Shipment => ({
  id: "ship-1", orderId: ORDER, invoice: "INV-1001", provider: "steadfast", status: "booked", bucket: "booked",
  providerStatus: "in_review", consignmentId: "1424107", trackingCode: "15BAEB8A", trackingUrl: null,
  recipient: { name: "Rahima Akter", phone: "01711000000", address: "Dhanmondi" }, codAmount: 1060, codCollected: null,
  deliveryCharge: null, deliveryType: "home",
  flags: { cancelRequested: false, providerCancelRequest: null, returnStatus: null, returnProgress: null, stale: false },
  serviceAlert: null, error: null,
  actions: { canRefresh: true, canRetry: false, canCancelRequest: false, canRecall: false, canReceive: false },
  lastSyncedAt: null, createdAt: "2026-12-24T07:00:00.000Z", createdBy: null, returnReceivedAt: null,
  ...over,
});

const booked = (httpStatus: 200 | 201 | 202 = 201, over: Partial<Shipment> = {}) =>
  ({ shipment: shipment(over), httpStatus, message: "ok" });

// The axios error shape courierErrorOf reads
const apiError = (status: number, code: string, data: Record<string, unknown> | null = null, message = "error") =>
  Object.assign(new Error(message), { response: { status, data: { statusCode: status, message, code, data } } });

const caps = (over: Partial<CourierCapabilities> = {}): CourierCapabilities => ({
  cancel: true, sandbox: false, bulk: "async", bulkMax: 500, returnRequest: "recall", chargeQuote: false, balance: true, payouts: true,
  webhookAuth: "urlToken", weightUnit: null, statusSource: "poll", locations: false, stores: false, invoiceLookup: true, ...over,
});
const PATHAO_CAPS = caps({
  cancel: false, bulk: "queued", bulkMax: 200, returnRequest: "none", chargeQuote: true, balance: false, payouts: false,
  webhookAuth: "sharedSecret", weightUnit: "kg", statusSource: "webhook", locations: true, stores: true, invoiceLookup: false,
});
const steadfastCourier: ConnectedCourier = {
  provider: "steadfast", label: "Steadfast", capabilities: caps(), environment: null, isDefault: true, defaults: null,
};
const pathaoCourier: ConnectedCourier = {
  provider: "pathao", label: "Pathao", capabilities: PATHAO_CAPS, environment: "live", isDefault: false,
  defaults: { storeId: "130820", weightKg: 0.5, itemType: "parcel", deliverySpeed: "normal" },
};

type Props = Partial<React.ComponentProps<typeof BookOrderModal>>;
const setup = (props: Props = {}) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const onClose = vi.fn();
  const onBooked = vi.fn();
  const onPrintSticker = vi.fn();
  const user = userEvent.setup();
  const utils = render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <BookOrderModal orderId={ORDER} onClose={onClose} onBooked={onBooked} onPrintSticker={onPrintSticker} {...props} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...utils, client, invalidate, onClose, onBooked, onPrintSticker, user };
};

const bookButton = () => screen.getByRole("button", { name: /^(Book|Booking…)$/ });
const waitForForm = () => screen.findByRole("heading", { name: "Book with Steadfast" }).then(() => screen.findByText("Rahima Akter · 01711000000"));

describe("BookOrderModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    perms.edit = false;
    api.preview.mockResolvedValue(preview());
    // Pathao not connected: Steadfast is the only courier, so the modal names none
    api.couriers.mockResolvedValue([steadfastCourier]);
  });

  it("previews, books with no overrides, shows the tracking code and invalidates the order caches", async () => {
    const { user, invalidate, onBooked, onPrintSticker } = setup();
    await waitForForm();
    expect(screen.getByText("INV-1001")).toBeInTheDocument();
    expect(screen.getByText("3 items")).toBeInTheDocument();
    expect(screen.getByText("৳1,060")).toBeInTheDocument();
    expect(screen.getByText("34/490")).toBeInTheDocument();
    expect(api.preview).toHaveBeenCalledWith(ORDER);

    api.book.mockResolvedValue(booked(201));
    await user.click(bookButton());

    expect(await screen.findByRole("heading", { name: "Booked · Tracking 15BAEB8A" })).toBeInTheDocument();
    expect(screen.getByText("15BAEB8A")).toBeInTheDocument();
    expect(api.book).toHaveBeenCalledWith(ORDER, {});
    expect(onBooked).toHaveBeenCalledWith(expect.objectContaining({ trackingCode: "15BAEB8A" }));

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await user.click(screen.getByRole("button", { name: "Copy" }));
    expect(writeText).toHaveBeenCalledWith("15BAEB8A");
    expect(await screen.findByText("Copied")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Print sticker" }));
    expect(onPrintSticker).toHaveBeenCalledWith(ORDER);

    for (const key of [ck.readyAll(), ck.byOrder(ORDER), ["order", ORDER], ["orders"]]) {
      expect(invalidate).toHaveBeenCalledWith({ queryKey: key });
    }
  });

  it("shows Steadfast's service alert on a booked answer", async () => {
    const { user } = setup();
    await waitForForm();
    api.book.mockResolvedValue(booked(201, { serviceAlert: { code: null, message: "Eid rush, pick-ups delayed" } }));
    await user.click(bookButton());
    expect(await screen.findByText("Booked. Steadfast says: Eid rush, pick-ups delayed.")).toBeInTheDocument();
  });

  it("sends one book request for a double click", async () => {
    let resolve!: (v: ReturnType<typeof booked>) => void;
    api.book.mockReturnValue(new Promise((r) => { resolve = r; }));
    setup();
    await waitForForm();
    const button = bookButton();
    act(() => {
      fireEvent.click(button);
      fireEvent.click(button);
    });
    await vi.waitFor(() => expect(api.book).toHaveBeenCalledTimes(1));
    expect(bookButton()).toHaveTextContent("Booking…");
    expect(bookButton()).toBeDisabled();
    await act(async () => resolve(booked(201)));
    expect(await screen.findByRole("heading", { name: /Booked/ })).toBeInTheDocument();
    expect(api.book).toHaveBeenCalledTimes(1);
  });

  it("shows the COD as text without courier-delivery:edit", async () => {
    setup();
    await waitForForm();
    expect(screen.queryByRole("spinbutton")).not.toBeInTheDocument();
    expect(screen.getByText("৳1,060")).toBeInTheDocument();
  });

  it("asks for a reason before a changed COD can be sent", async () => {
    perms.edit = true;
    const { user } = setup();
    await waitForForm();
    const cod = screen.getByRole("spinbutton", { name: "Cash to collect (COD)" });
    expect(screen.getByText("computed ৳1,060")).toBeInTheDocument();
    expect(screen.queryByLabelText(/Reason for the change/)).not.toBeInTheDocument();

    await user.clear(cod);
    await user.type(cod, "1000");
    const reason = screen.getByLabelText(/Reason for the change/);
    expect(reason).toBeRequired();
    expect(bookButton()).toBeDisabled();

    await user.type(reason, "bKash advance");
    expect(bookButton()).toBeEnabled();
    api.book.mockResolvedValue(booked(201));
    await user.click(bookButton());
    expect(api.book).toHaveBeenCalledWith(ORDER, { codAmount: 1000, codReason: "bKash advance" });
  });

  it("sends an edited note once, as the complete note the preview showed", async () => {
    api.preview.mockResolvedValue(preview({ payload: { ...preview().payload, note: "Fragile | Call first" } }));
    const { user } = setup();
    await waitForForm();
    const note = screen.getByLabelText("Note");
    expect(note).toHaveValue("Fragile | Call first");
    await user.type(note, " after 5pm");
    api.book.mockResolvedValue(booked(201));
    await user.click(bookButton());
    expect(api.book).toHaveBeenCalledTimes(1);
    expect(api.book).toHaveBeenCalledWith(ORDER, { note: "Fragile | Call first after 5pm" });
  });

  it("on 202 says Steadfast is slow and closes without claiming success", async () => {
    const { user, onClose, onBooked } = setup();
    await waitForForm();
    api.book.mockResolvedValue(booked(202, { status: "unknown_booking", trackingCode: null }));
    await user.click(bookButton());
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(toast).toHaveBeenCalledWith("Steadfast is slow to answer; we'll finish this automatically");
    expect(onBooked).not.toHaveBeenCalled();
    expect(screen.queryByRole("heading", { name: /Booked/ })).not.toBeInTheDocument();
  });

  it("409 failed: offers Retry booking, which retries the failed shipment", async () => {
    const { user, onBooked } = setup();
    await waitForForm();
    api.book.mockRejectedValue(apiError(409, "SHIPMENT_EXISTS", { shipmentId: FAILED, status: "failed" }));
    await user.click(bookButton());
    expect(await screen.findByRole("heading", { name: "This order has a failed booking" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Retry booking" }));
    expect(await screen.findByRole("heading", { name: "Retry booking" })).toBeInTheDocument();
    await screen.findByText("Rahima Akter · 01711000000");
    expect(api.preview).toHaveBeenLastCalledWith(ORDER, undefined, FAILED);
    api.retry.mockResolvedValue(booked(200));
    await user.click(bookButton());
    expect(api.retry).toHaveBeenCalledWith(FAILED, {});
    expect(await screen.findByRole("heading", { name: /Booked/ })).toBeInTheDocument();
    expect(onBooked).toHaveBeenCalled();
  });

  it("409 active: Already booked, with a link to the order", async () => {
    const { user } = setup();
    await waitForForm();
    api.book.mockRejectedValue(apiError(409, "SHIPMENT_EXISTS", { shipmentId: "ship-9", status: "booked" }));
    await user.click(bookButton());
    expect(await screen.findByRole("heading", { name: "Already booked" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open the order" })).toHaveAttribute("href", `/orderdetails/${ORDER}`);
  });

  it("422 COURIER_VALIDATION_FAILED keeps the form and lists the shipping fields", async () => {
    const { user } = setup();
    await waitForForm();
    api.book.mockRejectedValue(apiError(422, "COURIER_VALIDATION_FAILED", {
      fields: { "recipient.phone": "Phone must be 11 digits", note: "Note must be at most 480 characters" },
    }));
    await user.click(bookButton());
    const alert = await screen.findByRole("alert", { name: "Fix the shipping info first" });
    expect(within(alert).getByText("Phone must be 11 digits")).toBeInTheDocument();
    // A field with an input shows under it
    expect(screen.getByLabelText("Note")).toHaveAccessibleDescription(/Note must be at most 480 characters/);
    expect(screen.getByRole("radiogroup", { name: "Delivery" })).toBeInTheDocument();
  });

  it("422 SHIPMENT_NOT_ELIGIBLE lists the server's reasons", async () => {
    const { user } = setup();
    await waitForForm();
    api.book.mockRejectedValue(apiError(422, "SHIPMENT_NOT_ELIGIBLE", {
      reasons: [{ code: "ORDER_STATUS", message: "Orders in Hold can't be booked (bookable: Packaging)." }],
    }));
    await user.click(bookButton());
    expect(await screen.findByText("Orders in Hold can't be booked (bookable: Packaging).")).toBeInTheDocument();
  });

  it("503 COURIER_RATE_LIMITED shows when booking resumes and disables Book", async () => {
    const { user } = setup();
    await waitForForm();
    const retryAt = new Date(2026, 11, 24, 13, 41, 0).toISOString();
    api.book.mockRejectedValue(apiError(503, "COURIER_RATE_LIMITED", { retryAt }));
    await user.click(bookButton());
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Steadfast has paused this key after too many attempts.");
    expect(alert).toHaveTextContent("Booking resumes at 13:41");
    expect(bookButton()).toBeDisabled();
  });

  it("503 RATE_LIMITED_LOCAL asks to wait a few seconds and keeps Book enabled", async () => {
    const { user } = setup();
    await waitForForm();
    api.book.mockRejectedValue(apiError(503, "RATE_LIMITED_LOCAL"));
    await user.click(bookButton());
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many bookings at once. Try again in a few seconds.");
    expect(bookButton()).toBeEnabled();
  });

  it("503 COURIER_SUSPENDED quotes Steadfast's alert", async () => {
    const { user } = setup();
    await waitForForm();
    api.book.mockRejectedValue(apiError(503, "COURIER_SUSPENDED", { alert: "System maintenance" }));
    await user.click(bookButton());
    expect(await screen.findByRole("alert"))
      .toHaveTextContent("Steadfast has paused bookings: System maintenance. We'll try again automatically.");
    expect(bookButton()).toBeDisabled();
  });

  it("502 COURIER_AUTH_FAILED uses the courier error text", async () => {
    const { user } = setup();
    await waitForForm();
    api.book.mockRejectedValue(apiError(502, "COURIER_AUTH_FAILED"));
    await user.click(bookButton());
    expect(await screen.findByRole("alert")).toHaveTextContent("Steadfast rejected the API key or secret key.");
    expect(bookButton()).toBeDisabled();
  });

  const retryExisting = preview({
    eligible: false, payload: null,
    reasons: [{ code: "RETRY_EXISTING", message: "This order has a failed booking. Retry it instead." }],
  });
  // What the store will actually re-send: its Hub default and composed note
  const retryPreview = preview({
    payload: { ...preview().payload, delivery_type: 1, note: "Handle with care | Call before delivery" },
  });
  const byMode = () => api.preview.mockImplementation(async (_o, _ov, shipmentId) => (shipmentId ? retryPreview : retryExisting));

  it("a retryShipmentId prop opens straight on the Retry form, and retry books", async () => {
    byMode();
    const { user } = setup({ retryShipmentId: FAILED });
    expect(await screen.findByRole("heading", { name: "Retry booking" })).toBeInTheDocument();
    await screen.findByText("Rahima Akter · 01711000000");
    // The retry preview is the only one asked for: no "can't be booked yet" detour
    expect(api.preview).toHaveBeenCalledTimes(1);
    expect(api.preview).toHaveBeenCalledWith(ORDER, undefined, FAILED);
    expect(screen.queryByText("This order can't be booked yet")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry booking" })).not.toBeInTheDocument();
    api.retry.mockResolvedValue(booked(200));
    await user.click(bookButton());
    expect(api.retry).toHaveBeenCalledWith(FAILED, {});
    expect(await screen.findByRole("heading", { name: /Booked/ })).toBeInTheDocument();
  });

  it("without a retryShipmentId prop, the preview's retryShipmentId switches to Retry and retries that shipment", async () => {
    api.preview.mockImplementation(async (_o, _ov, shipmentId) =>
      shipmentId ? retryPreview : { ...retryExisting, retryShipmentId: FAILED });
    const { user } = setup();
    expect(await screen.findByRole("heading", { name: "Retry booking" })).toBeInTheDocument();
    await screen.findByText("Rahima Akter · 01711000000");
    expect(api.preview).toHaveBeenLastCalledWith(ORDER, undefined, FAILED);
    api.retry.mockResolvedValue(booked(200));
    await user.click(bookButton());
    expect(api.retry).toHaveBeenCalledWith(FAILED, {});
    expect(api.book).not.toHaveBeenCalled();
  });

  it("retry mode shows what the retry will send, and a changed delivery is sent as an override", async () => {
    byMode();
    const { user } = setup({ retryShipmentId: FAILED });
    expect(await screen.findByText("Rahima Akter · 01711000000")).toBeInTheDocument();
    expect(api.preview).toHaveBeenLastCalledWith(ORDER, undefined, FAILED);
    expect(screen.getByText("House 12, Road 5, Dhanmondi, Dhaka")).toBeInTheDocument();
    expect(screen.getByLabelText("Note")).toHaveValue("Handle with care | Call before delivery");
    expect(screen.getByRole("radio", { name: "Hub pick-up" })).toBeChecked();

    await user.click(screen.getByRole("radio", { name: "Home delivery" }));
    api.retry.mockResolvedValue(booked(200));
    await user.click(bookButton());
    expect(api.retry).toHaveBeenCalledWith(FAILED, { deliveryType: "home" });
  });

  it("offers no Retry when another reason also blocks the order", async () => {
    api.preview.mockResolvedValue(preview({
      eligible: false, payload: null,
      reasons: [
        { code: "RETRY_EXISTING", message: "This order has a failed booking. Retry it instead." },
        { code: "ORDER_STATUS", message: "Orders in Hold can't be booked (bookable: Confirmed)." },
      ],
    }));
    setup({ retryShipmentId: FAILED });
    expect(await screen.findByText("Orders in Hold can't be booked (bookable: Confirmed).")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry booking" })).not.toBeInTheDocument();
  });

  it("shows the server's status reason instead of judging the order status itself", async () => {
    api.preview.mockResolvedValue(preview({
      eligible: false, payload: null,
      reasons: [{ code: "ORDER_STATUS", message: "Orders in Confirmed can't be booked (bookable: Packaging, CourierPending)." }],
    }));
    setup();
    expect(await screen.findByText("Orders in Confirmed can't be booked (bookable: Packaging, CourierPending).")).toBeInTheDocument();
    expect(bookButton()).toBeDisabled();
  });

  it("lists preview field errors that have no input under Fix the shipping info first", async () => {
    api.preview.mockResolvedValue(preview({ fields: { "recipient.address": "Recipient address is required" } }));
    setup();
    const alert = await screen.findByRole("alert", { name: "Fix the shipping info first" });
    expect(within(alert).getByText("Recipient address is required")).toBeInTheDocument();
  });

  it("is an accessible dialog: named, labelled inputs, live status, Escape closes, focus inside", async () => {
    perms.edit = true;
    const { user, onClose } = setup();
    await waitForForm();
    const dialog = screen.getByRole("dialog", { name: "Book with Steadfast" });
    expect(dialog.contains(document.activeElement)).toBe(true);

    const inputs = [...within(dialog).getAllByRole("textbox"), ...within(dialog).getAllByRole("spinbutton"), ...within(dialog).getAllByRole("radio")];
    expect(inputs.length).toBeGreaterThanOrEqual(4);
    for (const input of inputs) expect(input).toHaveAccessibleName();

    expect(within(dialog).getByRole("status")).toHaveAttribute("aria-live", "polite");

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps the modal open on Escape while a booking is in flight", async () => {
    api.book.mockReturnValue(new Promise(() => {}));
    const { user, onClose } = setup();
    await waitForForm();
    await user.click(bookButton());
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("keeps Tab focus inside the dialog and returns focus to the trigger on close", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const user = userEvent.setup();
    const Harness = ({ open }: { open: boolean }) => (
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <button type="button">Open</button>
          <BookOrderModal orderId={open ? ORDER : null} onClose={() => {}} />
        </MemoryRouter>
      </QueryClientProvider>
    );
    const { rerender } = render(<Harness open={false} />);
    const trigger = screen.getByRole("button", { name: "Open" });
    trigger.focus();
    rerender(<Harness open />);
    await waitForForm();
    const dialog = screen.getByRole("dialog");
    for (let i = 0; i < 12; i += 1) {
      await user.tab();
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
    rerender(<Harness open={false} />);
    expect(document.activeElement).toBe(trigger);
  });

  it("leaves Tab alone in a dialog stacked on top of it", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <BookOrderModal orderId={ORDER} onClose={() => {}} />
          <Modal isOpen onClose={() => {}} showCloseButton={false}>
            <button type="button">Sticker one</button>
            <button type="button">Sticker two</button>
          </Modal>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitForForm();
    screen.getByRole("button", { name: "Sticker one" }).focus();
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Sticker two" }));
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Sticker one" }));
  });
});

describe("BookOrderModal with Pathao", () => {
  const pathaoPreview = (over: Partial<BookingPreview> = {}): BookingPreview => preview({
    provider: "pathao", label: "Pathao", capabilities: PATHAO_CAPS,
    payload: {
      merchant_order_id: "INV-1001", recipient_name: "Rahima Akter", recipient_phone: "01711000000",
      recipient_address: "House 12, Road 5, Mirpur 10, Dhaka", amount_to_collect: 1060, item_quantity: 2,
    },
    booking: {
      storeId: "130820", weightKg: 0.5, itemType: "parcel", deliverySpeed: "normal", itemQuantity: 1,
      destination: { cityId: 1, zoneId: null, areaId: null, cityName: "Dhaka", zoneName: null, areaName: null, source: "auto" },
    },
    ...over,
  });
  const store = { storeId: 130820, name: "Main Warehouse", address: "Mirpur 10", active: true, cityId: 1, zoneId: 298,
    isDefault: true, isDefaultReturn: true };

  beforeEach(() => {
    vi.clearAllMocks();
    perms.edit = true;
    localStorage.clear();
    api.couriers.mockResolvedValue([steadfastCourier, pathaoCourier]);
    api.preview.mockImplementation(async (_o, _ov, _s, provider) => (provider === "pathao" ? pathaoPreview() : preview()));
    api.courierStores.mockResolvedValue({ stores: [store], cachedAt: "2026-12-29T07:00:00.000Z" });
    api.locations.mockImplementation(async (_p, level) => {
      if (level === "city") return [{ id: 1, name: "Dhaka" }];
      if (level === "zone") return [{ id: 298, name: "Mirpur 10" }];
      return [];
    });
    api.quote.mockResolvedValue({
      finalPrice: 70, price: 70, discount: 0, promoDiscount: 0, additionalCharge: 0, codPercentage: 0.01, codEnabled: true,
      planId: 1, codFeeEstimate: 10.6, cachedAt: "2026-12-29T07:00:00.000Z",
    });
  });

  const waitForPathao = async () => {
    await screen.findByRole("heading", { name: "Book with Pathao — INV-1001" });
    await screen.findByRole("option", { name: "Main Warehouse — Mirpur 10" });
  };

  it("renders store, city, zone, area, weight, quantity, item type and speed from the preview's defaults", async () => {
    setup({ provider: "pathao" });
    await waitForPathao();
    expect(api.preview).toHaveBeenCalledWith(ORDER, undefined, null, "pathao");
    expect(api.courierStores).toHaveBeenCalledWith("pathao");
    expect(screen.getByLabelText("Pickup store")).toHaveValue("130820");
    expect(screen.getByLabelText("City")).toHaveValue("1");
    expect(screen.getByLabelText("Zone")).toHaveValue("");
    expect(screen.getByLabelText("Area (optional)")).toBeDisabled();
    expect(screen.getByText("Matched from “Dhaka”")).toBeInTheDocument();
    expect(screen.getByLabelText("Weight")).toHaveValue("0.5");
    expect(screen.getByLabelText("Quantity")).toHaveValue("1");
    expect(screen.getByRole("radio", { name: "Parcel" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Normal (48 h)" })).toBeChecked();
    expect(screen.getByText("2 items")).toBeInTheDocument();
    // Steadfast's delivery choice is not Pathao's
    expect(screen.queryByRole("radio", { name: "Home delivery" })).not.toBeInTheDocument();
    expect(screen.getByText("Quote shows after you pick a zone. Pathao can also match the zone from the address.")).toBeInTheDocument();
  });

  it("shows the quote once a zone is picked", async () => {
    const { user } = setup({ provider: "pathao" });
    await waitForPathao();
    await screen.findByRole("option", { name: "Mirpur 10" });
    await user.selectOptions(screen.getByLabelText("Zone"), "298");
    expect(await screen.findByText("Delivery charge ৳70 · COD fee ~৳10.60 (1%)", undefined, { timeout: 3000 })).toBeInTheDocument();
    expect(api.quote).toHaveBeenCalledWith({
      provider: "pathao", storeId: "130820", itemType: "parcel", deliverySpeed: "normal", weightKg: 0.5, cityId: 1, zoneId: 298,
      codAmount: 1060,
    });
  });

  it("a weight over 10 kg shows its error under the weight and sends nothing", async () => {
    const { user } = setup({ provider: "pathao" });
    await waitForPathao();
    const weight = screen.getByLabelText("Weight");
    await user.clear(weight);
    await user.type(weight, "12");
    expect(weight).toHaveAccessibleDescription(/Pathao takes up to 10 kg per parcel/);
    expect(bookButton()).toBeDisabled();
    await user.click(bookButton());
    expect(api.book).not.toHaveBeenCalled();
  });

  it("books with provider pathao: what changed, plus the destination shown (review M2)", async () => {
    const { user } = setup({ provider: "pathao" });
    await waitForPathao();
    const weight = screen.getByLabelText("Weight");
    await user.clear(weight);
    await user.type(weight, "2");
    api.book.mockResolvedValue(booked(201, { provider: "pathao", consignmentId: "DL121224VS8TTJ", trackingCode: "DL121224VS8TTJ" }));
    await user.click(bookButton());
    // The suggested destination the form showed is sent as is, so it is what Pathao gets
    expect(api.book).toHaveBeenCalledWith(ORDER, {
      weightKg: 2,
      destination: { cityId: 1, zoneId: null, areaId: null, cityName: "Dhaka", zoneName: null, areaName: null, source: "auto" },
    }, "pathao");
    expect(await screen.findByRole("heading", { name: /Booked/ })).toBeInTheDocument();
  });

  it("a 422 on weightKg shows the server's message under the weight", async () => {
    const { user } = setup({ provider: "pathao" });
    await waitForPathao();
    api.book.mockRejectedValue(apiError(422, "COURIER_VALIDATION_FAILED", { fields: { weightKg: "Weight must be at least 0.5 kg" } }));
    await user.click(bookButton());
    await vi.waitFor(() => expect(screen.getByLabelText("Weight")).toHaveAccessibleDescription(/Weight must be at least 0.5 kg/));
    expect(screen.queryByRole("alert", { name: "Fix the shipping info first" })).not.toBeInTheDocument();
  });

  it("on 202 says Checking with Pathao, stays open and keeps Book disabled", async () => {
    const { user, onClose, onBooked } = setup({ provider: "pathao" });
    await waitForPathao();
    api.book.mockResolvedValue(booked(202, { provider: "pathao", status: "unknown_booking", trackingCode: null, consignmentId: null }));
    await user.click(bookButton());
    expect(await screen.findByRole("heading", { name: "Checking with Pathao" })).toBeInTheDocument();
    expect(toast).toHaveBeenCalledWith("Pathao is slow to answer; we'll wait for it to confirm the booking");
    expect(bookButton()).toBeDisabled();
    expect(onClose).not.toHaveBeenCalled();
    expect(onBooked).not.toHaveBeenCalled();
  });

  it("says what the COD was before Pathao rounded it", async () => {
    api.preview.mockResolvedValue(pathaoPreview({ codAmount: 1250, codOriginal: 1249.5 }));
    setup({ provider: "pathao" });
    await waitForPathao();
    expect(screen.getByText("Rounded from ৳1,249.50")).toBeInTheDocument();
  });

  it("offers both couriers and refetches the preview when staff switch", async () => {
    const { user } = setup();
    expect(await screen.findByRole("heading", { name: "Book with Steadfast" })).toBeInTheDocument();
    await screen.findByText("Rahima Akter · 01711000000");
    expect(api.preview).toHaveBeenLastCalledWith(ORDER, undefined, null, "steadfast");
    expect(screen.getByRole("radio", { name: "Steadfast" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Home delivery" })).toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "Pathao" }));
    await waitForPathao();
    expect(api.preview).toHaveBeenLastCalledWith(ORDER, undefined, null, "pathao");
    expect(screen.queryByRole("radio", { name: "Home delivery" })).not.toBeInTheDocument();
  });
});
