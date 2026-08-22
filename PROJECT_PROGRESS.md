# MailTask AI — Progress Log

## Phase 7 Implementation Entry (2026-08-22)

- **Current phase:** Phase 7 — Task Review and Approval
- **Phase status:** COMPLETED
- **Project state:** Complete review workflow live: AI drafts stay DRAFT until the authenticated owner approves (→ TODO), rejects (→ REJECTED), or edits them, via server-enforced atomic state transitions and a review UI at `/dashboard/reviews`. **Phase 8 has NOT started** — no advanced dashboard filtering/search/sort exists.

### Completed features

- `lib/tasks/approval.ts` — draft state machine: `DRAFT→TODO` (approve), `DRAFT→REJECTED` (reject), draft-only editing (title/description/priority/dueDate). Every transition is an atomic `updateMany` with status + userId in the WHERE clause: one concurrent winner, idempotent losers (`already_approved` / `already_rejected`), opposite-operation losers get `INVALID_STATE` (409). Ownership, emailId, and AI confidence are never writable; AIGeneration audit untouched.
- Review bypass closed: manual `PATCH /api/tasks/[id]` (and `updateTask` service) now refuse DRAFT/REJECTED tasks (409) — the earlier possibility of setting a user status on a draft directly is eliminated at the query level.
- Draft-scoped API (all session-authenticated, 401 anonymous): `GET /api/tasks/drafts` (queue + source email info), `PATCH /api/tasks/drafts/[id]`, `POST /api/tasks/drafts/[id]/approve`, `POST /api/tasks/drafts/[id]/reject`, `POST /api/tasks/drafts/approve-all` (optional `emailId` scope; foreign ids match 0).
- Review UI `/dashboard/reviews`: drafts grouped by source email (subject/sender/date/excerpt), `AI · n%` confidence badges (destructive ≤ 50), inline editing, Approve/Reject/Approve-all. Dashboard shows an "N AI drafts waiting for review" banner. Normal listings exclude DRAFT and REJECTED.
- `TaskServiceError` gained `INVALID_STATE`; `conflict()` (409) response helper.

### Incomplete features / deferrals

- Rejected-task history view → Phase 8 dashboard. Confidence badge on approved tasks in the main list → Phase 8 polish. Rate limiting → Phase 10.

### Files created

- `lib/tasks/approval.ts`
- `app/api/tasks/drafts/route.ts`, `app/api/tasks/drafts/[id]/route.ts`, `app/api/tasks/drafts/[id]/approve/route.ts`, `app/api/tasks/drafts/[id]/reject/route.ts`, `app/api/tasks/drafts/approve-all/route.ts`
- `app/dashboard/reviews/page.tsx`, `components/review/draft-review-list.tsx`
- `tests/approval.test.ts`

### Files modified

- `lib/tasks/types.ts` (REJECTED, SYSTEM_TASK_STATUSES), `lib/tasks/service.ts` (error codes, draft guard, listings), `lib/validation/task.ts` (draftEditSchema, approveAllSchema), `lib/api/http.ts` (conflict), `app/api/tasks/route.ts` + `app/api/tasks/[id]/route.ts` (404/409 mapping), `app/dashboard/page.tsx` (pending-review banner), `PROJECT_PLAN.md`, `PROJECT_PROGRESS.md`, `PROJECT_RESULT.md`, `README.md`

### Database changes

- None (no migration): `REJECTED` is a new app-level value on the existing string `status` column.

### API changes

- New draft review endpoints (see above). `PATCH /api/tasks/[id]` behavior tightened: DRAFT/REJECTED → 409 `INVALID_STATE` (was: modifiable).

### Tests performed and results

| Check | Command | Result |
|---|---|---|
| Full test suite | `npm test` | **PASS — 11 files, 171/171 tests** (19 new approval tests; 152 regression) |
| Lint | `npm run lint` | **PASS — 0 errors, 0 warnings** |
| Type checking | `npm run typecheck` | **PASS** (includes `next typegen`) |
| Production build | `npm run build` | **PASS** — all 5 new draft routes + `/dashboard/reviews` registered |
| Runtime smoke (live dev server) | curl + DB seed | **PASS** — drafts list (2, newest first, confidence, email info); edit 200; approve `{"result":"approved"}` then re-approve `{"result":"already_approved"}`; reject-after-approve 409; approve-all `{"approved":1}`; dashboard banner + link present; `/dashboard/reviews` renders draft; anonymous → 307 `/login?next=/dashboard/reviews`; cross-user approve → 404 with victim intact |

