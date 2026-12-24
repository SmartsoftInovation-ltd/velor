import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import axiosSecure from "../../../hooks/useAxiosSecure";
import { courierApi, courierErrorOf } from "../api";
import { ck } from "../queryKeys";
import type { ReceiveLine, Shipment } from "../types";
import ReturnsModal, { ALERT, Counter, FIELD, FIELD_ERROR, FOOT_MAIN, FOOT_QUIET, LABEL, returnProblem } from "./returnsUi";

export const RECEIVE_NOTE_MAX = 250;
export const ALREADY_RECEIVED_TEXT = "Already received";
const CLOSE_AFTER_MS = 1500;

type Ref = string | { _id?: string; name?: string; variantName?: string } | null | undefined;
type OrderLine = { product?: Ref; variant?: Ref; productId?: string; variantId?: string | null; name?: string; quantity?: number; color?: string; size?: string };
type Line = { key: string; productId: string; variantId: string | null; name: string; variant: string; sent: number };

const idOf = (ref: Ref): string | null => (!ref ? null : typeof ref === "string" ? ref : ref._id ?? null);
const nameOf = (ref: Ref): string | undefined => (ref && typeof ref === "object" ? ref.variantName || ref.name : undefined);
const keyOf = (productId: string, variantId: string | null) => `${productId}:${variantId ?? ""}`;

/** The order's lines, one per product or variant, with the units that went out */
export const linesOf = (items: OrderLine[] = []): Line[] => {
  const lines = new Map<string, Line>();
  for (const item of items) {
    const productId = idOf(item.product) ?? item.productId ?? null;
    if (!productId) continue;
    const variantId = idOf(item.variant) ?? item.variantId ?? null;
    const key = keyOf(productId, variantId);
    const line = lines.get(key) ?? {
      key, productId, variantId,
      name: nameOf(item.variant) || nameOf(item.product) || item.name || "Item",
      variant: [item.color, item.size].filter(Boolean).join(" / "),
      sent: 0,
    };
    line.sent += item.quantity || 0;
    lines.set(key, line);
  }
  return [...lines.values()];
};

const plural = (n: number) => `${n} ${n === 1 ? "item" : "items"} added to stock`;
export const NOTHING_ADDED_TEXT = "Return recorded. Nothing was added to stock; the order was cancelled, so its stock was restored then.";
export const ALL_ZERO_TEXT = "Enter at least one returned item.";

type Props = { shipment: Shipment; onClose: () => void; onDone?: (text: string) => void; restoreFocus?: () => HTMLElement | null };

