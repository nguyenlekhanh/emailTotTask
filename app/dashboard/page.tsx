import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { InboxAddressCard } from "@/components/dashboard/inbox-address-card";
import { TaskForm } from "@/components/dashboard/task-form";
import { TaskList } from "@/components/dashboard/task-list";
import { getCurrentSession } from "@/lib/auth/session";
import { ensureInboxAddress, formatInboxAddress } from "@/lib/inbox-address";
import { listTasks } from "@/lib/tasks/service";

export const metadata: Metadata = { title: "Dashboard" };

export default async function DashboardPage() {
  const session = await getCurrentSession();
  if (!session) redirect("/login");

  const userId = session.user.id;
  const [inboxAddress, taskPage] = await Promise.all([
    ensureInboxAddress(userId),
    listTasks(userId, { page: 1, pageSize: 50, status: undefined }),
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
