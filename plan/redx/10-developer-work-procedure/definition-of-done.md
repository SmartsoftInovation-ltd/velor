# Definition of Done

> Phase 5 · Shared DoD: Steadfast [definition-of-done](../../steadfast/10-developer-work-procedure/definition-of-done.md). A RedX task is also done only when:

- Its FR-RX ids are covered by tests that fail without the change.
- No RedX fact was assumed silently: anything not in S4 or the sandbox results is listed in [unverified-information](../04-api-guide/unverified-information.md).
- The token-leak greps in the [review checklist](code-review-checklist.md) pass.
- OpenAPI updated for new routes (curated detail kept).
