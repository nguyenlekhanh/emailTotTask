/**
 * Shared task/email value sets. These are the single source of truth for the
 * string columns in the Prisma schema (SQLite does not support Prisma enums;
 * these keep the schema portable to PostgreSQL while enforcing valid values
 * at every application boundary via zod).
 */

/**
 * All task statuses (database values).
 * `DRAFT` tasks are AI-generated (Phase 6) and awaiting user review — they
 * are created exclusively by the draft pipeline and become `TODO` on
 * approval (Phase 7) or `REJECTED` on rejection. Both transitions are
 * server-enforced in lib/tasks/approval.ts; manual task APIs only accept
 * USER_TASK_STATUSES, so drafts can never bypass review.
 */
export const TASK_STATUSES = [
  "DRAFT",
  "TODO",
  "IN_PROGRESS",
  "COMPLETED",
  "CANCELLED",
  "REJECTED",
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

/** Statuses a client may set when creating/updating tasks manually. */
export const USER_TASK_STATUSES = [
  "TODO",
  "IN_PROGRESS",
  "COMPLETED",
  "CANCELLED",
] as const;
export type UserTaskStatus = (typeof USER_TASK_STATUSES)[number];

/** Statuses set exclusively by the review workflow (Phase 7). */
export const SYSTEM_TASK_STATUSES = ["DRAFT", "REJECTED"] as const;
export type SystemTaskStatus = (typeof SYSTEM_TASK_STATUSES)[number];

export const TASK_PRIORITIES = ["LOW", "MEDIUM", "HIGH"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

/** Drafts at or below this confidence are flagged for extra scrutiny in review UI. */
export const LOW_CONFIDENCE_THRESHOLD = 50;

export const EMAIL_STATUSES = [
  "RECEIVED",
  "PROCESSING",
  "PARSED",
  "NO_TASKS",
  "PROCESSED",
  "AI_FAILED",
  "FAILED",
  "IGNORED",
] as const;
export type EmailStatus = (typeof EMAIL_STATUSES)[number];
