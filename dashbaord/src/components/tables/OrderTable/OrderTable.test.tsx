import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import OrderTable from "./OrderTable";

const flags = vi.hoisted(() => ({ courierV2: true, canBook: true, mobile: false, rows: [] as unknown[] }));
const navigate = vi.hoisted(() => vi.fn());

const order = {
  _id: "o1",
  invoiceId: "INV-77",
  createdAt: "2026-11-05T10:00:00.000Z",
  orderStatus: "Confirmed",
  orderType: "complete",
  totalAmount: 100,
  discountAmount: 0,
  finalAmount: 100,
  paymentMethod: "cod",
  paymentStatus: "Pending",
  items: [],
  shippingInfo: { fullName: "Ashfaq", phone: "0171" },
};

vi.mock("../../../hooks/useAxiosSecure", () => ({
  default: { get: () => Promise.resolve({ data: { data: flags.rows } }), put: vi.fn(), delete: vi.fn() },
}));
vi.mock("../../../hooks/useIsMobile", () => ({ default: () => flags.mobile }));
vi.mock("../../../hooks/usePermission", () => ({
  usePermission: (resource: string, action: string) => (resource === "courier-delivery" && action === "add" ? flags.canBook : true),
}));
vi.mock("../../routes/FeatureGate", () => ({ useFeature: (name: string) => name === "courierEnabled" || (name === "courierV2" && flags.courierV2) }));
vi.mock("../../courier/booking/BookOrderModal", () => ({
  default: (props: { orderId: string; invoiceId?: string; onClose: () => void }) => (
    <div data-testid="book-modal">{props.orderId}|{props.invoiceId}</div>
  ),
}));
vi.mock("react-router", async (orig) => ({ ...(await orig<typeof import("react-router")>()), useNavigate: () => navigate }));
vi.mock("../../../socket/socket", () => ({ initSocket: () => ({ on: vi.fn(), off: vi.fn() }) }));

const show = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <OrderTable statusFilter={null} />
      </MemoryRouter>
    </QueryClientProvider>,
  );

