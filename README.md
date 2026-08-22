# MailTask AI

Turn forwarded emails into actionable tasks with AI.

## Project Purpose

MailTask AI gives every user a unique inbound email address (e.g. `abc123@in.example.com`). Forward any email to it and the system extracts the actionable requests inside, turning them into task drafts you review, edit, and approve — so nothing buried in your inbox falls through the cracks.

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
- **Database:** Prisma 6 with migrations — SQLite in dev/test, PostgreSQL in production
- **AI:** OpenAI-compatible API with structured JSON output (from Phase 6)
- **Payments:** Stripe (from Phase 11)
- **Inbound email:** signed webhook provider (chosen in Phase 4)
- **Testing:** Vitest · **Formatting:** Prettier · **Linting:** ESLint 9
- **Deployment:** Vercel + managed PostgreSQL (Phase 12)

## What Works Today (Phases 1–7)

**Authentication (Phase 2):** register/login/logout with email + password (8+ chars); sessions are opaque DB-backed tokens in httpOnly `SameSite=Lax` cookies (`Secure` + `__Secure-` prefix in production); `/dashboard` is protected; generic login errors (no account enumeration).

**Core task system (Phase 3):**

- Every user gets a **unique inbound address** automatically at signup — 20 random base32 characters (~100 bits of entropy), e.g. `otw3jp7atgov2sejjbcz@in.localhost` in dev. Displayed on the dashboard with a copy button; inbound processing arrives in Phase 4.
- Full **task CRUD** with statuses `TODO / IN_PROGRESS / COMPLETED / CANCELLED`, priorities `LOW / MEDIUM / HIGH`, optional due dates (strict ISO 8601), and optional link to a source email.
- Dashboard: create tasks, list them (newest first), edit inline, change status, delete.
- Every query is scoped to the authenticated user — cross-user access is tested and returns a uniform 404.

**Inbound email webhook (Phase 4):**

- `POST /api/webhooks/inbound-email` receives forwarded emails from an email provider, authenticated by an HMAC-SHA256 signature over `timestamp + raw body` (`x-webhook-timestamp` / `x-webhook-signature` headers, constant-time compare, ±5 min replay window).
- The recipient address is validated against active inbox addresses (unknown → 404); delivery is idempotent — duplicate deliveries return `200 {status:"duplicate"}` and never reprocess (database-enforced per `(inbox, messageId)`).
- Emails are stored as `RECEIVED` with metadata, a provisional excerpt, and a **transient, truncated raw body** that Phase 5 will parse and clear — raw email is never permanent storage, and attachments are never accepted.
- Payload contract (JSON): `{ messageId, from, to, subject?, text?, html?, receivedAt? }` — provider-agnostic; Mailgun-style native HMAC signing maps 1:1 via an adapter.

**Email parsing and normalization (Phase 5):**

- Every delivered email is parsed inline, in the same webhook request: HTML → safe plain text (scripts/styles/comments/head removed with their content, structural tags → newlines/bullets, entities decoded after stripping so encoded markup becomes inert text), then quoted replies (`-----Original Message-----`, `On … wrote:`, `>`-lines) and signatures (`--`, "Sent from my iPhone") are stripped, whitespace normalized, and the result capped at 20,000 chars.
- The sanitized text is stored in `Email.cleanBody` (with a 2,000-char `excerpt` for display) and the transient raw body is **cleared** — emails land as `PARSED`. A `processPendingEmails()` sweep handles interrupted runs; parse failures mark the email `FAILED` (retryable).
- Output is plain text only and is always rendered as escaped text (never HTML) — malicious emails are neutralized by construction.

**AI task extraction (Phase 6):**

- After parsing, the email's clean body is sent to an OpenAI-compatible chat model (`OPENAI_BASE_URL`/`OPENAI_MODEL`, key server-side only) with a versioned prompt that frames the body as **untrusted data** inside delimiters, forbids invented deadlines, splits independent actions, and returns `[]` when nothing is actionable.
- The model's reply must pass a **strict zod schema** (title/description/dueDate|null/priority/confidence/references, bounded lengths and counts, unknown fields stripped) — one **repair retry** handles invalid JSON; persistent failures, provider errors, and 15s timeouts leave the email `AI_FAILED` (retryable) without failing the delivery.
- Valid extractions create **DRAFT tasks** (status `DRAFT`, confidence and preserved references stored) and an `AIGeneration` audit row (model, prompt version, attempts, bounded output). Nothing is ever auto-approved — drafts await review (Phase 7) and are hidden from normal task lists.
- Duplicate deliveries and concurrent processing can never double-draft: an atomic status claim (`PARSED/AI_FAILED → PROCESSING`) guarantees exactly-once drafting.

**Task review and approval (Phase 7):**

- AI drafts stay `DRAFT` until you act on them at `/dashboard/reviews`: drafts grouped by source email (subject, sender, excerpt), confidence badges (`AI · n%`), inline editing (title/description/priority/due date), Approve / Reject / Approve-all per email. The dashboard links to the queue with a pending-review banner.
- Server-enforced state machine: `DRAFT → TODO` (approve), `DRAFT → REJECTED` (reject) — transitions are atomic database updates, so double approvals and concurrent approve/reject races resolve safely (idempotent no-op for the same action, 409 for the opposite).
- Review cannot be bypassed: manual task updates refuse DRAFT/REJECTED tasks (409); drafts never appear in normal task lists; ownership, email link, and AI confidence/confidence-audit survive every transition. Cross-user access returns 404.

