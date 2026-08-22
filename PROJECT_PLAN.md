# MailTask AI — Implementation Plan

> Status: IN PROGRESS — Phases 1–7 COMPLETED (2026-08-22). Phases 8–12 NOT_STARTED.

## Overview

MailTask AI is a SaaS application that converts forwarded emails into actionable tasks using AI.

**Core flow:** User forwards an email to their unique inbound address (`abc123@in.yourapp.com`) → inbound email webhook → parser → AI task extraction → task drafts → user review/edit → approval → final task.

## Technology Stack

- **Frontend:** Next.js 16 (App Router) + TypeScript, Tailwind CSS v4, shadcn/ui (base-nova style on Base UI primitives) — installed in Phase 1
- **Backend:** Next.js API routes / server actions
- **Database:** PostgreSQL + Prisma ORM (Phase 3)
- **Auth:** NextAuth.js (email + credentials, secure sessions) (Phase 2)
- **AI:** OpenAI-compatible API with strict JSON structured output (Phase 6)
- **Inbound email:** Provider with inbound webhook support (e.g., Postmark, Resend, or SendGrid Inbound Parse — decision deferred to Phase 4)
- **Payments:** Stripe (subscriptions) (Phase 11)
- **Deployment:** Vercel + managed PostgreSQL (e.g., Neon/Supabase) (Phase 12)

## Data Model

| Entity | Purpose | Key relations |
|---|---|---|
| **User** | Account, auth, subscription link | has one InboxAddress, many Emails/Tasks/Subscriptions/Notifications |
| **InboxAddress** | Unique inbound address per user (`localPart@in.yourapp.com`), rotating token, active flag | belongs to User |
| **Email** | Raw metadata of inbound email (message-id hash for dedup, truncated sanitized body, status) | belongs to User, has many Tasks |
| **Task** | Draft or approved task: title, description, due date, priority, status, confidence | belongs to User + Email |
| **AIGeneration** | Audit of AI calls: model, prompt version, raw validated JSON, token usage, status | belongs to Email |
| **Subscription** | Stripe subscription state, plan, limits | belongs to User |
| **Notification** | Email notifications log (type, payload metadata, sent status) | belongs to User |

**Relationships:**

- User 1—1 InboxAddress (unique, enforceable in DB)
- User 1—N Email, Email 1—N Task (source traceability)
- Email 1—N AIGeneration (retries produce multiple generations)
- User 1—1 Subscription (active)

## Phase Breakdown

---