### Security / concurrency verification

- **IDOR:** cross-user approve/reject/edit/list/approve-all all tested at service and API level → NOT_FOUND (or 0 approved) with the victim's draft untouched.
- **Draft-only transitions:** approve/reject operate only on DRAFT (WHERE-enforced); conflicting or post-terminal transitions → 409; editing never changes status; manual APIs cannot touch DRAFT/REJECTED tasks — review cannot be bypassed (tested).
- **Races:** parallel double-approve and double-reject → exactly one transition, both callers succeed idempotently; parallel approve+reject → exactly one winner, stored state always equals the winner's outcome (tested).
- **Audit preservation:** approve/reject/edit never modify confidence, emailId, userId, or AIGeneration rows (tested).
- **Arbitrary transitions:** manual status updates remain limited to USER_TASK_STATUSES; DRAFT→anything requires the review endpoints.

### Known issues

- Rejected tasks are excluded from listings with no history view yet (Phase 8). The reviews page caps at the 100 newest drafts. Carried over: provider bridge (Phase 12), Prisma CLI advisories (dev-only), Node engine warnings, SQLite enum note, AI sweep backoff (Phase 9).

### Next phase

- **Phase 8 — Dashboard and Task Management** (status NOT_STARTED). Do not begin without explicit instruction.

## Phase 6 Implementation Entry (2026-08-22)

- **Current phase:** Phase 6 — AI Task Extraction
- **Phase status:** COMPLETED
- **Project state:** Full email→tasks pipeline live: signed delivery → inline parsing → AI extraction (strict validated JSON) → DRAFT tasks + AIGeneration audit. **Phase 7 has NOT started** — drafts cannot be approved/rejected/edited yet (they are hidden from normal listings and manual task APIs).

### Completed features

- `lib/ai/schema.ts` — strict zod schema for model output (title/description/dueDate|null/priority/confidence/references; ≤10 tasks; unknown fields stripped). Malformed output never reaches the database.
- `lib/ai/prompt.ts` (`PROMPT_VERSION=1`) — system/user separation; email body wrapped in `<<<EMAIL … EMAIL>>>` delimiters as explicit UNTRUSTED DATA with rules to ignore embedded instructions; `CURRENT_DATE` for relative-deadline resolution; never invent dates; task splitting; `[]` for nothing actionable; identifier preservation.
- `lib/ai/extract.ts` — OpenAI-compatible chat completions via plain fetch (no SDK); injectable chat function; 15s per-attempt timeout; **one repair retry** on invalid JSON/schema (assistant+correction messages); code-fence/prose stripping; classified failures (timeout/provider_error/invalid_output/unconfigured); never throws.
- `lib/tasks/draft.ts` — `generateDraftsForEmail`: atomic claim (PARSED/AI_FAILED→PROCESSING via updateMany) guarantees exactly-once drafting under redelivery/concurrency; outcomes: `PROCESSED`+DRAFT tasks / `NO_TASKS` / `AI_FAILED` (retryable), each with an `AIGeneration` audit row (model, prompt version, status, reason, tasksFound, char counts, bounded rawOutput, attempts, durationMs). `extractPendingEmails` sweep for cron/manual retry.
- Webhook runs extraction inline after parsing; extraction failure still returns 200 (delivery valid; sweep is the retry path).
- Task gains `DRAFT` status + `confidence Int?`; manual task APIs and default listings exclude drafts (`USER_TASK_STATUSES`).
- Env: `OPENAI_API_KEY` required in production (boot fail-fast); `OPENAI_BASE_URL`/`OPENAI_MODEL` defaults (`https://api.openai.com/v1` / `gpt-4o-mini`).

### Incomplete features / deferrals