## Task API

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/tasks?page=&pageSize=&status=` | Paginated list of your tasks |
| `POST` | `/api/tasks` | Create (title required; description/priority/status/dueDate/emailId optional) |
| `GET` | `/api/tasks/[id]` | Retrieve one of your tasks |
| `PATCH` | `/api/tasks/[id]` | Update title/description/priority/status/dueDate |
| `DELETE` | `/api/tasks/[id]` | Delete |
| `GET/PATCH/POST` | `/api/tasks/drafts*` | Review queue: list drafts, edit draft, approve, reject, approve-all |

All endpoints require the session cookie (401 otherwise), validate input server-side (400), return 404 for missing **or foreign** resources, and reject bodies over 64KB (413).

## Architecture

Single Next.js application (no microservices) with:

- Session-scoped dashboard UI; task data access centralized in a user-scoped service layer
- `Email` persistence model ready for Phase 4 (metadata + optional sanitized excerpt only — raw bodies/attachments never stored; `(inboxAddressId, messageId)` unique constraint for duplicate-webhook protection)
- Planned: signature-verified inbound webhook (Phase 4), sanitizing parser (Phase 5), schema-validated AI extraction (Phase 6), draft-first approval workflow (Phase 7)
- Environment validation via zod — production refuses to boot with development defaults
- `GET /api/health` with live database check; security headers on all routes

## Development Status

**Phases 1–7 of 12 are COMPLETE and verified** — tests, lint, typecheck, and production build all pass. Phases 8–12 have not started.

| Phase | Name | Status |
|---|---|---|
| 1 | Project Foundation | **COMPLETED** |
| 2 | Authentication | **COMPLETED** |
| 3 | Database and Core Task System | **COMPLETED** |
| 4 | Inbound Email Infrastructure | **COMPLETED** |
| 5 | Email Parsing and Normalization | **COMPLETED** |
| 6 | AI Task Extraction | **COMPLETED** |
| 7 | Task Review and Approval | **COMPLETED** |
| 8 | Dashboard and Task Management | NOT_STARTED |
| 9 | Notifications | NOT_STARTED |
| 10 | Security and Reliability Hardening | NOT_STARTED |
| 11 | Billing | NOT_STARTED |
| 12 | Production Deployment | NOT_STARTED |

Explicitly out of scope for the MVP: Gmail/Outlook OAuth, automatic mailbox monitoring, Slack/Calendar/Telegram integrations, mobile app, AI agents, attachment AI processing, team management, white labeling, advanced analytics.

## Getting Started

```bash
npm install            # also generates the Prisma client
npm run db:push        # create/Update the SQLite dev database (prisma/dev.db)
npm run dev            # http://localhost:3000
```

No environment variables are required for development. See `.env.example`:

| Variable | Dev default | Notes |
|---|---|---|
| `DATABASE_URL` | `file:./dev.db` (SQLite) | Must be PostgreSQL in production |
| `AUTH_SECRET` | development-only value | 32+ random chars; required in production |
| `INBOUND_EMAIL_DOMAIN` | `in.localhost` | Domain of user inbox addresses; real domain required in production |
| `INBOUND_EMAIL_WEBHOOK_SECRET` | unset (webhook returns 503) | 32+ chars; signs the inbound webhook; required in production |
| `OPENAI_API_KEY` | unset (extraction → `AI_FAILED` unconfigured) | AI task extraction; required in production |
| `OPENAI_BASE_URL` / `OPENAI_MODEL` | `https://api.openai.com/v1` / `gpt-4o-mini` | Any OpenAI-compatible provider |

Database commands: `npm run db:push` (sync schema), `npx prisma migrate deploy` (apply migrations — use this in production).

Useful scripts:

| Command | Purpose |
|---|---|
| `npm run dev` | Development server |
| `npm run build` / `npm start` | Production build / serve |
| `npm test` | Run the vitest suite (171 tests) |
| `npm run lint` | ESLint |
| `npm run typecheck` | Route typegen + TypeScript check |
| `npm run db:push` | Apply the Prisma schema to the database |
| `npm run format` | Prettier formatting |

### Testing

`npm test` covers: environment validation, auth input schemas, HTTP-level auth integration (registration, login, sessions, logout, no-enumeration), inbox address generation/uniqueness/collision-retry/signup-hook, task database relationships + cascade behavior + dedup constraint, task service and API CRUD, cross-user access (IDOR) rejection at both layers, input validation, deterministic bounded pagination, the inbound webhook (signature verification incl. replay/tamper rejection, idempotent duplicates, recipient validation, payload/size guards), email parsing/normalization (malicious HTML neutralization, entity decoding, quote/signature removal, size caps, inline webhook parsing with raw-body clearing), AI extraction (strict output validation, prompt-injection defenses, repair/timeout/provider failure handling, exactly-once drafting), and the review/approval workflow (state machine, idempotent double approve/reject, concurrent approve-vs-reject races, bypass protection, IDOR). Manual task flow: register → dashboard (shows your inbox address) → create/edit/complete/delete tasks; review flow: forward an email → `/dashboard/reviews` → edit/approve/reject.

## How the Project Is Being Developed

Each phase is a logically testable unit of work with its own features, database/API changes, tests, security considerations, and completion criteria (see `PROJECT_PLAN.md`). An implementing agent completes one phase at a time, recording state in `PROJECT_PROGRESS.md`. A phase is only marked COMPLETED when its implementation is done and tests, lint, typecheck, and build all pass.

## Documentation Files

| File | Purpose |
|---|---|
| `PROJECT_PLAN.md` | Full phased implementation plan with completion criteria and failure-handling matrix |
| `PROJECT_PROGRESS.md` | Current phase, status, and per-phase progress log |
| `PROJECT_RESULT.md` | Architecture decisions, implemented vs. planned structure, security & privacy notes, risks |
| `README.md` | This file — project overview |
