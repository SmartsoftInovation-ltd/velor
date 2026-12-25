import { useId, useMemo, useState } from "react";
import toast from "react-hot-toast";
import { FiAlertCircle, FiCheck, FiLoader, FiPackage } from "react-icons/fi";
import { courierErrorOf } from "./api";
import type { SectionValues } from "../../pages/Settings/StoreSettings/types";

export const BOOKING_DEFAULT_FIELDS = ["defaultNote", "defaultDeliveryType", "bookableFrom"] as const;

// Mirrors the backend pattern /^[^\r\n]{0,200}$/: one line, at most 200 characters
const NOTE_MAX = 200;

const DELIVERY_TYPES = [
  { value: "home", label: "Home delivery" },
  { value: "hub", label: "Hub pick-up" },
] as const;

const BOOKABLE_FROM = [
  { value: "confirmed", label: "Confirmed" },
  { value: "packaging", label: "Packaging" },
  { value: "courier_pending", label: "Courier pending" },
] as const;

type Draft = { defaultNote: string; defaultDeliveryType: string; bookableFrom: string };

const toDraft = (values: SectionValues): Draft => ({
  defaultNote: typeof values.defaultNote === "string" ? values.defaultNote : "",
  defaultDeliveryType: typeof values.defaultDeliveryType === "string" ? values.defaultDeliveryType : "home",
  bookableFrom: typeof values.bookableFrom === "string" ? values.bookableFrom : "confirmed",
});

const inputClass =
  "h-11 w-full rounded-xl border border-gray-200 bg-white px-3.5 text-sm text-gray-800 shadow-theme-xs placeholder:text-gray-400 transition-colors focus:border-accent-400 focus:outline-none focus:ring-3 focus:ring-accent-500/15 disabled:cursor-not-allowed disabled:bg-gray-50 disabled:text-gray-500 dark:border-gray-700 dark:bg-gray-900 dark:text-white/90 dark:placeholder:text-white/30 dark:disabled:bg-white/[0.03]";
const labelClass = "mb-1.5 block text-sm font-medium text-gray-700 dark:text-gray-300";

interface Props {
  values: SectionValues;
  canEdit: boolean;
  onSave: (patch: Record<string, unknown>) => Promise<void>;
  /** The server lets this seller edit the auto-status flag (its own field, not part of the defaults form) */
  showAutoStatus?: boolean;
}

// Booking itself never moves the order: the first change comes when Steadfast reports the parcel
// moving (courierOrderStatus TARGET; awaiting confirmation, exceptions and cancels move nothing)
export const AUTO_STATUS_MAPPING = "In transit or on hold → Shipped · Delivered / partly delivered → Delivered. Only moves an order forward, never to Cancelled, and never changes one your staff changed.";

/**
 * Q3: copy Steadfast's progress onto the order. Off until the seller turns it on, and saved the
 * moment it is switched, on its own, so it never rides along with the defaults form.
 */
