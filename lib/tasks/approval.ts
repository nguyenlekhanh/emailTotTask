import { prisma } from "@/lib/db";
import {
  TaskServiceError,
  toTaskPayload,
  type TaskPayload,
} from "@/lib/tasks/service";
import type { DraftEditInput } from "@/lib/validation/task";

/**
 * Draft review state machine (Phase 7). AI-created tasks remain DRAFT until
 * the authenticated owner explicitly reviews them.
 *
 * Transitions (server/DB-enforced):
 *   DRAFT → TODO      (approve; also via approve-all)
 *   DRAFT → REJECTED  (reject)
 *   DRAFT → DRAFT     (edit title/description/priority/dueDate)
 *
 * Every transition is an atomic `updateMany` with the current status in the
 * WHERE clause, scoped by the session user id: exactly one concurrent
 * request wins; the loser observes the terminal state and resolves
 * idempotently (re-approve/re-reject → no-op success) or with
 * INVALID_STATE (opposite operation already applied). Ownership, emailId,
 * and the AI confidence value are never modifiable here — the AIGeneration
 * audit trail is untouched.
 */

const DRAFT_LIST_LIMIT = 100;

export type DraftEmailSource = {
  id: string;
  subject: string | null;
  excerpt: string | null;
  fromAddress: string | null;
  receivedAt: string;
};

export type ReviewDraft = TaskPayload & { email: DraftEmailSource | null };

/** Resolves NOT_FOUND vs INVALID_STATE after an atomic update matched 0 rows. */
async function failMissingOrWrongState(
  userId: string,
  id: string,
  expected: string,
): Promise<never> {
  const task = await prisma.task.findFirst({
    where: { id, userId },
    select: { status: true },
  });
  if (!task) throw new TaskServiceError("NOT_FOUND");
  throw new TaskServiceError(
    "INVALID_STATE",
    `Task is ${task.status}, expected ${expected}.`,
  );
}

export async function listDrafts(userId: string): Promise<ReviewDraft[]> {
  const drafts = await prisma.task.findMany({
    where: { userId, status: "DRAFT" },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: DRAFT_LIST_LIMIT,
    include: {
      email: {
        select: {
          id: true,
          subject: true,
          excerpt: true,
          fromAddress: true,
          receivedAt: true,
        },
      },
    },
  });

  return drafts.map((task) => ({
    ...toTaskPayload(task),
    email: task.email
      ? {
          id: task.email.id,
          subject: task.email.subject,
          excerpt: task.email.excerpt,
          fromAddress: task.email.fromAddress,
          receivedAt: task.email.receivedAt.toISOString(),
        }
      : null,
  }));
}

export async function countDrafts(userId: string): Promise<number> {
  return prisma.task.count({ where: { userId, status: "DRAFT" } });
}

export async function editDraft(
  userId: string,
  id: string,
  input: DraftEditInput,
): Promise<TaskPayload> {
  const data: Record<string, unknown> = {};
  if (input.title !== undefined) data.title = input.title;
  if (input.description !== undefined)
    data.description = input.description ?? null;
  if (input.priority !== undefined) data.priority = input.priority;
  if (input.dueDate !== undefined)
    data.dueDate = input.dueDate ? new Date(input.dueDate) : null;

  const result = await prisma.task.updateMany({
    where: { id, userId, status: "DRAFT" },
    data,
  });
  if (result.count === 0) await failMissingOrWrongState(userId, id, "DRAFT");

  const task = await prisma.task.findFirstOrThrow({ where: { id, userId } });
  return toTaskPayload(task);
}

export async function approveDraft(
  userId: string,
  id: string,
): Promise<{ result: "approved" | "already_approved" }> {
  const result = await prisma.task.updateMany({
    where: { id, userId, status: "DRAFT" },
    data: { status: "TODO" },
  });
  if (result.count === 1) return { result: "approved" };

  const task = await prisma.task.findFirst({
    where: { id, userId },
    select: { status: true },
  });
  if (!task) throw new TaskServiceError("NOT_FOUND");
  // Idempotent: a second approve on an already-approved task succeeds.
  if (task.status === "TODO") return { result: "already_approved" };
  throw new TaskServiceError(
    "INVALID_STATE",
    `Cannot approve a task in status ${task.status}.`,
  );
}

export async function rejectDraft(
  userId: string,
  id: string,
): Promise<{ result: "rejected" | "already_rejected" }> {
  const result = await prisma.task.updateMany({
    where: { id, userId, status: "DRAFT" },
    data: { status: "REJECTED" },
  });
  if (result.count === 1) return { result: "rejected" };

  const task = await prisma.task.findFirst({
    where: { id, userId },
    select: { status: true },
  });
  if (!task) throw new TaskServiceError("NOT_FOUND");
  // Idempotent: a second reject on an already-rejected task succeeds.
  if (task.status === "REJECTED") return { result: "already_rejected" };
  throw new TaskServiceError(
    "INVALID_STATE",
    `Cannot reject a task in status ${task.status}.`,
  );
}

/**
 * Approves every draft owned by the user, optionally scoped to one source
 * email. The userId scope makes foreign emails harmless (0 drafts matched).
 * Returns the number of tasks transitioned to TODO.
 */
export async function approveAllDrafts(
  userId: string,
  emailId: string | null,
): Promise<{ approved: number }> {
  const result = await prisma.task.updateMany({
    where: {
      userId,
      status: "DRAFT",
      ...(emailId ? { emailId } : {}),
    },
    data: { status: "TODO" },
  });
  return { approved: result.count };
}
