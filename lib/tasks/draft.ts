import type { ExtractedTask } from "@/lib/ai/schema";
import {
  type ExtractionOutcome,
  type ChatFn,
  extractTasks,
} from "@/lib/ai/extract";
import { PROMPT_VERSION } from "@/lib/ai/prompt";
import { prisma } from "@/lib/db";
import { TASK_DESCRIPTION_MAX } from "@/lib/validation/task";

/**
 * AI draft generation: PARSED email → AI extraction → validated DRAFT tasks
 * + AIGeneration audit row. Never auto-approves — drafts require explicit
 * user review (Phase 7).
 *
 * Concurrency safety: an atomic status claim (updateMany from
 * PARSED/AI_FAILED to PROCESSING) guarantees exactly one generation runs per
 * email even under provider redelivery or sweep overlap.
 */

const RAW_AUDIT_MAX_CHARS = 20_000;

export type DraftGenerationResult = {
  status: "drafted" | "no_tasks" | "failed" | "skipped";
  taskCount?: number;
};

/** Renders a validated draft into Task create data. */
function draftToTaskData(
  userId: string,
  emailId: string,
  draft: ExtractedTask,
) {
  const descriptionParts: string[] = [];
  if (draft.description) descriptionParts.push(draft.description);
  if (draft.references.length > 0) {
    descriptionParts.push(`References: ${draft.references.join("; ")}`);
  }
  const description =
    descriptionParts.length > 0
      ? descriptionParts.join("\n").slice(0, TASK_DESCRIPTION_MAX)
      : null;

  return {
    userId,
    emailId,
    title: draft.title,
    description,
    status: "DRAFT",
    priority: draft.priority,
    confidence: draft.confidence,
    dueDate: draft.dueDate ? new Date(draft.dueDate) : null,
  };
}

export async function generateDraftsForEmail(
  emailId: string,
  options: { extract?: typeof extractTasks; chat?: ChatFn } = {},
): Promise<DraftGenerationResult> {
  const email = await prisma.email.findUnique({
    where: { id: emailId },
    select: {
      id: true,
      userId: true,
      status: true,
      subject: true,
      cleanBody: true,
    },
  });
  if (!email || email.cleanBody === null) return { status: "skipped" };

  // Atomic claim: only PARSED or AI_FAILED emails can start a generation.
  // Everything else (RECEIVED/PROCESSING/NO_TASKS/PROCESSED) is skipped.
  const claim = await prisma.email.updateMany({
    where: { id: email.id, status: { in: ["PARSED", "AI_FAILED"] } },
    data: { status: "PROCESSING" },
  });
  if (claim.count === 0) return { status: "skipped" };

  const startedAt = Date.now();
  const extract = options.extract ?? extractTasks;
  const outcome: ExtractionOutcome = await extract(
    { subject: email.subject, body: email.cleanBody },
    options.chat ? { chat: options.chat } : {},
  );
  const durationMs = Date.now() - startedAt;

  try {
    if (outcome.kind === "error") {
      await prisma.$transaction([
        prisma.email.update({
          where: { id: email.id },
          data: { status: "AI_FAILED" },
        }),
        prisma.aIGeneration.create({
          data: {
            emailId: email.id,
            model: outcome.model,
            promptVersion: PROMPT_VERSION,
            status: "FAILED",
            reason: outcome.reason,
            inputChars: email.cleanBody.length,
            outputChars: outcome.rawOutput?.length ?? null,
            rawOutput: outcome.rawOutput?.slice(0, RAW_AUDIT_MAX_CHARS) ?? null,
            errorMessage: outcome.message.slice(0, 500),
            attempts: outcome.attempts,
            durationMs,
          },
        }),
      ]);
      console.warn("[ai] extraction failed", {
        emailId: email.id,
        reason: outcome.reason,
        attempts: outcome.attempts,
      });
      return { status: "failed" };
    }

    if (outcome.tasks.length === 0) {
      await prisma.$transaction([
        prisma.email.update({
          where: { id: email.id },
          data: { status: "NO_TASKS" },
        }),
        prisma.aIGeneration.create({
          data: {
            emailId: email.id,
            model: outcome.model,
            promptVersion: PROMPT_VERSION,
            status: "SUCCEEDED",
            tasksFound: 0,
            inputChars: email.cleanBody.length,
            outputChars: outcome.rawOutput.length,
            rawOutput: outcome.rawOutput.slice(0, RAW_AUDIT_MAX_CHARS),
            attempts: outcome.attempts,
            durationMs,
          },
        }),
      ]);
      console.info("[ai] no actionable tasks", { emailId: email.id });
      return { status: "no_tasks" };
    }

    await prisma.$transaction([
      prisma.email.update({
        where: { id: email.id },
        data: { status: "PROCESSED" },
      }),
      prisma.task.createMany({
        data: outcome.tasks.map((draft) =>
          draftToTaskData(email.userId, email.id, draft),
        ),
      }),
      prisma.aIGeneration.create({
        data: {
          emailId: email.id,
          model: outcome.model,
          promptVersion: PROMPT_VERSION,
          status: "SUCCEEDED",
          tasksFound: outcome.tasks.length,
          inputChars: email.cleanBody.length,
          outputChars: outcome.rawOutput.length,
          rawOutput: outcome.rawOutput.slice(0, RAW_AUDIT_MAX_CHARS),
          attempts: outcome.attempts,
          durationMs,
        },
      }),
    ]);

    console.info("[ai] drafts created", {
      emailId: email.id,
      count: outcome.tasks.length,
      model: outcome.model,
    });
    return { status: "drafted", taskCount: outcome.tasks.length };
  } catch (error) {
    // DB failure after a successful extraction: mark retryable.
    await prisma.email
      .update({ where: { id: email.id }, data: { status: "AI_FAILED" } })
      .catch(() => undefined);
    console.error("[ai] draft persistence failed:", {
      emailId: email.id,
      message: error instanceof Error ? error.message : "unknown",
    });
    return { status: "failed" };
  }
}

/**
 * Sweeps PARSED and AI_FAILED emails and generates drafts. Retry cadence is
 * currently unbounded (each sweep retries failures) — acceptable for the MVP
 * with a cron; backoff can be added with the Phase 9 cron.
 */
export async function extractPendingEmails(
  limit = 20,
  options: { extract?: typeof extractTasks; chat?: ChatFn } = {},
): Promise<{ processed: number; drafted: number; failed: number }> {
  const pending = await prisma.email.findMany({
    where: {
      status: { in: ["PARSED", "AI_FAILED"] },
      cleanBody: { not: null },
    },
    orderBy: { updatedAt: "asc" },
    take: limit,
    select: { id: true },
  });

  let drafted = 0;
  let failed = 0;
  for (const { id } of pending) {
    const result = await generateDraftsForEmail(id, options);
    if (result.status === "drafted") drafted += 1;
    else if (result.status === "failed") failed += 1;
  }

  return { processed: pending.length, drafted, failed };
}
