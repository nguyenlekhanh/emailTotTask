# MailTask AI — Progress Log

## Phase 3 Implementation Entry (2026-08-22)

- **Current phase:** Phase 3 — Database and Core Task System
- **Phase status:** COMPLETED
- **Project state:** Database foundation + user-scoped task system live end-to-end: InboxAddress/Email/Task models, crypto-random inbox addresses (auto-created on signup), full task CRUD REST API with server-side authorization, minimal dashboard UI. **Phase 4 has NOT started** — no inbound email receiving, webhooks, parsing, or AI exist.

### Completed features

- Prisma schema extended with `InboxAddress`, `Email` (foundation), `Task`; auth models untouched and fully working.
- Migrations introduced non-destructively: `0_init` baseline (auth schema, marked applied — no reset, no data loss) + `20260822152727_phase3_core_models`.
- Inbox address service: 20-char base32 local part (~100 bits entropy, `crypto.randomInt`), `(localPart, domain)` DB unique constraint as authority, collision retry loop, one active address per user; auto-created on signup via Better Auth database hook; `INBOUND_EMAIL_DOMAIN` env (default `in.localhost`, production boot refuses the default).
- Task CRUD service + REST API (`GET/POST /api/tasks`, `GET/PATCH/DELETE /api/tasks/[id]`): every query scoped by the verified session user; foreign resources uniformly 404 (no existence leak); zod validation on all input (title 1–200, description ≤5000, enum status/priority, strict ISO due dates, page/pageSize bounds); 64KB body guard; responses exclude internal `userId`.
- Email↔task linking at creation with ownership verification (cross-user `emailId` → 404).
- Deterministic, paginated listing (newest first, id tiebreaker; count+findMany in one transaction).
- Minimal dashboard UI: inbox address card with copy, create-task form, task list with inline edit / status select / delete.
- Health endpoint unchanged; landing page status updated.

### Incomplete features / deferrals

- Task DRAFT status, AI fields, review/approval → Phase 6/7. Advanced filtering/search/sort → Phase 8. Inbox address rotation UI → Phase 8. Rate limiting → Phase 10. Email ingestion/webhooks/parsing → Phases 4–5.

### Files created

- `lib/inbox-address.ts`, `lib/tasks/types.ts`, `lib/tasks/service.ts`, `lib/validation/task.ts`, `lib/api/http.ts`
- `app/api/tasks/route.ts`, `app/api/tasks/[id]/route.ts`
- `components/dashboard/copy-button.tsx`, `inbox-address-card.tsx`, `task-form.tsx`, `task-list.tsx`
- `prisma/migrations/0_init/migration.sql`, `prisma/migrations/20260822152727_phase3_core_models/migration.sql`, `prisma/migrations/migration_lock.toml`
- `tests/inbox-address.test.ts`, `tests/tasks.test.ts`

### Files modified

- `prisma/schema.prisma` (new models + relations on User)
- `lib/env.ts` (INBOUND_EMAIL_DOMAIN + production enforcement), `lib/auth.ts` (signup database hook), `lib/auth/session.ts` (`getSessionFromRequest`)
- `app/dashboard/page.tsx` (task UI), `app/page.tsx` (status section)
- `tests/env.test.ts` (new domain cases), `.env.example`
- `PROJECT_PLAN.md`, `PROJECT_PROGRESS.md`, `PROJECT_RESULT.md`, `README.md`

### Dependencies added

- None (existing stack only).

### Database changes

- `InboxAddress`: unique `(localPart, domain)`, index `(userId, isActive)`, cascade from User.
- `Email`: unique `(inboxAddressId, messageId)` (dedup), index `(userId, receivedAt)`, cascades from User and InboxAddress; metadata + optional excerpt only.
- `Task`: indexes `(userId, status)` and `(userId, createdAt)`; cascade from User; `emailId` `SetNull` on Email deletion.
- Status/priority stored as strings (SQLite has no enums) validated by shared TS enums + zod.

### API changes

- New: `GET /api/tasks` (paginated list, optional status filter), `POST /api/tasks` (201)
- New: `GET /api/tasks/[id]`, `PATCH /api/tasks/[id]`, `DELETE /api/tasks/[id]` (204)
- All: 401 anonymous, 400 validation, 404 missing/foreign, 413 oversized body, safe generic error messages.

### Tests performed and results

| Check | Command | Result |
|---|---|---|
| Full test suite | `npm test` | **PASS — 6 files, 71/71 tests** (24 tasks incl. IDOR/pagination/validation, 6 inbox-address, 14 auth regression, 13 auth-validation regression, 13 env, 1 health) |
| Lint | `npm run lint` | **PASS — 0 errors, 0 warnings** |
| Type checking | `npm run typecheck` | **PASS** (includes `next typegen`) |
| Production build | `npm run build` | **PASS** — `/api/tasks` + `/api/tasks/[id]` registered, all routes compile |
| Migration | `prisma migrate dev` | **PASS** — baseline `0_init` marked applied without reset; `phase3_core_models` applied (auth data preserved) |
| Runtime smoke (dev server) | curl | register → dashboard shows `xxxxxxxxxxxxxxxxxxxx@in.localhost`; create 201; PATCH → 200 IN_PROGRESS; list 200; anonymous 401; **user B read/delete A's task → 404 both, A's task intact (200)**; A delete → 204; after delete → 404; health `{database: ok}` |

