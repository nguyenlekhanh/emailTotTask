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
import {
  TaskServiceError,
  deleteTask,
  getTask,
  updateTask,
} from "@/lib/tasks/service";
import { taskIdSchema, updateTaskSchema } from "@/lib/validation/task";

export async function GET(
  request: Request,
  { params }: RouteContext<"/api/tasks/[id]">,
) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) return unauthorized();

    const { id } = await params;
    const parsedId = taskIdSchema.safeParse(id);
    if (!parsedId.success) return notFound();

    const task = await getTask(session.user.id, parsedId.data);
    return Response.json(task);
  } catch (error) {
    if (error instanceof TaskServiceError) {
      return error.code === "NOT_FOUND" ? notFound() : conflict(error.message);
    }
    console.error("[api/tasks/:id] GET failed:", {
      message: error instanceof Error ? error.message : "unknown",
    });
    return internalError();
  }
}

export async function PATCH(
  request: Request,
  { params }: RouteContext<"/api/tasks/[id]">,
) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) return unauthorized();

    const { id } = await params;
    const parsedId = taskIdSchema.safeParse(id);
    if (!parsedId.success) return notFound();

    if (hasOversizedBody(request)) return payloadTooLarge();

    const body: unknown = await request.json().catch(() => null);
    const parsed = updateTaskSchema.safeParse(body);
    if (!parsed.success) return validationError(parsed.error);

    const task = await updateTask(session.user.id, parsedId.data, parsed.data);
    return Response.json(task);
  } catch (error) {
    if (error instanceof TaskServiceError) {
      return error.code === "NOT_FOUND" ? notFound() : conflict(error.message);
    }
    console.error("[api/tasks/:id] PATCH failed:", {
      message: error instanceof Error ? error.message : "unknown",
    });
    return internalError();
  }
}

export async function DELETE(
  request: Request,
  { params }: RouteContext<"/api/tasks/[id]">,
) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) return unauthorized();

    const { id } = await params;
    const parsedId = taskIdSchema.safeParse(id);
    if (!parsedId.success) return notFound();

    await deleteTask(session.user.id, parsedId.data);
    return new Response(null, { status: 204 });
  } catch (error) {
    if (error instanceof TaskServiceError) {
      return error.code === "NOT_FOUND" ? notFound() : conflict(error.message);
    }
    console.error("[api/tasks/:id] DELETE failed:", {
      message: error instanceof Error ? error.message : "unknown",
    });
    return internalError();
  }
}
