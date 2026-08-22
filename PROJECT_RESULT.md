# MailTask AI — Project Result

> **Phases 1–2 of 12 (Project Foundation, Authentication) are implemented and fully verified. Phases 3–12 have not started; sections below describing them remain the approved plan.**

## Summary

MailTask AI is a SaaS app that turns forwarded emails into actionable tasks. Each user gets a unique inbound address (`abc123@in.yourapp.com`). Forwarded emails arrive via a provider webhook, are parsed and cleaned, run through an AI extraction step that returns strict JSON task drafts, and become final tasks after user review/edit/approval.

Implemented so far: the Next.js 16 foundation (Phase 1) and secure authentication (Phase 2) — registration, login, logout, database-backed sessions, protected `/dashboard`, session-aware UI, environment fail-fast enforcement, and a 40-test suite with lint/typecheck/build all passing.

## Architecture decisions

- **Monolithic Next.js app** (App Router): frontend, API routes, and server logic in one deployable unit — no microservices. *(Next.js 16.3.2, React 19.2.8, App Router, `@/*` import alias.)*
- **Component system:** shadcn/ui, base-nova style on **Base UI primitives**, neutral palette, CSS-variable design tokens including dark mode.
- **Authentication: Better Auth 1.7.1** *(Phase 2 decision)* — the phase plan suggested Auth.js/NextAuth; the App Router-native next-auth is still in beta (5.0.0-beta.32) while Better Auth is stable and officially supports Next 16 + React 19 + Prisma. It fills the identical architectural role: a server-side session API exposed over HTTP, httpOnly cookies, origin-checked (CSRF) state changes, credential hashing. All usage is centralized in `lib/auth.ts`, so the surface remains swappable.
- **Password hashing:** Better Auth's built-in **scrypt** (Node `crypto`, memory-hard, no native modules). Hashes live only in `Account.password` (`providerId: "credential"`). Policy: 8–128 characters, no composition theatre.
- **Database:** PostgreSQL + Prisma in production; **SQLite for dev/test** (no local PostgreSQL in the dev environment). `lib/env.ts` refuses production boot with the dev defaults. Phase 3 moves the provider to PostgreSQL (schema-compatible models).
- **Provider-agnostic inbound email** (Phase 4): any provider offering a signed inbound webhook.
- **AI behind a validation boundary** (Phase 6): strict JSON schema validated with zod; email content passed as untrusted data (prompt-injection defense); audited in `AIGeneration`.
- **Draft-first workflow** (Phase 7): AI never creates final tasks without explicit approval.
- **Fail-fast environment validation:** zod schema (`lib/env.ts`) with dev defaults; production requires real `DATABASE_URL`/`AUTH_SECRET`, enforced at server start via `instrumentation.ts` (build phase exempt via `NEXT_PHASE`).

## Phase breakdown

| Phase | Name | Status | Purpose |
|---|---|---|---|
| 1 | Project Foundation | **COMPLETED** | Next.js scaffold, env validation, health check, test setup |
| 2 | Authentication | **COMPLETED** | Register/login/logout, sessions, route protection |
| 3 | Database and Core Task System | NOT_STARTED | Full schema, inbox address generation, task CRUD + authz |
| 4 | Inbound Email Infrastructure | NOT_STARTED | Signed webhook, recipient validation, dedup, idempotent intake |
| 5 | Email Parsing and Normalization | NOT_STARTED | MIME parse, HTML sanitize, quote/signature removal, truncation |
| 6 | AI Task Extraction | NOT_STARTED | Strict-JSON extraction, validation/repair, drafts, audit, injection defense |
| 7 | Task Review and Approval | NOT_STARTED | Review UI, edit, approve/reject, idempotent state machine |
| 8 | Dashboard and Task Management | NOT_STARTED | Filters, sorting, search, overdue view, inbox settings |
| 9 | Notifications | NOT_STARTED | Drafts-ready email, daily digest cron, notification log |
| 10 | Security and Reliability Hardening | NOT_STARTED | Rate limits, CSP, logging policy, data deletion, monitoring |
| 11 | Billing | NOT_STARTED | Stripe subscriptions, plan limits, webhook sync |
| 12 | Production Deployment | NOT_STARTED | Vercel + managed Postgres, DNS/domain verification, runbook |

## Phase 2 result — Authentication

### Authentication architecture

