import type { Task } from "@prisma/client";
import { prisma } from "@/lib/db";
import { USER_TASK_STATUSES } from "@/lib/tasks/types";
import type {
  CreateTaskInput,
  ListTasksInput,
  UpdateTaskInput,
} from "@/lib/validation/task";

/**
 * Task CRUD service. Every operation receives the authenticated user id
 * (derived from the verified session — never from client input) and scopes
 * every query with `userId`. Unknown or foreign resources uniformly raise
 * NOT_FOUND so existence of another user's resources is never revealed.
 */

export type TaskPayload = {
  id: string;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  confidence: number | null;
  dueDate: string | null;
  emailId: string | null;
  createdAt: string;
  updatedAt: string;
};

export class TaskServiceError extends Error {
  constructor(
    public readonly code: "NOT_FOUND" | "INVALID_STATE",
    message?: string,
  ) {
    super(
      message ??
        (code === "NOT_FOUND" ? "Resource not found." : "Invalid state."),
    );
    this.name = "TaskServiceError";
  }
}

/** Serializes a task row; userId is dropped as an internal field. */
export function toTaskPayload(task: Task): TaskPayload {
  return {
    id: task.id,
    title: task.title,
    description: task.description,
    status: task.status,
    priority: task.priority,
    confidence: task.confidence,
    dueDate: task.dueDate?.toISOString() ?? null,
    emailId: task.emailId,
    createdAt: task.createdAt.toISOString(),
    updatedAt: task.updatedAt.toISOString(),
  };
}

export async function createTask(
  userId: string,
  input: CreateTaskInput,
): Promise<TaskPayload> {
  let emailId: string | null = null;

  if (input.emailId) {
    // The email must exist AND belong to the authenticated user.
    const email = await prisma.email.findFirst({
      where: { id: input.emailId, userId },
      select: { id: true },
    });
    if (!email) throw new TaskServiceError("NOT_FOUND");
    emailId = email.id;
  }

  const task = await prisma.task.create({
    data: {
      userId,
      emailId,
      title: input.title,
      description: input.description ?? null,
      status: input.status,
      priority: input.priority,
      dueDate: input.dueDate ? new Date(input.dueDate) : null,
    },
  });

  return toTaskPayload(task);
}

export async function listTasks(userId: string, query: ListTasksInput) {
  // DRAFT (AI-generated, awaiting review) and REJECTED tasks are excluded
  // from normal listings unless explicitly requested — the review UI queries
  // drafts via lib/tasks/approval.ts.
  const where = {
    userId,
    status: query.status ?? { notIn: ["DRAFT", "REJECTED"] },
  };

  // Deterministic ordering: newest first, id as a stable tiebreaker.
  const orderBy = [{ createdAt: "desc" as const }, { id: "desc" as const }];

  const [total, tasks] = await prisma.$transaction([
    prisma.task.count({ where }),
    prisma.task.findMany({
      where,
      orderBy,
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
  ]);

  return {
    tasks: tasks.map(toTaskPayload),
    pagination: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    },
  };
}

export async function getTask(
  userId: string,
  id: string,
): Promise<TaskPayload> {
  const task = await prisma.task.findFirst({ where: { id, userId } });
  if (!task) throw new TaskServiceError("NOT_FOUND");
  return toTaskPayload(task);
}

export async function updateTask(
  userId: string,
  id: string,
  input: UpdateTaskInput,
): Promise<TaskPayload> {
  const data: Record<string, unknown> = {};

  if (input.title !== undefined) data.title = input.title;
  if (input.description !== undefined)
    data.description = input.description ?? null;
  if (input.priority !== undefined) data.priority = input.priority;
  if (input.status !== undefined) data.status = input.status;
  if (input.dueDate !== undefined) {
    data.dueDate = input.dueDate ? new Date(input.dueDate) : null;
  }

  // updateMany scopes the WHERE clause by userId atomically: a foreign task
  // matches zero rows and is reported as NOT_FOUND. Only manually-managed
  // statuses may be updated here — DRAFT and REJECTED tasks are refused so
  // the review workflow (lib/tasks/approval.ts) cannot be bypassed.
  const result = await prisma.task.updateMany({
    where: { id, userId, status: { in: [...USER_TASK_STATUSES] } },
    data,
  });
  if (result.count === 0) {
    const task = await prisma.task.findFirst({
      where: { id, userId },
      select: { status: true },
    });
    if (!task) throw new TaskServiceError("NOT_FOUND");
    if (task.status === "DRAFT") {
      throw new TaskServiceError(
        "INVALID_STATE",
        "Task is a draft — approve, reject, or edit it via the review endpoints.",
      );
    }
    throw new TaskServiceError(
      "INVALID_STATE",
      "Task cannot be updated in its current state.",
    );
  }

  return getTask(userId, id);
}

export async function deleteTask(userId: string, id: string): Promise<void> {
  const result = await prisma.task.deleteMany({ where: { id, userId } });
  if (result.count === 0) throw new TaskServiceError("NOT_FOUND");
}
