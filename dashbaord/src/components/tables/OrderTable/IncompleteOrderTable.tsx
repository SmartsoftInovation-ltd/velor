import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import moment from "moment";
import { FaEye, FaSearch, FaSync } from "react-icons/fa";
import { FiCheckCircle } from "react-icons/fi";
import { MdDelete, MdEdit } from "react-icons/md";
import axiosSecure from "../../../hooks/useAxiosSecure";
import { useAuth } from "../../../context/AuthContext";
import { showApiError } from "../../../utils/apiError";
import useIsMobile from "../../../hooks/useIsMobile";
import Button from "../../ui/button/Button";
import { Modal } from "../../ui/modal";
import Tooltip from "../../common/Tooltip";
import MobileCardList from "../../common/MobileCardList";
import MobileCardRow from "../../common/MobileCardRow";
import EditShippingInfoModal from "./EditShippingInfoModal";
import OrderDateFilter from "./OrderDateFilter";
import { dateRangeParams, NO_DATES, type DateRange } from "./orderDates";

interface IncompleteLine {
  name: string;
  optionLabel: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
}

interface IncompleteOrder {
  _id: string;
  items: IncompleteLine[];
  shippingInfo: { fullName?: string; phone: string; email?: string; address?: string; city?: string };
  deliveryCharge?: { name?: string } | null;
  deliveryAmount: number;
  subtotal: number;
  finalAmount: number;
  totalQuantity: number;
  updatedAt: string;
}

const QUERY_KEY = ["incomplete-orders"];
const taka = (amount: number) => `৳${(amount ?? 0).toLocaleString()}`;
const ACTION = "size-10 p-0 !rounded border-none transition-all active:scale-90";
const CONVERT = `${ACTION} !bg-accent-50 !text-accent-600 hover:!bg-accent-100 dark:!bg-accent-500/15 dark:!text-accent-400 dark:hover:!bg-accent-500/25`;
const VIEW = `${ACTION} !bg-gray-100 !text-gray-600 hover:!bg-gray-200 hover:!text-gray-900 dark:!bg-white/5 dark:!text-gray-400 dark:hover:!bg-white/10`;
const EDIT = `${ACTION} !bg-warning-50 !text-warning-600 hover:!bg-warning-100 hover:!text-warning-700 dark:!bg-warning-500/15 dark:!text-warning-400 dark:hover:!bg-warning-500/25`;
const DELETE = `${ACTION} !bg-error-50 !text-error-600 hover:!bg-error-100 dark:!bg-error-500/15 dark:!text-error-400 dark:hover:!bg-error-500/25`;

const StatusPill = () => (
  <span className="inline-flex items-center gap-1.5 rounded-full bg-warning-50 px-2.5 py-1 text-xs font-semibold text-warning-700 ring-1 ring-inset ring-warning-200 dark:bg-warning-500/15 dark:text-warning-400 dark:ring-warning-500/30">
    <span className="size-1.5 rounded-full bg-warning-500" />
    Incomplete
  </span>
);

// A summary box above the list, matching the order list's tiles
const SummaryTile = ({ label, value, sub, dot, loading }: { label: string; value: number; sub?: string; dot: string; loading: boolean }) => (
  <div className="flex min-w-0 flex-col items-start gap-1 rounded-xl border border-gray-200 bg-white px-4 py-3 dark:border-white/[0.06] dark:bg-white/[0.02]">
    <span className="flex items-center gap-2 text-xs font-medium text-gray-500 dark:text-gray-400">
      <span className={`size-2 rounded-full ${dot}`} />
      {label}
    </span>
    <span className="text-2xl font-semibold tabular-nums text-gray-900 dark:text-white/90">
      {loading ? <span className="inline-block h-7 w-10 animate-pulse rounded bg-gray-200 dark:bg-gray-700" /> : value}
    </span>
    {sub ? <span className="font-mono text-[11px] text-gray-400 dark:text-gray-500">{sub}</span> : null}
  </div>
);

const DateTime = ({ value }: { value: string }) =>
  moment(value).isValid() ? (
    <span className="leading-tight">
      <span className="block text-sm text-gray-800 dark:text-white/90">{moment(value).format("DD MMM YYYY")}</span>
      <span className="block text-[11px] text-gray-400 dark:text-gray-500">{moment(value).format("hh:mm:ss A")}</span>
    </span>
  ) : (
    <span>—</span>
  );

const Detail = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="flex justify-between gap-4 py-1.5 text-sm">
    <span className="shrink-0 text-gray-500 dark:text-gray-400">{label}</span>
    <span className="min-w-0 break-words text-right font-medium text-gray-800 dark:text-white/90">{children || "—"}</span>
  </div>
);

