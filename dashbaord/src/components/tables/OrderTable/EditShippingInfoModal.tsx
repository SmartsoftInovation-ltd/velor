import { useEffect, useState } from "react";
import { Modal } from "../../ui/modal";
import { showApiError } from "../../../utils/apiError";

export type ShippingFields = {
  fullName?: string;
  phone?: string;
  email?: string;
  address?: string;
  city?: string;
  note?: string;
};

type Field = { key: keyof ShippingFields; label: string; type?: string; wide?: boolean; required?: boolean; max: number };

// The same fields, and limits, the website checkout takes
const FIELDS: Field[] = [
  { key: "fullName", label: "Full name", max: 120 },
  { key: "phone", label: "Phone", type: "tel", required: true, max: 20 },
  { key: "email", label: "Email", type: "email", max: 120 },
  { key: "city", label: "City / District", max: 60 },
  { key: "address", label: "Address", wide: true, max: 300 },
  { key: "note", label: "Delivery note", wide: true, max: 300 },
];

const inputClass =
  "h-11 w-full rounded-lg border border-gray-300 bg-transparent px-4 text-base md:text-sm text-gray-800 placeholder:text-gray-400 focus:border-accent-500 focus:outline-none focus:ring-3 focus:ring-accent-500/20 dark:border-gray-700 dark:bg-gray-900 dark:text-white/90";

/**
 * Edit the customer's checkout details: a web order's or an incomplete
 * order's. `withNote` adds the delivery note, which only placed orders keep.
 * `onSave` gets only the details; the caller sends them and refreshes.
 */
export default function EditShippingInfoModal({
  isOpen,
  onClose,
  title = "Edit checkout information",
  shippingInfo,
  withNote = false,
  onSave,
}: {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  shippingInfo?: ShippingFields | null;
  withNote?: boolean;
  onSave: (info: ShippingFields) => Promise<void>;
}) {
  const fields = FIELDS.filter((f) => withNote || f.key !== "note");
  const [form, setForm] = useState<ShippingFields>({});
  const [saving, setSaving] = useState(false);

  // The modal stays mounted: reload the fields each time it opens
  useEffect(() => {
    if (!isOpen) return;
    setForm(Object.fromEntries(fields.map((f) => [f.key, shippingInfo?.[f.key] ?? ""])) as ShippingFields);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, shippingInfo, withNote]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      await onSave(form);
      onClose();
    } catch (error) {
      showApiError(error, "Could not save the details");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={() => !saving && onClose()} className="max-w-xl p-6">
      <form onSubmit={submit}>
        <h2 className="pr-12 text-lg font-semibold text-gray-900 dark:text-white">{title}</h2>
        <div className="grid grid-cols-1 gap-4 py-5 md:grid-cols-2">
          {fields.map(({ key, label, type, wide, required, max }) => (
            <div key={key} className={wide ? "md:col-span-2" : ""}>
              <label htmlFor={`ship-${key}`} className="mb-1.5 block text-sm font-medium text-gray-700 dark:text-gray-300">
                {label}
                {required && <span className="text-error-500"> *</span>}
              </label>
              {key === "address" || key === "note" ? (
                <textarea
                  id={`ship-${key}`}
                  rows={2}
                  maxLength={max}
                  value={form[key] ?? ""}
                  onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
                  className={`${inputClass} h-auto resize-none py-2.5`}
                />
              ) : (
                <input
                  id={`ship-${key}`}
                  type={type ?? "text"}
                  required={required}
                  maxLength={max}
                  value={form[key] ?? ""}
                  onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
                  className={inputClass}
                />
              )}
            </div>
          ))}
        </div>
        <div className="flex gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="shine flex-1 rounded-xl bg-gray-100 py-2.5 text-sm font-semibold text-gray-700 transition hover:bg-gray-200 disabled:opacity-50 dark:bg-white/5 dark:text-gray-300"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving || !form.phone?.trim()}
            className="shine flex-1 rounded-xl bg-accent-500 py-2.5 text-sm font-semibold text-white transition hover:bg-accent-600 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
