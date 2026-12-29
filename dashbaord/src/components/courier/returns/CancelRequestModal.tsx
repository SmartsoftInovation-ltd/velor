import { useId, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FiExternalLink, FiPhone } from "react-icons/fi";
import { courierApi, courierErrorOf } from "../api";
import { ck } from "../queryKeys";
import { STEADFAST_PORTAL_PHONE, STEADFAST_PORTAL_URL } from "../shipmentMeta";
import type { CancelResult, Shipment } from "../types";
import ReturnsModal, { ALERT, Counter, FIELD, FOOT_MAIN, FOOT_QUIET, LABEL, returnProblem } from "./returnsUi";

export const CANCEL_REASON_MAX = 250;
export const CANCEL_DONE_TEXT = "Cancel request recorded";
// What the backend sends back as `instructions`; shown before the call so staff see the steps first
const PORTAL = { portalUrl: STEADFAST_PORTAL_URL, phone: STEADFAST_PORTAL_PHONE };

type Props = { shipment: Shipment; onClose: () => void; onDone?: (text: string) => void; restoreFocus?: () => HTMLElement | null };

const Steps = ({ invoice, portalUrl, phone }: { invoice: string; portalUrl: string; phone: string }) => (
  <ol className="list-decimal space-y-2 pl-5 text-sm text-gray-700 dark:text-gray-300">
    <li>
      Cancel {invoice} in your Steadfast portal.{" "}
      <a href={portalUrl} target="_blank" rel="noopener noreferrer"
        className="inline-flex items-center gap-1 font-medium text-accent-600 underline-offset-2 hover:underline dark:text-accent-400">
        <FiExternalLink className="size-3.5" aria-hidden="true" />Open Steadfast portal<span className="sr-only"> (opens in a new tab)</span>
      </a>
      {" "}or call{" "}
      <a href={`tel:${phone}`} className="inline-flex items-center gap-1 font-medium text-accent-600 underline-offset-2 hover:underline dark:text-accent-400">
        <FiPhone className="size-3.5" aria-hidden="true" />{phone}
      </a>.
    </li>
    <li>We&rsquo;ll mark it cancelled when Steadfast confirms.</li>
  </ol>
);

/** Records that staff asked to cancel a booked parcel. Nothing is sent to Steadfast: the cancel itself is made in their portal. */
export default function CancelRequestModal({ shipment, onClose, onDone, restoreFocus }: Props) {
  const queryClient = useQueryClient();
  const baseId = useId();
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<CancelResult | null>(null);
  const sending = useRef(false);

  const send = useMutation({
    mutationFn: () => courierApi.cancelRequest(shipment.id, reason.trim()),
    onSuccess: (result) => {
      queryClient.setQueryData(ck.shipment(shipment.id), result.shipment);
      queryClient.invalidateQueries({ queryKey: ck.shipmentsAll() });
      queryClient.invalidateQueries({ queryKey: ck.countsAll() });
      queryClient.invalidateQueries({ queryKey: ck.attentionAll() });
      queryClient.invalidateQueries({ queryKey: ck.events(shipment.id) });
      setDone(result);
      onDone?.(CANCEL_DONE_TEXT);
    },
    onError: (err) => setProblem(returnProblem(courierErrorOf(err))),
    onSettled: () => { sending.current = false; },
  });

  const submit = () => {
    if (sending.current) return;
    sending.current = true;
    setProblem(null);
    send.mutate();
  };

  if (done) {
    return (
      <ReturnsModal view="done" restoreFocus={restoreFocus} title={`Cancel request for ${shipment.invoice}`} onClose={onClose}>
        <p className="text-sm font-medium text-accent-700 dark:text-accent-400">{CANCEL_DONE_TEXT}</p>
        <Steps invoice={shipment.invoice} portalUrl={done.instructions.portalUrl} phone={done.instructions.phone} />
        <div className="flex justify-end"><button type="button" className={FOOT_MAIN} onClick={onClose}>Done</button></div>
      </ReturnsModal>
    );
  }

  return (
    <ReturnsModal restoreFocus={restoreFocus} title={`Cancel ${shipment.invoice}`} onClose={onClose}>
      <Steps invoice={shipment.invoice} {...PORTAL} />
      <div>
        <label htmlFor={`${baseId}-reason`} className={LABEL}>Reason</label>
        <textarea
          id={`${baseId}-reason`}
          rows={3}
          maxLength={CANCEL_REASON_MAX}
          value={reason}
          aria-describedby={`${baseId}-count`}
          onChange={(e) => setReason(e.target.value)}
          className={`${FIELD} py-2`}
        />
        <Counter id={`${baseId}-count`} value={reason} max={CANCEL_REASON_MAX} />
      </div>
      <p aria-live="polite" className="min-h-5 text-sm text-gray-600 dark:text-gray-300">{send.isPending ? "Recording the request…" : ""}</p>
      {problem ? <p role="alert" className={ALERT}>{problem}</p> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={FOOT_QUIET} onClick={onClose}>Keep shipment</button>
        <button type="button" className={FOOT_MAIN} disabled={send.isPending} onClick={submit}>I&rsquo;ve asked to cancel</button>
      </div>
    </ReturnsModal>
  );
}
