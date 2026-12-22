# Technology Stack

> Phase 1. Evidence gathered by reading the repository on 2026-12-22. Paths are relative to the repo root (`velor/`).
> Back to [README](../README.md) · Next: [existing-system-analysis.md](existing-system-analysis.md)

The repository is a monorepo with three apps:

| App | Folder | Role |
|---|---|---|
| Backend API | `backend/` | Express + Mongoose REST API, BullMQ workers, cron jobs, Socket.IO |
| Admin dashboard | `dashbaord/` (folder name is misspelled on purpose — keep it) | React SPA for store staff + the Platform Console for operators |
| Storefront | `frontend/` | Next.js shop, one build serves every store (resolved by domain) |

## Backend (`backend/package.json`)

| Concern | Library | Notes |
|---|---|---|
| Runtime | Node `>=22` | No `.nvmrc`. Module alias `@` → `src` (`module-alias`) |
| HTTP | express ^4.21.2, helmet ^8, cors, cookie-parser, express-rate-limit ^8, morgan | Global limiter 1000/15 min; per-route limiters in `src/middleware/rateLimit.middleware.js` (in-memory store) |
| Database | mongoose ^8.10, mongodb ^6.13 | MongoDB replica set (transactions are used in provisioning and tests) |
| Redis | ioredis ^5.10 | Separate BullMQ connection and cache client in `src/config/redis.config.js` |
| Queues | **bullmq ^5.76** | Queues in `src/queues`, workers in `src/workers` (separate processes) |
| Scheduling | node-cron ^4.2 | Runs inside the API process, `timezone: "Asia/Dhaka"` |
| Validation | **joi ^17.13** | No zod |
| Auth | jsonwebtoken ^9, bcrypt ^6 | Staff, shopper and platform tokens are separate audiences |
| Outbound HTTP | **axios ^1.11** | Used directly by courier, SMS and settings testers |
| Realtime | socket.io ^4.8 | **No Redis adapter** — emits from worker processes are no-ops |
| Payments | sslcommerz-lts | Pattern reference for a per-tenant integration |
| Tests | jest ^29.7, supertest, **mongodb-memory-server**, **nock ^14**, fishery, faker, Stryker | See [codebase-conventions.md](codebase-conventions.md#testing) |

## Dashboard (`dashbaord/package.json`)

| Concern | Library |
|---|---|
| UI | React ^19, react-router ^7.1 (imports from `"react-router"`) |
| Build | Vite ^6, TypeScript ~5.7 |
| CSS | Tailwind ^4 (`@theme` in `src/index.css`), `tailwind-merge`, `clsx` |
| Server state | **@tanstack/react-query ^5** + axios ^1.8 (no RTK, no SWR) |
| Client state | React Context only (`AuthContext`, `ThemeContext`, `SidebarContext`, `PlatformAuthContext`) |
| Forms | None — hand-rolled `useState` + `useFormDraft` |
| Tables | Custom `src/components/ui/table` or CSS-grid rows; `@tanstack/react-virtual` for long lists |
| Toast | react-hot-toast |
| Charts | apexcharts + react-apexcharts |
| Dates | moment, flatpickr |
| Icons | react-icons + SVGs in `src/icons` |
| Realtime | socket.io-client ^4.8 |
| Tests | vitest ^3.2, jsdom, Testing Library |

## Storefront (`frontend/`)

Next.js (App Router, server components). Calls the API server-side with `x-tenant-host` (`frontend/src/lib/store-api.ts`). Relevant to couriers only through order tracking (`frontend/src/lib/track-order.ts`, `components/track/track-status-card.tsx`).

## Infrastructure (as far as the repo shows)

- Deployed with Dokploy/Docker (`backend/CLAUDE.md`: "Docker/Dokploy restarts it, no pm2"). No Dockerfile for the storefront is in the repo.
- MongoDB and Redis are services in the same Docker network (`backend/.env.sample` uses internal host names).
- Workers run as separate processes: `npm run worker:image|sms|email|audit` or `worker:all`.
- Public API base: `API_PUBLIC_URL` + `BASE_URL` (default `/api/v1`), used to build webhook URLs.

## What this means for Steadfast

Everything a new courier module needs already exists in the stack: axios for HTTP, BullMQ for async booking and polling, node-cron for schedules, Joi for validation, nock for HTTP mocking in tests, react-query for the dashboard. **No new dependency is required.** See [ADR-008](../11-risk-and-decisions/architecture-decisions.md).
