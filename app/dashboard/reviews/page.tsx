import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { DraftReviewList } from "@/components/review/draft-review-list";
import { getCurrentSession } from "@/lib/auth/session";
import { listDrafts } from "@/lib/tasks/approval";

export const metadata: Metadata = { title: "Review drafts" };

export default async function ReviewsPage() {
  const session = await getCurrentSession();
  if (!session) redirect("/login");

  const drafts = await listDrafts(session.user.id);

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6 px-4 py-10 sm:px-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          Review AI drafts
        </h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Approve, edit, or reject the tasks extracted from your forwarded
          emails. Nothing becomes a real task until you approve it.
        </p>
      </div>

      <DraftReviewList drafts={drafts} />
    </div>
  );
}
