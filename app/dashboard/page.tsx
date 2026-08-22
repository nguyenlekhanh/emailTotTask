import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ClipboardCheck } from "lucide-react";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { InboxAddressCard } from "@/components/dashboard/inbox-address-card";
import { TaskForm } from "@/components/dashboard/task-form";
import { TaskList } from "@/components/dashboard/task-list";
import { getCurrentSession } from "@/lib/auth/session";
import { ensureInboxAddress, formatInboxAddress } from "@/lib/inbox-address";
import { countDrafts } from "@/lib/tasks/approval";
import { listTasks } from "@/lib/tasks/service";

export const metadata: Metadata = { title: "Dashboard" };

export default async function DashboardPage() {
  const session = await getCurrentSession();
  if (!session) redirect("/login");

  const userId = session.user.id;
  const [inboxAddress, taskPage, draftCount] = await Promise.all([
    ensureInboxAddress(userId),
    listTasks(userId, { page: 1, pageSize: 50, status: undefined }),
    countDrafts(userId),
  ]);

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6 px-4 py-10 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Welcome, {session.user.name}
          </h1>
          <p className="text-muted-foreground mt-1 text-sm">
            Signed in as {session.user.email}
          </p>
        </div>
        <SignOutButton />
      </div>

      <InboxAddressCard
        address={formatInboxAddress(
          inboxAddress.localPart,
          inboxAddress.domain,
        )}
      />

      {draftCount > 0 && (
        <Link
          href="/dashboard/reviews"
          className="bg-primary/10 ring-primary/20 hover:bg-primary/15 flex items-center justify-between gap-3 rounded-xl px-4 py-3 text-sm font-medium ring-1 transition-colors"
        >
          <span className="flex items-center gap-2">
            <ClipboardCheck className="size-4" aria-hidden="true" />
            {draftCount} AI draft{draftCount === 1 ? "" : "s"} waiting for your
            review
          </span>
          <span aria-hidden="true">→</span>
        </Link>
      )}

      <TaskForm />

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold tracking-tight">
          Your tasks{" "}
          <span className="text-muted-foreground text-sm font-normal">
            ({taskPage.pagination.total})
          </span>
        </h2>
        <TaskList tasks={taskPage.tasks} />
      </section>
    </div>
  );
}
