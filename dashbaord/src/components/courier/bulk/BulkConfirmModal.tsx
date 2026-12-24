import { useEffect, useId, useLayoutEffect, useRef } from "react";
import { Modal } from "../../ui/modal";
import { taka } from "../../tables/OrderTable/orderMeta";
import { useFocusTrap } from "../useFocusTrap";
import type { ReadyOrder } from "../types";

/** Why a bulk start was refused, as shown in the confirm */
export type BulkProblem = {
  message: string;
  // Orders the server named, with the reason in words (first few only)
  reasons?: { orderId: string; invoice: string; text: string }[];
  // What happened to the selection, e.g. "Nothing was booked."
  note?: string;
};

type Props = {
  rows: ReadyOrder[];
  onCancel: () => void;
  onStart: () => void;
  starting: boolean;
  problem?: BulkProblem | null;
};

const PRIMARY = "shine inline-flex h-10 items-center justify-center gap-2 rounded bg-accent-500 px-5 text-sm font-semibold text-white transition-[color,background-color,transform] hover:bg-accent-600 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500 disabled:cursor-not-allowed disabled:opacity-60 disabled:active:scale-100";
const SECONDARY = "shine inline-flex h-10 items-center justify-center rounded bg-white px-4 text-sm font-medium text-gray-700 ring-1 ring-inset ring-gray-200 transition-[color,background-color,transform] hover:bg-gray-50 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500 dark:bg-gray-900 dark:text-gray-300 dark:ring-gray-700 dark:hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-60";

const noop = () => {};
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Last look before a bulk booking starts: what is in it, the COD at stake, and Start */
export default function BulkConfirmModal({ rows, onCancel, onStart, starting, problem = null }: Props) {
  const titleId = useId();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  useFocusTrap(rootRef);

  // Focus goes back to the Book button that opened the confirm
  useLayoutEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    return () => {
      if (back && back.isConnected) back.focus();
    };
  }, []);
  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  const retries = rows.filter((r) => r.retryShipmentId).length;
  const fresh = rows.length - retries;
  const cod = rows.reduce((sum, r) => sum + (r.codAmount ?? 0), 0);

  return (
    // Not closable while H4 is in flight: its answer (or a "may have started" note) must be seen
    <Modal isOpen onClose={starting ? noop : onCancel} showCloseButton={!starting} ariaLabelledBy={titleId} className="max-w-lg">
      <div ref={rootRef} className="space-y-5 p-5 sm:p-6">
        <h2 id={titleId} ref={titleRef} tabIndex={-1} className="pr-12 text-lg font-semibold text-gray-900 focus:outline-none dark:text-white/90">
          Book {plural(rows.length, "order", "orders")} with Steadfast
        </h2>

        <dl className="divide-y divide-gray-100 rounded-lg border border-gray-100 text-sm dark:divide-white/[0.05] dark:border-white/[0.05]">
          <div className="flex items-baseline justify-between gap-3 px-3 py-2.5">
            <dt className="text-gray-500 dark:text-gray-400">Orders</dt>
            <dd className="text-right tabular-nums text-gray-900 dark:text-white/90">
              {plural(fresh, "new booking", "new bookings")} · {plural(retries, "retry of a failed booking", "retries of failed bookings")}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-3 px-3 py-2.5">
            <dt className="text-gray-500 dark:text-gray-400">COD total</dt>
            <dd className="font-semibold tabular-nums text-gray-900 dark:text-white/90">{taka(Math.round(cod))}</dd>
          </div>
        </dl>

        <p className="text-sm text-gray-600 dark:text-gray-300">
          Steadfast books them in groups of 100. You can close the progress window; booking continues.
        </p>

        {problem ? (
          <div role="alert" className="space-y-2 rounded-lg bg-error-50 px-3 py-2.5 text-sm text-error-700 dark:bg-error-500/15 dark:text-error-400">
            <p className="font-medium">{problem.message}</p>
            {problem.reasons && problem.reasons.length > 0 ? (
              <ul className="space-y-1">
                {problem.reasons.map((r) => (
                  <li key={r.orderId}>
                    <span className="font-mono">{r.invoice}</span>
                    <span>: {r.text}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            {problem.note ? <p>{problem.note}</p> : null}
          </div>
        ) : null}

        <div className="flex flex-col-reverse gap-2 border-t border-gray-100 pt-4 sm:flex-row sm:justify-end dark:border-white/[0.05]">
          <button type="button" className={SECONDARY} onClick={onCancel} disabled={starting}>Cancel</button>
          <button type="button" className={PRIMARY} onClick={onStart} disabled={starting} aria-busy={starting || undefined}>
            {starting ? "Starting…" : "Start"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
