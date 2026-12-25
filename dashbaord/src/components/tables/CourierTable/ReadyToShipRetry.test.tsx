import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import ReadyToShipTable from "./ReadyToShipTable";
import { courierApi } from "../../courier/api";
import type { BookingPreview, ReadyOrder } from "../../courier/types";

// The real Book modal behind a Ready row: Retry must open on the Retry form (I3)
vi.mock("../../courier/api", async (importActual) => {
  const actual = await importActual<typeof import("../../courier/api")>();
  return {
    ...actual,
    courierApi: { ready: vi.fn(), preview: vi.fn(), book: vi.fn(), retry: vi.fn(), settings: vi.fn(() => new Promise(() => {})) },
  };
});
const perm = vi.hoisted(() => ({ add: true }));
vi.mock("../../../hooks/usePermission", () => ({ usePermission: () => perm.add }));
vi.mock("../../../hooks/useIsMobile", () => ({ default: () => false }));
vi.mock("../OrderTable/OrderStickerModal", () => ({ default: () => null }));
vi.mock("../OrderTable/OrderDateFilter", () => ({ default: () => null }));
vi.mock("react-hot-toast", () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

const api = vi.mocked(courierApi);

const failedRow: ReadyOrder = {
  orderId: "o2",
  invoiceId: "INV-2",
  orderStatus: "Confirmed",
  paymentStatus: "pending",
  recipient: { name: "Rahima Akter", phone: "01711000000", address: "House 12, Road 5, Dhanmondi, Dhaka" },
  codAmount: 1060,
  itemsCount: 3,
  createdAt: "2026-12-20T05:00:00.000Z",
  eligible: false,
  reasons: [{ code: "RETRY_EXISTING", message: "The last booking failed. Retry it." }],
  fields: {},
  retryShipmentId: "ship-9",
};

const retryPreview: BookingPreview = {
  eligible: true,
  reasons: [],
  invoice: "INV-2",
  codAmount: 1060,
  codOriginal: null,
  payload: {
    invoice: "INV-2", recipient_name: "Rahima Akter", recipient_phone: "01711000000",
    recipient_address: "House 12, Road 5, Dhanmondi, Dhaka", cod_amount: 1060, delivery_type: 0, total_lot: 3,
  },
  fields: {},
  warnings: [],
};

beforeEach(() => {
  perm.add = true;
  api.ready.mockReset();
  api.preview.mockReset();
});

describe("Ready to Ship: Retry opens the real modal in retry mode", () => {
  it("clicking Retry shows the Retry form at once, previewing the failed shipment", async () => {
    api.ready.mockResolvedValue({ items: [failedRow], nextCursor: null });
    api.preview.mockResolvedValue(retryPreview);
    const user = userEvent.setup();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/courier/ready"]}>
          <ReadyToShipTable />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const table = await screen.findByRole("table");
    await within(table).findByText("INV-2");
    await user.click(within(table).getByRole("button", { name: /^Retry/ }));

    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByRole("heading", { name: "Retry booking" })).toBeInTheDocument();
    expect(api.preview).toHaveBeenCalledTimes(1);
    expect(api.preview).toHaveBeenCalledWith("o2", undefined, "ship-9");
    expect(within(dialog).queryByText("This order can't be booked yet")).not.toBeInTheDocument();
  });

  it("the reason chip of a retry row lists every field message, one per line, after the main message", async () => {
    // Without the add permission the row shows the chip instead of the Retry button
    api.ready.mockResolvedValue({
      items: [{ ...failedRow, fields: { "recipient.phone": "Phone must be 11 digits", "recipient.address": ["Address is too short", "Add a landmark"] } }],
      nextCursor: null,
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    perm.add = false;
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/courier/ready"]}>
          <ReadyToShipTable />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const table = await screen.findByRole("table");
    const chip = (await within(table).findByText("The last booking failed")).closest("[title]") as HTMLElement;
    expect(chip.getAttribute("title")).toBe(
      "The last booking failed\nPhone must be 11 digits\nAddress is too short\nAdd a landmark",
    );
  });
});
