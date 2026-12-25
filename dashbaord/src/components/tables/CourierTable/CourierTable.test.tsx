import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import CourierTable from "./CourierTable";
import { scopedStorageKey } from "../../../lib/session";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn() }));
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
// A fake socket that remembers its listeners, so a test can emit and can check
// that cleanup removes exactly the handlers this table added.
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

vi.mock("../../../hooks/useAxiosSecure", () => ({ default: api, getAccessToken: () => null }));
vi.mock("react-hot-toast", () => ({ default: toasts }));
vi.mock("../../../socket/socket", () => ({ initSocket: () => sock }));
vi.mock("../OrderTable/ShippingInfo", () => ({ default: () => <p>shipping info</p> }));
vi.mock("../../form/date-picker", () => ({ default: () => null }));
vi.mock("../../../hooks/useIsMobile", () => ({ default: () => false }));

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

const renderTable = () =>
  render(
    <MemoryRouter>
      <CourierTable steadfastHidden />
    </MemoryRouter>,
  );

beforeEach(() => {
  api.get.mockReset().mockResolvedValue({ data: { data: [order] } });
  api.post.mockReset().mockResolvedValue({ data: { message: "Sent" } });
  api.delete.mockReset();
  toasts.success.mockReset();
  toasts.error.mockReset();
  sock.listeners.clear();
  localStorage.clear();
});

describe("CourierTable (Pathao booking)", () => {
  it("books with no stored merchant id: the server reads the store's Pathao settings", async () => {
    renderTable();
    await userEvent.click(await screen.findByRole("button", { name: /send INV-1001 to courier/i }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith("/courier/pathao-create-order", { orderId: "o1" }));
    expect(toasts.error).not.toHaveBeenCalled();
    expect(toasts.success).toHaveBeenCalledWith("Sent");
  });

  it("still sends a stored merchant id for old servers", async () => {
    localStorage.setItem(scopedStorageKey("merchantId_pathao"), "M-77");
    renderTable();
    await userEvent.click(await screen.findByRole("button", { name: /send INV-1001 to courier/i }));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith("/courier/pathao-create-order", { merchantId: "M-77", orderId: "o1" }),
    );
  });

  it("says Pathao is not set up when the server answers COURIER_NOT_CONFIGURED", async () => {
    api.post.mockRejectedValue({
      response: { status: 422, data: { message: "pathao courier is not configured for this store", code: "COURIER_NOT_CONFIGURED" } },
    });
    renderTable();
    await userEvent.click(await screen.findByRole("button", { name: /send INV-1001 to courier/i }));
    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith("Pathao is not set up — open Courier Settings"));
  });

  it("refetches instead of prepending when orderPlaced carries no order, and survives", async () => {
    renderTable();
    await screen.findByText("INV-1001");
    expect(api.get).toHaveBeenCalledTimes(1);
    act(() => sock.emit("orderPlaced", { invoiceId: "INV-2002", finalAmount: 900 }));
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
    expect(screen.getByText("INV-1001")).toBeInTheDocument();
  });

  it("removes only its own socket handlers on unmount", async () => {
    const other = vi.fn();
    sock.on("orderPlaced", other);
    const { unmount } = renderTable();
    await screen.findByText("INV-1001");
    expect(sock.listeners.get("orderPlaced")?.size).toBe(2);
    expect(sock.listeners.get("connect")?.size ?? 0).toBeLessThanOrEqual(1);
    unmount();
    expect(sock.listeners.get("orderPlaced")?.has(other)).toBe(true);
    expect(sock.listeners.get("orderPlaced")?.size).toBe(1);
    expect(sock.listeners.get("connect")?.size ?? 0).toBe(0);
  });
});
