import { useEffect, useLayoutEffect, useRef } from "react";
import flatpickr from "flatpickr";
import "flatpickr/dist/flatpickr.css";
import moment from "moment";
import { MdCalendarToday } from "react-icons/md";
import { FaTimes } from "react-icons/fa";
import { NO_DATES, type DateRange } from "./orderDates";

const toDate = (day?: string) => (day ? moment(day, "YYYY-MM-DD").toDate() : undefined);

type FieldProps = {
  label: string;
  value: string;
  min?: string;
  max?: string;
  onChange: (value: string) => void;
};

// One date from flatpickr's calendar (rendered into <body>, so the toolbar
// never clips it). Shows "14 Dec 2026", reports "YYYY-MM-DD".
const DateField = ({ label, value, min, max, onChange }: FieldProps) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const fpRef = useRef<flatpickr.Instance | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  // Layout effect so flatpickr's teardown runs inside React's commit (see
  // form/date-picker.tsx for the removeChild race this avoids).
  useLayoutEffect(() => {
    if (!inputRef.current) return;
    const fp = flatpickr(inputRef.current, {
      dateFormat: "j M Y",
      position: "auto left",
      monthSelectorType: "static",
      disableMobile: true,
      onChange: (dates) => onChangeRef.current(dates[0] ? moment(dates[0]).format("YYYY-MM-DD") : ""),
    });
    fpRef.current = fp;
    return () => {
      try {
        fp.destroy();
      } catch {
        // element already gone
      }
      fpRef.current = null;
    };
  }, []);

  // Keep the calendar in step with the value and the other field's bound
  useEffect(() => {
    const fp = fpRef.current;
    if (!fp) return;
    fp.set("minDate", toDate(min));
    fp.set("maxDate", toDate(max));
    if (value) fp.setDate(toDate(value)!, false);
    else fp.clear(false);
  }, [value, min, max]);

  const active = Boolean(value);

  return (
    <label
      className={`group flex h-9 max-md:h-10 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 transition focus-within:ring-3 focus-within:ring-accent-500/20 ${
        active
          ? "bg-accent-50 text-accent-700 dark:bg-accent-500/15 dark:text-accent-400"
          : "bg-gray-100 text-gray-500 hover:text-gray-800 dark:bg-white/5 dark:text-gray-400 dark:hover:text-white"
      }`}
    >
      <MdCalendarToday className={`size-3.5 shrink-0 ${active ? "" : "text-gray-400 group-hover:text-accent-500"}`} />
      <input
        ref={inputRef}
        type="text"
        readOnly
        placeholder={label}
        aria-label={`${label} date`}
        className={`cursor-pointer bg-transparent text-base md:text-xs font-semibold outline-none placeholder:text-current ${active ? "w-[104px] md:w-[84px]" : "w-9 max-md:w-11"}`}
      />
    </label>
  );
};

/** From and To as two separate fields. With neither set, everything shows. */
export default function OrderDateFilter({ value, onChange }: { value: DateRange; onChange: (value: DateRange) => void }) {
  return (
    <div className="inline-flex flex-wrap items-center gap-1.5">
      <DateField label="From" value={value.from} max={value.to} onChange={(from) => onChange({ ...value, from })} />
      <DateField label="To" value={value.to} min={value.from} onChange={(to) => onChange({ ...value, to })} />
      {value.from || value.to ? (
        <button
          type="button"
          onClick={() => onChange(NO_DATES)}
          aria-label="Clear dates"
          title="Clear dates"
          className="flex size-9 max-md:size-10 items-center justify-center rounded-lg bg-gray-100 text-gray-500 transition hover:bg-gray-200 hover:text-gray-900 dark:bg-white/5 dark:text-gray-400 dark:hover:bg-white/10"
        >
          <FaTimes className="size-3" />
        </button>
      ) : null}
    </div>
  );
}
