// The global courier kill switch. Courier management (routes, webhooks, crons, the
// worker and the dashboard screens) exists only when COURIER_ENABLED is exactly "true"
// (any case). Unset or anything else means off, so a deploy that forgets the variable
// shows no courier at all. Read on every call: tests flip it at runtime.
const isCourierEnabled = () => String(process.env.COURIER_ENABLED ?? "").toLowerCase() === "true";

module.exports = { isCourierEnabled };
