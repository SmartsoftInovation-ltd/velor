import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import ReadyToShipTable from "./ReadyToShipTable";
import { courierApi } from "../../courier/api";
import type { ReadyOrder } from "../../courier/types";
import { courierV2Routes } from "../../../routes/courierV2Routes";
import { AppWrapper } from "../../common/PageMeta";

// couriers: no answer by default (one courier, as before Pathao); the courier case sets two
vi.mock("../../courier/api", () => ({
  courierApi: { ready: vi.fn(), settings: vi.fn(() => new Promise(() => {})), couriers: vi.fn(() => Promise.reject(new Error("none"))) },
}));

const perms = vi.hoisted(() => ({ add: true }));
vi.mock("../../../hooks/usePermission", () => ({
  usePermission: (_module: string, action: string) => (action === "add" ? perms.add : true),
}));

const mobile = vi.hoisted(() => ({ value: false }));
vi.mock("../../../hooks/useIsMobile", () => ({ default: () => mobile.value }));

// The real modal is covered by its own tests; here only the props matter
const modalProps = vi.hoisted(() => vi.fn());
vi.mock("../../courier/booking/BookOrderModal", () => ({
  default: (props: { orderId: string; retryShipmentId?: string | null; invoiceId?: string | null; onClose: () => void }) => {
    modalProps(props);
    return <div role="dialog" aria-label="Book order"><button type="button" onClick={props.onClose}>Close modal</button></div>;
  },
}));
vi.mock("../OrderTable/OrderStickerModal", () => ({ default: () => null }));

// flatpickr cannot be driven from jsdom; a stand-in reports a picked range
vi.mock("../OrderTable/OrderDateFilter", () => ({
  default: ({ onChange }: { onChange: (v: { from: string; to: string }) => void }) => (
    <button type="button" onClick={() => onChange({ from: "2026-12-01", to: "2026-12-05" })}>Pick dates</button>
  ),
}));

// Route case: the session decides the feature flag and the permission
const auth = vi.hoisted(() => ({ courierV2: true, allowed: true, module: "courier-delivery" }));
vi.mock("../../../context/AuthContext", async (importActual) => {
  const actual = await importActual<typeof import("../../../context/AuthContext")>();
  return {
    ...actual,
    useAuth: () => ({
      features: { courierV2: auth.courierV2, couriers: { pathao: false, steadfast: true } },
      isSuperAdmin: false,
      isLoading: false,
      user: { _id: "u1" },
      can: (module: string, action: string) => auth.allowed && module === auth.module && action === "view",
    }),
  };
});

const api = vi.mocked(courierApi);

const row = (over: Partial<ReadyOrder> = {}): ReadyOrder => ({
  orderId: "o1",
  invoiceId: "INV-1001",
  orderStatus: "Confirmed",
  paymentStatus: "pending",
  recipient: { name: "Rahima Akter", phone: "01711000000", address: "House 12, Road 5, Dhanmondi, Dhaka" },
  codAmount: 1060.4,
  itemsCount: 3,
  createdAt: "2026-12-20T05:00:00.000Z",
  eligible: true,
  reasons: [],
  fields: {},
  retryShipmentId: null,
  ...over,
});

const page = (items: ReadyOrder[], nextCursor: string | null = null) => ({ items, nextCursor });

const LocationProbe = () => {
  const location = useLocation();
  return <output data-testid="location">{location.search}</output>;
};

const setup = (entry = "/courier/ready") => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const utils = render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <ReadyToShipTable />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...utils, client };
};

const lastQuery = () => api.ready.mock.lastCall![0];

