import { internalError, unauthorized, validationError } from "@/lib/api/http";
import { getSessionFromRequest } from "@/lib/auth/session";
import { approveAllDrafts } from "@/lib/tasks/approval";
import { approveAllSchema } from "@/lib/validation/task";

/** Approve every draft owned by the caller, optionally scoped to one email. */
export async function POST(request: Request) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) return unauthorized();

    const body: unknown = await request.json().catch(() => ({}));
    const parsed = approveAllSchema.safeParse(body ?? {});
    if (!parsed.success) return validationError(parsed.error);

    const result = await approveAllDrafts(session.user.id, parsed.data.emailId);
    return Response.json(result);
  } catch (error) {
    console.error("[api/tasks/drafts/approve-all] POST failed:", {
      message: error instanceof Error ? error.message : "unknown",
    });
    return internalError();
  }
}
