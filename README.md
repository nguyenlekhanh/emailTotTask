# MailTask AI

Turn forwarded emails into actionable tasks with AI.

## Project Purpose

MailTask AI gives every user a unique inbound email address (e.g. `abc123@in.yourapp.com`). Forward any email to it and the system extracts the actionable requests inside, turning them into task drafts you review, edit, and approve — so nothing buried in your inbox falls through the cracks.

## Core Workflow

```
Forward email → inbound webhook (signature-verified) → parse & clean
→ AI task extraction (strict JSON) → task drafts → review/edit
→ approve → task on your dashboard
```

## Technology Stack

- **Framework:** Next.js 16 (App Router) + TypeScript (strict)
- **UI:** Tailwind CSS v4 + shadcn/ui (base-nova style on Base UI primitives)
- **Auth:** Better Auth 1.7 (email + password, scrypt hashing, database sessions)
- **Database:** Prisma 6 — SQLite in dev/test, PostgreSQL in production
- **AI:** OpenAI-compatible API with structured JSON output (from Phase 6)
- **Payments:** Stripe (from Phase 11)
- **Inbound email:** signed webhook provider (chosen in Phase 4)
- **Testing:** Vitest · **Formatting:** Prettier · **Linting:** ESLint 9
- **Deployment:** Vercel + managed PostgreSQL (Phase 12)

## Authentication (implemented in Phase 2)

- Register with email + password (8+ characters) + confirmation; login with generic error messages (no account enumeration); logout revokes the session server-side.
- Sessions are opaque tokens stored in the database, delivered as httpOnly `SameSite=Lax` cookies (`Secure` + `__Secure-` prefix in production); identity is resolved exclusively from the verified session cookie.
- `/dashboard` is protected (proxy pre-check + authoritative server-side session check); `/`, `/login`, `/register` are public; authenticated users are redirected away from the auth pages.

## Architecture

Single Next.js application (no microservices) with:

- Session-scoped task/dashboard UI
- Idempotent, signature-verified inbound email webhook (Message-ID dedup) — Phase 4
- Sanitizing email parser (HTML stripped, quotes/signatures removed, size-limited) — Phase 5
- AI extraction with schema validation, confidence scores, and prompt-injection defense — Phase 6
- Draft-first workflow: AI never creates final tasks without user approval
- Data model: User, InboxAddress, Email, Task, AIGeneration, Subscription, Notification
- Environment validation via zod (`lib/env.ts`) — production refuses to boot with development defaults
- `GET /api/health` endpoint with live database check for uptime monitoring
- Security headers on all routes (X-Content-Type-Options, X-Frame-Options, Referrer-Policy, Permissions-Policy, COOP)

## Development Status

**Phases 1–2 of 12 are COMPLETE and verified** — tests, lint, typecheck, and production build all pass. Phases 3–12 have not started.

| Phase | Name | Status |
|---|---|---|
| 1 | Project Foundation | **COMPLETED** |
| 2 | Authentication | **COMPLETED** |
| 3 | Database and Core Task System | NOT_STARTED |
| 4 | Inbound Email Infrastructure | NOT_STARTED |
| 5 | Email Parsing and Normalization | NOT_STARTED |
| 6 | AI Task Extraction | NOT_STARTED |
| 7 | Task Review and Approval | NOT_STARTED |
| 8 | Dashboard and Task Management | NOT_STARTED |
| 9 | Notifications | NOT_STARTED |
| 10 | Security and Reliability Hardening | NOT_STARTED |
| 11 | Billing | NOT_STARTED |
| 12 | Production Deployment | NOT_STARTED |

Explicitly out of scope for the MVP: Gmail/Outlook OAuth, automatic mailbox monitoring, Slack/Calendar/Telegram integrations, mobile app, AI agents, attachment AI processing, team management, white labeling, advanced analytics.

## Getting Started

```bash
npm install         # also generates the Prisma client
npm run db:push     # create the SQLite dev database (prisma/dev.db)
npm run dev         # http://localhost:3000
```

No environment variables are required for development. Optional/required-by-environment variables are documented in `.env.example`:

| Variable | Dev default | Notes |
|---|---|---|
| `DATABASE_URL` | `file:./dev.db` (SQLite) | Must be PostgreSQL in production |
| `AUTH_SECRET` | development-only value | 32+ random chars; required in production |

The app **refuses to boot in production** with the development defaults.

Useful scripts:

| Command | Purpose |
|---|---|
| `npm run dev` | Development server |
| `npm run build` / `npm start` | Production build / serve |
| `npm test` | Run the vitest suite (40 tests) |
| `npm run lint` | ESLint |
| `npm run typecheck` | Route typegen + TypeScript check |
| `npm run db:push` | Apply the Prisma schema to the database |
| `npm run format` | Prettier formatting |

### Testing authentication

`npm test` covers the full auth surface: registration, validation, duplicate/case-insensitive emails, scrypt hash storage, login (valid/invalid/no-enumeration), session resolution from cookies only, tampered-token rejection, logout invalidation, and environment enforcement. Manual flow: open `/register`, create an account, visit `/dashboard`, refresh (session persists), sign out, try `/dashboard` (redirected to `/login`), try a wrong password (generic error).

## How the Project Is Being Developed

Each phase is a logically testable unit of work with its own features, database/API changes, tests, security considerations, and completion criteria (see `PROJECT_PLAN.md`). An implementing agent completes one phase at a time, recording state in `PROJECT_PROGRESS.md`. A phase is only marked COMPLETED when its implementation is done and tests, lint, typecheck, and build all pass.

## Documentation Files

| File | Purpose |
|---|---|
| `PROJECT_PLAN.md` | Full phased implementation plan with completion criteria and failure-handling matrix |
| `PROJECT_PROGRESS.md` | Current phase, status, and per-phase progress log |
| `PROJECT_RESULT.md` | Architecture decisions, implemented vs. planned structure, security & privacy notes, risks |
| `README.md` | This file — project overview |
