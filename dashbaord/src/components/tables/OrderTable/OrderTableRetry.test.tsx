import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import OrderTable from "./OrderTable";
import { courierApi } from "../../courier/api";

const order = {
  _id: "o1", invoiceId: "INV-77", createdAt: "2026-11-05T10:00:00.000Z", orderStatus: "Confirmed", orderType: "complete",
  totalAmount: 100, discountAmount: 0, finalAmount: 100, paymentMethod: "cod", paymentStatus: "Pending", items: [],
  shippingInfo: { fullName: "Ashfaq", phone: "0171" },
};

vi.mock("../../../hooks/useAxiosSecure", () => ({
  default: { get: () => Promise.resolve({ data: { data: [order] } }), put: vi.fn(), delete: vi.fn() },
}));
vi.mock("../../../hooks/useIsMobile", () => ({ default: () => false }));
vi.mock("../../../hooks/usePermission", () => ({ usePermission: () => true }));
vi.mock("../../../socket/socket", () => ({ initSocket: () => ({ on: vi.fn(), off: vi.fn() }) }));
vi.mock("../../routes/FeatureGate", () => ({ useFeature: () => true }));
vi.mock("../../courier/api", async (importActual) => {
  const actual = await importActual<typeof import("../../courier/api")>();
  return { ...actual, courierApi: { preview: vi.fn(), book: vi.fn(), retry: vi.fn() } };
});

const api = vi.mocked(courierApi);
const payload = { invoice: "INV-77", recipient_name: "Ashfaq", recipient_phone: "01711000000", recipient_address: "Dhaka", cod_amount: 100, delivery_type: 0, total_lot: 1 };
const base = { codAmount: 100, codOriginal: null, invoice: "INV-77", fields: {}, warnings: [] };

describe("OrderTable, order with a failed shipment", () => {
  it("opens the booking modal in Retry mode and retries that shipment, never books", async () => {
    api.preview.mockImplementation(async (_o, _ov, shipmentId) =>
      shipmentId
        ? { ...base, eligible: true, reasons: [], payload }
        : { ...base, eligible: false, payload: null, retryShipmentId: "ship-failed-1",
            reasons: [{ code: "RETRY_EXISTING", message: "This order has a failed booking. Retry it instead." }] });
    api.retry.mockResolvedValue({ shipment: { id: "ship-failed-1", orderId: "o1", trackingCode: "T1", consignmentId: "C1" } as never, httpStatus: 200, message: "ok" });
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter><OrderTable statusFilter={null} /></MemoryRouter>
      </QueryClientProvider>,
    );
    await screen.findByText("INV-77");
    await user.click(screen.getByRole("button", { name: "Actions for order INV-77" }));
    await user.click(within(screen.getByRole("menu")).getByRole("menuitem", { name: "Book with Steadfast" }));

    expect(await screen.findByRole("heading", { name: "Retry booking" })).toBeTruthy();
    await screen.findByText(/Ashfaq/);
    await user.click(screen.getByRole("button", { name: /^(Book|Booking…)$/ }));
    expect(api.retry).toHaveBeenCalledWith("ship-failed-1", {});
    expect(api.book).not.toHaveBeenCalled();
  });
});