- Review/approve/reject/edit UI + REJECTED status → Phase 7. Cron wiring for `extractPendingEmails` → Phase 9. Retry backoff for AI_FAILED → with the Phase 9 cron. Real-model end-to-end validation → Phase 12 deployment.

### Files created

- `lib/ai/schema.ts`, `lib/ai/prompt.ts`, `lib/ai/extract.ts`, `lib/tasks/draft.ts`
- `tests/ai-extraction.test.ts`, `tests/webhook-ai.test.ts`
- `prisma/migrations/20260822163418_phase6_ai_extraction/migration.sql`

### Files modified

- `prisma/schema.prisma` (AIGeneration, Task.confidence, Email relation), `lib/tasks/types.ts` (DRAFT, USER_TASK_STATUSES, NO_TASKS/AI_FAILED email statuses, LOW_CONFIDENCE_THRESHOLD), `lib/tasks/service.ts` (confidence in payload; drafts excluded from default listing), `lib/validation/task.ts` (manual status enum excludes DRAFT), `app/api/webhooks/inbound-email/route.ts` (inline extraction), `lib/env.ts` (AI config + production enforcement), `vitest.config.ts` (fake AI key for tests), `tests/env.test.ts`, `tests/inbound-email.test.ts` + `tests/email-parsing.test.ts` (draft module mocked to keep parse-scope assertions), `.env.example`, 4 docs.

### Database changes

- New `AIGeneration` model (emailId FK cascade, model, promptVersion, status, reason, tasksFound, inputChars, outputChars, rawOutput ≤20k, errorMessage ≤500, attempts, durationMs; index on emailId). `Task.confidence Int?`. Migration `20260822163418_phase6_ai_extraction` (additive, no data loss).

### API changes

- None (no new endpoints). Webhook behavior extended: actionable emails land `PROCESSED` with DRAFT tasks + audit row; nothing-actionable → `NO_TASKS`; extraction failure → `AI_FAILED` — all still returning 200 to the provider.

### Tests performed and results

| Check | Command | Result |
|---|---|---|
| Full test suite | `npm test` | **PASS — 10 files, 152/152 tests** (30 new; 122 regression) |
| Lint | `npm run lint` | **PASS — 0 errors, 0 warnings** |
| Type checking | `npm run typecheck` | **PASS** (includes `next typegen`) |
| Production build | `npm run build` | **PASS** |
| Migration | `prisma migrate dev` | **PASS** — additive `phase6_ai_extraction` |
| Runtime smoke (live dev server, no AI key) | curl + DB check | **PASS** — delivery 200 → parsed (raw cleared, cleanBody set) → `AI_FAILED` with `FAILED` audit row (reason `unconfigured`, attempts 0), 0 tasks, no crash |

### Security/prompt-injection verification

- **Strict validation:** every model output passes the zod schema before use; unknown fields stripped (a model-emitted `userId` cannot pass); bounds on all strings/arrays/counts; malformed JSON/schema → repair retry → `invalid_output` → `AI_FAILED` (never a crash, never partial data).
- **Prompt injection (tested):** instructions exist only in the system message; the email body appears only in the user message inside `<<<EMAIL/EMAIL>>>` delimiters; the system prompt orders ignoring embedded instructions; an injection payload is asserted present only as delimited data; `CURRENT_DATE` prevents date invention under instruction pressure.
- **Authorization preserved:** drafts inherit `email.userId` server-side; no client input participates in extraction; manual task APIs reject DRAFT status; drafts excluded from default listings (IDOR surface unchanged — task authz regression suite still green).
- **Secrets:** `OPENAI_API_KEY` server-side only, required at production boot; never logged; audit rows contain char counts and model output — never the email input body.

### Known issues

- Inline extraction adds AI latency (≤15s×2) to the webhook request; providers that time out will redeliver — dedup + atomic claim make this safe (verified). Sweep retry has no backoff yet (Phase 9 cron). `temperature: 0` without `response_format` for maximum provider compatibility (repair path covers format drift). Carried over: provider bridge (Phase 12), Prisma CLI advisories (dev-only), Node engine warnings, SQLite enum note.

### Next phase