Better Auth instance in `lib/auth.ts` (Prisma adapter, `cookiePrefix: "mailtask"`, credentials provider with auto sign-in, password policy 8–128). HTTP surface mounted at `app/api/auth/[...all]/route.ts` (single catch-all handler → `auth.handler`). Browser flows use the Better Auth React client (`lib/auth-client.ts`); server components read sessions via `lib/auth/session.ts` (`getCurrentSession()`, React-`cache`-deduped per request).

### Registration flow

`/register` form → client zod validation (`registerSchema`: email format, password 8–128, confirmation match) → email normalized (trim + lowercase, `normalizeEmail`) → `authClient.signUp.email` POST → Better Auth validates server-side (email format, length, duplicate email → 4xx "USER_ALREADY_EXISTS"), hashes password with scrypt, creates `User` + `Account(credential)`, creates a `Session`, sets the session cookie → client redirects to `/dashboard`. Display name derived from the email local part. Authenticated visitors to `/register` are redirected to `/dashboard`.

### Login flow

`/login` form → client validation → `authClient.signIn.email` → server verifies the scrypt hash → creates a session (opaque random token row in `Session`, 7-day expiry) and sets the httpOnly cookie. **Unknown email and wrong password return the identical 401** `{"message":"Invalid email or password","code":"INVALID_EMAIL_OR_PASSWORD"}` — verified equal by test. `?next=` redirect honored for same-origin paths only (rejects `//evil.com`). Authenticated visitors are redirected to `/dashboard`.

### Logout flow

Sign-out button (header + dashboard) → `authClient.signOut()` → the server **deletes the `Session` row** and clears the cookie → redirect to `/login`. Verified server-side: the old cookie no longer resolves a session.

### Session architecture