describe("OrderTable", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    flags.courierV2 = true;
    flags.canBook = true;
    flags.mobile = false;
    flags.rows = [order];
  });

  const openMenu = async () => {
    await screen.findByText("INV-77");
    fireEvent.click(screen.getByRole("button", { name: "Actions for order INV-77" }));
    return within(screen.getByRole("menu"));
  };
  const itemNames = (menu: ReturnType<typeof within>) => menu.getAllByRole("menuitem").map((el: HTMLElement) => el.textContent);

  it("books with Steadfast from a Confirmed row of a courierV2 store", async () => {
    show();
    const menu = await openMenu();
    fireEvent.click(menu.getByRole("menuitem", { name: "Book with Steadfast" }));
    expect(screen.getByTestId("book-modal").textContent).toBe("o1|INV-77");
  });

  it.each([
    ["a Pending row", () => { flags.rows = [{ ...order, orderStatus: "Pending" }]; }],
    ["a row already booked", () => { flags.rows = [{ ...order, courier: { trackingId: "T1" } }]; }],
    ["a user without add", () => { flags.canBook = false; }],
    ["a store without courierV2", () => { flags.courierV2 = false; }],
    // A shipment without a tracking code yet (adopted by reconcile, Sprint 5 sync fills it)
    ["a row with an active shipment but no tracking code", () => {
      flags.rows = [{ ...order, courier: { name: "steadfast", shipmentId: "s1", status: "in_review", trackingId: null } }];
    }],
  ])("has no Book with Steadfast for %s", async (_name, setup) => {
    setup();
    show();
    const menu = await openMenu();
    expect(menu.queryByRole("menuitem", { name: "Book with Steadfast" })).toBeNull();
  });

  it.each(["failed", "cancelled"])("still offers Book with Steadfast when the order's shipment is %s", async (status) => {
    flags.rows = [{ ...order, courier: { name: "steadfast", shipmentId: "s1", status, trackingId: null } }];
    show();
    const menu = await openMenu();
    expect(menu.getByRole("menuitem", { name: "Book with Steadfast" })).toBeInTheDocument();
  });

  it("leaves the menu exactly as before when courierV2 is off", async () => {
    flags.courierV2 = false;
    flags.rows = [{ ...order, courier: { shipmentId: "s1" } }];
    show();
    const menu = await openMenu();
    expect(itemNames(menu)).toEqual(["View Details", "Edit Info", "Fraud Check", "Print Sticker", "Print Invoice", "Delete"]);
  });

  it("shows View shipment for a row with a shipment", async () => {
    flags.rows = [{ ...order, courier: { shipmentId: "s1", trackingId: "T1" } }];
    show();
    const menu = await openMenu();
    fireEvent.click(menu.getByRole("menuitem", { name: "View shipment" }));
    expect(navigate).toHaveBeenCalledWith("/orderdetails/o1");
  });

  it("reaches Book with Steadfast with the keyboard", async () => {
    const user = userEvent.setup();
    show();
    await screen.findByText("INV-77");
    const trigger = screen.getByRole("button", { name: "Actions for order INV-77" });
    trigger.focus();
    await user.keyboard("{Enter}");
    const menu = within(screen.getByRole("menu"));
    const items = menu.getAllByRole("menuitem");
    const target = menu.getByRole("menuitem", { name: "Book with Steadfast" });
    // focus starts on the first item
    for (let i = 0; i < items.indexOf(target); i++) await user.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(target);
    await user.keyboard("{Enter}");
    expect(screen.getByTestId("book-modal")).toBeTruthy();
  });

  it("keeps every action under the Options button", async () => {
    show();
    await screen.findByText("INV-77");
    expect(screen.queryByRole("menu")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Actions for order INV-77" }));
    const menu = within(screen.getByRole("menu"));
    ["View Details", "Fraud Check", "Print Sticker", "Print Invoice"].forEach((name) =>
      expect(menu.getByRole("menuitem", { name })).toBeTruthy(),
    );
    // The status changes from the list, not from Options
    expect(menu.queryByRole("menuitem", { name: "Change Status" })).toBeNull();
  });

  it("changes the status from the colored pill in the list", async () => {
    show();
    const pill = (await screen.findByText("Confirmed")).closest("button");
    expect(pill?.className).toContain("bg-blue-light-50");

    fireEvent.click(pill!);
    expect(screen.getByText("Change order status")).toBeTruthy();
  });

  describe("courier status", () => {
    const inTransit = { name: "steadfast", shipmentId: "s1", status: "in_transit", trackingId: "T1" };

    it("shows the shipment status pill in a Courier column", async () => {
      flags.rows = [{ ...order, courier: inTransit }];
      show();
      await screen.findByText("INV-77");
      expect(screen.getByRole("columnheader", { name: "Courier" })).toBeInTheDocument();
      expect(screen.getByText("In transit")).toBeInTheDocument();
    });

    // Final I5: an order migrated from the old screen still carries Steadfast's own status word
    it.each([
      ["pending", "In transit"],
      ["in_review", "Booked"],
      ["hold", "On hold"],
      ["partial_delivered", "Partially delivered"],
      ["delivered_approval_pending", "Awaiting confirmation"],
      ["cancelled_return_received", "Cancelled"],
    ])("reads Steadfast's own status %s as %s, not Needs attention", async (raw, label) => {
      flags.rows = [{ ...order, courier: { ...inTransit, status: raw } }];
      show();
      await screen.findByText("INV-77");
      expect(screen.getByText(label)).toBeInTheDocument();
      expect(screen.queryByText("Needs attention")).toBeNull();
    });

    it("still shows Needs attention for a real exception or an unknown word", async () => {
      flags.rows = [{ ...order, courier: { ...inTransit, status: "unknown" } }];
      show();
      await screen.findByText("INV-77");
      expect(screen.getByText("Needs attention")).toBeInTheDocument();
    });

    it("shows the old courier text for an order with no shipment", async () => {
      flags.rows = [{ ...order, courier: { name: "pathao", trackingId: "PT-9", shipmentId: null } }];
      show();
      await screen.findByText("INV-77");
      expect(screen.getByRole("columnheader", { name: "Courier" })).toBeInTheDocument();
      expect(screen.getByText("pathao")).toBeInTheDocument();
      expect(screen.getByText("PT-9")).toBeInTheDocument();
      expect(screen.queryByText("In transit")).toBeNull();
    });

    it("shows a dash when the order has no courier at all", async () => {
      show();
      await screen.findByText("INV-77");
      expect(screen.getByText("No courier")).toHaveClass("sr-only");
      expect(document.querySelector("span[aria-label]")).toBeNull();
    });

    it("adds no Courier column without courierV2", async () => {
      flags.courierV2 = false;
      flags.rows = [{ ...order, courier: inTransit }];
      show();
      await screen.findByText("INV-77");
      expect(screen.queryByRole("columnheader", { name: "Courier" })).toBeNull();
      expect(screen.queryByText("In transit")).toBeNull();
    });

    it("shows the same pill on a mobile card", async () => {
      flags.mobile = true;
      flags.rows = [{ ...order, courier: inTransit }];
      show();
      await screen.findByText("INV-77");
      expect(screen.getByText("In transit")).toBeInTheDocument();
      expect(screen.getByText("Courier")).toBeInTheDocument();
    });
  });
});