- **Phase 7 — Task Review and Approval** (status NOT_STARTED). Do not begin without explicit instruction.

## Phase 5 Implementation Entry (2026-08-22)

- **Current phase:** Phase 5 — Email Parsing and Normalization
- **Phase status:** COMPLETED
- **Project state:** Inbound emails are now parsed and normalized end-to-end: the webhook stores and parses in the same request, producing a sanitized, quote-free, size-bounded plain-text `cleanBody` and clearing the transient raw body. **Phase 6 has NOT started** — no AI extraction, prompts, or task-draft creation exists.

### Completed features

- `lib/email/sanitize.ts` — dependency-free HTML→text conversion: comments, `<script>`, `<style>`, and `<head>` blocks dropped WITH content; structural tags (`<br>`, `</p>`, `</div>`, `</tr>`, `<li>`, headings) become newlines/bullets; all remaining tags stripped; ~40 named entities + numeric/hex code points decoded AFTER stripping so entity-encoded markup (`&lt;script&gt;…`) becomes inert literal text.
- `lib/email/quotes.ts` — conservative quote/signature removal (English heuristics): `-----Original Message-----` / `----- Forwarded message -----` separators, forwarded header blocks (≥2 consecutive From:/To:/Subject:/… lines), `On … wrote:` reply markers, `--` signature delimiter, device signatures (`Sent from my iPhone`, `Get Outlook for …`); `>`-quoted lines dropped when other content remains; never returns empty (falls back to original).
- `lib/email/parse.ts` — `normalizeEmailBody`: HTML detection (`looksLikeHtml`) → conversion → CRLF/whitespace normalization → quote stripping → hard cap `CLEAN_BODY_MAX_CHARS` = 20,000.
- `lib/email/service.ts` — `processEmail(id)`: stores `cleanBody`, replaces the provisional `excerpt` (2,000-char cap), **clears `rawTextBody`**, sets status `PARSED` (or `FAILED`, retryable, on error); idempotent (raw-less emails are skipped). `processPendingEmails(limit)` sweeps `RECEIVED` rows still holding raw bodies (for a Phase 9 cron / manual retry).
- Phase 4 webhook updated: after a successful `received`, the email is parsed inline — the transient raw body lives only within the single webhook request. Processing failure marks `FAILED` but the delivery still returns 200 (dedup makes provider redelivery useless; the sweep is the retry path).
- `EMAIL_STATUSES` gained `PARSED`.

### Incomplete features / deferrals

- AI extraction/draft tasks → Phase 6 (will consume `cleanBody`). Review/approval UI → Phase 7. Processing-cron wiring → Phase 9. Non-English quote markers → future enhancement (documented heuristic limitation).

### Files created

- `lib/email/sanitize.ts`, `lib/email/quotes.ts`, `lib/email/parse.ts`, `tests/email-parsing.test.ts`
- `prisma/migrations/20260822161249_phase5_email_parsing/migration.sql`

### Files modified

- `prisma/schema.prisma` (`Email.cleanBody`), `lib/email/service.ts` (processing functions), `lib/tasks/types.ts` (`PARSED` status), `app/api/webhooks/inbound-email/route.ts` (inline parse), `tests/inbound-email.test.ts` (post-parsing expectations), `PROJECT_PLAN.md`, `PROJECT_PROGRESS.md`, `PROJECT_RESULT.md`, `README.md`

### Database changes

- `Email.cleanBody String?` — sanitized plain-text body for AI/review (additive migration, no data loss). `rawTextBody` semantics: transient, cleared by processing.

### API changes

- None (no new endpoints). `POST /api/webhooks/inbound-email` behavior extended: successful deliveries now land as `PARSED` with `cleanBody` set and `rawTextBody` cleared in the same request; response shape unchanged.

### Tests performed and results

