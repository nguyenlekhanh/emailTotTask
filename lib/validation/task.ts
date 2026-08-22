import { z } from "zod";
import { TASK_PRIORITIES, USER_TASK_STATUSES } from "@/lib/tasks/types";

/**
 * Server-side task input validation for MANUAL task operations. Lengths
 * bound every text field so no arbitrarily large payload reaches the
 * database. `DRAFT` is not accepted here — drafts are created exclusively
 * by the AI pipeline (lib/tasks/draft.ts).
 */

export const TASK_TITLE_MAX = 200;
export const TASK_DESCRIPTION_MAX = 5_000;

export const taskIdSchema = z.string().trim().min(1).max(64);

export const taskTitleSchema = z
  .string()
  .trim()
  .min(1, "Title is required.")
  .max(TASK_TITLE_MAX, `Title must be at most ${TASK_TITLE_MAX} characters.`);

export const taskDescriptionSchema = z
  .string()
  .trim()
  .max(
    TASK_DESCRIPTION_MAX,
    `Description must be at most ${TASK_DESCRIPTION_MAX} characters.`,
  );

export const taskStatusSchema = z.enum(USER_TASK_STATUSES);
export const taskPrioritySchema = z.enum(TASK_PRIORITIES);

/** Strict ISO 8601 datetime (UTC "Z" or explicit offset). */
export const taskDueDateSchema = z.iso.datetime({ offset: true });

export const createTaskSchema = z
  .object({
    title: taskTitleSchema,
    description: taskDescriptionSchema.nullish().default(null),
    priority: taskPrioritySchema.default("MEDIUM"),
    status: taskStatusSchema.default("TODO"),
    dueDate: taskDueDateSchema.nullish().default(null),
    emailId: taskIdSchema.nullish().default(null),
  })
  .strip();

export const updateTaskSchema = z
  .object({
    title: taskTitleSchema.optional(),
    description: taskDescriptionSchema.nullish(),
    priority: taskPrioritySchema.optional(),
    status: taskStatusSchema.optional(),
    dueDate: taskDueDateSchema.nullish(),
  })
  .strip()
  .refine((data) => Object.values(data).some((value) => value !== undefined), {
    message: "Provide at least one field to update.",
  });

export const listTasksSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: taskStatusSchema.optional(),
});

/**
 * Draft review editing (Phase 7): title/description/priority/dueDate only.
 * Status changes on drafts happen exclusively via approve/reject — a client
 * can never set a status on a draft directly, so review cannot be bypassed.
 */
export const draftEditSchema = z
  .object({
    title: taskTitleSchema.optional(),
    description: taskDescriptionSchema.nullish(),
    priority: taskPrioritySchema.optional(),
    dueDate: taskDueDateSchema.nullish(),
  })
  .strip()
  .refine((data) => Object.values(data).some((value) => value !== undefined), {
    message: "Provide at least one field to update.",
  });

export const approveAllSchema = z
  .object({
    emailId: taskIdSchema.nullish().default(null),
  })
  .strip();

export type DraftEditInput = z.output<typeof draftEditSchema>;
export type ApproveAllInput = z.output<typeof approveAllSchema>;

export type CreateTaskInput = z.output<typeof createTaskSchema>;
export type UpdateTaskInput = z.output<typeof updateTaskSchema>;
export type ListTasksInput = z.output<typeof listTasksSchema>;
