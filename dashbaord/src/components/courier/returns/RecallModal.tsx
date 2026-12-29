import { useId, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { courierApi, courierErrorOf } from "../api";
import { ck } from "../queryKeys";
import type { Shipment } from "../types";
import ReturnsModal, { ALERT, Counter, FIELD, FOOT_MAIN, FOOT_QUIET, LABEL, returnProblem, shortText } from "./returnsUi";

export const RECALL_REASON_MAX = 500;
export const RECALL_SENT_TEXT = "Recall requested";
// A timeout or a 5xx: the request may or may not have reached Steadfast, so we never say it did
export const RECALL_UNCONFIRMED_TEXT = "Recall requested. Waiting for Steadfast to confirm; we'll check tonight.";

type Props = { shipment: Shipment; onClose: () => void; onDone?: (text: string) => void; restoreFocus?: () => HTMLElement | null };

/** Asks Steadfast to bring an undelivered parcel back. A refusal keeps the dialog open with Steadfast's reason. */
export default function RecallModal({ shipment, onClose, onDone, restoreFocus }: Props) {
  const queryClient = useQueryClient();
  const baseId = useId();
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const sending = useRef(false);

  const send = useMutation({
    mutationFn: () => courierApi.recall(shipment.id, reason.trim()),
    onSuccess: (result) => {
      queryClient.setQueryData(ck.shipment(shipment.id), result.shipment);
      queryClient.invalidateQueries({ queryKey: ck.shipmentsAll() });
      queryClient.invalidateQueries({ queryKey: ck.countsAll() });
      queryClient.invalidateQueries({ queryKey: ck.returnsAll() });
      queryClient.invalidateQueries({ queryKey: ck.events(shipment.id) });
      onDone?.(result.outcome === "unconfirmed" ? RECALL_UNCONFIRMED_TEXT : RECALL_SENT_TEXT);
      onClose();
    },
    onError: (err) => {
      const e = courierErrorOf(err);
      if (e.code === "RECALL_NOT_ALLOWED") {
        const why = typeof e.data?.reason === "string" ? shortText(e.data.reason.trim()) : "";
        setProblem(why ? `Steadfast can't recall this parcel: ${why}` : "Steadfast can't recall this parcel.");
      } else {
        setProblem(returnProblem(e));
      }
    },
    onSettled: () => { sending.current = false; },
  });

  const submit = () => {
    if (sending.current) return;
    sending.current = true;
    setProblem(null);
    send.mutate();
  };

  return (
    <ReturnsModal restoreFocus={restoreFocus} title={`Recall ${shipment.invoice}`} onClose={onClose}>
      <p className="text-sm text-gray-700 dark:text-gray-300">Ask Steadfast to bring this parcel back before it&rsquo;s delivered.</p>
      <div>
        <label htmlFor={`${baseId}-reason`} className={LABEL}>Reason</label>
        <textarea
          id={`${baseId}-reason`}
          rows={3}
          maxLength={RECALL_REASON_MAX}
          value={reason}
          aria-describedby={`${baseId}-count`}
          onChange={(e) => setReason(e.target.value)}
          className={`${FIELD} py-2`}
        />
        <Counter id={`${baseId}-count`} value={reason} max={RECALL_REASON_MAX} />
      </div>
      <p aria-live="polite" className="min-h-5 text-sm text-gray-600 dark:text-gray-300">{send.isPending ? "Sending the request to Steadfast…" : ""}</p>
      {problem ? <p role="alert" className={ALERT}>{problem}</p> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={FOOT_QUIET} onClick={onClose}>Keep delivering</button>
        <button type="button" className={FOOT_MAIN} disabled={send.isPending} onClick={submit}>Recall parcel</button>
      </div>
    </ReturnsModal>
  );
}
