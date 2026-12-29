// The calendar day in Dhaka (the app's local day), as YYYY-MM-DD. Never the UTC day:
// between 18:00 and 24:00 UTC it is already tomorrow in Dhaka.
const FORMAT = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit", day: "2-digit" });

const dhakaDay = (date = new Date()) => FORMAT.format(date);

module.exports = { dhakaDay };