beforeEach(() => {
  api.ready.mockReset();
  modalProps.mockReset();
  perms.add = true;
  mobile.value = false;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ReadyToShipTable", () => {
  it("I1: while a filter change loads, the stale rows' checkboxes, Select all, Book and Load more are disabled and nothing can be selected; they are live again when the new rows land", async () => {
    let release!: (v: unknown) => void;
    api.ready
      .mockResolvedValueOnce(page([row({ orderId: "o1", invoiceId: "INV-1" })], "c2"))
      .mockReturnValueOnce(new Promise((r) => { release = r; }) as never);
    setup();
    await screen.findByText("INV-1");
    expect(screen.getByRole("checkbox", { name: "Select order INV-1" })).toBeEnabled();

    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "Packaging" } });
    await waitFor(() => expect(api.ready).toHaveBeenCalledTimes(2));
    expect(screen.getByText("INV-1")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Select order INV-1" })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "Select all loaded" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Book INV-1" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "Select order INV-1" }));
    fireEvent.click(screen.getByRole("button", { name: "Book INV-1" }));
    expect(screen.queryByRole("region", { name: "Bulk booking" })).toBeNull();
    expect(modalProps).not.toHaveBeenCalled();

    await act(async () => { release(page([row({ orderId: "o9", invoiceId: "INV-9" })], "c3")); });
    await screen.findByText("INV-9");
    expect(screen.getByRole("checkbox", { name: "Select order INV-9" })).toBeEnabled();
    expect(screen.getByRole("checkbox", { name: "Select all loaded" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Book INV-9" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Load more" })).toBeInTheDocument();
  });

  it("skeleton: a filter change keeps the old rows, marks the list aria-busy with an inline spinner, and shows the skeleton only on first load", async () => {
    let release!: (v: unknown) => void;
    api.ready
      .mockResolvedValueOnce(page([row({ orderId: "o1", invoiceId: "INV-1" })]))
      .mockReturnValueOnce(new Promise((r) => { release = r; }) as never);
    setup();
    // first load: the skeleton, no list yet
    expect(screen.getByRole("status", { name: "Loading orders" })).toBeInTheDocument();
    await screen.findByText("INV-1");
    expect(screen.queryByRole("status", { name: "Loading orders" })).toBeNull();
    expect(screen.getByRole("table", { name: "Ready to ship" })).not.toHaveAttribute("aria-busy");

    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "Packaging" } });
    await waitFor(() => expect(api.ready).toHaveBeenCalledTimes(2));
    expect(screen.getByText("INV-1")).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Loading orders" })).toBeNull();
    expect(screen.getByRole("table", { name: "Ready to ship" })).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("status", { name: "Updating orders" })).toBeInTheDocument();

    await act(async () => { release(page([row({ orderId: "o9", invoiceId: "INV-9" })])); });
    await screen.findByText("INV-9");
    expect(screen.queryByText("INV-1")).toBeNull();
    expect(screen.getByRole("table", { name: "Ready to ship" })).not.toHaveAttribute("aria-busy");
    expect(screen.queryByRole("status", { name: "Updating orders" })).toBeNull();
  });

  it("1. loads oldest first, 50 a page, and Load more appends the next page", async () => {
    api.ready
      .mockResolvedValueOnce(page([row({ orderId: "o1", invoiceId: "INV-1" }), row({ orderId: "o2", invoiceId: "INV-2" })], "c2"))
      .mockResolvedValueOnce(page([row({ orderId: "o3", invoiceId: "INV-3" })], null));
    setup();

    await screen.findByText("INV-1");
    expect(api.ready).toHaveBeenCalledTimes(1);
    expect(api.ready.mock.calls[0][0]).toMatchObject({ limit: 50, sort: "oldest" });
    expect(api.ready.mock.calls[0][0].cursor).toBeUndefined();

    const table = screen.getByRole("table");
    const invoices = within(table).getAllByRole("link", { name: /^INV-/ }).map((a) => a.textContent);
    expect(invoices).toEqual(["INV-1", "INV-2"]);

    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await screen.findByText("INV-3");
    expect(api.ready.mock.calls[1][0]).toMatchObject({ cursor: "c2", limit: 50, sort: "oldest" });
    expect(within(table).getAllByRole("link", { name: /^INV-/ }).map((a) => a.textContent)).toEqual(["INV-1", "INV-2", "INV-3"]);
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
  });

  it("2. search is debounced: one request with the final text", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.ready.mockResolvedValue(page([row()]));
    setup();
    await screen.findByText("INV-1001");
    api.ready.mockClear();

    const search = screen.getByLabelText("Search invoice, name or phone");
    for (const text of ["r", "ra", "rah", "rahi", "rahim"]) fireEvent.change(search, { target: { value: text } });
    expect(api.ready).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    await waitFor(() => expect(api.ready).toHaveBeenCalledTimes(1));
    expect(lastQuery()).toMatchObject({ q: "rahim", sort: "oldest", limit: 50 });
    expect(screen.getByTestId("location").textContent).toContain("q=rahim");
  });

  it("3. status, payment and date filters refetch with their params and land in the URL", async () => {
    api.ready.mockResolvedValue(page([row()]));
    setup();
    await screen.findByText("INV-1001");

    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "Packaging" } });
    await waitFor(() => expect(lastQuery()).toMatchObject({ status: "Packaging" }));

    fireEvent.click(within(screen.getByRole("radiogroup", { name: "Payment" })).getByRole("radio", { name: "COD" }));
    await waitFor(() => expect(lastQuery()).toMatchObject({ status: "Packaging", payment: "cod" }));

    fireEvent.click(screen.getByRole("button", { name: "Pick dates" }));
    await waitFor(() => expect(lastQuery().from).toBeDefined());
    const q = lastQuery();
    expect(new Date(q.from!).toISOString()).toBe(q.from);
    expect(new Date(q.to!).getTime()).toBeGreaterThan(new Date(q.from!).getTime());

    const search = screen.getByTestId("location").textContent!;
    expect(search).toContain("status=Packaging");
    expect(search).toContain("payment=cod");
    expect(search).toContain("from=2026-12-01");
    expect(search).toContain("to=2026-12-05");
  });

  it("3b. filters in the URL are read on load", async () => {
    api.ready.mockResolvedValue(page([row()]));
    setup("/courier/ready?status=CourierPending&payment=paid&q=karim");
    await screen.findByText("INV-1001");
    expect(api.ready.mock.calls[0][0]).toMatchObject({ status: "CourierPending", payment: "paid", q: "karim" });
    expect(screen.getByLabelText("Search invoice, name or phone")).toHaveValue("karim");
  });

  it("4. Book, Retry and the reason chip follow each row's state", async () => {
    api.ready.mockResolvedValue(page([
      row({ orderId: "o1", invoiceId: "INV-1" }),
      row({ orderId: "o2", invoiceId: "INV-2", eligible: false, retryShipmentId: "ship-9",
        reasons: [{ code: "RETRY_EXISTING", message: "The last booking failed. Retry it." }] }),
      row({ orderId: "o3", invoiceId: "INV-3", eligible: false,
        reasons: [{ code: "INVALID_FIELDS", message: "Fix the highlighted shipping details first." }],
        fields: { "recipient.phone": "Phone must be 11 digits" } }),
    ]));
    setup();
    await screen.findByText("INV-1");
    const rows = within(screen.getByRole("table")).getAllByRole("row").slice(1);

    // Eligible: Book only
    expect(within(rows[0]).getByRole("button", { name: /^Book/ })).toBeInTheDocument();
    expect(within(rows[0]).queryByRole("button", { name: /^Retry/ })).not.toBeInTheDocument();
    fireEvent.click(within(rows[0]).getByRole("button", { name: /^Book/ }));
    expect(modalProps).toHaveBeenLastCalledWith(expect.objectContaining({ orderId: "o1", invoiceId: "INV-1" }));
    expect(modalProps.mock.lastCall![0].retryShipmentId ?? null).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close modal" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    // Failed last booking: Retry, never Book
    expect(within(rows[1]).queryByRole("button", { name: /^Book/ })).not.toBeInTheDocument();
    fireEvent.click(within(rows[1]).getByRole("button", { name: /^Retry/ }));
    expect(modalProps).toHaveBeenLastCalledWith(expect.objectContaining({ orderId: "o2", retryShipmentId: "ship-9", invoiceId: "INV-2" }));
    fireEvent.click(screen.getByRole("button", { name: "Close modal" }));

    // Invalid fields: the field message, a View order link and no Book
    expect(within(rows[2]).getByText("Phone must be 11 digits")).toBeInTheDocument();
    expect(within(rows[2]).queryByRole("button", { name: /^(Book|Retry)/ })).not.toBeInTheDocument();
    expect(within(rows[2]).getByRole("link", { name: /View order/ })).toHaveAttribute("href", "/orderdetails/o3");
    // The invoice opens the order from the keyboard too (it is a link)
    expect(within(rows[2]).getByRole("link", { name: "INV-3" })).toHaveAttribute("href", "/orderdetails/o3");
  });

  it("5. without courier-delivery:add the rows show but Book and Retry do not", async () => {
    perms.add = false;
    api.ready.mockResolvedValue(page([
      row({ orderId: "o1", invoiceId: "INV-1" }),
      row({ orderId: "o2", invoiceId: "INV-2", eligible: false, retryShipmentId: "ship-9",
        reasons: [{ code: "RETRY_EXISTING", message: "The last booking failed. Retry it." }] }),
    ]));
    setup();
    await screen.findByText("INV-1");
    expect(screen.getByText("INV-2")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^(Book|Retry)/ })).not.toBeInTheDocument();
    // The chip does not point at a Retry the user cannot take
    expect(screen.getByText("The last booking failed")).toBeInTheDocument();
    expect(screen.queryByText(/Retry it/)).not.toBeInTheDocument();
  });

  it("6a. empty without filters", async () => {
    api.ready.mockResolvedValue(page([]));
    setup();
    expect(await screen.findByText("No orders ready")).toBeInTheDocument();
    expect(screen.getByText("Confirm orders first; they appear here when they can be booked.")).toBeInTheDocument();
  });

  it("6b. empty with a search offers clearing it", async () => {
    api.ready.mockResolvedValue(page([]));
    setup("/courier/ready?q=nobody");
    const clear = await screen.findByRole("button", { name: "Clear search" });
    fireEvent.click(clear);
    await waitFor(() => expect(lastQuery().q).toBeUndefined());
    expect(screen.getByLabelText("Search invoice, name or phone")).toHaveValue("");
  });

  it("6c. an error shows the message and Try again refetches", async () => {
    api.ready.mockRejectedValueOnce(Object.assign(new Error("boom"), { response: { status: 500, data: { message: "Server is down" } } }));
    setup();
    expect(await screen.findByRole("alert")).toHaveTextContent("Server is down");
    api.ready.mockResolvedValueOnce(page([row()]));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("INV-1001")).toBeInTheDocument();
    expect(api.ready).toHaveBeenCalledTimes(2);
  });

  it("6e. a failed refresh keeps the loaded rows and offers Try again inline", async () => {
    api.ready.mockResolvedValueOnce(page([row({ orderId: "o1", invoiceId: "INV-1" })]));
    setup();
    await screen.findByText("INV-1");
    api.ready.mockRejectedValueOnce(Object.assign(new Error("boom"), { response: { status: 502, data: { message: "Refresh failed" } } }));
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Refresh failed");
    expect(screen.getByText("INV-1")).toBeInTheDocument();
    expect(screen.getByRole("table")).toBeInTheDocument();

    api.ready.mockResolvedValueOnce(page([row({ orderId: "o1", invoiceId: "INV-1" })]));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(api.ready).toHaveBeenCalledTimes(3);
  });

  it("6f. a failed Load more keeps the rows, and Try again fetches that page again", async () => {
    api.ready
      .mockResolvedValueOnce(page([row({ orderId: "o1", invoiceId: "INV-1" })], "c2"))
      .mockRejectedValueOnce(Object.assign(new Error("boom"), { response: { status: 502, data: { message: "Page failed" } } }));
    setup();
    await screen.findByText("INV-1");
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Page failed");
    expect(screen.getByText("INV-1")).toBeInTheDocument();

    api.ready.mockResolvedValueOnce(page([row({ orderId: "o2", invoiceId: "INV-2" })], null));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("INV-2")).toBeInTheDocument();
    expect(api.ready.mock.lastCall![0]).toMatchObject({ cursor: "c2" });
    expect(screen.getByText("INV-1")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("6d. loading shows skeleton rows marked busy", async () => {
    api.ready.mockReturnValue(new Promise(() => {}));
    setup();
    const busy = screen.getByLabelText("Loading orders");
    expect(busy).toHaveAttribute("aria-busy", "true");
  });

  it("7. mobile renders cards with the same actions", async () => {
    mobile.value = true;
    api.ready.mockResolvedValue(page([
      row({ orderId: "o1", invoiceId: "INV-1" }),
      row({ orderId: "o2", invoiceId: "INV-2", eligible: false, retryShipmentId: "ship-9",
        reasons: [{ code: "RETRY_EXISTING", message: "The last booking failed. Retry it." }] }),
    ]));
    setup();
    await screen.findByText("INV-1");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    const cards = screen.getAllByRole("article");
    expect(cards).toHaveLength(2);
    fireEvent.click(within(cards[0]).getByRole("button", { name: /^Book/ }));
    expect(modalProps).toHaveBeenLastCalledWith(expect.objectContaining({ orderId: "o1" }));
    fireEvent.click(screen.getByRole("button", { name: "Close modal" }));
    fireEvent.click(within(cards[1]).getByRole("button", { name: /^Retry/ }));
    expect(modalProps).toHaveBeenLastCalledWith(expect.objectContaining({ orderId: "o2", retryShipmentId: "ship-9" }));
  });

  it("8. controls have accessible names and the table has column headers", async () => {
    api.ready.mockResolvedValue(page([row()]));
    setup();
    await screen.findByText("INV-1001");
    expect(screen.getByRole("searchbox", { name: "Search invoice, name or phone" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Status" })).toBeInTheDocument();
    expect(screen.getByRole("radiogroup", { name: "Payment" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh" })).toBeInTheDocument();
    const headers = screen.getAllByRole("columnheader").map((h) => h.textContent);
    expect(headers).toEqual(["Invoice", "Customer", "Phone", "Address", "COD", "Items", "Action"]);
    // COD is rounded taka
    expect(screen.getByText("৳1,060")).toBeInTheDocument();
  });

  it("8b. a missing COD shows a dash", async () => {
    api.ready.mockResolvedValue(page([row({ codAmount: null })]));
    setup();
    await screen.findByText("INV-1001");
    expect(within(screen.getByRole("table")).getByText("—")).toBeInTheDocument();
  });
});

describe("courier v2 routes", () => {
  const renderRoute = (path: string) => {
    localStorage.setItem("accessToken", "t");
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={client}>
        <AppWrapper>
        <MemoryRouter initialEntries={[path]}>
          <Suspense fallback={<p>loading page</p>}>
            <Routes>
              {courierV2Routes}
              <Route path="/unauthorized" element={<p>403 Unauthorized</p>} />
            </Routes>
          </Suspense>
        </MemoryRouter>
        </AppWrapper>
      </QueryClientProvider>,
    );
  };

  beforeEach(() => {
    api.ready.mockResolvedValue(page([]));
    auth.courierV2 = true;
    auth.allowed = true;
    auth.module = "courier-delivery";
  });
  afterEach(() => localStorage.removeItem("accessToken"));

  it("courierV2 off shows the FeatureGate text", async () => {
    auth.courierV2 = false;
    renderRoute("/courier/ready");
    expect(await screen.findByText("Steadfast shipping is not configured")).toBeInTheDocument();
    expect(api.ready).not.toHaveBeenCalled();
  });

  it("courierV2 on with courier-delivery:view renders the page", async () => {
    renderRoute("/courier/ready");
    expect(await screen.findByRole("heading", { name: "Ready to Ship" })).toBeInTheDocument();
  });

  it("no permission lands on the 403 view", async () => {
    auth.allowed = false;
    renderRoute("/courier/ready");
    expect(await screen.findByText("403 Unauthorized")).toBeInTheDocument();
  });

  it("settings needs courier-merchant:view", async () => {
    renderRoute("/courier/settings");
    expect(await screen.findByText("403 Unauthorized")).toBeInTheDocument();
  });

  it("settings with courier-merchant:view renders the page, and still needs courierV2", async () => {
    auth.module = "courier-merchant";
    const { unmount } = renderRoute("/courier/settings");
    expect(await screen.findByRole("heading", { name: "Courier Settings" })).toBeInTheDocument();
    unmount();
    auth.courierV2 = false;
    renderRoute("/courier/settings");
    expect(await screen.findByText("Steadfast shipping is not configured")).toBeInTheDocument();
  });
});

describe("ReadyToShipTable table semantics", () => {
  it("exposes a named table with column headers and cells on the first row", async () => {
    api.ready.mockResolvedValue(page([row()]));
    setup();
    const table = await screen.findByRole("table", { name: "Ready to ship" });
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent?.trim()))
      .toEqual(["Invoice", "Customer", "Phone", "Address", "COD", "Items", "Action"]);
    const first = within(table).getAllByRole("row")[1];
    expect(within(first).getAllByRole("cell")).toHaveLength(7);
  });
});

describe("ReadyToShipTable courier choice", () => {
  const caps = { cancel: false, sandbox: true, bulk: "queued", bulkMax: 200, returnRequest: "none", chargeQuote: true, balance: false,
    payouts: false, webhookAuth: "sharedSecret", weightUnit: "kg", statusSource: "webhook", locations: true, stores: true, invoiceLookup: false } as const;
  beforeEach(() => {
    localStorage.clear();
    api.couriers.mockResolvedValue([
      { provider: "steadfast", label: "Steadfast", capabilities: { ...caps, bulk: "async", bulkMax: 500, locations: false, stores: false, invoiceLookup: true }, environment: null, isDefault: true, defaults: null },
      { provider: "pathao", label: "Pathao", capabilities: caps, environment: "sandbox", isDefault: false,
        defaults: { storeId: "130820", weightKg: 0.5, itemType: "parcel", deliverySpeed: "normal" } },
    ]);
  });
  afterEach(() => {
    api.couriers.mockReset();
    api.couriers.mockImplementation(() => Promise.reject(new Error("none")));
  });

  it("checks the list against the chosen courier and books with it", async () => {
    api.ready.mockResolvedValue(page([row()]));
    setup();
    const pathao = await screen.findByRole("radio", { name: /Pathao/ });
    await waitFor(() => expect(lastQuery()).toEqual(expect.objectContaining({ provider: "steadfast" })));
    fireEvent.click(pathao);
    await waitFor(() => expect(lastQuery()).toEqual(expect.objectContaining({ provider: "pathao" })));
    fireEvent.click(await screen.findByRole("button", { name: "Book INV-1001" }));
    expect(modalProps).toHaveBeenLastCalledWith(expect.objectContaining({ orderId: "o1", provider: "pathao" }));
  });
});
