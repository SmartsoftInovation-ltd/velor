// The reasons a shipment can need staff action, in the order the first match wins.
// Kept apart from shipmentQuery.service so request validation can read the list without loading the service chain.
const ATTENTION_REASONS = ["failed", "stalled", "unknown", "exception", "provider-cancel-request", "stale"];

module.exports = { ATTENTION_REASONS };
