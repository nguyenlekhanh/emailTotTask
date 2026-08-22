import {
  conflict,
  internalError,
  notFound,
  unauthorized,
} from "@/lib/api/http";
import { getSessionFromRequest } from "@/lib/auth/session";
import { approveDraft } from "@/lib/tasks/approval";
import { TaskServiceError } from "@/lib/tasks/service";
import { taskIdSchema } from "@/lib/validation/task";

/** Approve a DRAFT → TODO. Idempotent: re-approve → {result:"already_approved"}. */
export async function POST(
  request: Request,
  { params }: RouteContext<"/api/tasks/drafts/[id]/approve">,
) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) return unauthorized();

    const { id } = await params;
    const parsedId = taskIdSchema.safeParse(id);
    if (!parsedId.success) return notFound();

    const result = await approveDraft(session.user.id, parsedId.data);
    return Response.json(result);
  } catch (error) {
    if (error instanceof TaskServiceError) {
      return error.code === "NOT_FOUND" ? notFound() : conflict(error.message);
    }
    console.error("[api/tasks/drafts/:id/approve] POST failed:", {
      message: error instanceof Error ? error.message : "unknown",
    });
    return internalError();
  }
}
