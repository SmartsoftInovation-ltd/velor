import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import toast from "react-hot-toast";
import ResolveBookingDialog from "./ResolveBookingDialog";
import { courierApi } from "../api";
import { ck } from "../queryKeys";
import type { Shipment } from "../types";

vi.mock("../api", async (importActual) => {
  const actual = await importActual<typeof import("../api")>();
  return { ...actual, courierApi: { resolve: vi.fn() } };
});
vi.mock("react-hot-toast", () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock("../../../hooks/useIsMobile", () => ({ default: () => false }));

const api = vi.mocked(courierApi);
const SENT = new Date(2026, 11, 29, 10, 42, 0).toISOString();

const shipment = (over: Partial<Shipment> = {}): Shipment => ({
  id: "ship-p1", orderId: "order-1", invoice: "INV-1001", provider: "pathao", status: "unknown_booking", bucket: null,
  providerStatus: null, consignmentId: null, trackingCode: null, trackingUrl: null,
  recipient: { name: "Rahima Akter", phone: "01711000000", address: "Mirpur 10" }, codAmount: 1250, codCollected: null,
  deliveryCharge: null, deliveryType: "home",
  flags: { cancelRequested: false, providerCancelRequest: null, returnStatus: null, returnProgress: null, stale: false },
  serviceAlert: null, error: null,
  actions: { canRefresh: false, canRetry: false, canCancelRequest: false, canRecall: false, canReceive: false, canCheck: false, canResolve: true },
  lastSyncedAt: null, createdAt: SENT, createdBy: null, returnReceivedAt: null,
  ...over,
});

const apiError = (status: number, code: string, data: Record<string, unknown> | null = null, message = "error") =>
  Object.assign(new Error(message), { response: { status, data: { statusCode: status, message, code, data } } });

const setup = (over: Partial<Shipment> = {}) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const onClose = vi.fn();
  const onResolved = vi.fn();
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={client}>
      <ResolveBookingDialog shipment={shipment(over)} onClose={onClose} onResolved={onResolved} />
    </QueryClientProvider>,
  );
  return { user, invalidate, onClose, onResolved };
};

const confirm = () => screen.getByRole("button", { name: "Confirm" });
const idField = () => screen.getByRole("textbox", { name: /consignment id/i });