const AutoStatusSwitch = ({ checked, canEdit, onSave }: { checked: boolean; canEdit: boolean; onSave: Props["onSave"] }) => {
  const uid = useId();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const toggle = async () => {
    setSaving(true);
    setError("");
    try {
      await onSave({ autoUpdateOrderStatus: !checked });
    } catch (err) {
      setError(courierErrorOf(err).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="space-y-2 border-t border-gray-100 pt-6 dark:border-gray-800">
      <div className="flex items-center justify-between gap-4">
        <label htmlFor={`${uid}-auto`} className="text-sm font-medium text-gray-700 dark:text-gray-300">Update order status from Steadfast</label>
        <button
          id={`${uid}-auto`}
          type="button"
          role="switch"
          aria-checked={checked}
          aria-describedby={`${uid}-auto-help`}
          disabled={!canEdit || saving}
          onClick={toggle}
          className={`relative h-6 w-11 shrink-0 rounded-full transition focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-accent-500/30 disabled:cursor-not-allowed disabled:opacity-60 ${checked ? "bg-accent-500" : "bg-gray-200 dark:bg-white/10"}`}
        >
          <span aria-hidden className={`absolute left-0.5 top-0.5 size-5 rounded-full bg-white shadow transition ${checked ? "translate-x-5" : ""}`} />
        </button>
      </div>
      <p id={`${uid}-auto-help`} className="text-xs text-gray-500 dark:text-gray-400">{AUTO_STATUS_MAPPING}</p>
      {error && (
        <p role="alert" className="flex items-start gap-2 text-sm text-error-700 dark:text-error-400">
          <FiAlertCircle aria-hidden className="mt-0.5 size-4 shrink-0" />
          {error}
        </p>
      )}
    </div>
  );
};

/**
 * What every new Steadfast booking starts with. Only changed fields are sent,
 * so saving the note never rewrites a delivery type someone else just changed.
 */
const BookingDefaultsCard = ({ values, canEdit, onSave, showAutoStatus = false }: Props) => {
  const saved = useMemo(() => toDraft(values), [values]);
  // Only the fields the seller touched; every other field follows the saved
  // values, so a refetch or socket push of another admin's change shows up
  // here and is never sent back as if it were an edit.
  const [edits, setEdits] = useState<Partial<Draft>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const draft: Draft = { ...saved, ...edits };

  // The server trims strings, so diff and send what it will store
  const patch = useMemo(
    () => Object.fromEntries(
      BOOKING_DEFAULT_FIELDS.filter((name) => name in edits)
        .map((name) => [name, name === "defaultNote" ? (edits[name] ?? "").trim() : edits[name]] as const)
        .filter(([name, value]) => value !== saved[name]),
    ),
    [edits, saved],
  );
  const dirty = Object.keys(patch).length > 0;

  const set = (name: keyof Draft, value: string) => {
    setEdits((prev) => ({ ...prev, [name]: value }));
    setError("");
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!dirty) return;
    setSaving(true);
    setError("");
    try {
      await onSave(patch);
      // The parent has stored the server's answer; show that, not the typed text
      setEdits({});
      toast.success("Booking defaults saved");
    } catch (err) {
      setError(courierErrorOf(err).message);
    } finally {
      setSaving(false);
    }
  };

  // useId keeps two cards on one page from sharing ids
  const uid = useId();
  const noteId = `${uid}-note`;
  const errorId = `${uid}-error`;
  const titleId = `${uid}-title`;
  const legendId = `${uid}-delivery`;
  const bookableId = `${uid}-bookable`;
  const noteDescribedBy = [`${noteId}-help`, `${noteId}-count`, error ? errorId : ""].filter(Boolean).join(" ");

  return (
    <form
      onSubmit={save}
      aria-labelledby={titleId}
      className="overflow-hidden rounded-2xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-white/[0.03]"
    >
      <div className="flex items-start gap-3 border-b border-gray-100 px-6 py-5 dark:border-gray-800">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-gray-100 text-lg text-gray-600 dark:bg-white/5 dark:text-gray-300">
          <FiPackage aria-hidden />
        </span>
        <div>
          <h3 id={titleId} className="text-base font-semibold text-gray-900 dark:text-white/90">Booking defaults</h3>
          <p className="text-sm text-gray-500 dark:text-gray-400">What every new Steadfast booking starts with</p>
        </div>
      </div>

      <div className="space-y-6 px-6 py-6">
        <div>
          <label htmlFor={noteId} className={labelClass}>Default note</label>
          <input
            id={noteId}
            type="text"
            maxLength={NOTE_MAX}
            className={inputClass}
            value={draft.defaultNote}
            disabled={!canEdit}
            placeholder="Handle with care"
            aria-describedby={noteDescribedBy}
            aria-invalid={error ? true : undefined}
            // A text input drops newlines already; this also covers a pasted \r
            onChange={(e) => set("defaultNote", e.target.value.replace(/[\r\n]/g, " ").slice(0, NOTE_MAX))}
          />
          <div className="mt-1.5 flex items-start justify-between gap-4 text-xs text-gray-500 dark:text-gray-400">
            <p id={`${noteId}-help`}>Added before the order's own note</p>
            <p id={`${noteId}-count`} className="shrink-0 font-mono tabular-nums">
              {draft.defaultNote.length}/{NOTE_MAX}
            </p>
          </div>
        </div>

        <fieldset role="radiogroup" aria-labelledby={legendId}>
          <legend id={legendId} className={labelClass}>Delivery type</legend>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {DELIVERY_TYPES.map((option) => (
              <label
                key={option.value}
                className="flex h-11 cursor-pointer items-center gap-2.5 rounded-xl border border-gray-200 px-3.5 text-sm text-gray-700 transition-colors has-[:checked]:border-accent-400 has-[:checked]:bg-accent-25 has-[:checked]:text-gray-900 has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-accent-500/20 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60 dark:border-gray-700 dark:text-gray-300 dark:has-[:checked]:border-accent-500/40 dark:has-[:checked]:bg-accent-500/10 dark:has-[:checked]:text-white/90"
              >
                <input
                  type="radio"
                  name={`${uid}-deliveryType`}
                  value={option.value}
                  checked={draft.defaultDeliveryType === option.value}
                  disabled={!canEdit}
                  onChange={() => set("defaultDeliveryType", option.value)}
                  className="size-4 accent-accent-500 focus:outline-none"
                />
                {option.label}
              </label>
            ))}
          </div>
        </fieldset>

        <div>
          <label htmlFor={bookableId} className={labelClass}>Book orders from</label>
          <select
            id={bookableId}
            className={inputClass}
            value={draft.bookableFrom}
            disabled={!canEdit}
            onChange={(e) => set("bookableFrom", e.target.value)}
          >
            {BOOKABLE_FROM.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </div>

        {error && (
          <div
            id={errorId}
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-error-200 bg-error-50 px-4 py-3 text-sm text-error-700 dark:border-error-500/30 dark:bg-error-500/10 dark:text-error-400"
          >
            <FiAlertCircle aria-hidden className="mt-0.5 size-4 shrink-0" />
            {error}
          </div>
        )}

        {showAutoStatus && <AutoStatusSwitch checked={values.autoUpdateOrderStatus === true} canEdit={canEdit} onSave={onSave} />}
      </div>

      {canEdit && (
        <div className="flex items-center justify-end gap-3 border-t border-gray-100 bg-gray-50/80 px-6 py-4 dark:border-gray-800 dark:bg-white/[0.02]">
          {dirty && <span className="hidden text-xs font-medium text-warning-600 sm:inline">Unsaved changes</span>}
          <button
            type="submit"
            disabled={!dirty || saving}
            className="inline-flex h-11 items-center gap-2 rounded-xl bg-accent-500 px-5 text-sm font-semibold text-white transition-colors hover:bg-accent-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-accent-500/30 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving ? <FiLoader aria-hidden className="size-4 animate-spin" /> : <FiCheck aria-hidden className="size-4" />}
            {saving ? "Saving…" : "Save defaults"}
          </button>
        </div>
      )}
    </form>
  );
};

export default BookingDefaultsCard;
