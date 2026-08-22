import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { MailCheck, ShieldCheck, CalendarClock } from "lucide-react";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getCurrentSession } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Dashboard" };

export default async function DashboardPage() {
  const session = await getCurrentSession();
  if (!session) redirect("/login");

  const { user, session: sessionInfo } = session;

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6 px-4 py-10 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Welcome, {user.name}
          </h1>
          <p className="text-muted-foreground mt-1 text-sm">
            Signed in as {user.email}
          </p>
        </div>
        <SignOutButton />
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader className="gap-2">
            <div className="bg-muted flex size-9 items-center justify-center rounded-lg">
              <MailCheck className="size-4" aria-hidden="true" />
            </div>
            <CardTitle className="mt-1 text-sm font-medium">
              Your inbound address
            </CardTitle>
            <CardDescription>
              Arrives in Phase 3 with the task system.
            </CardDescription>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="gap-2">
            <div className="bg-muted flex size-9 items-center justify-center rounded-lg">
              <ShieldCheck className="size-4" aria-hidden="true" />
            </div>
            <CardTitle className="mt-1 text-sm font-medium">Account</CardTitle>
            <CardDescription>
              Email {user.emailVerified ? "verified" : "not verified yet"} ·
              session expires{" "}
              {new Date(sessionInfo.expiresAt).toLocaleDateString()}
            </CardDescription>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="gap-2">
            <div className="bg-muted flex size-9 items-center justify-center rounded-lg">
              <CalendarClock className="size-4" aria-hidden="true" />
            </div>
            <CardTitle className="mt-1 text-sm font-medium">Tasks</CardTitle>
            <CardDescription>
              Task management is coming in Phase 3.
            </CardDescription>
          </CardHeader>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center gap-3">
            <CardTitle className="text-lg">What&apos;s next</CardTitle>
            <Badge variant="secondary">Phase 2 · Authentication</Badge>
          </div>
          <CardDescription>
            Authentication is complete. The next phase adds the database task
            system and your unique inbound email address.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Link
            href="/#how-it-works"
            className={buttonVariants({ variant: "outline" })}
          >
            How MailTask AI will work
          </Link>
        </CardContent>
      </Card>
    </div>
  );
}
