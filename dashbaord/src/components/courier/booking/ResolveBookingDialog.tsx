import { useId, useRef, useState } from "react";
import toast from "react-hot-toast";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FiCopy } from "react-icons/fi";
import { courierApi, courierErrorOf } from "../api";
import type { ResolveBody } from "../api";
import { useCopyCode } from "../hooks/useCopyCode";
import { ck } from "../queryKeys";
import { problemText, providerName, unknownBookingLabel } from "../shipmentMeta";
import ReturnsModal, { ALERT, FIELD, FIELD_ERROR, FOOT_MAIN, FOOT_QUIET } from "../returns/returnsUi";
import type { Shipment } from "../types";

type Props = { shipment: Shipment; onClose: () => void; onResolved: (s: Shipment) => void };
type Choice = "found" | "again";

// Pathao consignment ids look like DL121224VS8TTJ; the server checks the rest against the courier
const CONSIGNMENT = /^[\w-]{4,40}$/;

const pad = (n: number) => String(n).padStart(2, "0");
const hhmm = (iso: unknown) => {
  const d = typeof iso === "string" ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : null;
};

const radioRow =
  "flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg border px-3.5 py-2 text-sm transition-colors has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-accent-500/30";
const radioOn = "border-accent-400 bg-accent-50/60 text-gray-900 dark:border-accent-500/40 dark:bg-accent-500/10 dark:text-white/90";
const radioOff = "border-gray-200 text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-white/5";

/**
 * An unconfirmed booking (PFR-SH6): staff looked the merchant order id up in the courier's portal.
 * Found → its consignment id finishes the shipment; not there → it is booked again once, same invoice.
 */
export default function ResolveBookingDialog({ shipment, onClose, onResolved }: Props) {
  const queryClient = useQueryClient();
  const id = useId();
  const label = providerName(shipment.provider);
  // A consignment id the courier gave but we failed to save (review H2): it is the answer
  const kept = shipment.pendingConsignmentId ?? null;
  const [choice, setChoice] = useState<Choice | null>(kept ? "found" : null);
  const [consignment, setConsignment] = useState(kept ?? "");
  const [idError, setIdError] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const sending = useRef(false);
  const { note: copyNote, copy } = useCopyCode();

  const send = useMutation({
    mutationFn: (body: ResolveBody) => courierApi.resolve(shipment.id, body),
    onSuccess: (result) => {
      queryClient.setQueryData(ck.shipment(shipment.id), result.shipment);
      if (result.httpStatus === 202) toast(unknownBookingLabel(shipment.provider));
      onResolved(result.shipment);
      onClose();
    },
    onError: (err) => {
      const e = courierErrorOf(err);
      if (e.code === "RESOLVE_MISMATCH") setIdError(e.message);
      else if (e.code === "CONSIGNMENT_TAKEN") setIdError("Another shipment already has this consignment id.");
      else if (e.code === "CONSIGNMENT_KNOWN") {
        const known = typeof e.data?.consignmentId === "string" ? e.data.consignmentId : "";
        setChoice("found");
        if (known) setConsignment(known);
        setProblem(`${label} already booked this parcel${known ? ` as consignment ${known}` : ""}. Confirm it with I found it.`);
      }
      else if (e.code === "RESOLVE_TOO_EARLY") {
        const at = hhmm(e.data?.retryAt);
        setProblem(`You can book again${at ? ` at ${at}` : " later"}. ${label} may still confirm it.`);
      } else setProblem(problemText(e));
    },
    onSettled: () => {
      sending.current = false;
      for (const queryKey of [ck.shipment(shipment.id), ck.attentionAll(), ck.countsAll(), ck.byOrder(shipment.orderId)]) {
        void queryClient.invalidateQueries({ queryKey });
      }
    },
  });

  const submit = () => {
    if (sending.current || !choice) return;
    setProblem(null);
    if (choice === "found") {
      const value = consignment.trim();
      if (!value) return setIdError(`Enter the consignment id from the ${label} portal`);
      if (!CONSIGNMENT.test(value)) return setIdError("A consignment id is 4–40 letters, digits, dashes or underscores");
      setIdError(null);
      sending.current = true;
      send.mutate({ found: true, consignmentId: value });
      return;
    }
    sending.current = true;
    send.mutate({ found: false });
  };

  const sentAt = hhmm(shipment.createdAt);
  const idErrorId = `${id}-id-error`;

  return (
    <ReturnsModal title={`${label} did not confirm ${shipment.invoice}`} onClose={onClose}>
      <p className="text-sm text-gray-700 dark:text-gray-300">
        {kept
          ? `${label} booked this parcel as consignment ${kept}, but saving it failed.`
          : `We sent this order to ${label}${sentAt ? ` at ${sentAt}` : ""} but got no answer.`}
      </p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-gray-50 px-3.5 py-2.5 text-sm dark:bg-white/[0.03]">
        <span className="text-gray-600 dark:text-gray-400">{`Search the ${label} portal for merchant order id`}</span>
        <code className="font-mono font-semibold text-gray-900 tabular-nums dark:text-white/90">{shipment.invoice}</code>
        <button
          type="button"
          onClick={() => copy(shipment.invoice)}
          aria-label={`Copy ${shipment.invoice}`}
          className="ml-auto inline-flex h-9 items-center gap-1.5 rounded px-2.5 text-xs font-semibold text-accent-700 transition-colors hover:bg-accent-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500 dark:text-accent-400 dark:hover:bg-accent-500/15"
        >
          <FiCopy className="size-3.5" aria-hidden="true" />
          Copy
        </button>
        <span role="status" className="sr-only">{copyNote}</span>
      </div>

      <fieldset className="space-y-2" disabled={send.isPending}>
        <legend className="sr-only">What did you find?</legend>
        <label className={`${radioRow} ${choice === "found" ? radioOn : radioOff}`}>
          <input type="radio" name={`${id}-choice`} checked={choice === "found"} onChange={() => setChoice("found")} className="size-4 accent-accent-500" />
          I found it — consignment id
        </label>
        {choice === "found" ? (
          <div className="pl-1">
            <label htmlFor={`${id}-cid`} className="sr-only">Consignment id</label>
            <input
              id={`${id}-cid`}
              type="text"
              autoComplete="off"
              spellCheck={false}
              value={consignment}
              placeholder="DL121224VS8TTJ"
              onChange={(e) => { setConsignment(e.target.value); setIdError(null); }}
              aria-invalid={idError ? true : undefined}
              aria-describedby={idError ? idErrorId : undefined}
              className={`${FIELD} h-11 font-mono tabular-nums aria-invalid:border-error-300`}
            />
            {idError ? <p id={idErrorId} className={FIELD_ERROR}>{idError}</p> : null}
          </div>
        ) : null}
        <label className={`${radioRow} ${choice === "again" ? radioOn : radioOff}`}>
          <input type="radio" name={`${id}-choice`} checked={choice === "again"} onChange={() => setChoice("again")} className="size-4 accent-accent-500" />
          {`It is not in ${label} — book it again`}
        </label>
      </fieldset>

      <p aria-live="polite" className="min-h-5 text-sm text-gray-600 dark:text-gray-300">
        {send.isPending ? (choice === "found" ? `Checking the consignment with ${label}…` : `Booking with ${label}…`) : ""}
      </p>
      {problem ? <p role="alert" className={ALERT}>{problem}</p> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={FOOT_QUIET} onClick={onClose}>Cancel</button>
        <button type="button" className={FOOT_MAIN} disabled={!choice || send.isPending} onClick={submit}>Confirm</button>
      </div>
    </ReturnsModal>
  );
}