// Everything the shopper left: who, where, and the bag at the prices they saw
const IncompleteOrderView = ({ row }: { row: IncompleteOrder }) => (
  <div className="space-y-5">
    <div>
      <h2 className="text-lg font-semibold text-gray-900 dark:text-white">Incomplete order</h2>
      <p className="text-xs text-gray-500 dark:text-gray-400">
        Last changed {moment(row.updatedAt).format("DD MMM YYYY, hh:mm:ss A")}
      </p>
    </div>
    <section>
      <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-400">Checkout information</h3>
      <div className="divide-y divide-gray-100 rounded-xl border border-gray-100 px-4 dark:divide-white/5 dark:border-white/5">
        <Detail label="Name">{row.shippingInfo.fullName}</Detail>
        <Detail label="Phone">{row.shippingInfo.phone}</Detail>
        <Detail label="Email">{row.shippingInfo.email}</Detail>
        <Detail label="City">{row.shippingInfo.city}</Detail>
        <Detail label="Address">{row.shippingInfo.address}</Detail>
        <Detail label="Delivery">{row.deliveryCharge?.name}</Detail>
      </div>
    </section>
    <section>
      <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-400">Items</h3>
      <ul className="divide-y divide-gray-100 rounded-xl border border-gray-100 px-4 dark:divide-white/5 dark:border-white/5">
        {row.items.map((line, index) => (
          <li key={index} className="flex justify-between gap-4 py-2 text-sm">
            <span className="min-w-0 text-gray-800 dark:text-white/90">
              {line.name}
              {line.optionLabel && line.optionLabel !== line.name && <span className="text-gray-500"> ({line.optionLabel})</span>}
              <span className="block text-xs text-gray-500">{line.quantity} × {taka(line.unitPrice)}</span>
            </span>
            <span className="shrink-0 font-semibold tabular-nums text-gray-800 dark:text-white/90">{taka(line.totalPrice)}</span>
          </li>
        ))}
      </ul>
      <div className="mt-2 px-4">
        <Detail label="Subtotal">{taka(row.subtotal)}</Detail>
        <Detail label="Delivery charge">{taka(row.deliveryAmount)}</Detail>
        <Detail label="Total">{taka(row.finalAmount)}</Detail>
      </div>
    </section>
  </div>
);

const itemsText = (row: IncompleteOrder) =>
  row.items.map((line) => `${line.name}${line.optionLabel && line.optionLabel !== line.name ? ` (${line.optionLabel})` : ""} × ${line.quantity}`).join(", ");

/**
 * Checkouts shoppers started on the website and left without ordering. Each
 * appears a minute after the shopper stopped typing. Converting one creates a
 * Pending, cash-on-delivery order and takes its stock; placing the order on the
 * website removes it from here by itself.
 */
