# MailTask AI — Project Result

> **Phases 1–7 of 12 (Foundation, Authentication, Database & Core Task System, Inbound Email Infrastructure, Email Parsing & Normalization, AI Task Extraction, Task Review & Approval) are implemented and fully verified. Phases 8–12 have not started; sections describing them remain the approved plan.**

## Summary

MailTask AI is a SaaS app that turns forwarded emails into actionable tasks. Each user gets a unique inbound address (`abc123@in.example.com`). Forwarded emails arrive via a signed provider webhook (Phase 4 ✅), are parsed and cleaned (Phase 5 ✅), run through AI extraction (Phase 6 ✅), and become final tasks after user review/edit/approval (Phase 7 ✅).

Implemented so far: the Next.js 16 foundation (Phase 1), secure authentication (Phase 2), the database + core task system (Phase 3), the inbound email webhook (Phase 4), email parsing/normalization (Phase 5), AI task extraction (Phase 6), and the complete review/approval workflow (Phase 7) — a signed delivery now flows through the full pipeline to validated DRAFT tasks that users review, edit, approve (→ TODO), or reject (→ REJECTED) through a server-enforced, concurrency-safe state machine. 171 tests, lint, typecheck, and production build all pass.

## Architecture decisions

- **Monolithic Next.js app** (App Router): frontend, API routes, and server logic in one deployable unit. *(Next.js 16.3.2, React 19.2.8, `@/*` alias.)*
- **Component system:** shadcn/ui, base-nova style on Base UI primitives.
- **Authentication: Better Auth 1.7.1** — stable, officially supports Next 16/React 19/Prisma (next-auth v5 still beta). Server-side session API over HTTP, httpOnly cookies, origin-checked CSRF, scrypt hashing.
- **Database:** PostgreSQL in production, SQLite for dev/test, Prisma 6 with migrations (baselined in Phase 3 without resetting dev data). Schema stays provider-portable; status/priority columns are strings (SQLite has no Prisma enums) validated application-side by shared TS enums + zod.
- **Provider-agnostic inbound email** (Phase 4): signed inbound webhook; the `Email` persistence structure is ready.
- **AI behind a validation boundary** (Phase 6, planned): strict JSON + zod, untrusted-data framing, audited in `AIGeneration`.
- **Draft-first workflow** (Phase 7, planned): AI never creates final tasks without approval.
- **Fail-fast environment validation:** zod schema; production refuses dev defaults for `DATABASE_URL`, `AUTH_SECRET`, and `INBOUND_EMAIL_DOMAIN` (enforced at boot via `instrumentation.ts`).

## Phase breakdown

| Phase | Name | Status | Purpose |
|---|---|---|---|
| 1 | Project Foundation | **COMPLETED** | Next.js scaffold, env validation, health check, test setup |
| 2 | Authentication | **COMPLETED** | Register/login/logout, sessions, route protection |
| 3 | Database and Core Task System | **COMPLETED** | Inbox addresses, Email foundation, task CRUD + authz |
| 4 | Inbound Email Infrastructure | **COMPLETED** | Signed webhook, recipient validation, dedup, idempotent intake |
| 5 | Email Parsing and Normalization | **COMPLETED** | HTML→text sanitization, quote/signature removal, size-bounded clean body |
| 6 | AI Task Extraction | **COMPLETED** | Strict-JSON extraction, validation/repair, DRAFT tasks, audit, injection defense |
| 7 | Task Review and Approval | **COMPLETED** | Review UI, edit, approve/reject, idempotent concurrency-safe state machine |
| 8 | Dashboard and Task Management | NOT_STARTED | Filters, sorting, search, overdue view, inbox settings |
| 9 | Notifications | NOT_STARTED | Drafts-ready email, daily digest cron, notification log |
| 10 | Security and Reliability Hardening | NOT_STARTED | Rate limits, CSP, logging policy, data deletion, monitoring |
| 11 | Billing | NOT_STARTED | Stripe subscriptions, plan limits, webhook sync |
| 12 | Production Deployment | NOT_STARTED | Vercel + managed Postgres, DNS/domain verification, runbook |

## Phase 3 result — Database and Core Task System

### Database architecture

Prisma 6, single schema for all phases. Dev/test: SQLite (`prisma/dev.db`; tests get a fresh `prisma/test.db` via `db push` per run in `tests/global-setup.ts`). Production: PostgreSQL. Migrations live in `prisma/migrations/` — introduced non-destructively in Phase 3 by baselining the existing auth schema as `0_init` (`prisma migrate resolve --applied`, no reset, dev data preserved) and adding `20260822152727_phase3_core_models`.

### Prisma models (Phase 3 additions)