### Phase 1 — Project Foundation
- **Status:** COMPLETED (2026-08-22)
- **Objective:** Scaffold Next.js + TypeScript + Tailwind + shadcn/ui project with linting, formatting, env handling, CI-ready test setup.
- **Features:** App skeleton, layout, design tokens, env validation (zod), health endpoint.
- **Files:** `app/`, `lib/env.ts`, `components/ui/`, `eslint`/`prettier` config, `package.json`.
- **DB changes:** none.
- **API changes:** `GET /api/health`.
- **Dependencies:** next, react, typescript, tailwind, shadcn/ui, zod, vitest.
- **Tests:** env validation unit tests; health endpoint smoke test.
- **Security:** no secrets in code; `.env.example` committed, `.env` gitignored.
- **Completion criteria:** dev server runs, lint passes, tests pass, health endpoint returns 200.
- **As implemented:**
  - Next.js 16.3.2 + React 19.2.8 + TypeScript 5 (strict) + Tailwind CSS v4, scaffolded with create-next-app (App Router, no src dir, `@/*` alias).
  - shadcn/ui initialized (base-nova style, Base UI primitives, neutral palette, CSS variables + dark-mode tokens). Components: button, card, badge, separator, input, label.
  - `lib/env.ts`: zod 4 schema; only `NODE_ENV` and `APP_URL` are active (with safe defaults) — all later-phase variables declared but optional. `parseEnv()` (pure, testable) + cached `getEnv()`.
  - `app/api/health/route.ts`: returns `status`, `environment`, `version`, `timestamp`, `uptimeSeconds`, `checks` (database reported as `not_configured` until Phase 3); returns 503 `status:"error"` if env validation fails.
  - Responsive app shell: `app/layout.tsx` (metadata title template, Geist fonts), `components/site-header.tsx` (sticky header, mobile hamburger menu, client component), `components/site-footer.tsx`, landing page `app/page.tsx` (hero, 4-step workflow, development-status section).
  - Error handling: `app/error.tsx`, `app/global-error.tsx` (with `digest` reference display), `app/not-found.tsx`.
  - Secure defaults in `next.config.ts`: `poweredByHeader: false`, `reactStrictMode: true`, security headers on all routes (X-Content-Type-Options, X-Frame-Options DENY, Referrer-Policy, Permissions-Policy, Cross-Origin-Opener-Policy). Full CSP deferred to Phase 10.
  - Testing: vitest 3.2.7 (vitest 4.1.11 hit an `ERR_REQUIRE_ESM` incompatibility with the local Node 20.18 runtime and was pinned to the 3.x line). 8 tests: 7 env-validation unit tests + 1 health endpoint smoke test.
  - Tooling: ESLint 9 flat config (eslint-config-next), Prettier 3 with prettier-plugin-tailwindcss (markdown excluded), scripts: `dev`, `build`, `start`, `lint`, `typecheck`, `test`, `test:watch`, `format`, `format:check`.
  - `.env.example` committed and documented per phase; `.env*` gitignored with a `!.env.example` exception.
  - Verification: `npm test` 8/8 passed; `npm run lint` passed; `npm run typecheck` passed; `npm run build` passed; runtime smoke test of `npm start` confirmed `GET /api/health` → 200 with security headers and `GET /` → 200.

### Phase 2 — Authentication
- **Status:** COMPLETED (2026-08-22)
- **Objective:** Secure registration/login and protected routes.
- **Features:** Register, login, logout, session management, protected layout, middleware guards.
- **Files:** `app/(auth)/login`, `app/(auth)/register`, `lib/auth.ts`, `middleware.ts`.
- **DB changes:** Prisma schema with User table + migration.
- **API changes:** auth API routes (NextAuth).
- **Dependencies:** next-auth, bcrypt (or argon2).
- **Tests:** register/login flow unit + integration tests; unauthenticated access redirect test.
- **Security:** hashed passwords, httpOnly session cookies, rate limiting on auth endpoints, CSRF protection (NextAuth built-in).
- **Completion criteria:** a user can register, log in, log out; protected pages redirect anonymous users.
- **As implemented (plan deviations noted):**
  - Auth library: **Better Auth 1.7.1** instead of NextAuth — next-auth v5 (the App Router-native Auth.js) is still in beta, while Better Auth is stable and officially supports Next 16 + React 19 + Prisma. Same architecture role: server-side session API, httpOnly cookies, origin-checked (CSRF) endpoints.
  - Database: **SQLite for dev/test** (no local PostgreSQL in the dev environment) via Prisma 6 with the auth-only models `User`, `Session`, `Account`, `Verification`. `lib/env.ts` refuses production boot with the dev SQLite default and requires a real `DATABASE_URL` + `AUTH_SECRET` (enforced at server start via `instrumentation.ts`). Phase 3 switches the provider to PostgreSQL.
  - Route protection: Next 16 renamed `middleware.ts` → **`proxy.ts`**; `proxy.ts` performs a fast cookie-presence redirect for `/dashboard` (matching both `mailtask.session_token` and `__Secure-mailtask.session_token` cookie names), while the authoritative DB-backed session check runs in the protected server components (`lib/auth/session.ts`).
  - Password hashing: Better Auth's built-in **scrypt** (Node crypto, memory-hard, no native modules); policy: 8–128 chars. Email normalized (trim + lowercase) via shared zod schemas in `lib/validation/auth.ts`; Better Auth also normalizes emails server-side (verified by tests).
  - Registration/login forms are client components using the Better Auth browser client against `/api/auth/*`; server-side validation is enforced by the Better Auth API (email format, password length, duplicates rejected, generic 401 "Invalid email or password" for both unknown email and wrong password — no account enumeration).
  - Rate limiting on auth endpoints: deferred to Phase 10 (systematic rate limiting) — Better Auth's built-in rate limiter remains on library defaults.
  - Tests: 14 HTTP-level integration tests (`tests/auth.test.ts` driving the real handler), 13 validation tests, updated env tests, updated health test — 40 total, all passing.