export default function IncompleteOrderTable() {
  const queryClient = useQueryClient();
  const isMobile = useIsMobile();
  const { can } = useAuth();
  const canConvert = can("incomplete-order", "edit");
  const canDelete = can("incomplete-order", "delete");
  const [search, setSearch] = useState("");
  // Checkouts last changed in this range; no dates = every one
  const [dates, setDates] = useState<DateRange>(NO_DATES);
  const [pending, setPending] = useState<{ row: IncompleteOrder; action: "convert" | "delete" } | null>(null);
  const [viewing, setViewing] = useState<IncompleteOrder | null>(null);
  const [editing, setEditing] = useState<IncompleteOrder | null>(null);

  const { data: page, isLoading, isFetching, refetch } = useQuery({
    queryKey: [...QUERY_KEY, dates.from, dates.to],
    queryFn: async () => {
      const { data } = await axiosSecure.get("/order/incomplete-orders", { params: { limit: 100, ...dateRangeParams(dates) } });
      return {
        items: (data?.data?.items ?? []) as IncompleteOrder[],
        // Over the whole range, not just the 100 listed
        total: Number(data?.data?.total ?? 0),
        totalAmount: Number(data?.data?.totalAmount ?? 0),
      };
    },
    // A shopper who left a minute ago shows up without a reload
    refetchInterval: 60 * 1000,
  });

  const data = page?.items;
  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return data ?? [];
    return (data ?? []).filter((row) =>
      [row.shippingInfo.fullName, row.shippingInfo.phone, row.shippingInfo.city, row.shippingInfo.address]
        .some((value) => value?.toLowerCase().includes(term)),
    );
  }, [data, search]);

  const act = useMutation({
    mutationFn: ({ row, action }: { row: IncompleteOrder; action: "convert" | "delete" }) =>
      action === "convert"
        ? axiosSecure.post(`/order/incomplete-orders/${row._id}/convert`)
        : axiosSecure.delete(`/order/incomplete-orders/${row._id}`),
    onSuccess: (res, { action }) => {
      toast.success(
        action === "convert"
          ? `Order ${res.data?.data?.order?.invoiceId ?? ""} created as Pending`
          : "Incomplete order deleted",
      );
      queryClient.invalidateQueries({ queryKey: QUERY_KEY });
      if (action === "convert") queryClient.invalidateQueries({ queryKey: ["orders"] });
    },
    onError: (error, { action }) =>
      showApiError(error, action === "convert" ? "Could not create the order" : "Could not delete it"),
    onSettled: () => setPending(null),
  });

  const actions = (row: IncompleteOrder) => (
    <>
      <Tooltip text="View">
        <Button size="sm" className={VIEW} aria-label="View incomplete order" onClick={() => setViewing(row)}>
          <FaEye className="size-4" />
        </Button>
      </Tooltip>
      {canConvert && (
        <Tooltip text="Edit checkout information">
          <Button size="sm" className={EDIT} aria-label="Edit checkout information" onClick={() => setEditing(row)}>
            <MdEdit className="size-4" />
          </Button>
        </Tooltip>
      )}
      {canConvert && (
        <Tooltip text="Convert to order">
          <Button size="sm" className={CONVERT} aria-label="Convert to order" onClick={() => setPending({ row, action: "convert" })}>
            <FiCheckCircle className="size-4" />
          </Button>
        </Tooltip>
      )}
      {canDelete && (
        <Tooltip text="Delete">
          <Button size="sm" className={DELETE} aria-label="Delete incomplete order" onClick={() => setPending({ row, action: "delete" })}>
            <MdDelete className="size-5" />
          </Button>
        </Tooltip>
      )}
    </>
  );

  const customer = (row: IncompleteOrder) => (
    <span className="min-w-0">
      <span className="block truncate font-semibold text-gray-800 dark:text-white/90">{row.shippingInfo.fullName || "—"}</span>
      <a href={`tel:${row.shippingInfo.phone}`} className="block text-xs font-medium text-accent-600 hover:underline dark:text-accent-400">
        {row.shippingInfo.phone}
      </a>
    </span>
  );

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-3">
        <SummaryTile
          label={dates.from || dates.to ? "Incomplete in range" : "All incomplete"}
          value={page?.total ?? 0}
          dot="bg-warning-500"
          loading={isLoading || isFetching}
        />
        <SummaryTile
          label="Total value"
          value={Math.round(page?.totalAmount ?? 0)}
          sub={taka(page?.totalAmount ?? 0)}
          dot="bg-accent-500"
          loading={isLoading || isFetching}
        />
      </div>
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
      <div className="group relative w-full max-w-md">
        <FaSearch className="pointer-events-none absolute left-3.5 top-1/2 size-3.5 -translate-y-1/2 text-gray-400 group-focus-within:text-accent-500" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by name, phone or address"
          className="h-11 w-full rounded-xl border border-gray-200 bg-white pl-10 pr-4 text-base md:text-sm text-gray-800 outline-none focus:border-accent-500 focus:ring-3 focus:ring-accent-500/20 dark:border-gray-700 dark:bg-gray-900 dark:text-white/90"
        />
      </div>
        <div className="flex flex-wrap items-center gap-2">
          <OrderDateFilter value={dates} onChange={setDates} />
          <Button
            onClick={() => refetch()}
            size="sm"
            variant="outline"
            aria-label="Refresh incomplete orders"
            className="size-9 max-md:size-10 p-0 rounded-md !border-accent-100 !bg-accent-50 hover:!bg-accent-100 !text-accent-600 dark:!border-accent-500/20 dark:!bg-accent-500/15 dark:!text-accent-400 transition-all active:scale-90"
          >
            <FaSync className={`size-3.5 ${isFetching ? "animate-spin" : ""}`} />
          </Button>
        </div>
      </div>

      {isLoading ? (
        <div className="h-48 animate-pulse rounded-xl bg-gray-50 dark:bg-white/[0.02]" />
      ) : isMobile ? (
        <MobileCardList
          items={rows}
          getKey={(row) => row._id}
          emptyMessage="No incomplete orders."
          renderCard={(row, index) => (
            <div>
              <div className="mb-2 flex items-center justify-between gap-3 border-b border-gray-100 pb-2 dark:border-white/5">
                <span className="rounded-md bg-accent-50 px-2 py-0.5 font-mono text-xs font-semibold text-accent-700 dark:bg-accent-500/15 dark:text-accent-400">
                  #{index + 1}
                </span>
                <StatusPill />
              </div>
              <MobileCardRow label="Customer">{customer(row)}</MobileCardRow>
              <MobileCardRow label="Date">
                <DateTime value={row.updatedAt} />
              </MobileCardRow>
              <MobileCardRow label="Address">{[row.shippingInfo.address, row.shippingInfo.city].filter(Boolean).join(", ") || "—"}</MobileCardRow>
              <MobileCardRow label="Items">{itemsText(row)}</MobileCardRow>
              <MobileCardRow label="Total">
                <span className="font-bold text-gray-800 dark:text-white/90">{taka(row.finalAmount)}</span>
              </MobileCardRow>
              <div className="mt-2 flex items-center justify-end gap-2 border-t border-gray-100 pt-3 dark:border-white/5">{actions(row)}</div>
            </div>
          )}
        />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-gray-200 dark:border-white/[0.05]">
          <table className="w-full min-w-[960px] text-sm">
            <thead className="bg-gray-50 text-left text-xs font-semibold uppercase tracking-wide text-gray-500 dark:bg-white/[0.03] dark:text-gray-400">
              <tr>
                <th className="px-4 py-3">Serial ID</th>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Address</th>
                <th className="px-4 py-3">Items</th>
                <th className="px-4 py-3 text-right">Total</th>
                <th className="px-4 py-3 text-center">Status</th>
                <th className="px-4 py-3 text-center">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-white/[0.05]">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-gray-500 dark:text-gray-400">
                    No incomplete orders.
                  </td>
                </tr>
              ) : (
                rows.map((row, index) => (
                  <tr key={row._id} className="align-top hover:bg-gray-50/60 dark:hover:bg-white/[0.02]">
                    <td className="px-4 py-3">
                      <span className="rounded-md bg-accent-50 px-2 py-0.5 font-mono text-xs font-semibold text-accent-700 dark:bg-accent-500/15 dark:text-accent-400">
                        #{index + 1}
                      </span>
                    </td>
                    <td className="px-4 py-3"><DateTime value={row.updatedAt} /></td>
                    <td className="max-w-[180px] px-4 py-3">{customer(row)}</td>
                    <td className="max-w-[220px] px-4 py-3 text-gray-600 dark:text-gray-300">
                      {[row.shippingInfo.address, row.shippingInfo.city].filter(Boolean).join(", ") || "—"}
                    </td>
                    <td className="max-w-[260px] px-4 py-3 text-gray-600 dark:text-gray-300">
                      <span className="line-clamp-2" title={itemsText(row)}>{itemsText(row)}</span>
                      <span className="text-xs text-gray-400">{row.totalQuantity} item{row.totalQuantity === 1 ? "" : "s"}</span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <span className="block font-bold tabular-nums text-gray-800 dark:text-white/90">{taka(row.finalAmount)}</span>
                      {row.deliveryAmount > 0 && (
                        <span className="text-xs text-gray-400">incl. {taka(row.deliveryAmount)} delivery</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-center"><StatusPill /></td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-center gap-2">{actions(row)}</div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      <Modal isOpen={Boolean(viewing)} onClose={() => setViewing(null)} className="max-w-lg p-6">
        {viewing && <IncompleteOrderView row={viewing} />}
      </Modal>

      <EditShippingInfoModal
        isOpen={Boolean(editing)}
        onClose={() => setEditing(null)}
        shippingInfo={editing?.shippingInfo}
        onSave={async (shippingInfo) => {
          await axiosSecure.patch(`/order/incomplete-orders/${editing!._id}`, { shippingInfo });
          toast.success("Checkout information updated");
          await queryClient.invalidateQueries({ queryKey: QUERY_KEY });
        }}
      />

      <Modal isOpen={Boolean(pending)} onClose={() => !act.isPending && setPending(null)} className="max-w-md p-6">
        {pending && (
          <div className="space-y-4">
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
              {pending.action === "convert" ? "Convert to order?" : "Delete incomplete order?"}
            </h2>
            <p className="text-sm text-gray-600 dark:text-gray-400">
              {pending.action === "convert"
                ? `A Pending, cash-on-delivery order is created for ${pending.row.shippingInfo.fullName || pending.row.shippingInfo.phone} at today's prices, and its stock is taken.`
                : "This removes the record. It cannot be undone."}
            </p>
            <div className="flex gap-3">
              <Button
                onClick={() => setPending(null)}
                disabled={act.isPending}
                className="flex-1 rounded-xl !bg-gray-100 py-2.5 text-sm font-semibold !text-gray-700 hover:!bg-gray-200 dark:!bg-white/5 dark:!text-gray-300"
              >
                Cancel
              </Button>
              <Button
                onClick={() => act.mutate(pending)}
                disabled={act.isPending}
                className={`flex-1 rounded-xl py-2.5 text-sm font-semibold !text-white ${
                  pending.action === "convert" ? "!bg-accent-500 hover:!bg-accent-600" : "!bg-error-500 hover:!bg-error-600"
                }`}
              >
                {act.isPending ? "Working…" : pending.action === "convert" ? "Create order" : "Yes, Delete"}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
