import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { AppWrapper } from "../../components/common/PageMeta";
import CreateCourierDelivery from "./CreateCourierDelivery";

// The real page and the real PathaoBookingTable: only the HTTP client and the socket are faked
// (Task 23 M2; proves the final review's C1, I5 and I6 fixes on the page staff actually open).
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn() }));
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

vi.mock("../../hooks/useAxiosSecure", () => ({ default: api, getAccessToken: () => null }));
vi.mock("../../socket/socket", () => ({ initSocket: () => sock }));

const order = {
  _id: "o1",
  invoiceId: "INV-7001",
  createdAt: "2026-05-01T10:00:00Z",
  orderStatus: "CourierPending",
  totalAmount: 1000,
  finalAmount: 1060,
  discountAmount: 0,
  deliveryCharge: { deliveryCharge: 60 },
  items: [
    { _id: "i1", orderType: "singlevariant", product: { name: "Linen Shirt", sku: "SKU-SHIRT-01", image: ["a.jpg"] }, color: "Blue", size: "M", quantity: 2, retailPrice: 500, totalPrice: 1000 },
  ],
  shippingInfo: { fullName: "Rahim Uddin", phone: "01712345678", address: "Dhaka" },
};

const renderPage = () =>
  render(
    <AppWrapper>
      <MemoryRouter>
        <CreateCourierDelivery />
      </MemoryRouter>
    </AppWrapper>,
  );

beforeEach(() => {
  api.get.mockReset().mockResolvedValue({ data: { data: [order] } });
  api.post.mockReset().mockResolvedValue({ data: { message: "Pathao order created" } });
  api.delete.mockReset();
  sock.listeners.clear();
  localStorage.clear();
});

describe("Pathao delivery page (real CreateCourierDelivery)", () => {
  it("shows the Pathao delivery heading and a row with its SKU", async () => {
    renderPage();
    expect(screen.getByRole("heading", { name: "Pathao delivery" })).toBeInTheDocument();
    expect(await screen.findByText("INV-7001")).toBeInTheDocument();
    expect(screen.getByText(/SKU: SKU-SHIRT-01/)).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith("/order/getallcourierpendingorder");
  });

  it("books with no merchant id in localStorage", async () => {
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: /send INV-7001 to Pathao/i }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith("/courier/pathao-create-order", { orderId: "o1" }));
  });

  it("survives an orderPlaced event with no order in it and refetches", async () => {
    renderPage();
    await screen.findByText("INV-7001");
    act(() => sock.emit("orderPlaced", { invoiceId: "INV-7002", finalAmount: 500 }));
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("heading", { name: "Pathao delivery" })).toBeInTheDocument();
    expect(screen.getByText("INV-7001")).toBeInTheDocument();
  });
});
