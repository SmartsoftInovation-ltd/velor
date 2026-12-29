# Technology Stack

> Phase 1 · Unchanged from the [Steadfast plan](../../steadfast/01-project-discovery/technology-stack.md).

RedX needs **no new dependency** (inherits ADR-008):

| Need | Existing tool |
|---|---|
| HTTP to RedX | `axios` (already used by `steadfastClient.js`) |
| Constant-time token compare | Node `crypto.timingSafeEqual` |
| Token generation | Node `crypto.randomBytes(32).toString("base64url")` (same as `generateWebhookKey`) |
| JWT expiry read (display only, no verification) | `Buffer.from(part, "base64url")` + `JSON.parse`; no JWT library |
| HTTP mocks | `nock`, Jest |
| Queue | BullMQ (shared courier queue) |
| Dashboard | React, react-query, `IntegrationForm`, vitest |
