import {
  conflict,
  internalError,
  notFound,
  unauthorized,
} from "@/lib/api/http";
import { getSessionFromRequest } from "@/lib/auth/session";
import { rejectDraft } from "@/lib/tasks/approval";
import { TaskServiceError } from "@/lib/tasks/service";
import { taskIdSchema } from "@/lib/validation/task";

/** Reject a DRAFT → REJECTED. Idempotent: re-reject → {result:"already_rejected"}. */
export async function POST(
  request: Request,
  { params }: RouteContext<"/api/tasks/drafts/[id]/reject">,
) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) return unauthorized();

    const { id } = await params;
    const parsedId = taskIdSchema.safeParse(id);
    if (!parsedId.success) return notFound();

    const result = await rejectDraft(session.user.id, parsedId.data);
    return Response.json(result);
  } catch (error) {
    if (error instanceof TaskServiceError) {
      return error.code === "NOT_FOUND" ? notFound() : conflict(error.message);
    }
    console.error("[api/tasks/drafts/:id/reject] POST failed:", {
      message: error instanceof Error ? error.message : "unknown",
    });
    return internalError();
  }
}
