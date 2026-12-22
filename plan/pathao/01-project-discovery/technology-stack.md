# Technology Stack (Pathao delta)

> Back to [README](../README.md). Full stack: [../../steadfast/01-project-discovery/technology-stack.md](../../steadfast/01-project-discovery/technology-stack.md).

No new dependency (ADR-008 of the Steadfast plan). Pathao needs:

| Need | Existing tool |
|---|---|
| HTTP + OAuth token calls | `axios` (only inside `pathaoClient.js`) |
| Token cache, single-flight refresh lock, location cache | Redis via `config/redis.config` (`SET NX PX` for the lock) |
| Credential fingerprint for cache keys | Node `crypto` (sha256), same as `courierPauseStore.keyFingerprint` |
| Constant-time webhook secret compare | `utils/secretCompare.secretEquals` |
| HTTP mocks in tests | `nock` |
| Queued work (booking loop, webhook processing) | BullMQ via the shared `courier` queue (Steadfast Sprint 3) |
