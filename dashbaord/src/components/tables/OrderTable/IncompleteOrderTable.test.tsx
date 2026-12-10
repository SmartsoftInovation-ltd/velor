import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import IncompleteOrderTable from "./IncompleteOrderTable";

const get = vi.fn();
const post = vi.fn();
const del = vi.fn();
vi.mock("../../../hooks/useAxiosSecure", () => ({
  default: {
    get: (...a: unknown[]) => get(...a),
    post: (...a: unknown[]) => post(...a),
    delete: (...a: unknown[]) => del(...a),
  },
}));
vi.mock("../../../context/AuthContext", () => ({ useAuth: () => ({ can: () => true }) }));
vi.mock("../../../hooks/useIsMobile", () => ({ default: () => false }));
vi.mock("react-hot-toast", () => ({ default: { success: vi.fn(), error: vi.fn() } }));

const ROW = {
  _id: "i1",
  items: [{ name: "Panjabi", optionLabel: "M Blue", quantity: 2, unitPrice: 500, totalPrice: 1000 }],
  shippingInfo: { fullName: "Rahim", phone: "01711000000", city: "Dhaka", address: "Road 4" },
  deliveryCharge: null,
  deliveryAmount: 70,
  subtotal: 1000,
  finalAmount: 1070,
  totalQuantity: 2,
  updatedAt: "2026-12-10T10:00:00.000Z",
};

const setup = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <IncompleteOrderTable />
    </QueryClientProvider>,
  );

describe("IncompleteOrderTable", () => {
  beforeEach(() => {
    get.mockReset().mockResolvedValue({ data: { data: { items: [ROW] } } });
    post.mockReset().mockResolvedValue({ data: { data: { order: { invoiceId: "INV-1" } } } });
    del.mockReset().mockResolvedValue({ data: {} });
  });

  it("lists the abandoned checkout with the customer's phone and the total", async () => {
    setup();
    expect(await screen.findByText("Rahim")).toBeTruthy();
    expect(screen.getByRole("link", { name: "01711000000" })).toHaveAttribute("href", "tel:01711000000");
    expect(screen.getByText("৳1,070")).toBeTruthy();
    expect(screen.getByText(/Panjabi \(M Blue\) × 2/)).toBeTruthy();
    expect(get).toHaveBeenCalledWith("/order/incomplete-orders", { params: { limit: 100 } });
  });

  it("converts it into an order after confirming", async () => {
    setup();
    await userEvent.click(await screen.findByRole("button", { name: "Convert to order" }));
    const dialog = await screen.findByText("Convert to order?");
    await userEvent.click(within(dialog.parentElement as HTMLElement).getByRole("button", { name: "Create order" }));
    await waitFor(() => expect(post).toHaveBeenCalledWith("/order/incomplete-orders/i1/convert"));
  });

  it("deletes it after confirming", async () => {
    setup();
    await userEvent.click(await screen.findByRole("button", { name: "Delete incomplete order" }));
    await userEvent.click(await screen.findByRole("button", { name: "Yes, Delete" }));
    await waitFor(() => expect(del).toHaveBeenCalledWith("/order/incomplete-orders/i1"));
  });

  it("filters by phone", async () => {
    setup();
    await screen.findByText("Rahim");
    await userEvent.type(screen.getByPlaceholderText(/search by name, phone/i), "0199");
    expect(screen.queryByText("Rahim")).toBeNull();
  });
});
