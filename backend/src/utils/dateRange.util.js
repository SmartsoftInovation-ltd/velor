const { customError } = require("../lib/CustomError");
const { statusCodes } = require("../constant/constant");

/**
 * A `{ $gte, $lte }` match on a timestamp from the `from` / `to` query
 * strings, or null when neither is given. The dashboard sends instants (the
 * start and end of the days the user picked, in their own time zone), so the
 * server never has to guess the time zone. Either end may be left out.
 */
exports.dateRangeMatch = (query = {}) => {
  const range = {};
  for (const [key, op] of [["from", "$gte"], ["to", "$lte"]]) {
    const raw = query[key];
    if (raw === undefined || raw === "") continue;
    const date = new Date(String(raw));
    if (Number.isNaN(date.getTime())) {
      throw new customError(`Invalid "${key}" date`, statusCodes.BAD_REQUEST);
    }
    range[op] = date;
  }
  return Object.keys(range).length ? range : null;
};
