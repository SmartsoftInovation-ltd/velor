import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import PathaoBookingTable from "./PathaoBookingTable";
import { scopedStorageKey } from "../../../lib/session";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn() }));
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock("../../../hooks/useAxiosSecure", () => ({ default: api, getAccessToken: () => null }));
vi.mock("react-hot-toast", () => ({ default: toasts }));
// A fake socket that keeps its listeners, so a test can emit and check what cleanup removes
const sock = vi.hoisted(() => {
  const listeners = new Map<string, Set<(data?: unknown) => void>>();
  return {
    listeners,
    on: (event: string, fn: (data?: unknown) => void) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(fn);
    },
    off: (event: string, fn?: (data?: unknown) => void) => {
      if (!fn) listeners.delete(event);
      else listeners.get(event)?.delete(fn);
    },
    emit: (event: string, data?: unknown) => listeners.get(event)?.forEach((fn) => fn(data)),
  };
});
vi.mock("../../../socket/socket", () => ({ initSocket: () => sock }));
vi.mock("../../../hooks/useIsMobile", () => ({ default: () => false }));
vi.mock("../OrderTable/ShippingInfo", () => ({ default: () => <p>shipping info</p> }));

const order = {
  _id: "o1",
  invoiceId: "INV-1001",
  createdAt: "2026-05-01T10:00:00Z",
  orderStatus: "CourierPending",
  totalAmount: "1200",
  finalAmount: 1250,
  discountAmount: 0,
  deliveryCharge: { deliveryCharge: 50 },
  items: [
    { _id: "i1", orderType: "singlevariant", product: { name: "Linen Shirt", sku: "SKU-SHIRT-01", image: ["a.jpg", "b.jpg"] }, color: "Blue", size: "M", quantity: 2, retailPrice: 500, totalPrice: 1000 },
    { _id: "i2", orderType: "multivariant", product: { name: "Cap", sku: "SKU-CAP-PRODUCT" }, variant: { variantName: "Red", sku: "SKU-CAP-RED", image: "c.jpg" }, quantity: 1, retailPrice: 199.6, totalPrice: 199.6 },
  ],
  shippingInfo: {},
};

beforeEach(() => {
  api.get.mockReset().mockResolvedValue({ data: { data: [order] } });
  api.post.mockReset().mockResolvedValue({ data: { message: "Sent" } });
  api.delete.mockReset();
  toasts.success.mockReset();
  toasts.error.mockReset();
  localStorage.clear();
  sock.listeners.clear();
});