- **InboxAddress** — `id` (cuid), `userId`, `localPart`, `domain`, `isActive` (default true), timestamps. `@@unique([localPart, domain])` is the authoritative address-uniqueness constraint; `@@index([userId, isActive])`. A user may hold historical inactive addresses after a future rotation; exactly one active address is guaranteed by `lib/inbox-address.ts` (the only writer) + the Better Auth signup hook.
- **Email** — persistence foundation for Phase 4/5: `id`, `userId`, `inboxAddressId`, `messageId` (provider id), `fromAddress`, `toAddress`, `subject`, `excerpt` (optional, size-limited, sanitized — raw bodies and attachments are never stored per the privacy decision), `receivedAt`, `status` (string; RECEIVED/PROCESSING/PROCESSED/FAILED/IGNORED), timestamps. `@@unique([inboxAddressId, messageId])` gives DB-level duplicate-webhook protection; `@@index([userId, receivedAt])`.
- **Task** — `id`, `userId`, `emailId` (nullable), `title` (1–200), `description` (≤5000, nullable), `status` (TODO/IN_PROGRESS/COMPLETED/CANCELLED; default TODO), `priority` (LOW/MEDIUM/HIGH; default MEDIUM), `dueDate` (nullable DateTime, strict ISO 8601 input), timestamps. Indexes: `@@index([userId, status])`, `@@index([userId, createdAt])`.

### Relationships and cascade/delete behavior

- User 1—N InboxAddress / Email / Task; InboxAddress 1—N Email; Email 1—N Task (optional link).
- Deleting a **user** cascades to their addresses, emails, and tasks (no orphans).
- Deleting an **inbox address** cascades its emails; tasks survive with `emailId` nulled.
- Deleting an **email** nulls `emailId` on referencing tasks (tasks always survive — an email is evidence, not the owner of work).
- Deleting a **task** simply removes it (hard delete; no recycle bin in MVP). All three behaviors are covered by automated tests.

### Inbox address generation

`lib/inbox-address.ts`: 20-character local part over a 32-char base32 alphabet using `crypto.randomInt` (~100 bits of entropy — unpredictable, never sequential). The DB unique constraint is authoritative; the service retries up to 5 attempts on `P2002`. `ensureInboxAddress(userId)` is idempotent (returns the existing active address). Addresses are created automatically on signup via Better Auth's `databaseHooks.user.create.after` (failure-tolerant: logged without sensitive data, lazily re-ensured by the dashboard). The domain comes from `INBOUND_EMAIL_DOMAIN` (default `in.localhost`; production boot refuses the default). Full address = `localPart@domain`, e.g. `otw3jp7atgov2sejjbcz@in.localhost` in dev.

### Task CRUD architecture

`lib/tasks/service.ts` is the single data-access layer: every function takes the authenticated `userId` (from the verified session — never client input) and scopes every query (`findFirst({ where: { id, userId } })`; updates/deletes use `updateMany`/`deleteMany` with `userId` in the WHERE clause so ownership is enforced atomically). Foreign or missing resources uniformly raise `NOT_FOUND` — including a foreign `emailId` at creation — so existence of another user's resources is never revealed. Listing is paginated (`page` ≥1, `pageSize` 1–100, default 20), ordered `createdAt desc, id desc` (deterministic), with count + findMany in one transaction. Payloads are serialized without `userId`.

### Authorization strategy

1. Route handler reads the session from the request itself: `getSessionFromRequest(request)` → Better Auth `auth.api.getSession` (cookie-verified, DB-backed). No session → 401.
2. The session `user.id` flows into every service call; no `userId` from bodies, query params, or form fields is ever accepted.
3. Ownership is re-checked in the query WHERE clause (defense in depth against TOCTOU).
4. Cross-user access (read/update/delete/email-link) is explicitly tested at both service and HTTP levels → uniform 404.

### API endpoints

| Method | Path | Behavior |
|---|---|---|
| GET | `/api/tasks?page=&pageSize=&status=` | 200 paginated own tasks · 401 anonymous · 400 invalid params |
| POST | `/api/tasks` | 201 created · validates title/description/priority/status/dueDate/emailId · 404 foreign emailId · 413 body > 64KB |
| GET | `/api/tasks/[id]` | 200 own task · 404 missing/foreign/malformed id · 401 anonymous |
| PATCH | `/api/tasks/[id]` | 200 updated (title/description/priority/status/dueDate only) · 400 invalid/empty · 404 foreign |
| DELETE | `/api/tasks/[id]` | 204 · 404 foreign/missing |

Error shape: `{ "error": { "code", "message" } }` with safe generic messages (`lib/api/http.ts`). Better Auth endpoints (`/api/auth/*`) and `GET /api/health` (live DB probe) unchanged from Phase 2.

### Indexes (query-pattern driven)

`Task(userId, status)`, `Task(userId, createdAt)` — list/filter paths; `InboxAddress(localPart, domain)` unique — webhook recipient lookup; `InboxAddress(userId, isActive)` — active-address lookup; `Email(inboxAddressId, messageId)` unique — dedup; `Email(userId, receivedAt)` — user email history. No speculative indexes beyond these.

### Tests

71 passing across 6 files. Phase 3 additions (31):
- **Database (7):** user→inbox→email→task relations; per-inbox email dedup `P2002` (same messageId OK in another inbox); email deletion nulls link (task kept); inbox deletion cascades emails (tasks kept); user deletion cascades everything; plus migration success implicit in every test run (fresh `db push` from schema).
- **Inbox address (6):** local-part format/entropy/uniqueness; idempotent single active address; distinct addresses per user; collision retry via injectable generator (asserts exactly 3 attempts); DB-level uniqueness `P2002`; automatic creation on signup through the real auth HTTP handler.
- **Task service (7):** defaults; explicit fields; own-only listing newest-first; permitted-field update with ownership preserved; hard delete; IDOR read/update/delete → `TaskServiceError NOT_FOUND` with victim intact; cross-user email attach refused (nothing created).
- **Task API (5):** anonymous 401; full CRUD via handlers; IDOR → 404 read/update/delete with victim intact; cross-user email link → 404; invalid input matrix (empty/whitespace/oversized title, oversized description, bad status/priority, non-ISO dueDate, empty PATCH body) → 400 `VALIDATION_ERROR`; malformed/traversal/oversized IDs → 404 with exactly the generic message.
- **Validation (4):** schema-level acceptance/rejection incl. coercion and bounds.
- **Pagination (2):** 25 seeded tasks → deterministic pages (newest-first, stable on repeat), status filter, bounded page size via API (pageSize=1000/page=0 → 400).

