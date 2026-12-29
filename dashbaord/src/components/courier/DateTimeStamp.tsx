import moment from "moment";

type Props = { iso: string | null | undefined; className?: string; dateClassName?: string };

/** Date over time (`DD MMM YYYY` / `hh:mm:ss A`) in a <time> element; "—" when missing or invalid */
const DateTimeStamp = ({ iso, className, dateClassName }: Props) => {
  const m = iso ? moment(iso) : null;
  if (!iso || !m || !m.isValid()) return <span className={className}>—</span>;
  return (
    <time dateTime={iso} className={className}>
      <span className={`block ${dateClassName ?? ""}`}>{m.format("DD MMM YYYY")}</span>
      <span className="block text-[11px] text-gray-400 dark:text-gray-500">{m.format("hh:mm:ss A")}</span>
    </time>
  );
};

export default DateTimeStamp;
