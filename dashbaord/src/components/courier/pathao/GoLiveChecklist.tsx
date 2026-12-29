import { useEffect, useId, useRef, useState } from "react";
import { FiCheck, FiChevronDown } from "react-icons/fi";

type Field = "goLiveReturnEvents" | "goLiveTestPressed";
type Props = {
  state: { callbackSeen: boolean; secretSaved: boolean; returnEventsTicked: boolean; testPressed: boolean };
  canEdit: boolean;
  onToggle: (field: Field, value: boolean) => Promise<void>;
};

const WIDE = "(min-width: 640px)";
const isWide = () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(WIDE).matches;

const Status = ({ done }: { done: boolean }) => (
  <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400">
    {done ? <FiCheck aria-hidden className="size-3.5" /> : null}
    {done ? "Done" : "Not yet"}
  </span>
);

const rowClass = "flex min-h-11 items-center justify-between gap-3 py-2";

/** What the seller still has to do before Pathao return events can be trusted */
const GoLiveChecklist = ({ state, canEdit, onToggle }: Props) => {
  const id = useId();
  const [local, setLocal] = useState<Partial<Record<Field, boolean>>>({});
  const [pending, setPending] = useState<Field | null>(null);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  // Below sm the list collapses under a summary; from sm up it is a plain section
  const [wide, setWide] = useState(isWide);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(WIDE);
    const on = (e: MediaQueryListEvent) => setWide(e.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  // A parent refetch wins: drop the local override when the saved value changes
  useEffect(() => { setLocal((l) => (l.goLiveReturnEvents === undefined ? l : { ...l, goLiveReturnEvents: undefined })); }, [state.returnEventsTicked]);
  useEffect(() => { setLocal((l) => (l.goLiveTestPressed === undefined ? l : { ...l, goLiveTestPressed: undefined })); }, [state.testPressed]);

  const value = (field: Field, saved: boolean) => local[field] ?? saved;
  const returnEvents = value("goLiveReturnEvents", state.returnEventsTicked);
  const testPressed = value("goLiveTestPressed", state.testPressed);
  const done = [state.callbackSeen, state.secretSaved, returnEvents, testPressed].filter(Boolean).length;

  const toggle = async (field: Field, next: boolean) => {
    if (!canEdit || inFlight.current) return; // aria-disabled, not disabled: focus stays on the box
    inFlight.current = true;
    setPending(field);
    setError("");
    setLocal((l) => ({ ...l, [field]: next }));
    try {
      await onToggle(field, next);
    } catch {
      setLocal((l) => ({ ...l, [field]: !next }));
      setError("Could not save. Try again.");
    } finally {
      inFlight.current = false;
      setPending(null);
    }
  };

  const check = (field: Field, label: string, checked: boolean) => (
    <li className={rowClass}>
      <label className={`flex min-w-0 flex-1 items-center gap-3 text-sm text-gray-800 dark:text-white/90 ${canEdit ? "cursor-pointer" : "cursor-not-allowed opacity-70"}`}>
        <input
          type="checkbox"
          checked={checked}
          disabled={!canEdit}
          aria-disabled={pending === field || undefined}
          onChange={(e) => toggle(field, e.target.checked)}
          className="size-4 shrink-0 rounded border-gray-300 accent-accent-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500"
        />
        {label}
      </label>
    </li>
  );

  const count = <span className="text-sm tabular-nums text-gray-500 dark:text-gray-400">{done} of 4 done</span>;
  const list = (
    <ul className="mt-3 divide-y divide-gray-100 dark:divide-gray-800">
      <li className={rowClass}>
        <span className="min-w-0 text-sm text-gray-800 dark:text-white/90">
          Callback URL set
          {/* Ticked by the server, never by hand: only a signed webhook proves Pathao has the address */}
          {state.callbackSeen ? null : (
            <span className="block text-xs text-gray-500 dark:text-gray-400">Ticks when the first signed webhook from Pathao arrives</span>
          )}
        </span>
        <Status done={state.callbackSeen} />
      </li>
      <li className={rowClass}>
        <span className="text-sm text-gray-800 dark:text-white/90">Secret saved</span>
        <Status done={state.secretSaved} />
      </li>
      {check("goLiveReturnEvents", "3 return events ticked in Pathao", returnEvents)}
      {check("goLiveTestPressed", "TEST pressed for every event", testPressed)}
    </ul>
  );

  return (
    <section aria-labelledby={`${id}-title`} className="rounded-2xl border border-gray-200 bg-white px-6 py-5 dark:border-gray-800 dark:bg-white/[0.03]">
      <div className="flex items-center justify-between gap-3">
        <h3 id={`${id}-title`} className="text-base font-semibold text-gray-900 dark:text-white/90">Go live</h3>
        {wide ? count : null}
      </div>
      {wide ? list : (
        <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)} className="mt-1">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded py-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500 [&::-webkit-details-marker]:hidden">
            {count}
            <FiChevronDown aria-hidden className={`size-4 text-gray-500 transition-transform ${open ? "rotate-180" : ""}`} />
          </summary>
          {list}
        </details>
      )}
      <p role="status" aria-live="polite" className="mt-2 min-h-4 text-xs text-gray-500 dark:text-gray-400">{pending ? "Saving…" : ""}</p>
      <p role="alert" className="min-h-4 text-sm font-medium text-error-700 dark:text-error-400">{error}</p>
    </section>
  );
};

export default GoLiveChecklist;
