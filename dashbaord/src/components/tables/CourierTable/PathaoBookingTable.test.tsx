import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import PathaoBookingTable from "./PathaoBookingTable";
import { scopedStorageKey } from "../../../lib/session";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn() }));
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock("../../../hooks/useAxiosSecure", () => ({ default: api, getAccessToken: () => null }));
vi.mock("react-hot-toast", () => ({ default: toasts }));
vi.mock("../../../socket/socket", () => ({ initSocket: () => ({ on: vi.fn(), off: vi.fn() }) }));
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
  items: [],
  shippingInfo: {},
};

beforeEach(() => {
  api.get.mockReset().mockResolvedValue({ data: { data: [order] } });
  api.post.mockReset().mockResolvedValue({ data: { message: "Sent" } });
  api.delete.mockReset();
  toasts.success.mockReset();
  toasts.error.mockReset();
  localStorage.clear();
});

describe("PathaoBookingTable", () => {
  it("has no courier select: Pathao is the only courier here", async () => {
    render(<MemoryRouter><PathaoBookingTable /></MemoryRouter>);
    await screen.findAllByText("INV-1001");
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByText(/steadfast|redx|paperfly|ecourier/i)).toBeNull();
  });

  it("books through /courier/pathao-create-order with the stored merchant id", async () => {
    localStorage.setItem(scopedStorageKey("merchantId_pathao"), "M-77");
    render(<MemoryRouter><PathaoBookingTable /></MemoryRouter>);
    expect(await screen.findByLabelText("Merchant ID")).toHaveValue("M-77");
    await userEvent.click((await screen.findAllByRole("button", { name: /send INV-1001 to Pathao/i }))[0]);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith("/courier/pathao-create-order", { merchantId: "M-77", orderId: "o1" }));
    expect(toasts.success).toHaveBeenCalledWith("Sent");
  });

  it("does not book without a merchant id", async () => {
    render(<MemoryRouter><PathaoBookingTable /></MemoryRouter>);
    await userEvent.click((await screen.findAllByRole("button", { name: /send INV-1001 to Pathao/i }))[0]);
    expect(api.post).not.toHaveBeenCalled();
    expect(toasts.error).toHaveBeenCalledWith("Merchant ID is missing!");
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
