import { getSessionFromRequest } from "@/lib/auth/session";
import {
  hasOversizedBody,
  conflict,
  internalError,
  notFound,
  payloadTooLarge,
  unauthorized,
  validationError,
} from "@/lib/api/http";
import { TaskServiceError, createTask, listTasks } from "@/lib/tasks/service";
import { createTaskSchema, listTasksSchema } from "@/lib/validation/task";

export async function GET(request: Request) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) return unauthorized();

    const params = Object.fromEntries(new URL(request.url).searchParams);
    const parsed = listTasksSchema.safeParse(params);
    if (!parsed.success) return validationError(parsed.error);

    const result = await listTasks(session.user.id, parsed.data);
    return Response.json(result);
  } catch (error) {
    console.error("[api/tasks] GET failed:", {
      message: error instanceof Error ? error.message : "unknown",
    });
    return internalError();
  }
}

export async function POST(request: Request) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) return unauthorized();

    if (hasOversizedBody(request)) return payloadTooLarge();

    const body: unknown = await request.json().catch(() => null);
    const parsed = createTaskSchema.safeParse(body);
    if (!parsed.success) return validationError(parsed.error);

    const task = await createTask(session.user.id, parsed.data);
    return Response.json(task, { status: 201 });
  } catch (error) {
    if (error instanceof TaskServiceError) {
      return error.code === "NOT_FOUND" ? notFound() : conflict(error.message);
    }
    console.error("[api/tasks] POST failed:", {
      message: error instanceof Error ? error.message : "unknown",
    });
    return internalError();
  }
}