### Phase 3 — Database and Core Task System
- **Status:** COMPLETED (2026-08-22)
- **Objective:** Full Prisma schema and CRUD task management.
- **Features:** InboxAddress generation on signup; task CRUD API + UI (create, list, update status/priority/due date, delete); server-side authorization on all task operations.
- **Files:** `prisma/schema.prisma`, `lib/db.ts`, `app/(app)/tasks/*`, `lib/tasks/service.ts`.
- **DB changes:** User, InboxAddress, Task tables; unique constraints on inbox address and task id.
- **API changes:** REST endpoints for tasks (all scoped by session user).
- **Tests:** task service unit tests; authorization tests (user A cannot access user B's tasks).
- **Security:** every query filtered by `userId`; input validation with zod.
- **Completion criteria:** manual task creation and management works end-to-end for an authenticated user.
- **As implemented:**
  - Prisma migrations introduced non-destructively: the Phase 2 auth schema was baselined as migration `0_init` (marked applied, no reset), then `20260822152727_phase3_core_models` added the new models. Dev/test still use SQLite (`db push` for the ephemeral test DB); production stays PostgreSQL — schema is provider-portable.
  - New models: `InboxAddress` (unique `(localPart, domain)`, isActive, cascade from User), `Email` (foundation only: metadata + optional size-limited excerpt; unique `(inboxAddressId, messageId)` dedup; **no raw bodies, no attachments**), `Task` (statuses TODO/IN_PROGRESS/COMPLETED/CANCELLED, priorities LOW/MEDIUM/HIGH, nullable dueDate, optional Email link with `SetNull`).
  - SQLite does not support Prisma enums → status/priority are string columns validated by shared TS const enums + zod at every boundary (`lib/tasks/types.ts`).
  - Inbox address generation (`lib/inbox-address.ts`): 20-char base32 local part from `crypto.randomInt` (~100 bits entropy), DB unique constraint authoritative, collision retry (injectable generator, tested), created automatically via a Better Auth `databaseHooks.user.create.after` hook (failure-tolerant + lazy re-ensure on dashboard). Domain from `INBOUND_EMAIL_DOMAIN` env (default `in.localhost`, required in production).
  - Task CRUD: `lib/tasks/service.ts` (every query scoped by the session user id; foreign resources uniformly NOT_FOUND — no existence leaks) + REST endpoints `GET/POST /api/tasks`, `GET/PATCH/DELETE /api/tasks/[id]` with zod validation (title ≤200, description ≤5000, strict ISO due dates, page ≤1/pageSize ≤100) and a 64KB body guard. `userId`/timestamps are never client-writable; responses never include `userId`.
  - Minimal dashboard UI (validation only, not the Phase 8 dashboard): inbox address card with copy button, task create form, task list with inline edit, status select, and delete.
  - Email linking at creation requires the email to belong to the authenticated user (cross-user `emailId` → 404).
  - Tests: 31 new (inbox generation/uniqueness/collision/hook, DB relationships + dedup constraint + all three cascade behaviors, service CRUD + IDOR, API CRUD + IDOR + validation + malformed IDs, schema validation, deterministic pagination + bounded page size) — 71 total, all passing.

### Phase 4 — Inbound Email Infrastructure
- **Status:** COMPLETED (2026-08-22)
- **Objective:** Receive emails via provider webhook, securely and idempotently.
- **Features:** Inbound webhook endpoint; webhook signature verification; recipient validation → user lookup; dedup via `Message-ID` hash unique constraint; store Email record with status `RECEIVED`; reject/404 unknown recipients.
- **Files:** `app/api/webhooks/inbound-email/route.ts`, `lib/email/verify.ts`, `lib/email/service.ts`.
- **DB changes:** Email table, unique index on `(userId, messageIdHash)`.
- **API changes:** `POST /api/webhooks/inbound-email`.
- **Dependencies:** chosen email provider SDK / crypto for signature verification.
- **Tests:** signature verification tests; duplicate delivery returns 200 without reprocessing; unknown recipient test.
- **Security:** HMAC signature verification, constant-time compare, reject unsigned requests, body size limit, no sensitive content in logs.
- **Completion criteria:** simulated provider webhook creates exactly one Email record per unique message, rejects invalid signatures.
- **As implemented:**
  - Webhook contract is a **provider-agnostic canonical JSON payload** signed with `HMAC-SHA256(secret, "${timestamp}.${rawBody}")` delivered in `x-webhook-timestamp` / `x-webhook-signature` headers (constant-time compare via `crypto.timingSafeEqual`, ±5-minute replay window, unsigned/stale/malformed → 401). Mailgun-style native HMAC signing maps 1:1 via a thin adapter; the concrete provider bridge is a Phase 12 deployment task.
  - Recipient validation: `to` normalized (trim/lowercase) → lookup by the `(localPart, domain)` unique constraint on InboxAddress; unknown or inactive addresses → 404 `UNKNOWN_RECIPIENT` (no user enumeration — addresses are 100-bit random).
  - Dedup: the Phase 3 `(inboxAddressId, messageId)` unique constraint is the authority (no separate hash needed — message ids are bounded ≤998 chars). Duplicate delivery → `200 {status:"duplicate"}` without reprocessing or overwriting; same messageId to a different inbox is correctly accepted (per-inbox dedup).
  - Privacy: new `Email.rawTextBody` column stores the text (or html fallback) body **transiently**, truncated at intake to 256,000 chars, solely so Phase 5 can parse it (Phase 5 consumes and clears it). A provisional 2,000-char `excerpt` is stored for display until Phase 5 replaces it. Raw email never becomes permanent storage; attachments never accepted. Migration: `20260822155448_phase4_inbound_email`.
  - Guards: 503 `WEBHOOK_NOT_CONFIGURED` when the secret is missing (dev); `INBOUND_EMAIL_WEBHOOK_SECRET` now required in production (env fail-fast); 1MB request guard → 413; payload validated by zod (`lib/validation/email.ts`); logs carry ids/byte sizes only — never bodies, subjects, or addresses.
  - Tests: 22 new — 9 signature-verification unit tests (valid/uppercase/wrong-secret/tampered/missing headers/stale/future/boundary/malformed) + 13 endpoint integration tests (receive+persist, recipient normalization, idempotent duplicates incl. non-overwrite, per-inbox dedup, unknown/inactive recipient 404, signature-before-recipient ordering, invalid JSON/payloads 400, oversized 413, intake truncation, html fallback, excerpt cap). 93 total, all passing.

### Phase 5 — Email Parsing and Normalization
- **Status:** COMPLETED (2026-08-22)
- **Objective:** Convert raw inbound email into clean, structured plain text for AI.
- **Features:** MIME parsing, HTML sanitization (strip scripts/styles — never render raw HTML), quote/signature removal (heuristic), extraction of sender, subject, body, dates; size guard (truncate oversized bodies); store sanitized excerpt only.
- **Files:** `lib/email/parse.ts`, `lib/email/sanitize.ts`, `lib/email/quotes.ts`.
- **DB changes:** parsed fields on Email (fromAddress, subject, cleanBody).
- **Tests:** parser unit tests: plain text, HTML email, quoted replies, signatures, oversized email, malicious HTML.
- **Security:** sanitize all HTML before any storage; render only as escaped text in UI (XSS prevention).
- **Completion criteria:** typical forwarded emails produce clean body text; malicious HTML is neutralized.
- **As implemented:**
  - Three dependency-free pure modules: `sanitize.ts` (HTML→text: drops comments/`<script>`/`<style>`/`<head>` WITH content, converts structural tags to newlines/bullets, strips all remaining tags, then decodes ~40 named + numeric/hex entities — decoding happens AFTER stripping so entity-encoded markup becomes inert literal text), `quotes.ts` (conservative English heuristics: `-----Original Message-----`/`----- Forwarded message -----` separators, ≥2-line forwarded header blocks, `On … wrote:` markers, `--` signature delimiter, device signatures; drops `>`-quoted lines; never returns empty — falls back to original), `parse.ts` (`normalizeEmailBody`: HTML detection → conversion → whitespace/CRLF normalization → quote stripping → hard cap at `CLEAN_BODY_MAX_CHARS` = 20,000).
  - Processing (`lib/email/service.ts`): `processEmail(id)` stores the sanitized text in the new `Email.cleanBody`, replaces the provisional `excerpt` (2,000-char cap), and **clears `rawTextBody`** — the Phase 4 "raw is transient" privacy contract is honored within the same webhook request (the Phase 4 route now parses inline). `PARSED`/`FAILED` statuses added to the email status set; `processPendingEmails()` sweeps any `RECEIVED` rows still holding a raw body (for a Phase 9 cron / manual retry). Processing failure marks the email `FAILED` (retryable) without failing the delivery.
  - Migration `20260822161249_phase5_email_parsing` adds `Email.cleanBody String?` (additive).
  - MIME parsing itself is not needed: the provider contract already delivers extracted text/html bodies; parsing here means normalization of those bodies (documented decision).
  - Tests: 29 new (HTML→text incl. scripts/styles/comments/event-handlers/iframes/entities incl. entity-encoded script; quote/signature matrix incl. no-false-positives and never-empty fallback; full pipeline incl. CRLF, HTML-with-entity-quotes, length caps, signature-only bodies; DB processing incl. raw cleared, excerpt cap, idempotency, pending sweep; intake raw truncation; end-to-end webhook → parsed row). Phase 4 webhook tests updated for inline parsing. 122 total, all passing.

### Phase 6 — AI Task Extraction
- **Status:** COMPLETED (2026-08-22)
- **Objective:** Extract actionable tasks as strict validated JSON.
- **Features:** Prompt with strict JSON schema (title, description, dueDate|null, priority, confidence, references); JSON schema validation (zod); retry with repair on invalid JSON; timeout + provider-unavailable handling; split independent actions into separate tasks; never invent deadlines; "no actionable task" outcome; low-confidence flagging; prompt-injection defense (treat email body as untrusted data, instruction to ignore embedded commands, system/user message separation); record AIGeneration audit row; create Task records with status `DRAFT`.
- **Files:** `lib/ai/prompt.ts`, `lib/ai/extract.ts`, `lib/ai/schema.ts`, `lib/tasks/draft.ts`.
- **DB changes:** AIGeneration table; Task gains `confidence`, `status=DRAFT` values.
- **Tests:** mock AI provider: valid JSON, invalid JSON (repair path), zero tasks, multiple tasks, injection attempt, provider timeout.
- **Security:** API key server-side only; email content wrapped as data not instructions; output schema-validated before use.
- **Completion criteria:** a forwarded email produces 0..N validated draft tasks with audit trail; failures leave Email in `AI_FAILED` (retryable) state, never crash.
- **As implemented:**
  - **Provider integration:** OpenAI-compatible chat-completions via plain `fetch` (no SDK): `OPENAI_BASE_URL` (default `https://api.openai.com/v1`), `OPENAI_MODEL` (default `gpt-4o-mini`), `OPENAI_API_KEY` server-side only — now **required in production** (env fail-fast). The chat function is injectable, so every test path runs against mocks (zero network).
  - **Schema (`lib/ai/schema.ts`):** strict zod — title 1–200, description ≤5000|null, dueDate strict ISO|null, priority enum, confidence int 0–100, references ≤10×500; tasks ≤10; unknown fields stripped (e.g. a model-emitted `userId` can never pass through). Malformed output never reaches the database.
  - **Prompt (`lib/ai/prompt.ts`, versioned `PROMPT_VERSION=1`):** all instructions live in the system message; the user message carries ONLY data with the body wrapped in `<<<EMAIL … EMAIL>>>` delimiters and an explicit UNTRUSTED-DATA clause ordering the model to ignore embedded instructions. `CURRENT_DATE` is provided so relative deadlines resolve without invention; rules demand null dueDate when ambiguous, task splitting, [] for nothing actionable, and identifier preservation in `references`.
  - **Extraction engine (`lib/ai/extract.ts`):** per-attempt 15s timeout (`AbortSignal.timeout`), one **repair retry** (assistant+correction conversation) on invalid JSON/schema, code-fence/prose stripping (`extractJsonObject`), classified failures (`timeout` / `provider_error` / `invalid_output` / `unconfigured`), never throws.
  - **Draft pipeline (`lib/tasks/draft.ts`):** `generateDraftsForEmail(id)` — atomic claim (`updateMany` PARSED/AI_FAILED→PROCESSING) guarantees exactly-once drafting under redelivery/concurrency; success → `PROCESSED` + DRAFT tasks (+ references appended to description, confidence stored); zero tasks → `NO_TASKS`; failure → `AI_FAILED` (retryable) — all with an `AIGeneration` audit row (model, prompt version, status, reason, tasksFound, char counts, bounded rawOutput, attempts, duration). `extractPendingEmails()` sweeps PARSED/AI_FAILED for cron/manual retry.
  - **Webhook wiring:** after inline parsing, the webhook runs extraction inline; extraction failures still return 200 (delivery valid; sweep retries). Verified live: without an AI key the pipeline delivers → parses (raw cleared) → `AI_FAILED` reason `unconfigured`, zero tasks, no crash.
  - **Task model:** `DRAFT` added to statuses (manual task APIs and default listings exclude drafts — `USER_TASK_STATUSES`; drafts appear only via the pipeline until Phase 7 review); `confidence Int?` column.
  - **Migration:** `20260822163418_phase6_ai_extraction` (AIGeneration table + Task.confidence + Email relation, additive).
  - **Tests:** 30 new across 2 files — schema validation matrix; prompt-injection defense (body never in system message, delimited as data, injection payload preserved inside delimiters, CURRENT_DATE present); extraction engine (valid/fenced JSON, repair retry incl. schema-violation recovery, double-failure → invalid_output, timeout classification, provider errors, empty replies, zero tasks, unconfigured via fresh module import); draft service (drafts+audit, NO_TASKS, AI_FAILED+audit, skip-guards for claimed/finished/missing, AI_FAILED retry without duplication, low-confidence stays DRAFT, drafts excluded from listings, sweep); webhook e2e with mocked extractor (drafts inline from parsed cleanBody, NO_TASKS, delivery acknowledged on extraction failure). 152 total, all passing.

### Phase 7 — Task Review and Approval
- **Status:** COMPLETED (2026-08-22)
- **Objective:** Review/edit/approve/reject AI drafts.
- **Features:** Draft review UI (list of drafts per email), edit before approval, approve → status `TODO`, reject, approve-all; idempotent approval (second approve on approved task = no-op success); show confidence + source email excerpt.
- **Files:** `app/(app)/reviews/*`, `lib/tasks/approval.ts`.
- **DB changes:** Task status enum: DRAFT, TODO, IN_PROGRESS, DONE, REJECTED.
- **Tests:** approval state machine tests; double-approve idempotency test; edit-then-approve test.
- **Security:** all operations scoped to session user; optimistic concurrency or state check on transitions.
- **Completion criteria:** full review → edit → approve flow works; state machine enforced.
- **As implemented:**
  - **State machine** (`lib/tasks/approval.ts`): `DRAFT → TODO` (approve), `DRAFT → REJECTED` (reject), `DRAFT → DRAFT` (edit title/description/priority/dueDate only). Every transition is an atomic `updateMany` with the current status in the WHERE clause, scoped by the session user id — exactly one concurrent request wins; losers resolve idempotently (re-approve → `already_approved`, re-reject → `already_rejected`) or with `INVALID_STATE` (409) when the opposite operation already applied. Ownership, `emailId`, and the AI `confidence` are never modifiable in review; the `AIGeneration` audit trail is untouched.
  - **Review bypass closed:** the pre-existing manual `PATCH /api/tasks/[id]` could previously set any user status on a DRAFT — it now refuses DRAFT and REJECTED tasks (409, directing to the review endpoints), enforced in the WHERE clause of the atomic update. Manual creation with status DRAFT was already impossible (`USER_TASK_STATUSES`).
  - **API** (all session-scoped): `GET /api/tasks/drafts` (queue with source-email subject/sender/excerpt/date), `PATCH /api/tasks/drafts/[id]` (edit), `POST /api/tasks/drafts/[id]/approve`, `POST /api/tasks/drafts/[id]/reject`, `POST /api/tasks/drafts/approve-all` (optionally scoped by `emailId`; foreign email ids simply match 0 of the caller's drafts). `TaskServiceError` gained `INVALID_STATE` → 409 `conflict` mapping.
  - **UI:** `/dashboard/reviews` — drafts grouped by source email (subject, sender, date, excerpt), confidence badges (`AI · n%`, destructive at ≤ 50), inline edit (title/description/priority/dueDate), Approve / Reject / Approve-all per email; the dashboard shows an "N AI drafts waiting for review" banner linking to it. Anonymous access to `/dashboard/reviews` redirects via the existing proxy + page checks.
  - **Listings:** normal task listings now exclude both DRAFT and REJECTED; approved tasks appear as TODO with confidence preserved.
  - **DB:** no migration — `REJECTED` is a new app-level value on the existing string status column.
  - **Tests:** 19 new — state machine (approve/reject/edit preserving audit values, double-approve and double-reject idempotency, conflicting transitions 409, edit-then-approve, edit-after-approval refused); concurrency (two parallel approves/rejects → one transition + idempotent loser; parallel approve+reject → exactly one winner, stored state always matches the winner); IDOR (cross-user approve/reject/edit/list/approve-all → NOT_FOUND/0, victim intact); bypass guard (manual PATCH on draft → 409 via API and service); listings; full API flow; auth on every endpoint. 171 total, all passing.

### Phase 8 — Dashboard and Task Management
- **Status:** NOT_STARTED
- **Objective:** Polished task dashboard.
- **Features:** Dashboard with filters (status, priority, due date), sorting, search, overdue highlighting, task detail view, status transitions, inbox address display with copy button + regeneration, stats summary.
- **Files:** `app/(app)/dashboard/*`, `app/(app)/settings/inbox/*`, shared task components.
- **DB changes:** indexes on (userId, status, dueDate).
- **Tests:** dashboard render tests; filter/sort logic unit tests.
- **Security:** all data access user-scoped.
- **Completion criteria:** user can manage their whole task lifecycle from the dashboard.

### Phase 9 — Notifications
- **Status:** NOT_STARTED
- **Objective:** Basic transactional email notifications.
- **Features:** Email notification when drafts are ready for review, daily digest of due/overdue tasks (optional toggle), Notification log table, unsubscribe-safe minimal implementation.
- **Files:** `lib/notifications/*`, email templates, cron route (Vercel cron).
- **DB changes:** Notification table; user notification preferences.
- **API changes:** `GET /api/cron/digest` (protected by CRON_SECRET).
- **Tests:** notification service unit tests; template render tests.
- **Security:** cron endpoint secret-protected; no task content leaked in notification emails beyond title.
- **Completion criteria:** drafts-ready notification sent and logged; digest cron works.

### Phase 10 — Security and Reliability Hardening
- **Status:** NOT_STARTED
- **Objective:** Audit and harden before billing/public exposure.
- **Features:** Rate limiting (webhook + auth + API), idempotency review, body size limits everywhere, security headers (CSP, HSTS), dependency audit, logging policy (no email bodies in logs), error monitoring hookup (Sentry), webhook replay protection (timestamp window), data deletion endpoint (account deletion cascades all user data).
- **Files:** `middleware.ts` (rate limit), `lib/rate-limit.ts`, `lib/monitoring.ts`, docs updates.
- **Tests:** rate-limit tests; oversized payload tests; security-header tests.
- **Security:** full checklist review against the security requirements section.
- **Completion criteria:** security checklist in PROJECT_PROGRESS.md fully checked; automated tests pass.

### Phase 11 — Billing
- **Status:** NOT_STARTED
- **Objective:** Stripe subscription support with plan limits.
- **Features:** Plans (Free/Pro) with limits (emails/month, tasks), Stripe checkout, customer portal webhook handling, subscription state sync, grace/downgrade handling, limit enforcement in inbound email path.
- **Files:** `app/api/webhooks/stripe/route.ts`, `app/(app)/settings/billing/*`, `lib/billing/*`.
- **DB changes:** Subscription table.
- **API changes:** Stripe webhook, checkout session endpoints.
- **Tests:** webhook signature + event handling tests (mock Stripe); limit enforcement tests.
- **Security:** Stripe webhook signature verification; no client-side price trust.
- **Completion criteria:** test-mode subscription lifecycle works and enforces limits.

### Phase 12 — Production Deployment
- **Status:** NOT_STARTED
- **Objective:** Production-ready deployment.
- **Features:** Vercel deployment config, managed PostgreSQL, env/secret provisioning, production email provider domain verification (DNS: MX/SPF/DKIM), cron setup, error monitoring, backup strategy, deployment runbook, README finalized.
- **Files:** `vercel.json`, `.env.example` (final), runbook docs.
- **Tests:** production smoke test checklist; health check verification.
- **Security:** secrets only in platform vault; DB access restricted to app.
- **Completion criteria:** app live on production domain; end-to-end flow verified with a real forwarded email.

---

## Failure-Handling Matrix (planned behavior)

| Scenario | Planned behavior |
|---|---|
| Webhook delivered twice | Unique `(userId, messageIdHash)` constraint → second delivery returns 200, no reprocessing |
| AI returns invalid JSON | One repair retry; then Email marked `AI_FAILED` (retryable); user notified nothing or digest only |
| AI returns zero tasks | Email marked `NO_TASKS`; visible in "processed" list; no drafts created |
| Low-confidence task | Created as DRAFT with confidence badge; never auto-approved |
| Prompt injection in email | Body passed as untrusted data field; system prompt instructs to ignore embedded commands; output schema-validated |
| Extremely large email | Body truncated before parsing/AI; oversized emails processed on excerpt only |
| Malicious HTML | Sanitized to text on ingest; never stored raw; UI renders escaped text only |
| Invalid inbound address | 404/ignore; no user enumeration |
| AI provider unavailable | Timeout + retry with backoff; Email status `AI_FAILED`; manual/admin retry |
| DB operation fails | Webhook returns 5xx so provider retries; idempotency guarantees safe redelivery |
| User approves task twice | State check → no-op success |
| Multiple independent tasks | Split into separate draft tasks by AI prompt requirement |
| No actionable request | `NO_TASKS` outcome |
| Ambiguous deadline | AI must omit dueDate rather than guess ("never invent deadlines") |
| Duplicate email content | Message-ID dedup; plus AI prompt discourages duplicate task extraction |
| Sensitive data in logs | Log only IDs, statuses, sizes — never bodies, subjects, or addresses |
