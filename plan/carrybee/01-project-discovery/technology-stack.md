# Technology Stack

> Same stack as Steadfast: [steadfast technology-stack](../../steadfast/01-project-discovery/technology-stack.md) (Express + Mongoose 8, BullMQ, Redis, node-cron, Joi, axios, Jest + nock; React + Vite + react-query + Tailwind dashboard; Next.js storefront).

## What this means for CarryBee

- **axios** for the client, `validateStatus: () => true` like the Steadfast client.
- **crypto** (`createHmac`, `timingSafeEqual`, `randomBytes`) for the webhook secret and signature candidates. No new package.
- **express.raw** (built into Express) for the webhook route's raw body.
- **nock** for unit tests; the CarryBee **sandbox** for contract tests (Steadfast had none).
- **BullMQ** queue `courier` (shared) with job names `carrybee:bulk-chunk`, `carrybee:reread`, `carrybee:bulk-deadline`, `carrybee:stores-refresh`.