Opaque random tokens stored in the `Session` table; the cookie carries the token (`mailtask.session_token` over http, `__Secure-mailtask.session_token` with `HttpOnly; Secure` in production; `SameSite=Lax`; 7-day Max-Age). Server-side identity is resolved exclusively from the cookie via `auth.api.getSession` — request bodies, query parameters, and client state are never consulted (test-asserted: each user's cookie resolves only to their own identity; forged/tampered tokens yield null). Production cookies were verified to carry the `__Secure-` prefix + `Secure` flag.

### Route protection

- Public: `/`, `/login`, `/register`.
- Protected: `/dashboard` — `proxy.ts` (Next 16's renamed middleware) matches `/dashboard/:path*` and redirects visitors **without a session cookie** (suffix-matching both cookie names) to `/login?next=/dashboard`; the page itself then performs the authoritative DB-backed session check and redirects stale-cookie visitors the same way. This two-layer design keeps the proxy edge-safe (no DB/crypto) while security decisions stay server-side.

### Password hashing approach

scrypt via Better Auth defaults (parameters managed by the library; no custom cryptography). Verification: hashing cost/params verified by successful logins; storage format `salt:hash` in `Account.password`; tests assert the plaintext never appears in the DB `User` row, any API response, or session payloads.

### Important technical decisions

1. **Better Auth over next-auth** (stable vs beta; identical architecture role) — rationale above.
2. **SQLite dev / PostgreSQL prod** with boot-time enforcement instead of requiring every developer to run Postgres.
3. **`instrumentation.ts` fail-fast** — `next build` imports modules with NODE_ENV=production, so enforcement is skipped during `phase-production-build` and applied when the server actually boots; a misconfigured production server logs a descriptive ZodError at startup and serves 500s (verified).
4. **proxy.ts instead of middleware.ts** — Next 16 deprecation; cookie-suffix matching to survive the `__Secure-` production prefix (a real redirect-loop bug caught during smoke testing).
5. **Auth errors mapped centrally** (`lib/auth-errors.ts`) to a small set of safe messages.

### Files created

`prisma/schema.prisma`; `lib/db.ts`, `lib/auth.ts`, `lib/auth-client.ts`, `lib/auth/session.ts`, `lib/auth-errors.ts`, `lib/validation/auth.ts`; `app/api/auth/[...all]/route.ts`; `proxy.ts`; `instrumentation.ts`; `app/(auth)/login/page.tsx`, `app/(auth)/register/page.tsx`; `components/auth/{login-form,register-form,sign-out-button}.tsx`; `app/dashboard/page.tsx`; `tests/{auth,auth-validation,global-setup}.test.ts` + `tests/global-setup.ts`.

### Files modified

`lib/env.ts`; `app/api/health/route.ts`; `app/layout.tsx`; `components/site-header.tsx`; `app/page.tsx`; `vitest.config.ts`; `tests/env.test.ts`; `tests/health.test.ts`; `package.json`; `next.config.ts`; `.env.example`; `.gitignore`; the four project docs.

### Database changes

Auth-only models (SQLite dev/test; PostgreSQL in production from Phase 3): `User` (id, name, email unique, emailVerified, image, timestamps), `Session` (token unique, expiresAt, userId cascade), `Account` (unique [providerId, accountId], password hash, issuer), `Verification` (identifier index). **No task/inbox/email/AI/billing models** — those are Phase 3+.

### API endpoints / server actions

- `POST /api/auth/sign-up/email` — register (auto sign-in)
- `POST /api/auth/sign-in/email` — login (generic 401 on failure)
- `POST /api/auth/sign-out` — revoke current session
- `GET /api/auth/get-session` — current session + user (null when anonymous)
- (Plus Better Auth's remaining framework endpoints under `/api/auth/*`.)
- Updated: `GET /api/health` — now includes a live `checks.database` probe (503 when unreachable).
- No custom server actions; forms call the HTTP API via the typed browser client.

### Tests

40 passing across 4 files (vitest, node env, isolated `prisma/test.db` recreated per run by `tests/global-setup.ts`):
- `tests/auth.test.ts` (14) — real HTTP handler integration: valid registration (+ persistence, auto sign-in cookie), invalid email, short password, case/padding-insensitive duplicate rejection, scrypt-only storage, mixed-case→lowercase normalization, valid login + session, wrong password 401, identical error for unknown email vs wrong password, null session without/forged/tampered cookie, cookie-only identity resolution (no impersonation), no hash leakage in responses/sessions, server-side sign-out invalidation.
- `tests/auth-validation.test.ts` (13) — shared zod schemas: email normalization, name derivation, register (format/length/mismatch) and login validation.
- `tests/env.test.ts` (12) — defaults, production enforcement (each missing var individually), build-phase exemption.
- `tests/health.test.ts` (1) — 200 with `checks.database: "ok"`.

Verification pipeline: `npm test` 40/40 · `npm run lint` clean · `npm run typecheck` (with `next typegen`) clean · `npm run build` clean · production + dev runtime smoke tests (detailed in PROJECT_PROGRESS.md).

### Security considerations

Passwords: scrypt hashes only, never logged/returned/serialized (test-asserted). Sessions: httpOnly, SameSite=Lax, Secure+`__Secure-` prefix in production, server-side revocation on sign-out. Identity: verified session cookie only — client-supplied userId never trusted. Enumeration: identical login errors; duplicate registration rejected without creating shadow accounts. CSRF: Better Auth origin verification on all state-changing endpoints. Configuration: no hardcoded secrets; production boot refuses dev defaults; `.env*` gitignored with documented `.env.example`. Errors: centralized safe messages; no stack traces or DB errors to clients; open-redirect-safe `?next` handling.

### Known issues

- 3 high-severity npm audit advisories confined to the Prisma CLI dev-dependency chain (`deepmerge-ts` via `@prisma/config`); dev tooling only, deliberately not force-fixed this phase.
- Node 20.18.3 below preferred engines for `eslint-visitor-keys` / `@noble/*` (warnings only).
- Secure cookies don't replay over plain http in production mode (by design) — use `npm run dev` or https for local testing.

### How to run / test authentication

```bash
npm install            # runs prisma generate
npm run db:push        # create prisma/dev.db (SQLite, zero-config dev)
npm run dev            # http://localhost:3000 — register, log in, /dashboard
npm test               # 40 tests incl. auth integration suite
```

Optional env (`.env.local`): `AUTH_SECRET` (32+ chars; required in production), `DATABASE_URL` (PostgreSQL in production). Production boot without them refuses to start.

### Next recommended step

**Phase 3 — Database and Core Task System**: switch the Prisma provider to PostgreSQL, add InboxAddress generation, and build user-scoped task CRUD with authorization tests. Not started; awaits explicit instruction.

## Implemented foundation (Phase 1 actual)

- **App shell:** root layout with metadata title template and Geist fonts; sticky responsive header (mobile hamburger menu); footer; landing page with hero, 4-step workflow, and development-status sections.
- **API:** `GET /api/health` with uptime and checks (database probe added in Phase 2).
- **Secure defaults:** `poweredByHeader: false`, `reactStrictMode: true`, security headers on all routes (X-Content-Type-Options, X-Frame-Options: DENY, Referrer-Policy, Permissions-Policy, Cross-Origin-Opener-Policy); `.env*` gitignored except `.env.example`.
- **Error handling:** route-level `error.tsx`, root `global-error.tsx`, `not-found.tsx`.
- **Tooling:** ESLint 9 (eslint-config-next), Prettier 3 + tailwind class sorting, vitest 3.2.7 with `@` alias; scripts for test/typecheck/lint/format/build/db.

## Planned database structure (Phase 3+)

- **User** — account/auth root. *(exists since Phase 2)*
- **InboxAddress** — 1:1 with User; unique local part, rotatable, active flag.
- **Email** — N:1 User; message-id hash (unique per user → dedup), sanitized metadata, truncated clean body, status (RECEIVED / PARSED / AI_FAILED / NO_TASKS / PROCESSED).
- **Task** — N:1 User, N:1 Email; title, description, dueDate (nullable, never invented), priority, confidence, status (DRAFT / TODO / IN_PROGRESS / DONE / REJECTED).
- **AIGeneration** — N:1 Email; model, prompt version, validated JSON output, token usage, status.
- **Subscription** — 1:1 User; Stripe plan and state.
- **Notification** — N:1 User; type, status, metadata (no content bodies).

## Planned API structure

- `GET /api/health` *(implemented)*
- Better Auth routes `/api/auth/*` *(implemented in Phase 2)*
- Task CRUD + approval endpoints (session-scoped) — Phases 3, 7, 8
- `POST /api/webhooks/inbound-email` — signature-verified, idempotent — Phase 4
- `POST /api/webhooks/stripe` — signature-verified — Phase 11
- `GET /api/cron/digest` — CRON_SECRET-protected — Phase 9

## Security considerations (project-wide)

Implemented (Phases 1–2): env validation with production fail-fast enforcement, security headers on all routes, `poweredByHeader` disabled, auth as described above, safe error surfaces.

Planned (per phase): webhook HMAC verification with constant-time compare and replay window (Phase 4); idempotency via DB unique constraints (Phase 4); rate limiting on auth, webhook, and API routes (Phase 10); zod input validation everywhere (Phase 3+); HTML sanitization at ingest and escaped-text-only rendering for XSS (Phase 5); prompt-injection defense (Phase 6); secrets only in platform env vault (Phase 12); every DB query scoped by `userId` (Phase 3+); unknown inbound addresses rejected without user enumeration (Phase 4).

## Privacy considerations

- **Stored (future):** sanitized metadata + truncated clean body excerpt — needed for review UI and audit; raw email never stored (Phase 5).
- **Retention:** raw bodies never persisted; excerpts retained while the account is active.
- **Deletion:** account deletion cascades all User-owned records (Phase 10); drafts deletable individually.
- **AI provider:** only the sanitized excerpt is sent; documented as a subprocessor (Phase 6).
- **Logs:** IDs, statuses, and sizes only — never subjects, bodies, or addresses. (Auth logs today contain no credentials or session tokens.)

## Testing strategy

Current: vitest with `@` alias — 40 tests across env validation, shared auth input schemas, HTTP-level auth integration (real Better Auth handler + isolated SQLite test DB recreated per run), and the health endpoint. Verification pipeline: `npm test`, `npm run lint`, `npm run typecheck`, `npm run build`, plus runtime smoke tests of the production and dev servers (register/login/logout/redirects/health).

Planned: unit tests for parsers, AI extraction (mocked provider), dedup, and the task state machine; integration tests for webhook signature verification and authorization boundaries; mocked Stripe webhook tests; final end-to-end verification with a real forwarded email in Phase 12.

## Known risks

1. Inbound email provider not yet chosen — mitigated by provider-agnostic design (decision in Phase 4).
2. AI extraction quality varies by email style — mitigated by confidence scores, human-in-the-loop drafts, and prompt versioning in AIGeneration.
3. Quote/signature removal is heuristic and imperfect — acceptable for MVP; user can edit drafts.
4. Vercel serverless timeouts vs. long webhook processing — processing kept short; AI failures enter a retryable state.
5. Toolchain: Node 20.18 below preferred engines for some transitive deps; `vitest` pinned to 3.2.7 (4.x failed on this runtime); Prisma CLI dev-chain audit advisories — none affect the shipped runtime.
6. Dev SQLite → production PostgreSQL switch happens in Phase 3; auth schema is provider-portable, migration is a `db push`/`migrate` on first PostgreSQL deploy (no production data exists yet).
