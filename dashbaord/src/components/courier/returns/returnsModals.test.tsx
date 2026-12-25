import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import CancelRequestModal from "./CancelRequestModal";
import RecallModal from "./RecallModal";
import ReceiveReturnModal from "./ReceiveReturnModal";
import { courierApi } from "../api";
import type { Shipment } from "../types";

vi.mock("../api", async (importActual) => {
  const actual = await importActual<typeof import("../api")>();
  return { ...actual, courierApi: { cancelRequest: vi.fn(), recall: vi.fn(), receive: vi.fn() } };
});
const http = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("../../../hooks/useAxiosSecure", () => ({ default: http }));

const api = vi.mocked(courierApi);

const shipment = (over: Partial<Shipment> = {}): Shipment => ({
  id: "s1", orderId: "o1", invoice: "SL-1001", provider: "steadfast", status: "cancelled", bucket: "returning",
  providerStatus: "cancelled", consignmentId: "1", trackingCode: "T1", trackingUrl: null,
  recipient: { name: "Rahima", phone: "017", address: "Dhaka" }, codAmount: 0, codCollected: null, deliveryCharge: null,
  deliveryType: "home",
  flags: { cancelRequested: false, providerCancelRequest: null, returnStatus: null, returnProgress: null, stale: false },
  serviceAlert: null, error: null,
  actions: { canRefresh: false, canRetry: false, canCancelRequest: true, canRecall: true, canReceive: true },
  lastSyncedAt: null, createdAt: "2026-12-24T07:00:00.000Z", createdBy: null, returnReceivedAt: null, ...over,
});

const axiosError = (status: number, code: string | null, data: Record<string, unknown> | null = null, message = "Failed") =>
  Object.assign(new Error(message), { response: { status, data: { statusCode: status, message, code, data } } });

const ORDER = {
  items: [
    { product: { _id: "p1", name: "T-Shirt" }, variant: { _id: "v1", variantName: "T-Shirt L" }, quantity: 2, color: "Blue", size: "L" },
    { product: { _id: "p2", name: "Cap" }, quantity: 1 },
  ],
};

const setup = (ui: (p: { onClose: () => void; onDone: (t: string) => void }) => React.ReactElement) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onClose = vi.fn();
  const onDone = vi.fn();
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <button type="button">opener</button>
        {ui({ onClose, onDone })}
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { user, onClose, onDone, qc };
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  http.get.mockResolvedValue({ data: { data: ORDER } });
});
afterEach(() => vi.useRealTimers());