### Security verification

- **IDOR**: cross-user read/update/delete tested at service AND API level → uniform 404 with the generic message "Resource not found." — no existence leak; victim's data intact after attack attempts.
- **Authorization**: identity only from the verified session cookie (`getSessionFromRequest` → Better Auth); every Prisma query filtered by `userId`; `updateMany`/`deleteMany` scope atomically; client-supplied IDs are never trusted as ownership proof.
- **Mass assignment**: update schema whitelists title/description/priority/status/dueDate only — `userId`, `emailId`, timestamps, and internal fields are not client-settable.
- **Injection**: all queries via Prisma parameterization; malformed/path-traversal IDs → 404.
- **Oversized payloads**: title/description caps, 64KB body guard (413), pagination bounded (pageSize ≤100 → else 400).
- **Predictable addresses**: 100-bit random local parts (tested format + uniqueness + collision retry); no sequential IDs exposed.
- **Logging**: server-side logs contain only error messages — no task content, no credentials.

### Known issues

- Unchanged from Phase 2: Prisma CLI dev-chain audit advisories (dev tooling only), Node 20.18 engine warnings, Secure-cookie-over-http-localhost note.
- SQLite lacks DB-level enum enforcement for status/priority (validated application-side; PostgreSQL deploy in Phase 12 keeps the same string columns).

### Next phase

- **Phase 4 — Inbound Email Infrastructure** (status NOT_STARTED). Do not begin without explicit instruction.

## Phase status summary

| Phase | Name | Status |
|---|---|---|
| 1 | Project Foundation | COMPLETED |
| 2 | Authentication | COMPLETED |
| 3 | Database and Core Task System | COMPLETED |
| 4 | Inbound Email Infrastructure | NOT_STARTED |
| 5 | Email Parsing and Normalization | NOT_STARTED |
| 6 | AI Task Extraction | NOT_STARTED |
| 7 | Task Review and Approval | NOT_STARTED |
| 8 | Dashboard and Task Management | NOT_STARTED |
| 9 | Notifications | NOT_STARTED |
| 10 | Security and Reliability Hardening | NOT_STARTED |
| 11 | Billing | NOT_STARTED |
| 12 | Production Deployment | NOT_STARTED |

---

## Phase 2 Implementation Entry (2026-08-22)

- **Current phase:** Phase 2 — Authentication
- **Phase status:** COMPLETED
- **Project state:** Secure email+password authentication with database-backed sessions live end-to-end: registration, login, logout, protected `/dashboard`, session-aware shell.

### Completed work (summary)

Better Auth 1.7.1 (stable Next 16 choice over beta next-auth) + Prisma adapter; scrypt password hashing; httpOnly `SameSite=Lax` session cookies (`__Secure-` prefix in production); `/login`, `/register`, protected `/dashboard`; `proxy.ts` cookie pre-check + authoritative page-level session check; `instrumentation.ts` fail-fast env enforcement (production refuses dev defaults); shared zod auth validation; generic 401 (no account enumeration).

### Tests and verification (Phase 2)

`npm test` 40/40 · lint clean · typecheck clean · build pass · bare production boot refused (ZodError) · production + dev runtime smoke tests all green (register/login/logout/redirects/health/cookie flags).

### Known issues (Phase 2)

Prisma CLI dev-chain audit advisories; Node engine warnings; Secure cookies don't replay over http in production mode (by design).

---

## Phase 1 Implementation Entry (2026-08-22)

- **Current phase:** Phase 1 — Project Foundation
- **Phase status:** COMPLETED
- **Project state:** Next.js 16 application foundation scaffolded, configured, tested, and production-build verified.

### Completed work (summary)

Next.js 16.3.2 + TypeScript strict + Tailwind v4 + shadcn/ui (base-nova on Base UI); zod env validation; `/api/health`; responsive shell (header/footer/landing); error pages; security headers; vitest + prettier + eslint; `.env.example`.

### Tests and verification (Phase 1)

`npm test` 8/8 · lint clean · typecheck clean · build pass · runtime smoke: health 200 with security headers.

### Known issues (Phase 1)

`vitest@4` incompatible with local Node runtime → pinned 3.2.7.

---

## Planning Phase Entry (2026-08-22)

- **Current phase:** Planning (pre-Phase 1)
- **Phase status:** PLANNING COMPLETED
- **Project state:** Empty repository — no code, no dependencies, no configuration existed before this phase.

## Completed planning work

- Greenfield analysis; technology stack; data model (User, InboxAddress, Email, Task, AIGeneration, Subscription, Notification); 12-phase plan; failure-handling matrix; privacy approach (sanitized excerpts only, no email content in logs).