describe("ResolveBookingDialog", () => {
  beforeEach(() => vi.clearAllMocks());

  it("explains what happened and offers the merchant order id to copy", async () => {
    const { user } = setup();
    expect(screen.getByRole("dialog", { name: "Pathao did not confirm INV-1001" })).toBeInTheDocument();
    expect(screen.getByText("We sent this order to Pathao at 10:42 but got no answer.")).toBeInTheDocument();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await user.click(screen.getByRole("button", { name: "Copy INV-1001" }));
    expect(writeText).toHaveBeenCalledWith("INV-1001");
    expect(screen.getByRole("radio", { name: "I found it — consignment id" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "It is not in Pathao — book it again" })).toBeInTheDocument();
  });

  it("found: sends the consignment id, then closes and refreshes the lists", async () => {
    const { user, invalidate, onClose, onResolved } = setup();
    api.resolve.mockResolvedValue({ shipment: shipment({ status: "booked", consignmentId: "DL121224VS8TTJ" }), httpStatus: 200, message: "ok" });
    await user.click(screen.getByRole("radio", { name: "I found it — consignment id" }));
    await user.type(idField(), "DL121224VS8TTJ");
    await user.click(confirm());
    expect(api.resolve).toHaveBeenCalledWith("ship-p1", { found: true, consignmentId: "DL121224VS8TTJ" });
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onResolved).toHaveBeenCalledWith(expect.objectContaining({ status: "booked" }));
    for (const queryKey of [ck.shipment("ship-p1"), ck.attentionAll(), ck.countsAll(), ck.byOrder("order-1")]) {
      expect(invalidate).toHaveBeenCalledWith({ queryKey });
    }
  });

  it("found with no id: a field error and no request", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("radio", { name: "I found it — consignment id" }));
    await user.click(confirm());
    expect(idField()).toHaveAccessibleDescription(/Enter the consignment id from the Pathao portal/);
    expect(api.resolve).not.toHaveBeenCalled();
  });

  it("found with a malformed id: a field error and no request", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("radio", { name: "I found it — consignment id" }));
    await user.type(idField(), "DL 12");
    await user.click(confirm());
    expect(idField()).toHaveAccessibleDescription(/4–40 letters, digits, dashes or underscores/);
    expect(api.resolve).not.toHaveBeenCalled();
  });

  it("a mismatch shows the server's message under the id", async () => {
    const { user, onClose } = setup();
    api.resolve.mockRejectedValue(apiError(422, "RESOLVE_MISMATCH", null, "That consignment belongs to invoice INV-9."));
    await user.click(screen.getByRole("radio", { name: "I found it — consignment id" }));
    await user.type(idField(), "DL121224VS8TTJ");
    await user.click(confirm());
    await vi.waitFor(() => expect(idField()).toHaveAccessibleDescription(/That consignment belongs to invoice INV-9./));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("a consignment another shipment holds is said under the id", async () => {
    const { user } = setup();
    api.resolve.mockRejectedValue(apiError(409, "CONSIGNMENT_TAKEN"));
    await user.click(screen.getByRole("radio", { name: "I found it — consignment id" }));
    await user.type(idField(), "DL121224VS8TTJ");
    await user.click(confirm());
    await vi.waitFor(() => expect(idField()).toHaveAccessibleDescription(/Another shipment already has this consignment id./));
  });

  it("not found: sends found false", async () => {
    const { user, onClose } = setup();
    api.resolve.mockResolvedValue({ shipment: shipment({ status: "booked", consignmentId: "DL1" }), httpStatus: 201, message: "ok" });
    await user.click(screen.getByRole("radio", { name: "It is not in Pathao — book it again" }));
    await user.click(confirm());
    expect(api.resolve).toHaveBeenCalledWith("ship-p1", { found: false });
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("too early: says when booking again is possible", async () => {
    const { user, onClose } = setup();
    const retryAt = new Date(2026, 11, 29, 11, 12, 0).toISOString();
    api.resolve.mockRejectedValue(apiError(409, "RESOLVE_TOO_EARLY", { retryAt }));
    await user.click(screen.getByRole("radio", { name: "It is not in Pathao — book it again" }));
    await user.click(confirm());
    expect(await screen.findByRole("alert")).toHaveTextContent("You can book again at 11:12. Pathao may still confirm it.");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("a 202 says Checking with Pathao and closes", async () => {
    const { user, onClose } = setup();
    api.resolve.mockResolvedValue({ shipment: shipment(), httpStatus: 202, message: "slow" });
    await user.click(screen.getByRole("radio", { name: "It is not in Pathao — book it again" }));
    await user.click(confirm());
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(toast).toHaveBeenCalledWith("Checking with Pathao");
  });

  // Review H2: Pathao booked it but saving failed; booking again would make a second parcel
  it("CONSIGNMENT_KNOWN: book again is refused and Found it opens with that consignment id", async () => {
    const { user, onClose } = setup();
    api.resolve.mockRejectedValue(apiError(409, "CONSIGNMENT_KNOWN", { consignmentId: "DL0000000001" }));
    await user.click(screen.getByRole("radio", { name: "It is not in Pathao — book it again" }));
    await user.click(confirm());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Pathao already booked this parcel as consignment DL0000000001. Confirm it with I found it.",
    );
    expect(screen.getByRole("radio", { name: "I found it — consignment id" })).toBeChecked();
    expect(idField()).toHaveValue("DL0000000001");
    expect(onClose).not.toHaveBeenCalled();
    api.resolve.mockResolvedValue({ shipment: shipment({ status: "booked", consignmentId: "DL0000000001" }), httpStatus: 200, message: "ok" });
    await user.click(confirm());
    expect(api.resolve).toHaveBeenLastCalledWith("ship-p1", { found: true, consignmentId: "DL0000000001" });
  });

  it("a kept consignment id opens on Found it, filled in", () => {
    setup({ pendingConsignmentId: "DL0000000001" });
    expect(screen.getByRole("radio", { name: "I found it — consignment id" })).toBeChecked();
    expect(idField()).toHaveValue("DL0000000001");
    expect(screen.getByText("Pathao booked this parcel as consignment DL0000000001, but saving it failed.")).toBeInTheDocument();
  });
});