describe("PathaoBookingTable", () => {
  it("has no courier select: Pathao is the only courier here", async () => {
    render(<MemoryRouter><PathaoBookingTable /></MemoryRouter>);
    await screen.findAllByText("INV-1001");
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByText(/steadfast|redx|paperfly|ecourier/i)).toBeNull();
  });

  it("books with no stored merchant id: the server reads the store's Pathao settings", async () => {
    render(<MemoryRouter><PathaoBookingTable /></MemoryRouter>);
    expect(screen.queryByLabelText("Merchant ID")).toBeNull();
    await userEvent.click((await screen.findAllByRole("button", { name: /send INV-1001 to Pathao/i }))[0]);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith("/courier/pathao-create-order", { orderId: "o1" }));
    expect(toasts.error).not.toHaveBeenCalled();
    expect(toasts.success).toHaveBeenCalledWith("Sent");
  });

  it("still sends a merchant id stored by an old dashboard", async () => {
    localStorage.setItem(scopedStorageKey("merchantId_pathao"), "M-77");
    render(<MemoryRouter><PathaoBookingTable /></MemoryRouter>);
    await userEvent.click((await screen.findAllByRole("button", { name: /send INV-1001 to Pathao/i }))[0]);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith("/courier/pathao-create-order", { merchantId: "M-77", orderId: "o1" }));
  });

  it("says Pathao is not set up, with a link to Courier Settings, on COURIER_NOT_CONFIGURED", async () => {
    api.post.mockRejectedValue({
      response: { status: 422, data: { message: "pathao courier is not configured for this store", code: "COURIER_NOT_CONFIGURED" } },
    });
    render(<MemoryRouter><PathaoBookingTable /></MemoryRouter>);
    await userEvent.click((await screen.findAllByRole("button", { name: /send INV-1001 to Pathao/i }))[0]);
    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith("Pathao is not set up — open Courier Settings"));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Pathao is not set up");
    expect(within(alert).getByRole("link", { name: "Courier Settings" })).toHaveAttribute("href", "/courier/settings");
  });

  it("shows the server's message for another failure, e.g. SHIPMENT_EXISTS", async () => {
    api.post.mockRejectedValue({ response: { status: 409, data: { message: "This order already has a shipment.", code: "SHIPMENT_EXISTS" } } });
    render(<MemoryRouter><PathaoBookingTable /></MemoryRouter>);
    await userEvent.click((await screen.findAllByRole("button", { name: /send INV-1001 to Pathao/i }))[0]);
    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith("This order already has a shipment."));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows each item's SKU (product SKU for a single-variant item, variant SKU otherwise) and its line total", async () => {
    render(<MemoryRouter><PathaoBookingTable /></MemoryRouter>);
    expect(await screen.findByText(/SKU: SKU-SHIRT-01/)).toBeInTheDocument();
    expect(screen.getByText(/SKU: SKU-CAP-RED/)).toBeInTheDocument();
    expect(screen.queryByText(/SKU-CAP-PRODUCT/)).toBeNull();
    expect(screen.getByText(/2 × ৳500 = ৳1,000/)).toBeInTheDocument();
    expect(screen.getByText(/1 × ৳200 = ৳200/)).toBeInTheDocument();
  });

  it("disables every Send button while one order is being sent", async () => {
    let finish: (v: unknown) => void = () => {};
    api.get.mockResolvedValue({ data: { data: [order, { ...order, _id: "o2", invoiceId: "INV-1002" }] } });
    api.post.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    render(<MemoryRouter><PathaoBookingTable /></MemoryRouter>);
    await userEvent.click(await screen.findByRole("button", { name: /send INV-1001 to Pathao/i }));
    expect(screen.getByRole("button", { name: /send INV-1002 to Pathao/i })).toBeDisabled();
    await act(async () => finish({ data: { message: "Sent" } }));
    await waitFor(() => expect(screen.getByRole("button", { name: /send INV-1002 to Pathao/i })).not.toBeDisabled());
  });

  it("an orderPlaced event without an order refetches instead of crashing", async () => {
    render(<MemoryRouter><PathaoBookingTable /></MemoryRouter>);
    await screen.findAllByText("INV-1001");
    expect(api.get).toHaveBeenCalledTimes(1);
    act(() => sock.emit("orderPlaced", { invoiceId: "INV-2002", finalAmount: 900 }));
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
    expect(screen.getAllByText("INV-1001").length).toBeGreaterThan(0);
  });

  it("removes only its own socket handlers on unmount, and adds no connect toast listener that stays", async () => {
    const other = vi.fn();
    sock.on("orderPlaced", other);
    const { unmount } = render(<MemoryRouter><PathaoBookingTable /></MemoryRouter>);
    await screen.findAllByText("INV-1001");
    expect(sock.listeners.get("orderPlaced")?.size).toBe(2);
    unmount();
    expect(sock.listeners.get("orderPlaced")?.has(other)).toBe(true);
    expect(sock.listeners.get("orderPlaced")?.size).toBe(1);
    expect(sock.listeners.get("connect")?.size ?? 0).toBe(0);
  });

  it("names the delete dialog and deletes only on the destructive button", async () => {
    api.delete.mockResolvedValue({});
    render(<MemoryRouter><PathaoBookingTable /></MemoryRouter>);
    await userEvent.click((await screen.findAllByRole("button", { name: /delete order INV-1001/i }))[0]);
    const dialog = await screen.findByRole("dialog", { name: "Delete this order?" });
    expect(dialog).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith("/order/delete-Order/o1"));
  });
});
