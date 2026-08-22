import {
  conflict,
  internalError,
  notFound,
  payloadTooLarge,
  unauthorized,
  validationError,
  hasOversizedBody,
} from "@/lib/api/http";
import { getSessionFromRequest } from "@/lib/auth/session";
import { editDraft } from "@/lib/tasks/approval";
import { TaskServiceError } from "@/lib/tasks/service";
import { draftEditSchema, taskIdSchema } from "@/lib/validation/task";

/** Edit a DRAFT before approval (title/description/priority/dueDate only). */
export async function PATCH(
  request: Request,
  { params }: RouteContext<"/api/tasks/drafts/[id]">,
) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) return unauthorized();

    const { id } = await params;
    const parsedId = taskIdSchema.safeParse(id);
    if (!parsedId.success) return notFound();

    if (hasOversizedBody(request)) return payloadTooLarge();

    const body: unknown = await request.json().catch(() => null);
    const parsed = draftEditSchema.safeParse(body);
    if (!parsed.success) return validationError(parsed.error);

    const task = await editDraft(session.user.id, parsedId.data, parsed.data);
    return Response.json(task);
  } catch (error) {
    if (error instanceof TaskServiceError) {
      return error.code === "NOT_FOUND" ? notFound() : conflict(error.message);
    }
    console.error("[api/tasks/drafts/:id] PATCH failed:", {
      message: error instanceof Error ? error.message : "unknown",
    });
    return internalError();
  }
}
