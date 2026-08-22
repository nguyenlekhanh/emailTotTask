/**
 * Shared task/email value sets. These are the single source of truth for the
 * string columns in the Prisma schema (SQLite does not support Prisma enums;
 * these keep the schema portable to PostgreSQL while enforcing valid values
 * at every application boundary via zod).
 */

export const TASK_STATUSES = [
  "TODO",
  "IN_PROGRESS",
  "COMPLETED",
  "CANCELLED",
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_PRIORITIES = ["LOW", "MEDIUM", "HIGH"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const EMAIL_STATUSES = [
  "RECEIVED",
  "PROCESSING",
  "PARSED",
  "PROCESSED",
  "FAILED",
  "IGNORED",
] as const;
export type EmailStatus = (typeof EMAIL_STATUSES)[number];
