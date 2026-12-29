import { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import { FaEnvelope, FaSearch, FaTimes } from "react-icons/fa";
import { MdDelete } from "react-icons/md";
import axiosSecure from "../../../hooks/useAxiosSecure";
import { usePermission } from "../../../hooks/usePermission";
import useIsMobile from "../../../hooks/useIsMobile";
import ListEmptyState from "../../common/ListEmptyState";
import MobileCardList from "../../common/MobileCardList";
import MobileCardRow from "../../common/MobileCardRow";
import { showApiError } from "../../../utils/apiError";

export interface NewsletterSubscriber {
  _id: string;
  email: string;
  createdAt: string;
}

const PAGE_SIZE = 20;

const formatDate = (value?: string) => {
  const d = value ? new Date(value) : null;
  if (!d || Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
};
const formatTime = (value?: string) => {
  const d = value ? new Date(value) : null;
  if (!d || Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true });
};

const DELETE =
  "shine flex size-10 items-center justify-center !rounded border-none p-0 transition-all active:scale-90 !bg-error-50 !text-error-600 hover:!bg-error-100 dark:!bg-error-500/15 dark:!text-error-400 dark:hover:!bg-error-500/25";

/**
 * Emails shoppers left in the website footer's Subscribe box, newest first.
 * Staff can search by email and remove an address.
 */
const NewsletterSubscriberTable = () => {
  const isMobile = useIsMobile();
  const canDelete = usePermission("site-information", "delete");

  const [items, setItems] = useState<NewsletterSubscriber[]>([]);
  const [searchTerm, setSearchTerm] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Wait for typing to pause before asking the server
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchTerm.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      const res = await axiosSecure.get("/newsletter-subscribers", { params: { page, search: search || undefined } });
      const data = res.data?.data;
      setItems(data?.items || []);
      setTotal(data?.total || 0);
      setTotalPages(data?.totalPages || 1);
    } catch (error) {
      showApiError(error, "Failed to load subscribers.");
    } finally {
      setLoading(false);
    }
  }, [page, search]);

  useEffect(() => { load(); }, [load]);

  const confirmDelete = async () => {
    if (!deleteId) return;
    try {
      setBusy(true);
      await axiosSecure.delete(`/newsletter-subscribers/${deleteId}`);
      toast.success("Subscriber deleted.");
      setDeleteId(null);
      load();
    } catch (error) {
      showApiError(error, "Failed to delete the subscriber.");
    } finally {
      setBusy(false);
    }
  };

  const actions = (s: NewsletterSubscriber) =>
    canDelete ? (
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => setDeleteId(s._id)} className={`${DELETE} max-md:size-11`} title="Delete" aria-label={`Delete ${s.email}`}>
          <MdDelete className="size-5" />
        </button>
      </div>
    ) : (
      <span className="text-xs text-gray-400">—</span>
    );

  const serial = (idx: number) => `#${(page - 1) * PAGE_SIZE + idx + 1}`;

  const pager = totalPages > 1 && (
    <div className="flex items-center gap-2">
      <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="rounded px-2 py-1 hover:bg-gray-100 disabled:opacity-40 max-md:min-h-10 max-md:px-3 dark:hover:bg-white/5">Prev</button>
      <span>Page {page} of {totalPages}</span>
      <button type="button" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} className="rounded px-2 py-1 hover:bg-gray-100 disabled:opacity-40 max-md:min-h-10 max-md:px-3 dark:hover:bg-white/5">Next</button>
    </div>
  );

  return (
    <div className="w-full space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="group relative min-w-52 flex-1">
          <FaSearch className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-gray-400 transition-colors group-focus-within:text-accent-500" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search by email…"
            aria-label="Search by email"
            className="w-full rounded-xl border border-gray-200 bg-gray-50 py-3 pl-11 pr-10 text-base text-gray-800 outline-none transition-all placeholder:text-gray-400 focus:border-accent-500 focus:bg-white focus:ring-2 focus:ring-accent-500/20 md:text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white dark:focus:bg-gray-900"
          />
          {searchTerm && (
            <button
              type="button"
              onClick={() => setSearchTerm("")}
              aria-label="Clear search"
              className="absolute right-4 top-1/2 -translate-y-1/2 text-gray-400 transition-colors hover:text-red-500"
            >
              <FaTimes className="size-3.5" />
            </button>
          )}
        </div>
      </div>

      {loading && <p className="py-10 text-center text-sm text-gray-500">Loading…</p>}

      {!loading && items.length === 0 && (
        <ListEmptyState
          icon={<FaEnvelope />}
          title={search ? "No subscriber matches that email" : "No subscribers yet"}
          hint="Emails shoppers enter in the website footer's Subscribe box show up here."
        />
      )}

      {!loading && items.length > 0 && isMobile ? (
        <div className="space-y-3">
          <MobileCardList
            items={items}
            getKey={(s) => s._id}
            emptyMessage="No subscribers"
            renderCard={(s, idx) => (
              <div className="space-y-1">
                <div className="mb-2 flex items-center justify-between gap-3 border-b border-gray-100 pb-2 dark:border-white/[0.05]">
                  <p className="min-w-0 truncate text-sm font-bold text-gray-800 dark:text-white/90">{s.email}</p>
                  <span className="rounded-md bg-accent-50 px-2 py-0.5 font-mono text-xs font-semibold text-accent-700 dark:bg-accent-500/15 dark:text-accent-400">{serial(idx)}</span>
                </div>
                <MobileCardRow label="Subscribed At">
                  <span className="block">{formatDate(s.createdAt)}</span>
                  <span className="block text-[11px] text-gray-400 dark:text-gray-500">{formatTime(s.createdAt)}</span>
                </MobileCardRow>
                {canDelete && <div className="pt-2">{actions(s)}</div>}
              </div>
            )}
          />
          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-gray-400">
            <span>{total} subscriber{total !== 1 ? "s" : ""}</span>
            {pager}
          </div>
        </div>
      ) : !loading && items.length > 0 ? (
        <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white dark:border-white/[0.05] dark:bg-white/[0.03]">
          <table className="w-full min-w-[640px]" style={{ tableLayout: "fixed", borderCollapse: "collapse" }}>
            <colgroup>
              <col style={{ width: "100px" }} />
              <col />
              <col style={{ width: "180px" }} />
              <col style={{ width: "100px" }} />
            </colgroup>
            <thead>
              <tr className="border-b border-gray-100 dark:border-white/[0.05]">
                {["Serial ID", "Email", "Subscribed At", "Actions"].map((h) => (
                  <th key={h} className="px-3 py-3 text-left text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {items.map((s, idx) => (
                <tr key={s._id} className="border-b border-gray-100 transition-colors hover:bg-gray-50 dark:border-white/[0.05] dark:hover:bg-white/[0.02]">
                  <td className="px-3 py-3">
                    <span className="rounded-md bg-accent-50 px-2 py-0.5 font-mono text-xs font-semibold text-accent-700 dark:bg-accent-500/15 dark:text-accent-400">{serial(idx)}</span>
                  </td>
                  <td className="px-3 py-3 text-sm">
                    <a href={`mailto:${s.email}`} className="block truncate font-medium text-gray-800 hover:text-accent-600 dark:text-white dark:hover:text-accent-400">{s.email}</a>
                  </td>
                  <td className="px-3 py-3">
                    <p className="text-xs font-semibold text-gray-600 dark:text-gray-300">{formatDate(s.createdAt)}</p>
                    <p className="text-[11px] text-gray-400 dark:text-gray-500">{formatTime(s.createdAt)}</p>
                  </td>
                  <td className="px-3 py-3">{actions(s)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex items-center justify-between border-t border-gray-100 px-4 py-2 text-xs text-gray-400 dark:border-white/[0.05]">
            <span>{total} subscriber{total !== 1 ? "s" : ""}</span>
            {pager}
          </div>
        </div>
      ) : null}

      {deleteId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div role="dialog" aria-modal="true" className="mx-4 w-full max-w-sm rounded-xl bg-white p-6 shadow-xl dark:bg-gray-800">
            <h3 className="mb-2 text-lg font-semibold text-gray-800 dark:text-white">Delete Subscriber</h3>
            <p className="mb-6 text-sm text-gray-600 dark:text-gray-300">Are you sure? This action cannot be undone.</p>
            <div className="flex justify-end gap-3">
              <button type="button" onClick={() => setDeleteId(null)} className="shine rounded-md border border-gray-300 px-4 py-2 text-sm text-gray-700 hover:bg-gray-100 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700">Cancel</button>
              <button type="button" onClick={confirmDelete} disabled={busy} className="shine rounded-md bg-error-500 px-4 py-2 text-sm font-semibold text-white hover:bg-error-600 disabled:opacity-50">{busy ? "Deleting…" : "Yes, Delete"}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default NewsletterSubscriberTable;
