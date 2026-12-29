import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import toast from "react-hot-toast";
import BulkProgressModal from "./BulkProgressModal";
import { courierApi } from "../api";
import { ck } from "../queryKeys";
import { downloadCsv, failuresCsv } from "./bulkCsv";
import type { BatchView } from "../types";

vi.mock("../api", async (importActual) => {
  const actual = await importActual<typeof import("../api")>();
  return { ...actual, courierApi: { batch: vi.fn(), retryFailed: vi.fn() } };
});
vi.mock("./bulkCsv", async (importActual) => {
  const actual = await importActual<typeof import("./bulkCsv")>();
  return { ...actual, downloadCsv: vi.fn() };
});
vi.mock("react-hot-toast", () => ({ default: Object.assign(vi.fn(), { dismiss: vi.fn() }) }));
const flags = vi.hoisted(() => ({ add: true }));
vi.mock("../../../hooks/usePermission", () => ({
  usePermission: (_m: string, action: string) => (action === "add" ? flags.add : true),
}));

const api = vi.mocked(courierApi);
const toastFn = vi.mocked(toast);
const ID = "batch-1";

const batch = (over: Partial<BatchView> = {}): BatchView => ({
  id: ID, status: "running", total: 117, round: 0,
  counts: { booked: 78, failed: 3, skipped: 0, pending: 34, checking: 2 },
  failed: [], skipped: [], checking: [],
  startedAt: "2026-12-24T07:00:00.000Z", finishedAt: null, createdAt: "2026-12-24T07:00:00.000Z",
  ...over,
});

const FAILED = [
  { orderId: "o-1", invoice: "SL-1001", shipmentId: "s-1", code: "COURIER_VALIDATION_FAILED", message: "Recipient phone must be 11 digits" },
  { orderId: "o-2", invoice: "SL-1002", shipmentId: null, code: "COURIER_VALIDATION_FAILED", message: "Address is too short" },
  { orderId: "o-3", invoice: "SL-1003", shipmentId: null, code: null, message: "Invoice already exists" },
];

const finished = (over: Partial<BatchView> = {}) => batch({
  status: "completed_with_errors",
  counts: { booked: 114, failed: 3, skipped: 0, pending: 0, checking: 0 },
  failed: FAILED, finishedAt: "2026-12-24T07:02:00.000Z",
  ...over,
});

const axiosError = (status: number, code: string | null, data: Record<string, unknown> | null = null, message = "Request failed") =>
  Object.assign(new Error(message), { response: { status, data: { statusCode: status, message, code, data } } });

const setup = (onReopen?: () => void) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onClose = vi.fn();
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  const view = render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <BulkProgressModal batchId={ID} onClose={onClose} onReopen={onReopen} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { user, onClose, qc, view };
};

const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const bar = () => screen.getByRole("progressbar");
const live = () => screen.getByTestId("bulk-live");