| Check | Command | Result |
|---|---|---|
| Full test suite | `npm test` | **PASS — 8 files, 122/122 tests** (29 new parsing tests; 93 regression incl. updated webhook tests) |
| Lint | `npm run lint` | **PASS — 0 errors, 0 warnings** |
| Type checking | `npm run typecheck` | **PASS** (includes `next typegen`) |
| Production build | `npm run build` | **PASS** |
| Migration | `prisma migrate dev` | **PASS** — additive `phase5_email_parsing` applied |
| Runtime smoke (signed webhook, live server) | curl + DB check | **PASS** — HTML email with `<style>`, `<script>document.cookie</script>`, `&nbsp;`, bold/italic markup, entity-encoded quoted reply, `--` signature, device signature → stored `PARSED`, `rawTextBody: null`, `cleanBody: "Hi team,\n\nPlease review contract #C-42 & confirm by Friday 5pm."` |

### Security/privacy verification

- **Malicious HTML neutralized** (tested): script/style/comment/head content removed entirely (not leaked as text); event-handler attributes and URLs die with their tags; iframes stripped.
- **XSS model**: output is plain text only; stored values never rendered as HTML (React text nodes escape on display). Entity-encoded markup decodes to inert literal text — asserted.
- **Privacy contract honored**: `rawTextBody` cleared within the same webhook request as intake; `cleanBody`/`excerpt` are the only persisted content; clean body capped at 20,000 chars, excerpt at 2,000; logs carry emailId + character counts only — never content.
- **Robustness**: never-empty quote stripping (falls back to original); idempotent reprocessing; oversized bodies bounded at intake (256k) and after parsing (20k).

### Known issues

- Quote/signature heuristics are English-only and conservative (a non-standard signature without `--` may survive into the clean body; Phase 7 review UI lets users edit). MIME parsing is intentionally absent — the provider contract delivers extracted text/html bodies. Carried over: Prisma CLI dev-chain advisories (dev-only), Node engine warnings, SQLite enum note, provider bridge = Phase 12.

### Next phase

- **Phase 6 — AI Task Extraction** (status NOT_STARTED). Do not begin without explicit instruction.

## Phase 4 Implementation Entry (2026-08-22)

- **Current phase:** Phase 4 — Inbound Email Infrastructure
- **Phase status:** COMPLETED
- **Project state:** Provider-facing inbound email webhook is live: HMAC-signed delivery → recipient validation → idempotent storage as `RECEIVED` with transient raw body for Phase 5. **Phase 5 has NOT started** — no parsing, quote/signature removal, sanitization, or AI extraction exists.

### Completed features

- `POST /api/webhooks/inbound-email` — provider-agnostic canonical JSON contract signed with `HMAC-SHA256(secret, "${timestamp}.${rawBody}")` via `x-webhook-timestamp`/`x-webhook-signature` headers; constant-time compare (`crypto.timingSafeEqual`); ±5-minute replay window; unsigned/stale/tampered → 401 `INVALID_SIGNATURE`; missing secret → 503 `WEBHOOK_NOT_CONFIGURED`; 1MB guard → 413.
- Recipient validation → user lookup via the `(localPart, domain)` unique constraint (normalized trim/lowercase); unknown or inactive inbox → 404 `UNKNOWN_RECIPIENT` (no user enumeration; addresses are 100-bit random).
- Idempotent intake: the `(inboxAddressId, messageId)` DB constraint is authoritative; duplicates → `200 {status:"duplicate"}` without reprocessing or overwriting; same messageId to another inbox accepted (per-inbox dedup).
- Transient raw storage: `Email.rawTextBody` (text preferred, html fallback) truncated at intake to 256,000 chars for Phase 5 to parse and clear; provisional 2,000-char `excerpt`; attachments never accepted. `receivedAt` honored from payload when provided.
- `INBOUND_EMAIL_WEBHOOK_SECRET` required in production (boot fail-fast); optional in dev (endpoint self-reports 503).
- Logs restricted to ids and byte sizes — never bodies, subjects, or addresses.

### Incomplete features / deferrals

- Parsing/normalization/sanitization → Phase 5 (will consume and clear `rawTextBody`). Rate limiting on the webhook → Phase 10. Email processing queue/cron cadence → Phase 5+. Concrete provider bridge (DNS + adapter, e.g. Mailgun routes → canonical JSON) → Phase 12 deployment.

### Files created

