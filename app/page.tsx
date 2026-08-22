import {
  ArrowRight,
  ClipboardCheck,
  Forward,
  ListChecks,
  Sparkles,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";

const workflowSteps = [
  {
    icon: Forward,
    title: "1. Forward any email",
    description:
      "Every account gets a unique inbound address. Forward an email to it exactly as you would to a colleague.",
  },
  {
    icon: Sparkles,
    title: "2. AI extracts the tasks",
    description:
      "The email is parsed, cleaned, and analyzed. Actionable requests become structured task drafts with optional due dates and priorities.",
  },
  {
    icon: ListChecks,
    title: "3. Review the drafts",
    description:
      "Nothing is created without you. Edit titles, adjust deadlines, or reject drafts that miss the point.",
  },
  {
    icon: ClipboardCheck,
    title: "4. Approve and track",
    description:
      "Approved drafts land on your dashboard with status, priority, and a link back to the source email.",
  },
];

const plannedPhases = [
  "Database and core task system with your inbound address",
  "Inbound email infrastructure with verified webhooks",
  "Email parsing and normalization",
  "AI task extraction with strict validation",
  "Task review, approval, and dashboard",
  "Notifications, billing, and production deployment",
];

export default function Home() {
  return (
    <div className="mx-auto w-full max-w-6xl px-4 sm:px-6">
      <section className="flex flex-col items-center gap-6 py-20 text-center sm:py-28">
        <Badge variant="secondary">Phase 2 · Authentication complete</Badge>
        <h1 className="max-w-3xl text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
          Turn forwarded emails into tasks you can actually track
        </h1>
        <p className="text-muted-foreground max-w-2xl text-lg text-pretty">
          MailTask AI gives you a private inbound address. Forward an email and
          AI turns the requests inside it into clean task drafts — you just
          review and approve.
        </p>
        <div className="flex flex-col gap-3 sm:flex-row">
          <a href="#how-it-works" className={buttonVariants({ size: "lg" })}>
            See how it works
            <ArrowRight aria-hidden="true" />
          </a>
          <a
            href="/register"
            className={buttonVariants({ variant: "outline", size: "lg" })}
          >
            Create your account
          </a>
        </div>
      </section>

      <Separator />

      <section id="how-it-works" className="scroll-mt-20 py-16 sm:py-20">
        <div className="mx-auto max-w-2xl text-center">
          <h2 className="text-3xl font-semibold tracking-tight">
            How it works
          </h2>
          <p className="text-muted-foreground mt-3">
            From a forwarded email to an approved task in four steps.
          </p>
        </div>
        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {workflowSteps.map((step) => (
            <Card key={step.title}>
              <CardHeader>
                <div className="bg-muted flex size-9 items-center justify-center rounded-lg">
                  <step.icon className="size-4" aria-hidden="true" />
                </div>
                <CardTitle className="mt-2">{step.title}</CardTitle>
                <CardDescription>{step.description}</CardDescription>
              </CardHeader>
            </Card>
          ))}
        </div>
      </section>

      <Separator />

      <section id="status" className="scroll-mt-20 pt-16 pb-20 sm:pt-20">
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center gap-3">
              <CardTitle className="text-2xl">Development status</CardTitle>
              <Badge variant="outline">Authentication · Phase 2 of 12</Badge>
            </div>
            <CardDescription>
              MailTask AI is being built in 12 verified phases. The foundation
              and secure authentication (registration, login, sessions,
              protected routes) are complete.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="text-muted-foreground grid gap-2 text-sm sm:grid-cols-2">
              {plannedPhases.map((phase) => (
                <li key={phase} className="flex items-center gap-2">
                  <span
                    className="bg-muted-foreground/40 size-1.5 shrink-0 rounded-full"
                    aria-hidden="true"
                  />
                  {phase}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </section>
    </div>
  );
}