beforeEach(() => {
  vi.clearAllMocks();
  flags.add = true;
  vi.useFakeTimers({ shouldAdvanceTime: true });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("BulkProgressModal", () => {
  it("shows the bar and counts while running, polls every 2 s and stops once the batch finishes", async () => {
    api.batch.mockResolvedValueOnce(batch()).mockResolvedValueOnce(batch()).mockResolvedValue(finished());
    setup();

    expect(await screen.findByRole("heading", { name: "Booking 117 orders with Steadfast" })).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toHaveAccessibleName("Booking 117 orders with Steadfast");
    expect(bar()).toHaveAttribute("aria-valuemin", "0");
    expect(bar()).toHaveAttribute("aria-valuemax", "117");
    expect(bar()).toHaveAttribute("aria-valuenow", "83");
    expect(bar()).toHaveAttribute("aria-valuetext", "83 of 117 done");
    expect(screen.getByText("83 / 117")).toBeInTheDocument();
    const chips = screen.getByRole("list", { name: "Counts" });
    expect(chips).toHaveTextContent("78 booked");
    expect(chips).toHaveTextContent("3 failed");
    expect(chips).toHaveTextContent("2 checking");
    expect(chips).toHaveTextContent("34 pending");
    expect(chips).not.toHaveTextContent("skipped");
    expect(api.batch).toHaveBeenCalledTimes(1);

    await tick(2000);
    expect(api.batch).toHaveBeenCalledTimes(2);
    await tick(2000);
    expect(api.batch).toHaveBeenCalledTimes(3);
    expect(await screen.findByText("114 booked, 3 failed.")).toBeInTheDocument();

    await tick(4000);
    expect(api.batch).toHaveBeenCalledTimes(3);
  });

  it("stops polling when it unmounts", async () => {
    api.batch.mockResolvedValue(batch());
    const { view } = setup();
    await screen.findByRole("progressbar");
    view.unmount();
    await tick(4000);
    expect(api.batch).toHaveBeenCalledTimes(1);
  });

  it("shows skipped in the chips when above 0", async () => {
    api.batch.mockResolvedValue(batch({
      counts: { booked: 76, failed: 3, skipped: 2, pending: 34, checking: 2 },
      skipped: [{ orderId: "o-8", code: "SHIPMENT_EXISTS" }, { orderId: "o-9", code: "SHIPMENT_NOT_ELIGIBLE" }],
    }));
    setup();
    const chips = await screen.findByRole("list", { name: "Counts" });
    expect(chips).toHaveTextContent("2 skipped");
    expect(bar()).toHaveAttribute("aria-valuenow", "83");
    expect(screen.getByText("2 skipped (already booked or not ready)")).toBeInTheDocument();
  });

  it("updates the bar from a socket patch without waiting for the poll", async () => {
    api.batch.mockResolvedValue(batch());
    const { qc } = setup();
    await screen.findByRole("progressbar");
    act(() => {
      qc.setQueryData<BatchView>(ck.batch(ID), (old) => old && {
        ...old, counts: { booked: 90, failed: 3, skipped: 0, pending: 22, checking: 2 },
      });
    });
    await tick(0);
    expect(bar()).toHaveAttribute("aria-valuenow", "95");
    expect(screen.getByText("95 / 117")).toBeInTheDocument();
    expect(api.batch).toHaveBeenCalledTimes(1);
  });

  it("lists the failures with Steadfast's sentence, a Fix link and View shipments when finished with errors", async () => {
    api.batch.mockResolvedValue(finished({
      checking: [{ orderId: "o-7", invoice: "SL-1007", shipmentId: "s-7" }],
    }));
    setup();

    expect(await screen.findByText("114 booked, 3 failed.")).toBeInTheDocument();
    const failures = screen.getByRole("list", { name: "Failed orders" });
    const rows = within(failures).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(within(rows[0]).getByText("SL-1001", { selector: "p" })).toHaveClass("font-mono");
    expect(within(rows[0]).getByText("Recipient phone must be 11 digits")).toBeInTheDocument();
    expect(within(rows[0]).getByRole("link", { name: /Fix/ })).toHaveAttribute("href", "/orderdetails/o-1");
    expect(within(rows[2]).getByText("Invoice already exists")).toBeInTheDocument();

    const checking = screen.getByRole("list", { name: "Checking orders" });
    expect(within(checking).getByText("SL-1007", { selector: "span" })).toBeInTheDocument();
    expect(within(checking).getByText("Checking with Steadfast")).toBeInTheDocument();

    expect(screen.getByRole("link", { name: "View shipments" })).toHaveAttribute("href", `/courier/shipments?batch=${ID}`);
  });

  it("shows the summary for a fully booked batch and for one that could not start", async () => {
    api.batch.mockResolvedValueOnce(batch({ status: "completed", counts: { booked: 117, failed: 0, skipped: 0, pending: 0, checking: 0 } }));
    const first = setup();
    expect(await screen.findByText("All 117 booked.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry failed" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Download failures CSV/ })).not.toBeInTheDocument();
    first.view.unmount();

    api.batch.mockResolvedValueOnce(batch({ status: "failed", counts: { booked: 0, failed: 117, skipped: 0, pending: 0, checking: 0 } }));
    setup();
    expect(await screen.findByText("Could not start this batch.")).toBeInTheDocument();
  });

  describe("the finished summary and the live region are built from the counts", () => {
    const done = (status: BatchView["status"], counts: Partial<BatchView["counts"]>, total = 10) =>
      batch({ status, total, counts: { booked: 0, failed: 0, skipped: 0, pending: 0, checking: 0, ...counts }, finishedAt: "2026-12-24T07:02:00.000Z" });
    const live = () => screen.getByTestId("bulk-live");

    it("never says All booked while orders are still checking or skipped", async () => {
      api.batch.mockResolvedValueOnce(done("completed", { booked: 7, checking: 2, skipped: 1 }));
      setup();
      expect(await screen.findByText("7 booked, 2 still checking, 1 skipped.")).toBeInTheDocument();
      expect(screen.queryByText(/All \d+ booked/)).not.toBeInTheDocument();
      expect(live()).toHaveTextContent("Done: 7 booked, 2 still checking, 1 skipped");
    });

    it("says All N booked only when every order is booked", async () => {
      api.batch.mockResolvedValueOnce(done("completed", { booked: 10 }));
      setup();
      expect(await screen.findByText("All 10 booked.")).toBeInTheDocument();
      expect(live()).toHaveTextContent("Done: 10 booked");
    });

    it("a failed batch that booked orders names what was booked and what was not", async () => {
      api.batch.mockResolvedValueOnce(done("failed", { booked: 95, failed: 5 }, 100));
      setup();
      expect(await screen.findByText("Could not queue every order. 95 booked, 5 failed.")).toBeInTheDocument();
      expect(screen.queryByText(/Could not start/)).not.toBeInTheDocument();
      expect(live()).toHaveTextContent("Could not queue every order: 95 booked, 5 failed");
      expect(live()).not.toHaveTextContent("Could not start");
    });

    it("a failed batch with parcels still being checked also counts as started", async () => {
      api.batch.mockResolvedValueOnce(done("failed", { failed: 8, checking: 2 }));
      setup();
      expect(await screen.findByText("Could not queue every order. 0 booked, 8 failed, 2 still checking.")).toBeInTheDocument();
    });

    it("a failed batch with nothing booked still says it could not start", async () => {
      api.batch.mockResolvedValueOnce(done("failed", { failed: 10 }));
      setup();
      expect(await screen.findByText("Could not start this batch.")).toBeInTheDocument();
      expect(live()).toHaveTextContent("Could not start this batch");
    });
  });

  it("retries the failed orders once on a double click, then polls again", async () => {
    api.batch.mockResolvedValueOnce(finished()).mockResolvedValue(batch({ round: 1, failed: [] }));
    let answer: (v: Awaited<ReturnType<typeof courierApi.retryFailed>>) => void = () => undefined;
    api.retryFailed.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    const { user } = setup();

    const retry = await screen.findByRole("button", { name: "Retry failed" });
    await user.dblClick(retry);
    expect(api.retryFailed).toHaveBeenCalledTimes(1);
    expect(api.retryFailed).toHaveBeenCalledWith(ID);
    expect(retry).toBeDisabled();

    await act(async () => { answer({ batchId: ID, total: 3, accepted: 3, skipped: [], round: 1 }); });
    await tick(0);
    expect(api.batch).toHaveBeenCalledTimes(2);
    expect(await screen.findByRole("progressbar")).toHaveAttribute("aria-valuenow", "83");
    await tick(2000);
    expect(api.batch).toHaveBeenCalledTimes(3);
  });

  it("shows the server's reason in an alert when there is nothing to retry", async () => {
    api.batch.mockResolvedValue(finished());
    api.retryFailed.mockRejectedValue(axiosError(422, "SHIPMENT_NOT_ELIGIBLE", {
      reasons: [{ code: "NO_FAILED_ITEMS", message: "This batch has no failed orders to retry." }],
    }, "This batch can't be retried."));
    const { user } = setup();

    await user.click(await screen.findByRole("button", { name: "Retry failed" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("This batch has no failed orders to retry.");
  });

  it("has no Retry failed button without courier-delivery:add", async () => {
    flags.add = false;
    api.batch.mockResolvedValue(finished());
    setup();
    await screen.findByText("114 booked, 3 failed.");
    expect(screen.queryByRole("button", { name: "Retry failed" })).not.toBeInTheDocument();
  });

  it("downloads the failures as CSV", async () => {
    api.batch.mockResolvedValue(finished());
    const { user } = setup();
    await user.click(await screen.findByRole("button", { name: "Download failures CSV" }));
    expect(downloadCsv).toHaveBeenCalledTimes(1);
    expect(downloadCsv).toHaveBeenCalledWith(`steadfast-failures-${ID}.csv`, failuresCsv(FAILED));
  });

  it("shows a persistent toast with View when closed while booking continues", async () => {
    api.batch.mockResolvedValue(batch());
    const onReopen = vi.fn();
    const { user, onClose } = setup(onReopen);

    expect(await screen.findByText("You can close this; booking continues.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(toastFn).toHaveBeenCalledTimes(1);
    const [content, options] = toastFn.mock.calls[0];
    expect(options).toMatchObject({ duration: Infinity, id: `bulk-${ID}` });

    const shown = render((content as (t: { id: string }) => ReactElement)({ id: `bulk-${ID}` }));
    expect(shown.container).toHaveTextContent("Booking 117 orders…");
    await user.click(within(shown.container).getByRole("button", { name: "View" }));
    expect(onReopen).toHaveBeenCalledTimes(1);
    expect(toast.dismiss).toHaveBeenCalledWith(`bulk-${ID}`);
  });

  it("shows no toast when closed after the batch finished", async () => {
    api.batch.mockResolvedValue(finished());
    const { user, onClose } = setup();
    await screen.findByText("114 booked, 3 failed.");
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(toastFn).not.toHaveBeenCalled();
  });

  it("announces the end once, and not on every poll", async () => {
    api.batch
      .mockResolvedValueOnce(batch())
      .mockResolvedValueOnce(batch({ counts: { booked: 100, failed: 3, skipped: 0, pending: 12, checking: 2 } }))
      .mockResolvedValue(finished());
    setup();
    await screen.findByRole("progressbar");
    expect(live()).toHaveAttribute("aria-live", "polite");
    const start = live().textContent;
    expect(start).not.toMatch(/\d/);

    const changes: string[] = [];
    const observer = new MutationObserver(() => changes.push(live().textContent ?? ""));
    observer.observe(live(), { childList: true, characterData: true, subtree: true });

    await tick(2000);
    expect(bar()).toHaveAttribute("aria-valuenow", "105");
    expect(live().textContent).toBe(start);

    await tick(2000);
    await screen.findByText("114 booked, 3 failed.");
    expect(live()).toHaveTextContent("Done: 114 booked, 3 failed");
    observer.disconnect();
    expect(changes.filter((t) => t.includes("Done"))).toHaveLength(1);
    expect(changes.every((t) => !/\d+ pending/.test(t))).toBe(true);
  });

  it("closes on Escape and keeps Tab inside the dialog", async () => {
    api.batch.mockResolvedValue(finished());
    const { user, onClose } = setup();
    await screen.findByText("114 booked, 3 failed.");

    const dialog = screen.getByRole("dialog");
    const focusables = [...dialog.querySelectorAll<HTMLElement>("a[href], button:not([disabled])")];
    focusables[focusables.length - 1].focus();
    await user.tab();
    expect(document.activeElement).toBe(focusables[0]);
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(focusables[focusables.length - 1]);

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("M3: the progress bar is named \"Processed so far\", since it counts failures and skips too", async () => {
    api.batch.mockResolvedValue(batch());
    setup();
    expect(await screen.findByRole("progressbar", { name: "Processed so far" })).toHaveAttribute("aria-valuenow", "83");
  });

  it("focus trap: with focus on the body (after a click outside) Tab moves to the first focusable element in the dialog", async () => {
    api.batch.mockResolvedValue(finished());
    const { user } = setup();
    await screen.findByText("114 booked, 3 failed.");
    const dialog = screen.getByRole("dialog");
    const first = dialog.querySelector<HTMLElement>("a[href], button:not([disabled])")!;
    // a page control behind the dialog comes first in the document: a plain Tab from body would land there
    const behind = document.createElement("button");
    behind.textContent = "behind";
    document.body.prepend(behind);
    (document.activeElement as HTMLElement | null)?.blur();
    expect(document.activeElement).toBe(document.body);
    await user.tab();
    behind.remove();
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(first);
  });

  it("says the batch was not found on a 404, can be closed, and does not poll", async () => {
    api.batch.mockRejectedValue(axiosError(404, "NOT_FOUND"));
    const { user, onClose } = setup();
    expect(await screen.findByText("Batch not found")).toBeInTheDocument();
    await tick(6000);
    expect(api.batch).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(toastFn).not.toHaveBeenCalled();
  });

  it("does not poll after a failed first load", async () => {
    api.batch.mockRejectedValue(axiosError(500, null));
    setup();
    expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();
    await tick(6000);
    expect(api.batch).toHaveBeenCalledTimes(1);
  });

  it("clears the booking toast when the modal opens again for the same batch", async () => {
    api.batch.mockResolvedValue(batch());
    setup();
    await screen.findByRole("progressbar");
    expect(toast.dismiss).toHaveBeenCalledWith(`bulk-${ID}`);
  });

  it("clears the booking toast once the batch finishes after the modal closed", async () => {
    api.batch.mockResolvedValue(batch());
    const { user, qc } = setup(vi.fn());
    await screen.findByRole("progressbar");
    await user.click(screen.getByRole("button", { name: "Close" }));
    vi.mocked(toast.dismiss).mockClear();

    act(() => {
      qc.setQueryData<BatchView>(ck.batch(ID), (old) => old && { ...old, counts: { ...old.counts, booked: 90, pending: 22 } });
    });
    expect(toast.dismiss).not.toHaveBeenCalled();
    act(() => {
      qc.setQueryData<BatchView>(ck.batch(ID), (old) => old && { ...old, status: "completed_with_errors" });
    });
    expect(toast.dismiss).toHaveBeenCalledWith(`bulk-${ID}`);
  });

  it("offers Try again when loading fails", async () => {
    api.batch.mockRejectedValueOnce(axiosError(500, null)).mockResolvedValue(batch());
    const { user } = setup();
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("progressbar")).toBeInTheDocument();
  });

  it("names Pathao for a Pathao batch, its checking items included", async () => {
    api.batch.mockResolvedValue(batch({
      provider: "pathao", counts: { booked: 78, failed: 3, skipped: 0, pending: 34, checking: 1 },
      checking: [{ orderId: "o-9", invoice: "INV-9", shipmentId: "s-9" }],
    }));
    setup();
    expect(await screen.findByRole("heading", { name: "Booking 117 orders with Pathao" })).toBeInTheDocument();
    expect(screen.getByText("Checking with Pathao")).toBeInTheDocument();
  });
});