describe("CancelRequestModal", () => {
  const open = () => setup((p) => <CancelRequestModal shipment={shipment()} {...p} />);

  it("links the portal safely and the phone as tel:", () => {
    open();
    const portal = screen.getByRole("link", { name: /Open Steadfast portal/ });
    expect(portal).toHaveAttribute("rel", "noopener noreferrer");
    expect(portal).toHaveAttribute("target", "_blank");
    expect(screen.getByRole("link", { name: /09678045045/ })).toHaveAttribute("href", "tel:09678045045");
    expect(screen.getByText(/We.ll mark it cancelled when Steadfast confirms/)).toBeInTheDocument();
  });

  it("sends the reason once on a double click, then announces and shows the backend's instructions", async () => {
    let resolve!: (v: unknown) => void;
    api.cancelRequest.mockReturnValue(new Promise((r) => { resolve = r; }) as never);
    const { user, onDone } = open();
    await user.type(screen.getByLabelText("Reason"), "Customer called");
    expect(screen.getByText("15/250")).toBeInTheDocument();
    const confirm = screen.getByRole("button", { name: /I.ve asked to cancel/ });
    await user.dblClick(confirm);
    expect(api.cancelRequest).toHaveBeenCalledTimes(1);
    expect(api.cancelRequest).toHaveBeenCalledWith("s1", "Customer called");
    await act(async () => resolve({ shipment: shipment(), instructions: { portalUrl: "https://portal.example/x", phone: "0123" } }));
    expect(onDone).toHaveBeenCalledWith("Cancel request recorded");
    expect(await screen.findByText("Cancel request recorded")).toBeInTheDocument();
    expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(document.body);
    expect(screen.getByRole("link", { name: /Open Steadfast portal/ })).toHaveAttribute("href", "https://portal.example/x");
  });

  it("shows a 422 in an alert and stays open", async () => {
    api.cancelRequest.mockRejectedValue(axiosError(422, "SHIPMENT_NOT_ELIGIBLE", { reasons: [{ code: "NOT_CANCELLABLE", message: "Only a booked parcel can be cancelled." }] }));
    const { user, onClose } = open();
    await user.click(screen.getByRole("button", { name: /I.ve asked to cancel/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Only a booked parcel can be cancelled.");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("a server failure reads as Steadfast not answering, never the raw body", async () => {
    api.cancelRequest.mockRejectedValue(axiosError(500, null, null, "MongoServerError: boom at line 4"));
    const { user } = open();
    await user.click(screen.getByRole("button", { name: /I.ve asked to cancel/ }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Steadfast didn't answer");
    expect(alert).not.toHaveTextContent("Mongo");
  });
});

describe("RecallModal", () => {
  const open = () => setup((p) => <RecallModal shipment={shipment({ status: "in_transit" })} {...p} />);

  it("counts the reason and sends once on a double click", async () => {
    api.recall.mockResolvedValue({ shipment: shipment(), outcome: "requested" });
    const { user, onDone, onClose } = open();
    expect(screen.getByText(/Ask Steadfast to bring this parcel back before it.s delivered/)).toBeInTheDocument();
    await user.type(screen.getByLabelText("Reason"), "Customer changed their mind");
    expect(screen.getByText("27/500")).toBeInTheDocument();
    await user.dblClick(screen.getByRole("button", { name: "Recall parcel" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.recall).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledWith("Recall requested");
  });

  it("shows Steadfast's reason inline on RECALL_NOT_ALLOWED and keeps the modal open", async () => {
    api.recall.mockRejectedValue(axiosError(422, "RECALL_NOT_ALLOWED", { reason: "It is already coming back" }));
    const { user, onClose } = open();
    await user.click(screen.getByRole("button", { name: "Recall parcel" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Steadfast can't recall this parcel: It is already coming back");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("does not claim confirmation when the outcome is unconfirmed", async () => {
    api.recall.mockResolvedValue({ shipment: shipment(), outcome: "unconfirmed" });
    const { user, onDone } = open();
    await user.click(screen.getByRole("button", { name: "Recall parcel" }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith("Recall requested. Waiting for Steadfast to confirm; we'll check tonight."));
  });
});

describe("ReceiveReturnModal", () => {
  const open = (over: Partial<Shipment> = {}) => setup((p) => <ReceiveReturnModal shipment={shipment(over)} {...p} />);

  it("labels each line and defaults to what was sent for a cancelled parcel", async () => {
    open();
    expect(await screen.findByLabelText(/T-Shirt L \(Blue \/ L\).*sent 2/)).toHaveValue(2);
    expect(screen.getByLabelText(/Cap.*sent 1/)).toHaveValue(1);
  });

  it("defaults to 0 for a partly delivered parcel", async () => {
    open({ status: "partially_delivered" });
    expect(await screen.findByLabelText(/Cap.*sent 1/)).toHaveValue(0);
  });

  it("blocks a quantity over what was sent and marks the field", async () => {
    const { user } = open();
    const input = await screen.findByLabelText(/T-Shirt L/);
    await user.clear(input);
    await user.type(input, "5");
    expect(screen.getByText(/At most 2/)).toBeInTheDocument();
    expect(input).toHaveAttribute("aria-invalid", "true");
    await user.click(screen.getByRole("button", { name: "Add to stock" }));
    expect(api.receive).not.toHaveBeenCalled();
  });

  it("sends the lines and the note once, and announces the total", async () => {
    api.receive.mockResolvedValue({ shipment: shipment(), received: [
      { productId: "p1", variantId: "v1", quantity: 2 }, { productId: "p2", variantId: null, quantity: 0 }] });
    const { user, onDone, onClose } = open();
    const cap = await screen.findByLabelText(/Cap/);
    await user.clear(cap);
    await user.type(cap, "0");
    await user.type(screen.getByLabelText("Note"), "Box damaged");
    await user.dblClick(screen.getByRole("button", { name: "Add to stock" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.receive).toHaveBeenCalledTimes(1);
    expect(api.receive).toHaveBeenCalledWith("s1", [
      { productId: "p1", variantId: "v1", quantity: 2 }, { productId: "p2", variantId: null, quantity: 0 }], "Box damaged");
    expect(onDone).toHaveBeenCalledWith("2 items added to stock");
  });

  it("says Already received on a 409 and closes after the announcement", async () => {
    api.receive.mockRejectedValue(axiosError(409, "ALREADY_RECEIVED"));
    const { user, onClose } = open();
    await screen.findByLabelText(/Cap/);
    await user.click(screen.getByRole("button", { name: "Add to stock" }));
    expect(await screen.findByText("Already received")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(1600); });
    expect(onClose).toHaveBeenCalled();
  });

  it("marks the line a server 422 names", async () => {
    api.receive.mockRejectedValue(axiosError(422, "SHIPMENT_NOT_ELIGIBLE", { reasons: [
      { code: "QUANTITY_EXCEEDS_SHIPPED", message: "T-Shirt: at most 1.", productId: "p1", variantId: "v1" }] }));
    const { user } = open();
    const input = await screen.findByLabelText(/T-Shirt L/);
    await user.click(screen.getByRole("button", { name: "Add to stock" }));
    expect(await screen.findByText("T-Shirt: at most 1.")).toBeInTheDocument();
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText(/Cap/)).not.toHaveAttribute("aria-invalid");
  });
});

describe("Receive edge cases", () => {
  it("blocks a submit where every quantity is 0", async () => {
    const { user } = setup((p) => <ReceiveReturnModal shipment={shipment({ status: "partially_delivered" })} {...p} />);
    await screen.findByLabelText(/Cap/);
    await user.click(screen.getByRole("button", { name: "Add to stock" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter at least one returned item.");
    expect(api.receive).not.toHaveBeenCalled();
  });

  it("says plainly that nothing was added when the order was already cancelled", async () => {
    api.receive.mockResolvedValue({ shipment: shipment(), received: [], units: 0 });
    const { user, onDone } = setup((p) => <ReceiveReturnModal shipment={shipment()} {...p} />);
    await screen.findByLabelText(/Cap/);
    await user.click(screen.getByRole("button", { name: "Add to stock" }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(expect.stringContaining("Nothing was added to stock")));
    expect(onDone).not.toHaveBeenCalledWith(expect.stringContaining("0 items"));
  });
});

describe("Receive: nothing usable came back (Sprint 6 T2)", () => {
  const open = (over: Partial<Shipment> = {}) => setup((p) => <ReceiveReturnModal shipment={shipment(over)} {...p} />);
  const ZEROS = [{ productId: "p1", variantId: "v1", quantity: 0 }, { productId: "p2", variantId: null, quantity: 0 }];

  it("ticking it zeroes and disables the quantities, asks what happened, and closes without restocking", async () => {
    api.receive.mockResolvedValue({ shipment: shipment(), received: [], units: 0 });
    const { user, onDone, onClose } = open();
    const shirt = await screen.findByLabelText(/T-Shirt L/);
    await user.click(screen.getByRole("checkbox", { name: "Nothing usable came back" }));
    expect(shirt).toBeDisabled();
    expect(shirt).toHaveValue(0);
    expect(screen.getByLabelText(/Cap/)).toBeDisabled();
    const what = screen.getByLabelText("What happened to the parcel?");
    expect(what).toBeRequired();
    expect(screen.queryByRole("button", { name: "Add to stock" })).toBeNull();
    await user.type(what, "Box crushed, items destroyed");
    await user.dblClick(screen.getByRole("button", { name: "Close without restocking" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.receive).toHaveBeenCalledTimes(1);
    expect(api.receive).toHaveBeenCalledWith("s1", ZEROS, "Box crushed, items destroyed", true);
    expect(onDone).toHaveBeenCalledWith("Return closed. Nothing was added to stock.");
  });

  it("a note under 5 characters keeps submit disabled with a linked hint; unticking restores the quantities", async () => {
    const { user } = open();
    const shirt = await screen.findByLabelText(/T-Shirt L/);
    const box = screen.getByRole("checkbox", { name: "Nothing usable came back" });
    await user.click(box);
    const what = screen.getByLabelText("What happened to the parcel?");
    await user.type(what, "lost");
    const submit = screen.getByRole("button", { name: "Close without restocking" });
    expect(submit).toBeDisabled();
    const hint = screen.getByText("At least 5 characters.");
    expect(what.getAttribute("aria-describedby")?.split(" ")).toContain(hint.id);
    await user.click(submit);
    expect(api.receive).not.toHaveBeenCalled();

    await user.click(box);
    expect(shirt).toBeEnabled();
    expect(shirt).toHaveValue(2);
    expect(screen.getByLabelText(/Cap/)).toHaveValue(1);
    expect(screen.getByRole("button", { name: "Add to stock" })).toBeInTheDocument();
  });

  it("an order that fails to load does not block closing without restocking (sends no lines)", async () => {
    http.get.mockRejectedValue(new Error("offline"));
    api.receive.mockResolvedValue({ shipment: shipment(), received: [], units: 0 });
    const { user } = open();
    await screen.findByText(/Could not load the order/);
    await user.click(screen.getByRole("checkbox", { name: "Nothing usable came back" }));
    await user.type(screen.getByLabelText("What happened to the parcel?"), "Parcel lost by the rider");
    const submit = screen.getByRole("button", { name: "Close without restocking" });
    expect(submit).toBeEnabled();
    await user.click(submit);
    await waitFor(() => expect(api.receive).toHaveBeenCalledWith("s1", [], "Parcel lost by the rider", true));
  });

  it("a parcel whose order was deleted opens with the box ticked and locked, and sends no lines (F5)", async () => {
    api.receive.mockResolvedValue({ shipment: shipment(), received: [], units: 0 });
    const { user, onDone } = open({ orderDeleted: true });
    const box = screen.getByRole("checkbox", { name: "Nothing usable came back" });
    expect(box).toBeChecked();
    expect(box).toBeDisabled();
    expect(screen.getByText(/This order was deleted/)).toBeInTheDocument();
    expect(screen.queryByText(/Count what came back/)).toBeNull();
    expect(http.get).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText("What happened to the parcel?"), "Order removed by mistake");
    await user.click(screen.getByRole("button", { name: "Close without restocking" }));
    await waitFor(() => expect(api.receive).toHaveBeenCalledWith("s1", [], "Order removed by mistake", true));
    expect(onDone).toHaveBeenCalledWith("Return closed. Nothing was added to stock.");
  });
});

describe("focus return when the opener is gone", () => {
  it("goes to the fallback element on close", async () => {
    const fallback = document.createElement("button");
    fallback.textContent = "Options";
    document.body.appendChild(fallback);
    const qc = new QueryClient();
    const { unmount } = render(
      <QueryClientProvider client={qc}><MemoryRouter>
        <RecallModal shipment={shipment()} onClose={() => undefined} restoreFocus={() => fallback} />
      </MemoryRouter></QueryClientProvider>,
    );
    unmount();
    expect(fallback).toHaveFocus();
    fallback.remove();
  });
});

describe("focus and Escape", () => {
  it.each([
    ["cancel", (p: { onClose: () => void; onDone: (t: string) => void }) => <CancelRequestModal shipment={shipment()} {...p} />],
    ["recall", (p: { onClose: () => void; onDone: (t: string) => void }) => <RecallModal shipment={shipment()} {...p} />],
    ["receive", (p: { onClose: () => void; onDone: (t: string) => void }) => <ReceiveReturnModal shipment={shipment()} {...p} />],
  ])("%s starts focus inside and Escape closes", async (_n, ui) => {
    const { user, onClose } = setup(ui);
    const dialog = screen.getByRole("dialog");
    expect(dialog.contains(document.activeElement)).toBe(true);
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalled();
  });
});
