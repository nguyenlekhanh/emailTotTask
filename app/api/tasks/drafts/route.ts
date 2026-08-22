import { unauthorized } from "@/lib/api/http";
import { getSessionFromRequest } from "@/lib/auth/session";
import { listDrafts } from "@/lib/tasks/approval";

/** Review queue: the authenticated user's DRAFT tasks with source email. */
export async function GET(request: Request) {
  const session = await getSessionFromRequest(request);
  if (!session) return unauthorized();

  const drafts = await listDrafts(session.user.id);
  return Response.json({ drafts });
}