/** Staff confirm what came back; the units go to stock only here, never on their own (Q4) */
export default function ReceiveReturnModal({ shipment, onClose, onDone, restoreFocus }: Props) {
  const queryClient = useQueryClient();
  const baseId = useId();
  const sending = useRef(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(closeTimer.current), []);

  const order = useQuery({
    queryKey: ["order", shipment.orderId],
    queryFn: async () => (await axiosSecure.get(`/order/single-order/${shipment.orderId}`)).data.data as { items?: OrderLine[] },
    staleTime: 15000,
  });
  const lines = useMemo(() => linesOf(order.data?.items), [order.data]);

  // Cancelled parcels come back whole; a partly delivered one is counted by hand
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [touched, setTouched] = useState(false);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [status, setStatus] = useState("");

  const valueOf = (line: Line) => typed[line.key] ?? (shipment.status === "partially_delivered" ? "0" : String(line.sent));
  const parsed = (line: Line) => {
    const raw = valueOf(line).trim();
    return /^\d+$/.test(raw) ? Number(raw) : NaN;
  };
  const clientError = (line: Line): string | null => {
    const n = parsed(line);
    if (Number.isNaN(n)) return "Enter a whole number";
    if (n > line.sent) return `At most ${line.sent} (sent ${line.sent})`;
    return null;
  };
  const errorOf = (line: Line) => clientError(line) ?? serverErrors[line.key] ?? null;
  const invalid = lines.some((l) => clientError(l));

  const send = useMutation({
    mutationFn: () => {
      const body: ReceiveLine[] = lines.map((l) => ({ productId: l.productId, variantId: l.variantId, quantity: parsed(l) }));
      return courierApi.receive(shipment.id, body, note.trim() || undefined);
    },
    onSuccess: (result) => {
      queryClient.setQueryData(ck.shipment(shipment.id), result.shipment);
      queryClient.invalidateQueries({ queryKey: ck.returnsAll() });
      queryClient.invalidateQueries({ queryKey: ck.shipmentsAll() });
      queryClient.invalidateQueries({ queryKey: ck.countsAll() });
      queryClient.invalidateQueries({ queryKey: ck.events(shipment.id) });
      queryClient.invalidateQueries({ queryKey: ["order", shipment.orderId] });
      // A cancelled order already got its stock back, so the server writes none and sends no lines
      const total = typeof result.units === "number" ? result.units : (result.received ?? []).reduce((sum, l) => sum + (l.quantity || 0), 0);
      onDone?.(total > 0 ? plural(total) : NOTHING_ADDED_TEXT);
      onClose();
    },
    onError: (err) => {
      const e = courierErrorOf(err);
      if (e.status === 409 && e.code === "ALREADY_RECEIVED") {
        setStatus(ALREADY_RECEIVED_TEXT);
        queryClient.invalidateQueries({ queryKey: ck.shipment(shipment.id) });
        queryClient.invalidateQueries({ queryKey: ck.returnsAll() });
        onDone?.(ALREADY_RECEIVED_TEXT);
        closeTimer.current = setTimeout(onClose, CLOSE_AFTER_MS);
        return;
      }
      const reasons = Array.isArray(e.data?.reasons) ? (e.data.reasons as { productId?: string; variantId?: string | null; message?: string }[]) : [];
      const marked: Record<string, string> = {};
      const general: string[] = [];
      for (const r of reasons) {
        const key = r.productId ? keyOf(r.productId, r.variantId ?? null) : null;
        const text = typeof r.message === "string" ? r.message.slice(0, 160) : "Not accepted";
        if (key && lines.some((l) => l.key === key)) marked[key] = text;
        else general.push(text);
      }
      setServerErrors(marked);
      setProblem(Object.keys(marked).length && !general.length ? "Fix the marked items and try again." : general.length ? general.join(" ") : returnProblem(e));
    },
    onSettled: () => { sending.current = false; },
  });

  const submit = () => {
    setTouched(true);
    if (sending.current || invalid || status) return;
    if (lines.every((l) => parsed(l) === 0)) {
      setProblem(ALL_ZERO_TEXT);
      return;
    }
    sending.current = true;
    setProblem(null);
    setServerErrors({});
    send.mutate();
  };

  let body;
  if (order.isPending) {
    body = <div role="status" aria-busy="true" className="animate-pulse space-y-3"><span className="sr-only">Loading the order&rsquo;s items</span><div className="h-12 rounded bg-gray-100 dark:bg-white/5" /><div className="h-12 rounded bg-gray-100 dark:bg-white/5" /></div>;
  } else if (order.isError) {
    body = (
      <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-error-700 dark:text-error-400">
        <span>Could not load the order&rsquo;s items.</span>
        <button type="button" className={FOOT_QUIET} onClick={() => order.refetch()}>Try again</button>
      </div>
    );
  } else if (lines.length === 0) {
    body = <p className="text-sm text-gray-600 dark:text-gray-300">This order has no items to add back to stock.</p>;
  } else {
    body = (
      <ul className="divide-y divide-gray-100 dark:divide-white/[0.06]">
        {lines.map((line) => {
          const err = touched || typed[line.key] !== undefined || serverErrors[line.key] ? errorOf(line) : null;
          const id = `${baseId}-${line.key.replace(/[^\w-]/g, "_")}`;
          return (
            <li key={line.key} className="flex flex-wrap items-start justify-between gap-3 py-3">
              <div className="min-w-0 flex-1">
                <label htmlFor={id} className="block text-sm font-medium text-gray-800 dark:text-white/90">
                  {line.name}{line.variant ? ` (${line.variant})` : ""} <span className="font-normal text-gray-500 dark:text-gray-400">· sent {line.sent}</span>
                </label>
                {err ? <p id={`${id}-err`} className={FIELD_ERROR}>{err}</p> : null}
              </div>
              <input
                id={id}
                type="number"
                inputMode="numeric"
                min={0}
                max={line.sent}
                step={1}
                value={valueOf(line)}
                aria-invalid={err ? true : undefined}
                aria-describedby={err ? `${id}-err` : undefined}
                onChange={(e) => { setTyped((t) => ({ ...t, [line.key]: e.target.value })); setServerErrors((s) => ({ ...s, [line.key]: "" })); }}
                className={`${FIELD} h-10 w-24 text-right tabular-nums ${err ? "border-error-400" : ""}`}
              />
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <ReturnsModal restoreFocus={restoreFocus} title={`Receive return for ${shipment.invoice}`} onClose={onClose}>
      <p className="text-sm text-gray-700 dark:text-gray-300">Count what came back. The units go back to stock, unless the order was cancelled: its stock was restored then.</p>
      {body}
      <div>
        <label htmlFor={`${baseId}-note`} className={LABEL}>Note</label>
        <textarea id={`${baseId}-note`} rows={2} maxLength={RECEIVE_NOTE_MAX} value={note} aria-describedby={`${baseId}-count`}
          onChange={(e) => setNote(e.target.value)} className={`${FIELD} py-2`} />
        <Counter id={`${baseId}-count`} value={note} max={RECEIVE_NOTE_MAX} />
      </div>
      <p role="status" aria-live="polite" className="min-h-5 text-sm font-medium text-accent-700 dark:text-accent-400">
        {status || (send.isPending ? "Adding to stock…" : "")}
      </p>
      {problem ? <p role="alert" className={ALERT}>{problem}</p> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={FOOT_QUIET} onClick={onClose}>Cancel</button>
        <button type="button" className={FOOT_MAIN} disabled={send.isPending || order.isPending || order.isError || lines.length === 0 || Boolean(status)} onClick={submit}>
          Add to stock
        </button>
      </div>
    </ReturnsModal>
  );
}