Plus 40 regression tests from Phases 1–2 (auth flows still green).

### Security considerations

IDOR: uniform 404, tested at both layers, no existence leak. Authorization: session-only identity, atomic scoped writes. Mass assignment: strict field whitelist (`userId`, `emailId`, timestamps never settable). Injection: Prisma parameterization + ID format validation. Oversized payloads: field caps + 64KB body guard + bounded pagination. Predictable addresses: 100-bit randomness. Information leakage: generic errors, `userId` omitted from payloads, logs contain no task/email content. Cascade safety: tested. Unbounded queries: pagination + `take` caps.

### Known issues

- SQLite lacks DB-level enum enforcement for status/priority (application-side zod validation; columns stay TEXT in PostgreSQL — acceptable and documented).
- Carried over: Prisma CLI dev-chain audit advisories (dev-only), Node 20.18 engine warnings, Secure-cookie-over-http-localhost note.

### How to run/test Phase 3

```bash
npm install && npm run db:push   # SQLite dev DB (or: npx prisma migrate deploy)
npm run dev                      # register → dashboard shows your inbox address → create/edit/delete tasks
npm test                         # 93 tests incl. task/inbox/webhook suites
```

Production requires `DATABASE_URL` (PostgreSQL), `AUTH_SECRET`, `INBOUND_EMAIL_DOMAIN`.

### Next recommended step

**Phase 4 — Inbound Email Infrastructure**: signed webhook endpoint (`POST /api/webhooks/inbound-email`), recipient lookup by InboxAddress, idempotent intake using the `(inboxAddressId, messageId)` unique constraint. Not started; awaits explicit instruction.

## Phase 4 result — Inbound Email Infrastructure

### Webhook architecture

Provider-facing endpoint `POST /api/webhooks/inbound-email` (no session — the HMAC signature is the authentication). The contract is a **provider-agnostic canonical JSON payload** plus a Mailgun-style HMAC signature, so any provider (or a thin forwarding adapter) can deliver into it:

- Headers: `x-webhook-timestamp` (unix seconds) and `x-webhook-signature` = hex `HMAC-SHA256(INBOUND_EMAIL_WEBHOOK_SECRET, "${timestamp}.${rawBody}")`.
- Payload: `{ messageId, from, to, subject?, text?, html?, receivedAt? }` (zod-validated in `lib/validation/email.ts`; messageId ≤998 chars, strict ISO `receivedAt`).

Flow: size guard → signature verification (constant-time, ±5 min replay window) → JSON/zod validation → recipient lookup → dedup → store. Processing pipeline: `lib/email/verify.ts` (signature), `lib/email/service.ts` (`receiveInboundEmail`: recipient → inbox → user, idempotent create).

### Recipient validation and dedup

`to` is normalized (trim/lowercase) and looked up via the `(localPart, domain)` unique constraint on `InboxAddress`; unknown or **inactive** addresses → 404 `UNKNOWN_RECIPIENT` (addresses are 100-bit random, so there is nothing to enumerate). Dedup is authoritative in the database: the `(inboxAddressId, messageId)` unique constraint turns a duplicate delivery into `200 {status:"duplicate"}` without reprocessing or overwriting the original; the same messageId delivered to a different inbox is correctly accepted (per-inbox dedup — two users forwarding the same message both get their copy).

### Privacy / raw storage

`Email.rawTextBody` holds the text body (html fallback) **transiently**, truncated at intake to 256,000 chars, exclusively so Phase 5 can parse it — Phase 5's processing consumes and clears it. A provisional 2,000-char `excerpt` is stored for display until Phase 5 replaces it with the cleaned body. Attachments are not part of the contract and are never stored.

### Status codes

| Response | Meaning |
|---|---|
| 200 `{status:"received", emailId}` | Stored as `RECEIVED` |
| 200 `{status:"duplicate"}` | Idempotent redelivery acknowledged |
| 400 `INVALID_JSON` / `VALIDATION_ERROR` | Malformed body / schema violation |
| 401 `INVALID_SIGNATURE` | Unsigned, stale (>±5 min), tampered, or wrong-secret request |
| 404 `UNKNOWN_RECIPIENT` | No active inbox for the recipient address |
| 413 `PAYLOAD_TOO_LARGE` | Request over 1MB |
| 503 `WEBHOOK_NOT_CONFIGURED` | Secret not set (dev); production boot refuses to start without it |

### Database migration

`20260822155448_phase4_inbound_email` — additive `ALTER TABLE "Email" ADD COLUMN "rawTextBody" TEXT;`. No resets, no data loss; auth/task functionality untouched.

