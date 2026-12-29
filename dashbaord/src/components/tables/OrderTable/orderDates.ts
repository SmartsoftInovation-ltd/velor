import moment from "moment";

/** "YYYY-MM-DD" in local time; "" leaves that end open */
export type DateRange = { from: string; to: string };

export const NO_DATES: DateRange = { from: "", to: "" };

/**
 * The range as query params for the API: the start of the first day and the
 * end of the last, as instants in the user's own time zone. Empty when no
 * date is set, so the API covers every order.
 */
export const dateRangeParams = ({ from, to }: DateRange) => ({
  ...(from && { from: moment(from, "YYYY-MM-DD").startOf("day").toISOString() }),
  ...(to && { to: moment(to, "YYYY-MM-DD").endOf("day").toISOString() }),
});

/** True when `value` (a timestamp) falls on a day inside the range */
export const inDateRange = (value: string, { from, to }: DateRange) => {
  if (!from && !to) return true;
  const day = moment(value).format("YYYY-MM-DD");
  return (!from || day >= from) && (!to || day <= to);
};
