import { useQuery } from "@tanstack/react-query";
import { courierApi, courierErrorOf } from "../api";
import { takaRounded } from "../money";
import { ck } from "../queryKeys";
import ReturnsModal, { ALERT, FOOT_QUIET, shortText } from "../returns/returnsUi";
import DateTimeStamp from "../DateTimeStamp";
import { HEAD, MONO, NUM, Pill, StatusPill } from "./financeUi";

const money = (n: number | null) => (n === null ? "—" : takaRounded(n));

/** One Steadfast payment: its totals and the parcels it paid for, each matched to our shipment where we can */
export default function PayoutDetailModal({ paymentId, onClose }: { paymentId: string; onClose: () => void }) {
  const { data, isPending, isError, error, refetch } = useQuery({
    queryKey: ck.payout(paymentId), queryFn: () => courierApi.payout(paymentId), staleTime: 30_000,
  });

  return (
    <ReturnsModal title={`Payout ${shortText(paymentId, 60)}`} onClose={onClose}>
      {isPending ? (
        <div role="status" aria-busy="true" aria-label="Loading payout" className="h-32 animate-pulse rounded-lg bg-gray-100 dark:bg-white/5" />
      ) : isError ? (
        <div role="alert" className={`${ALERT} flex items-center justify-between gap-3`}>
          <span>{shortText(courierErrorOf(error).message || "Could not load this payout.")}</span>
          <button type="button" onClick={() => refetch()} className={FOOT_QUIET}>Try again</button>
        </div>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
            <div><dt className={HEAD}>Amount</dt><dd className={NUM}>{money(data.payout.amount)}</dd></div>
            <div><dt className={HEAD}>Charges</dt><dd className={NUM}>{money(data.payout.charges)}</dd></div>
            <div><dt className={HEAD}>Paid to you</dt><dd className={`${NUM} font-semibold`}>{money(data.payout.total)}</dd></div>
            <div><dt className={HEAD}>Method</dt><dd className="truncate text-gray-800 dark:text-white/90">{data.payout.method ? shortText(data.payout.method, 40) : "—"}</dd></div>
            <div>
              <dt className={HEAD}>Status</dt>
              <dd className="mt-0.5"><Pill tone={data.payout.status === "paid" ? "success" : "warning"}>{data.payout.status === "paid" ? "Paid" : "Ready"}</Pill></dd>
            </div>
            <div><dt className={HEAD}>Paid at</dt><dd className="text-gray-800 dark:text-white/90"><DateTimeStamp iso={data.payout.paidAt} className="text-sm" /></dd></div>
          </dl>

          {data.parcels.length === 0 ? (
            <p className="text-sm text-gray-500 dark:text-gray-400">Steadfast sent no parcel list for this payment.</p>
          ) : (
            <div className="max-h-72 overflow-auto rounded-lg border border-gray-200 dark:border-gray-800">
              <table className="w-full min-w-[26rem] text-left">
                <caption className="sr-only">Parcels paid in this payout</caption>
                <thead className="sticky top-0 bg-gray-50 dark:bg-gray-900">
                  <tr>
                    <th scope="col" className={`${HEAD} px-3 py-2`}>Invoice</th>
                    <th scope="col" className={`${HEAD} px-3 py-2 text-right`}>COD</th>
                    <th scope="col" className={`${HEAD} px-3 py-2 text-right`}>Charge</th>
                    <th scope="col" className={`${HEAD} px-3 py-2`}>Shipment</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-white/[0.06]">
                  {data.parcels.map((p, i) => (
                    <tr key={`${p.invoice ?? p.consignmentId ?? "row"}-${i}`}>
                      <td className="max-w-[9rem] px-3 py-2"><p className={MONO}>{p.invoice ? shortText(p.invoice, 40) : "—"}</p></td>
                      <td className={`${NUM} px-3 py-2 text-right`}>{money(p.codAmount)}</td>
                      <td className={`${NUM} px-3 py-2 text-right`}>{money(p.charge)}</td>
                      <td className="px-3 py-2">{p.shipment ? <StatusPill status={p.shipment.status} /> : <span className="text-sm text-gray-500 dark:text-gray-400">Not matched</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      <div className="flex justify-end"><button type="button" onClick={onClose} className={FOOT_QUIET}>Close</button></div>
    </ReturnsModal>
  );
}