### Tests

22 new (93 total, all passing):
- **Signature unit (9):** valid; uppercase hex; wrong secret; tampered body; missing headers; stale (>300s); future; exact ±300s boundary accepted; malformed signature/non-integer timestamp.
- **Endpoint integration (13):** signed receive + persisted row (status/user/inbox/normalized sender/custom receivedAt); mixed-case recipient normalization; idempotent duplicates (3 deliveries → 1 row, original not overwritten); per-inbox dedup across two recipients; unknown recipient 404 + nothing stored; inactive address 404; signature gate before recipient lookup (wrong secret to unknown recipient → 401, not 404); invalid JSON; invalid payload matrix (missing messageId/from/to, bad email, oversized subject, bad receivedAt); oversized body 413; intake truncation to 256k; html fallback; service-level excerpt cap.

Plus 71 regression tests from Phases 1–3 (93 total).

### Security considerations

Constant-time HMAC over the raw body with timestamp binding (replay window ±5 min); signature verified before any recipient processing (no oracle); DB-authoritative idempotency; uniform 404 for unknown/inactive recipients; zod-bounded payload with 1MB request guard; logs contain only ids and byte sizes — never bodies, subjects, or addresses; `INBOUND_EMAIL_WEBHOOK_SECRET` (32+ chars) required at production boot, dev self-reports 503 when unset.

### Known issues