- `app/api/webhooks/inbound-email/route.ts`
- `lib/email/verify.ts`, `lib/email/service.ts`, `lib/validation/email.ts`
- `tests/inbound-email.test.ts`
- `prisma/migrations/20260822155448_phase4_inbound_email/migration.sql`

### Files modified

- `prisma/schema.prisma` (Email.rawTextBody), `lib/env.ts` (production webhook-secret enforcement), `vitest.config.ts` (test webhook secret), `tests/env.test.ts` (new production cases), `.env.example`, `PROJECT_PLAN.md`, `PROJECT_PROGRESS.md`, `PROJECT_RESULT.md`, `README.md`

### Database changes

- `Email.rawTextBody String?` — transient raw body column (additive migration `20260822155448_phase4_inbound_email`, no data loss). No new constraints or indexes (dedup authority remains `(inboxAddressId, messageId)`).

### API changes

- New: `POST /api/webhooks/inbound-email` — 200 `{status:"received"|"duplicate"}` · 400 `INVALID_JSON`/`VALIDATION_ERROR` · 401 `INVALID_SIGNATURE` · 404 `UNKNOWN_RECIPIENT` · 413 `PAYLOAD_TOO_LARGE` · 503 `WEBHOOK_NOT_CONFIGURED`.

### Tests performed and results

| Check | Command | Result |
|---|---|---|
| Full test suite | `npm test` | **PASS — 7 files, 93/93 tests** (22 new: 9 signature unit + 13 webhook integration; 71 regression incl. auth/tasks/inbox) |
| Lint | `npm run lint` | **PASS — 0 errors, 0 warnings** |
| Type checking | `npm run typecheck` | **PASS** (includes `next typegen`) |
| Production build | `npm run build` | **PASS** — `/api/webhooks/inbound-email` registered |
| Migration | `prisma migrate dev` | **PASS** — additive `phase4_inbound_email` applied |
| Runtime smoke (dev server + signed curl) | see below | **PASS** — all paths verified live |

Runtime smoke (exact): unconfigured server → 503 `WEBHOOK_NOT_CONFIGURED`; signed valid delivery → 200 `{status:"received"}` (row stored `RECEIVED`, raw body intact, sender normalized); exact redelivery → 200 `{status:"duplicate"}` with exactly 1 stored row; tampered body → 401; unsigned → 401; unknown recipient → 404.

### Security verification

- **Signature**: HMAC-SHA256 over raw body + timestamp, timing-safe compare, length-mismatch safe; rejects missing headers, wrong secret, tampered body, stale (>300s) and future timestamps, malformed hex; boundary at exactly ±300s accepted. Signature gate runs BEFORE recipient lookup (no recipient oracle for unsigned traffic) — tested.
- **Idempotency**: DB-constraint-authoritative; duplicates acknowledged 200 without side effects; original content never overwritten by a replay — tested.
- **Enumeration**: unknown recipient and inactive address both uniform 404; inbox local parts carry ~100 bits of entropy.
- **Payload safety**: zod-validated (messageId/from/to/subject/body bounds, strict ISO receivedAt); 1MB request guard; intake truncation to 256k chars; attachments not part of the contract.
- **Privacy**: raw body stored transiently by design (Phase 5 clears it); logs contain ids/byte sizes only; error messages generic.
- **Configuration**: production boot refuses a missing `INBOUND_EMAIL_WEBHOOK_SECRET`; dev self-reports 503 instead of accepting unsigned traffic.

### Known issues

- The concrete inbound provider (and its DNS/bridge) is still a Phase 12 deployment task; the implemented contract is provider-agnostic with Mailgun-style HMAC mapping documented. Carried over: Prisma CLI dev-chain audit advisories (dev-only), Node engine warnings, SQLite enum note, Secure-cookie-over-http note.

### Next phase

- **Phase 5 — Email Parsing and Normalization** (status NOT_STARTED). Do not begin without explicit instruction.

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
| 4 | Inbound Email Infrastructure | COMPLETED |
| 5 | Email Parsing and Normalization | COMPLETED |
| 6 | AI Task Extraction | COMPLETED |
| 7 | Task Review and Approval | COMPLETED |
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
