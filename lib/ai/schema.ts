import { z } from "zod";
import { TASK_DESCRIPTION_MAX, TASK_TITLE_MAX } from "@/lib/validation/task";

/**
 * Strict schema for the AI model's output. Everything the model returns is
 * validated against this before any task is created — malformed or
 * out-of-bounds output never reaches the database.
 */

const taskDraftSchema = z
  .object({
    title: z.string().trim().min(1).max(TASK_TITLE_MAX),
    description: z.string().trim().max(TASK_DESCRIPTION_MAX).nullish(),
    /** ISO 8601 or null. The prompt forbids invented dates; null is expected
     *  whenever the email states no explicit deadline. */
    dueDate: z.iso.datetime({ offset: true }).nullish(),
    priority: z.enum(["LOW", "MEDIUM", "HIGH"]),
    confidence: z.number().int().min(0).max(100),
    /** Identifiers worth preserving (invoice numbers, order ids, URLs, names). */
    references: z.array(z.string().trim().min(1).max(500)).max(10).default([]),
  })
  .strip();

export const extractionResultSchema = z
  .object({
    tasks: z.array(taskDraftSchema).max(10),
  })
  .strip();

export type ExtractedTask = z.infer<typeof taskDraftSchema>;
export type ExtractionResult = z.infer<typeof extractionResultSchema>;