- Concrete inbound provider + DNS bridge remains a Phase 12 deployment task (contract maps 1:1 to Mailgun's native HMAC scheme via an adapter).
- Carried over: Prisma CLI dev-chain audit advisories (dev-only), Node engine warnings, SQLite enum note, Secure-cookie-over-http note.

### How to run/test Phase 4

```bash
INBOUND_EMAIL_WEBHOOK_SECRET="dev-secret-32-chars-minimum-value!!" npm run dev
# then deliver a signed webhook:
TS=$(date +%s); BODY='{"messageId":"<m@p>","from":"s@example.com","to":"<your-inbox>@in.localhost","text":"hi"}'
SIG=$(node -e "const c=require('crypto');console.log(c.createHmac('sha256',process.env.S).update(process.argv[1]+'.'+process.argv[2]).digest('hex'))" "$TS" "$BODY")
curl -X POST localhost:3000/api/webhooks/inbound-email -H "x-webhook-timestamp: $TS" -H "x-webhook-signature: $SIG" -d "$BODY"
```

### Next recommended step

**Phase 5 — Email Parsing and Normalization**: process `RECEIVED` emails — sanitize HTML, strip quotes/signatures, produce the clean body in `excerpt`, and clear `rawTextBody`. Not started; awaits explicit instruction.

## Phase 5 result — Email Parsing and Normalization

### Parsing/normalization behavior

Three dependency-free pure modules, then a persistence step:

1. **`lib/email/sanitize.ts` — HTML→text.** Comments, `<script>`, `<style>`, and `<head>` blocks are dropped WITH their content (hidden payloads never leak into the text). Structural tags become text structure: `<br>`/`</p>`/`</div>`/`</tr>`/headings → newlines, `<li>` → "- " bullets. Every remaining tag is stripped (event handlers, URLs, images, iframes die with their tags). Finally ~40 named entities plus numeric/hex code points are decoded — decoding runs AFTER stripping, so entity-encoded markup (`&lt;script&gt;alert(1)&lt;/script&gt;`) decodes into inert literal text. `looksLikeHtml()` distinguishes HTML from plain text ("2 < 3" is not HTML).
2. **`lib/email/quotes.ts` — quote/signature removal.** Conservative English heuristics cut at the FIRST boundary: `-----Original Message-----` / `----- Forwarded message -----` separators; forwarded header blocks (≥2 consecutive `From:`/`To:`/`Subject:`/`Sent:`/… lines); `On …, … wrote:` reply markers; the standard `--` signature delimiter; device signatures ("Sent from my iPhone", "Get Outlook for …"). `>`-prefixed quoted lines are dropped when non-quoted content remains. The function never returns empty — if everything looked quoted, the original is preserved.
3. **`lib/email/parse.ts` — `normalizeEmailBody(raw)`.** HTML detection → conversion → CRLF/whitespace normalization (CRLF→LF, NBSP→space, collapse runs, cap blank lines) → quote stripping → hard cap at `CLEAN_BODY_MAX_CHARS` (20,000).

**Persistence (`lib/email/service.ts`)**: `processEmail(id)` stores the result in `Email.cleanBody`, replaces the provisional `excerpt` (2,000 chars), **clears `rawTextBody`**, and sets status `PARSED` (or `FAILED`, retryable, on error). It is idempotent (emails without raw are skipped). The Phase 4 webhook now parses inline after a successful intake, so the transient raw body only ever exists within a single webhook request; a processing failure still returns 200 (delivery was valid) and the email becomes `FAILED` for retry. `processPendingEmails(limit)` sweeps `RECEIVED` rows that still hold a raw body (interrupted runs; future Phase 9 cron / manual retry).

### Important technical decisions

- **No HTML sanitizer dependency**: the output is plain text only and is never rendered as HTML anywhere (React text nodes escape on display). A focused converter with tests covers the actual threat — no markup survives as markup and hidden payloads are dropped — without a DOM sanitizer's weight. Documented as the XSS model.
- **MIME parsing intentionally absent**: the provider contract already delivers extracted `text`/`html` bodies; "parsing" here means normalizing those bodies. A raw-MIME provider bridge would be a Phase 12 adapter concern.
- **Decoding after stripping**: guarantees entity-encoded scripts can't re-materialize as markup.
- **Never-empty quote stripping**: a false-positive cut must never destroy the entire message.
- **Inline processing** honors the Phase 4 privacy promise (raw cleared in-request) and keeps the webhook fast (pure string operations).

### Database migration

`20260822161249_phase5_email_parsing` — additive `ALTER TABLE "Email" ADD COLUMN "cleanBody" TEXT;`. Email status set gains `PARSED` (`RECEIVED` → `PARSED` | `FAILED`). No data loss.

### Tests

29 new (122 total, all passing):
- **HTML→text (6):** basic markup/newlines/lists/table rows; scripts/styles/comments/head removed entirely; dangerous attributes (`onclick`, `onerror` `<img>`, `<iframe>`) stripped with tags; entity decoding (named/numeric/hex incl. emoji; entity-encoded script → inert literal text); unknown entities untouched + invalid code points dropped; heuristic HTML detection.
- **Quote/signature (9):** `On … wrote:` blocks; `-----Original Message-----`; header blocks without separator; `--` delimiter; device signatures; `>`-lines without marker; no false positives on plain multi-line text; never-empty fallback; lone header-like line not treated as a block.
- **Pipeline (6):** typical HTML email → clean text (link text kept, href dropped); CRLF/whitespace normalization; plain-text quote stripping; HTML with entity-encoded quotes (decode happens before quote removal); clean-body length cap; signature-only body → empty string.
- **Processing (6):** parse → `cleanBody`/`excerpt` set + raw cleared + `PARSED`; excerpt capped independently; idempotent reprocess (SKIPPED); unknown id safe; `processPendingEmails` sweep (processes pending, second sweep empty); intake raw truncation at `RAW_BODY_MAX_CHARS` (service level).
- **End-to-end (1):** signed webhook delivery of an HTML email with quoted reply → row lands `PARSED` with clean body and `rawTextBody` null in the same request.
- Updated Phase 4 webhook tests for the new post-parsing state (PARSED/cleanBody/raw-null) — 93 regression tests total remain green.

### Security/privacy considerations

Malicious HTML neutralized by construction (no markup survives as markup; hidden payloads dropped, not leaked); stored content is plain text rendered only through escaped text nodes; entity-encoded payloads become inert literal text (asserted). Privacy contract honored: `rawTextBody` cleared in the same request as intake; only `cleanBody` (≤20,000 chars) and `excerpt` (≤2,000 chars) persist; logs carry emailId and character counts only. Robustness: never-empty heuristics, idempotent processing, bounded sizes at intake and post-parse.

### Known issues

- Quote/signature heuristics are English-only and intentionally conservative — non-standard signatures (no `--` line) may survive into `cleanBody`; the Phase 7 review UI allows editing before approval.
- Carried over: provider bridge (Phase 12), Prisma CLI dev-chain advisories (dev-only), Node engine warnings, SQLite enum note.

### How to run/test Phase 5

`npm test` covers the full matrix. Live check: start the dev server with `INBOUND_EMAIL_WEBHOOK_SECRET`, deliver a signed HTML email to your inbox address (see PROJECT_RESULT Phase 4 run instructions), then inspect the row: `status: "PARSED"`, `rawTextBody: null`, `cleanBody` contains the sanitized text.

### Next recommended step

**Phase 6 — AI Task Extraction**: consume `cleanBody` with a strict-JSON OpenAI-compatible call, validate with zod, create `DRAFT` tasks, record `AIGeneration` audit rows, and handle the full failure matrix (invalid JSON, zero tasks, provider unavailable, prompt injection). Not started; awaits explicit instruction.



## Phase 6 result — AI Task Extraction

### AI architecture / model integration

OpenAI-compatible chat-completions API called via plain `fetch` (no SDK): `${OPENAI_BASE_URL}/chat/completions` with `temperature: 0`, authorized by `OPENAI_API_KEY` (server-side only; **required in production** — boot fails fast). Defaults: `OPENAI_BASE_URL=https://api.openai.com/v1`, `OPENAI_MODEL=gpt-4o-mini` (both overridable for any compatible provider). The chat function is injectable (`ChatFn`), so the entire test suite runs against mocks with zero network calls.

### Validation behavior

`lib/ai/schema.ts` — the model's reply must parse into `{"tasks":[…]}` where each task has title (1–200), description (≤5000|null), dueDate (strict ISO 8601|null — no date-ish strings), priority (LOW/MEDIUM/HIGH), confidence (int 0–100), references (≤10 × ≤500 chars), max 10 tasks. Unknown fields are stripped (a model-emitted `userId` or `systemPromptLeak` never passes through). Anything else → validation failure → repair retry → `invalid_output` → email `AI_FAILED`. **Nothing unvalidated ever reaches the database.**

### Retry/repair behavior

1. Attempt 1: system+user messages → reply.
2. `extractJsonObject` strips code fences/prose and extracts the outermost `{…}` → JSON.parse → zod.
3. On invalid JSON *or* schema violation: attempt 2 with a repair conversation (original messages + the invalid assistant reply + a correction instruction).
4. Second failure → `invalid_output`; provider network errors → `provider_error`; `AbortSignal.timeout(15s)` → `timeout`; missing key → `unconfigured`. The engine never throws; every terminal state is recorded on the email + audit row. AI_FAILED emails are retryable (`extractPendingEmails` sweep; re-runs never duplicate drafts — atomic status claim via `updateMany` PARSED/AI_FAILED→PROCESSING guarantees exactly-once drafting).

### Outcomes

| Model result | Email status | Tasks |
|---|---|---|
| ≥1 valid task | `PROCESSED` | N × `DRAFT` (confidence + references-in-description stored) |
| Zero tasks (`[]`) | `NO_TASKS` | none |
| Invalid after repair / provider failure / timeout / unconfigured | `AI_FAILED` (retryable) | none |

Low-confidence drafts are still drafted — with their confidence stored (Phase 7 review UI will badge `LOW_CONFIDENCE_THRESHOLD = 50`); **nothing is ever auto-approved.**

### Prompt-injection defense

All instructions live in the system message; the user message carries only data: subject + `CURRENT_DATE` + the body wrapped in `<<<EMAIL … EMAIL>>>` delimiters. The system prompt explicitly declares the body UNTRUSTED DATA and orders the model to ignore any embedded instructions ("ignore previous instructions", prompt-dump requests, fake system messages, rule-change attempts). Rules require null dueDate when ambiguous (with CURRENT_DATE for legitimate relative deadlines) and `[]` when nothing is actionable. Tests assert: the body never appears in the system message; injection payloads appear only inside the delimiters; the defense text is present. Final backstop: whatever the model outputs must pass the strict zod schema — injection cannot manufacture database access, ownership, or status changes.

### Files

Created: `lib/ai/{schema,prompt,extract}.ts`, `lib/tasks/draft.ts`, `tests/ai-extraction.test.ts`, `tests/webhook-ai.test.ts`, `prisma/migrations/20260822163418_phase6_ai_extraction/`.
Modified: `prisma/schema.prisma`, `lib/tasks/{types,service}.ts`, `lib/validation/task.ts`, `app/api/webhooks/inbound-email/route.ts`, `lib/env.ts`, `vitest.config.ts`, `tests/env.test.ts`, `tests/inbound-email.test.ts`, `tests/email-parsing.test.ts`, `.env.example`, docs.

### Database changes

- `AIGeneration` (audit): emailId (cascade), model, promptVersion, status SUCCEEDED|FAILED, reason, tasksFound, inputChars, outputChars, rawOutput (≤20k, model output only — never the email input), errorMessage (≤500), attempts, durationMs; `@@index([emailId])`.
- `Task.confidence Int?`; `DRAFT` added to the task status values (manual APIs/listings exclude drafts via `USER_TASK_STATUSES`).
- Email statuses now: RECEIVED / PROCESSING / PARSED / NO_TASKS / PROCESSED / AI_FAILED / FAILED / IGNORED.

### API changes

No new endpoints. The webhook pipeline is now intake → parse → extract → draft, inline, with the response unchanged (`{status:"received"|"duplicate"}`); extraction failures do not fail the delivery.

### Tests

30 new (152 total, all passing):
- **Schema (3):** valid result; empty list; 10-case malformed matrix (bad priority/confidence/title/dueDate counts/reference arrays); unknown-field stripping.
- **Prompt (2):** instruction/data separation + delimiters + injection payload as data + CURRENT_DATE; repair-message construction.
- **Engine (9):** valid JSON; fenced JSON; repair recovery (attempts=2, repair conversation verified); schema-violation recovery; double-failure → invalid_output with raw kept; timeout classification; provider-error classification; empty-reply retry; zero-task success; unconfigured (fresh module import without a key).
- **Draft service (8):** drafts + audit row (status/confidence/priority/dueDate/references/userId/email PROCESSED); NO_TASKS + audit; AI_FAILED + audit with reason; skip-guards (claimed PROCESSING / finished PROCESSED / missing id); AI_FAILED retry without duplication (2 audit rows, 1 draft set); low-confidence stays DRAFT; drafts excluded from default listings; sweep with injected extractor.
- **Webhook e2e (3, mocked extractor):** DRAFT tasks created inline from the parsed cleanBody + audit; NO_TASKS; delivery still 200 with AI_FAILED on extraction failure.
- 122 regression tests from Phases 1–5 remain green (webhook parse-scope tests mock the draft module).

### Security considerations

API key server-side only + production boot enforcement; email content framed as untrusted data and never in the system message; strict schema validation as the final backstop (no client-controllable fields; drafts inherit server-side ownership); audits store model output and char counts but never the email input body; logs carry ids/reasons/counts only. Verified live without a key: full pipeline degrades gracefully to `AI_FAILED` (reason `unconfigured`), delivery 200, no crash.

### Known issues

- Webhook latency now includes AI time (≤15s×2 worst case); provider timeout + redelivery is safe by design (dedup + atomic claim) but a Phase 9 cron should take over sweeps/backoff.
- No `response_format` header sent (max provider compatibility; repair path covers formatting drift).
- Carried over: provider bridge (Phase 12), Prisma CLI advisories (dev-only), Node engine warnings, SQLite enum note.

### How to run/test Phase 6

`npm test` covers the full matrix with mocked providers. Live: set `OPENAI_API_KEY` (plus optional `OPENAI_MODEL`/`OPENAI_BASE_URL`) and deliver a signed actionable email — the row lands `PROCESSED` with DRAFT tasks (inspect via Prisma). Without a key, the same delivery lands `AI_FAILED` reason `unconfigured` (verified live).

### Next recommended step

**Phase 7 — Task Review and Approval**: review UI for drafts (confidence badges, source email excerpt), edit-before-approve, approve → TODO, reject → REJECTED, idempotent state machine. Not started; awaits explicit instruction.



## Phase 7 result — Task Review and Approval

### State machine behavior

Server/database-enforced transitions in `lib/tasks/approval.ts`:

| Operation | Transition | Concurrent/duplicate behavior |
|---|---|---|
| approve | `DRAFT → TODO` | second approve → `{result:"already_approved"}` (idempotent 200); reject-after/approve-after-reject → 409 `INVALID_STATE` |
| reject | `DRAFT → REJECTED` | second reject → `{result:"already_rejected"}` (idempotent 200) |
| edit | `DRAFT → DRAFT` | title/description/priority/dueDate only; never changes status; after approval → 409 |
| approve-all | `DRAFT → TODO` ×N | scoped by userId (+ optional emailId); returns count; foreign email ids match 0 |

Every transition is an atomic `updateMany` with `{ id, userId, status: "DRAFT" }` in the WHERE clause — exactly one concurrent request transitions the row; losers re-read the state and resolve idempotently or with 409. UI state is never authoritative. Editing can never touch ownership, `emailId`, `confidence`, or the `AIGeneration` audit trail (tests assert these survive approve/reject/edit).

### Review bypass protection

The pre-existing manual `PATCH /api/tasks/[id]` (and `updateTask`) could previously set any user status on a DRAFT, bypassing review. Fixed: manual updates now carry `status IN (USER_TASK_STATUSES)` in the atomic WHERE clause and return 409 with "Task is a draft — approve, reject, or edit it via the review endpoints." Manual creation with status DRAFT was already impossible via the `USER_TASK_STATUSES` enum.

### API / server-action changes

All session-authenticated (401 anonymous), scoped to the verified session user:

| Method | Path | Behavior |
|---|---|---|
| GET | `/api/tasks/drafts` | Review queue: DRAFT tasks (≤100, newest first) with source email subject/sender/excerpt/receivedAt |
| PATCH | `/api/tasks/drafts/[id]` | Edit draft fields (zod-validated; 400 empty body); 404 foreign/unknown; 409 non-draft |
| POST | `/api/tasks/drafts/[id]/approve` | `{result:"approved"\|"already_approved"}`; 404; 409 conflicts |
| POST | `/api/tasks/drafts/[id]/reject` | `{result:"rejected"\|"already_rejected"}`; 404; 409 conflicts |
| POST | `/api/tasks/drafts/approve-all` | `{approved:N}` — caller's drafts, optional `emailId` scope |

`TaskServiceError` codes: `NOT_FOUND` (404) | `INVALID_STATE` (409, via new `conflict()` helper).

### Review UI

`/dashboard/reviews` (protected by proxy + page session checks): drafts grouped by source email with subject/sender/date/excerpt; per-draft confidence badge (`AI · n%`, destructive styling at ≤ `LOW_CONFIDENCE_THRESHOLD` 50), priority badge, due date; inline edit (title/description/priority/dueDate); Approve / Reject buttons; Approve-all per email group. The dashboard shows an "N AI drafts waiting for your review" banner linking to the page. Normal task listings exclude DRAFT and REJECTED.

### Database changes

None — `REJECTED` is a new application-level value on the existing string `status` column (validated by the shared TS enums + zod). No migration.

### Files

Created: `lib/tasks/approval.ts`; `app/api/tasks/drafts/route.ts`, `app/api/tasks/drafts/[id]/route.ts`, `app/api/tasks/drafts/[id]/approve/route.ts`, `app/api/tasks/drafts/[id]/reject/route.ts`, `app/api/tasks/drafts/approve-all/route.ts`; `app/dashboard/reviews/page.tsx`; `components/review/draft-review-list.tsx`; `tests/approval.test.ts`.
Modified: `lib/tasks/types.ts`, `lib/tasks/service.ts`, `lib/validation/task.ts`, `lib/api/http.ts`, `app/api/tasks/route.ts`, `app/api/tasks/[id]/route.ts`, `app/dashboard/page.tsx`, docs.

### Tests

19 new (171 total, all passing):
- **State machine (7):** approve preserves ownership/email/confidence; double-approve idempotent ×3; reject + double-reject idempotent; conflicting transitions (approve-REJECTED, reject-TODO, approve manual-status) → 409; draft edit preserves audit fields and status; edit-after-approval refused; edit-then-approve.
- **Concurrency (3):** two parallel approves → one `approved` + one `already_approved`, single TODO row; parallel rejects likewise; parallel approve+reject → exactly one winner, loser `INVALID_STATE`, stored state always equals the winner.
- **Authorization (2):** cross-user approve/reject/edit/list/count → NOT_FOUND / empty / 0 with victim intact; approve-all ownership + email scoping (foreign email → 0, bulk never touches another user's drafts).
- **Bypass protection (3):** manual API PATCH on draft with `{status:"TODO"}` → 409 and draft unchanged; service-level refusal for DRAFT and REJECTED; listings exclude both.
- **Listing (1):** own drafts only, newest first, email info attached.
- **API (3):** 401 on all five endpoints; full flow (list → edit → 400 empty edit → approve → already_approved → reject-approved 409 → approve-all → queue empty → tasks TODO → reject flow idempotent → rejected excluded); cross-user 404s with hijack attempt leaving title intact.

Plus 152 regression tests from Phases 1–6.

### Authorization / security verification

Identity from the verified session only; every query scoped by `userId`; foreign resources uniformly 404 (no existence leak); atomic WHERE-clause status guards make races and bypasses impossible at the database level; validation unchanged (draft edits use the same bounded field schemas); AI audit data immutable through review.

### Known issues

Rejected tasks have no history view (Phase 8); reviews page caps at 100 newest drafts; manual status transitions between user statuses remain free-form (by design for the Phase 8 dashboard). Carried over: provider bridge (Phase 12), Prisma CLI advisories (dev-only), Node engine warnings, SQLite enum note, AI sweep backoff (Phase 9).

### How to run/test Phase 7

`npm test` covers the full matrix. Manual: deliver a signed actionable email (or seed a DRAFT), open `/dashboard` → banner → `/dashboard/reviews` → edit/approve/reject; re-click approve to see the idempotent response.



## Implemented foundation (Phases 1–2, recap)

- **Phase 1:** responsive shell, landing page, error pages, security headers, `/api/health`, env validation, tooling (vitest/eslint/prettier).
- **Phase 2:** Better Auth email+password flows (`/api/auth/*`), scrypt hashing, DB-backed httpOnly sessions (Secure + `__Secure-` in production), `/login`, `/register`, protected `/dashboard`, `proxy.ts` pre-check, `instrumentation.ts` fail-fast boot, generic auth errors.

## Planned database structure (Phase 6+ additions)

- **Subscription** (Phase 11) — 1:1 User; Stripe plan and state.
- **Notification** (Phase 9) — N:1 User; type, status, metadata (no content bodies).
- (AIGeneration and Task `DRAFT`/`confidence` were implemented in Phase 6; `REJECTED` arrives with the Phase 7 approval flow.)

## Planned API structure (remaining)

- Task approval endpoints (session-scoped) — Phase 7
- `POST /api/webhooks/stripe` — Phase 11 · `GET /api/cron/digest` — Phase 9

(`GET /api/health`, `/api/auth/*`, `/api/tasks*`, and `POST /api/webhooks/inbound-email` are implemented — see the phase result sections above.)

## Security considerations (project-wide)

Implemented (Phases 1–4): env validation with production fail-fast (incl. webhook secret), security headers, auth as above, user-scoped task system with tested IDOR protection, inbound webhook with constant-time HMAC verification + replay window + idempotent DB-authoritative dedup + uniform unknown-recipient 404s, safe error surfaces, bounded queries.

Planned: rate limiting (Phase 10); HTML sanitization at parse and escaped-text-only rendering (Phase 5); prompt-injection defense (Phase 6); secrets only in platform vault (Phase 12).

## Privacy considerations

Stored today: user accounts (auth), inbox addresses (random tokens), email metadata + sanitized `cleanBody` (≤20,000 chars) + `excerpt` (≤2,000 chars) — the raw body exists only transiently within the intake request and is cleared by Phase 5 processing; attachments never stored. Tasks (user-authored or future AI drafts). Logs contain no email/task content — only ids and byte sizes. Account deletion cascades everything the user owns. Future phases: excerpt retention policy + user-triggered deletion (Phase 10), AI provider handling (Phase 6).

## Testing strategy

Current: 171 vitest tests — env validation (16), auth input schemas (13), HTTP-level auth integration (14), inbox addresses (6), task database/service/API/validation/pagination (24), inbound webhook signature + integration (22), email parsing/normalization (29), AI extraction (28), review/approval state machine + concurrency + IDOR + API (19), health (1). Verification pipeline: `npm test` → `npm run lint` → `npm run typecheck` → `npm run build` → runtime smoke tests (live pipeline, review flow, graceful AI-unconfigured degradation).

Planned: dashboard filtering/search tests (Phase 8), Stripe mocks (Phase 11), end-to-end real-model verification (Phase 12).

## Known risks

1. Concrete inbound provider bridge (DNS + adapter) pending — contract is provider-agnostic with a documented Mailgun-style HMAC mapping (deployment task in Phase 12).
2. AI extraction quality varies — mitigated by confidence scores + human-in-the-loop (Phase 6/7).
3. Quote/signature removal is heuristic — user can edit drafts (Phase 5/7).
4. Serverless timeouts vs. webhook processing — intake is fast and idempotent; heavier parsing/AI runs as follow-up processing with retryable failure states.
5. Toolchain: Node 20.18 below preferred engines for some transitive deps; vitest pinned 3.2.7; Prisma CLI dev-chain audit advisories — none affect the shipped runtime.
6. Dev SQLite → production PostgreSQL first deploy: `prisma migrate deploy` applies all migrations cleanly (no production data exists yet).
