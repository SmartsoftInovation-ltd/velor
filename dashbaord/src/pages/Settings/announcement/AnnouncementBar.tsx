import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { FaArrowLeft } from "react-icons/fa";
import { useNavigate } from "react-router";
import ComponentCard from "../../../components/common/ComponentCard";
import PageBreadcrumb from "../../../components/common/PageBreadCrumb";
import PageMeta from "../../../components/common/PageMeta";
import Button from "../../../components/ui/button/Button";
import axiosSecure from "../../../hooks/useAxiosSecure";
import { usePermission } from "../../../hooks/usePermission";
import { showApiError } from "../../../utils/apiError";

const ANNOUNCEMENT_MAX = 120;

type Bar = { enabled: boolean; text: string };
const EMPTY: Bar = { enabled: false, text: "" };

/** The strip above the website's header: one short line, on or off. One per store. */
const AnnouncementBar = () => {
  const navigate = useNavigate();
  const canEdit = usePermission("site-information", "edit");
  const [bar, setBar] = useState<Bar>(EMPTY);
  const [saved, setSaved] = useState<Bar>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    axiosSecure
      .get("/siteinformation/announcement")
      .then((res) => {
        if (!active) return;
        const stored = { enabled: Boolean(res.data?.data?.enabled), text: res.data?.data?.text ?? "" };
        setBar(stored);
        setSaved(stored);
      })
      .catch((error) => showApiError(error, "Failed to load the announcement bar"))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, []);

  const text = bar.text.trim();
  const changed = bar.enabled !== saved.enabled || text !== saved.text;
  const missingText = bar.enabled && !text;

  const save = async () => {
    setSaving(true);
    try {
      const res = await axiosSecure.put("/siteinformation/announcement", { enabled: bar.enabled, text });
      const stored = { enabled: Boolean(res.data?.data?.enabled), text: res.data?.data?.text ?? "" };
      setBar(stored);
      setSaved(stored);
      toast.success(stored.enabled ? "Announcement bar is on" : "Announcement bar saved");
    } catch (error) {
      showApiError(error, "Failed to save the announcement bar");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <PageMeta title="Announcement Bar" description="The line shown above the website's header" />
      <PageBreadcrumb
        pageTitle="Announcement Bar"
        className="mb-3"
        hideTitle
        actions={
          <Button
            onClick={() => navigate(-1)}
            size="sm"
            variant="outline"
            className="size-9 p-0 rounded-md !border-accent-100 !bg-accent-50 hover:!bg-accent-100 !text-accent-600 dark:!border-accent-500/20 dark:!bg-accent-500/15 dark:!text-accent-400 transition-all active:scale-90"
            title="Go Back"
            aria-label="Go Back"
          >
            <FaArrowLeft className="size-3.5" />
          </Button>
        }
      />
      <ComponentCard title="Announcement Bar" desc="A short line above your website's header, on every page. Good for offers and notices.">
        {loading ? (
          <div className="h-32 animate-pulse rounded-xl bg-gray-100 dark:bg-white/5" />
        ) : (
          <div className="max-w-2xl space-y-5">
            <label className="flex cursor-pointer items-center justify-between gap-3">
              <span className="text-sm font-medium text-gray-800 dark:text-gray-200">Show on the website</span>
              <input
                type="checkbox"
                role="switch"
                aria-label="Show on the website"
                className="peer sr-only"
                checked={bar.enabled}
                disabled={!canEdit}
                onChange={(e) => setBar((b) => ({ ...b, enabled: e.target.checked }))}
              />
              <span
                aria-hidden="true"
                className="relative h-5 w-9 shrink-0 rounded-full bg-gray-200 transition peer-checked:bg-accent-500 dark:bg-gray-700 peer-focus-visible:ring-2 peer-focus-visible:ring-accent-500/30 after:absolute after:left-0.5 after:top-0.5 after:size-4 after:rounded-full after:bg-white after:shadow-sm after:transition peer-checked:after:translate-x-4"
              />
            </label>

            <div>
              <label htmlFor="announcement-text" className="mb-1.5 block text-sm font-medium text-gray-700 dark:text-gray-300">
                Text
              </label>
              <input
                id="announcement-text"
                className="h-11 w-full rounded-lg border border-gray-300 bg-transparent px-4 text-sm text-gray-800 placeholder:text-gray-400 focus:border-accent-500 focus:outline-none focus:ring-3 focus:ring-accent-500/20 dark:border-gray-700 dark:text-white/90"
                placeholder="Free delivery on orders over ৳2,000"
                maxLength={ANNOUNCEMENT_MAX}
                value={bar.text}
                readOnly={!canEdit}
                onChange={(e) => setBar((b) => ({ ...b, text: e.target.value }))}
              />
              <p className="mt-1 flex justify-between text-xs text-gray-500 dark:text-gray-400">
                <span>{missingText ? "Write the text to turn the bar on." : ""}</span>
                <span>
                  {bar.text.length}/{ANNOUNCEMENT_MAX}
                </span>
              </p>
            </div>

            {/* What shoppers will see */}
            {text && (
              <div>
                <p className="mb-1.5 text-xs font-medium text-gray-500 dark:text-gray-400">Preview</p>
                <p className={`rounded-md bg-accent-500 px-4 py-2 text-center text-sm font-medium text-white ${bar.enabled ? "" : "opacity-40"}`}>
                  {text}
                </p>
              </div>
            )}
          </div>
        )}
        {canEdit && (
          <div className="mt-4 flex items-center justify-end gap-3">
            {changed && <span className="text-xs text-gray-500 dark:text-gray-400">Unsaved changes</span>}
            <Button
              onClick={save}
              disabled={loading || saving || !changed || missingText}
              className="!bg-accent-500 hover:!bg-accent-600 !text-white font-semibold text-sm px-5 py-2 rounded disabled:opacity-60"
            >
              {saving ? "Saving…" : "Save"}
            </Button>
          </div>
        )}
      </ComponentCard>
    </>
  );
};

export default AnnouncementBar;
