"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Pencil, X } from "lucide-react";
import type { ReviewDraft } from "@/lib/tasks/approval";
import type { TaskPayload } from "@/lib/tasks/service";
import { LOW_CONFIDENCE_THRESHOLD, TASK_PRIORITIES } from "@/lib/tasks/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";

const priorityBadge: Record<string, "default" | "secondary" | "destructive"> = {
  HIGH: "destructive",
  MEDIUM: "default",
  LOW: "secondary",
};

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

type DraftGroup = {
  emailId: string | null;
  email: ReviewDraft["email"];
  drafts: ReviewDraft[];
};

function groupByEmail(drafts: ReviewDraft[]): DraftGroup[] {
  const groups = new Map<string, DraftGroup>();
  for (const draft of drafts) {
    const key = draft.emailId ?? "none";
    const group = groups.get(key) ?? {
      emailId: draft.emailId,
      email: draft.email,
      drafts: [],
    };
    group.drafts.push(draft);
    groups.set(key, group);
  }
  return [...groups.values()];
}

export function DraftReviewList({ drafts }: { drafts: ReviewDraft[] }) {
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function call(
    url: string,
    init: RequestInit,
    onDone?: () => void,
  ): Promise<boolean> {
    setError(null);
    try {
      const response = await fetch(url, init);
      if (!response.ok && response.status !== 204) {
        const data = (await response.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setError(data?.error?.message ?? "The action failed. Please retry.");
        return false;
      }
      onDone?.();
      router.refresh();
      return true;
    } finally {
      setBusyId(null);
    }
  }

  function act(id: string, action: "approve" | "reject") {
    setBusyId(id);
    return call(`/api/tasks/drafts/${id}/${action}`, { method: "POST" });
  }

  function approveAll(emailId: string | null) {
    setBusyId(emailId ?? "all");
    return call("/api/tasks/drafts/approve-all", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(emailId ? { emailId } : {}),
    });
  }

  async function handleEditSubmit(
    event: React.FormEvent<HTMLFormElement>,
    task: TaskPayload,
  ) {
    event.preventDefault();
    setBusyId(task.id);
    const formData = new FormData(event.currentTarget);
    const dueDateRaw = String(formData.get("dueDate") ?? "");
    const ok = await call(`/api/tasks/drafts/${task.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: String(formData.get("title") ?? ""),
        description: String(formData.get("description") ?? "").trim() || null,
        priority: String(formData.get("priority") ?? "MEDIUM"),
        dueDate: dueDateRaw ? new Date(dueDateRaw).toISOString() : null,
      }),
    });
    if (ok) setEditingId(null);
  }

  if (drafts.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        No drafts waiting for review — forward an email to your inbox address
        and AI-extracted tasks will appear here.
      </p>
    );
  }

  const groups = groupByEmail(drafts);

  return (
    <div className="flex flex-col gap-8">
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}

      {groups.map((group) => (
        <section key={group.emailId ?? "none"} className="flex flex-col gap-3">
          <Card size="sm">
            <CardHeader>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <CardTitle className="truncate text-base">
                    {group.email?.subject ?? "Draft tasks"}
                  </CardTitle>
                  <CardDescription>
                    {group.email?.fromAddress
                      ? `From ${group.email.fromAddress} · `
                      : ""}
                    {group.email
                      ? formatDate(group.email.receivedAt)
                      : "No source email"}
                    {" · "}
                    {group.drafts.length} draft
                    {group.drafts.length === 1 ? "" : "s"}
                  </CardDescription>
                </div>
                <Button
                  size="sm"
                  disabled={busyId !== null}
                  onClick={() => approveAll(group.emailId)}
                >
                  <Check aria-hidden="true" />
                  Approve all
                </Button>
              </div>
            </CardHeader>
            {group.email?.excerpt && (
              <CardContent>
                <p className="text-muted-foreground line-clamp-3 text-sm whitespace-pre-line">
                  {group.email.excerpt}
                </p>
              </CardContent>
            )}
          </Card>

          {group.drafts.map((draft) =>
            editingId === draft.id ? (
              <Card key={draft.id} size="sm">
                <CardContent>
                  <form
                    onSubmit={(event) => handleEditSubmit(event, draft)}
                    className="flex flex-col gap-3"
                  >
                    <Input
                      name="title"
                      defaultValue={draft.title}
                      maxLength={200}
                      required
                      aria-label="Title"
                    />
                    <Input
                      name="description"
                      defaultValue={draft.description ?? ""}
                      maxLength={5000}
                      aria-label="Description"
                    />
                    <div className="grid gap-3 sm:grid-cols-3">
                      <select
                        name="priority"
                        defaultValue={draft.priority}
                        aria-label="Priority"
                        className="border-input bg-background h-8 rounded-lg border px-2 text-sm"
                      >
                        {TASK_PRIORITIES.map((priority) => (
                          <option key={priority} value={priority}>
                            {priority}
                          </option>
                        ))}
                      </select>
                      <Input
                        name="dueDate"
                        type="datetime-local"
                        defaultValue={
                          draft.dueDate
                            ? new Date(draft.dueDate).toISOString().slice(0, 16)
                            : ""
                        }
                        aria-label="Due date"
                      />
                      <div className="flex gap-2">
                        <Button
                          type="submit"
                          size="sm"
                          disabled={busyId === draft.id}
                        >
                          Save
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label="Cancel editing"
                          onClick={() => setEditingId(null)}
                        >
                          <X aria-hidden="true" />
                        </Button>
                      </div>
                    </div>
                  </form>
                </CardContent>
              </Card>
            ) : (
              <Card key={draft.id} size="sm">
                <CardContent className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{draft.title}</span>
                      <Badge
                        variant={priorityBadge[draft.priority] ?? "secondary"}
                      >
                        {draft.priority}
                      </Badge>
                      <Badge
                        variant={
                          (draft.confidence ?? 100) <= LOW_CONFIDENCE_THRESHOLD
                            ? "destructive"
                            : "secondary"
                        }
                      >
                        AI · {draft.confidence ?? "?"}%
                      </Badge>
                    </div>
                    {draft.description && (
                      <p className="text-muted-foreground text-sm whitespace-pre-line">
                        {draft.description}
                      </p>
                    )}
                    {draft.dueDate && (
                      <p className="text-muted-foreground text-xs">
                        Due {formatDate(draft.dueDate)}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      disabled={busyId !== null}
                      onClick={() => act(draft.id, "approve")}
                    >
                      <Check aria-hidden="true" />
                      Approve
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busyId !== null}
                      onClick={() => act(draft.id, "reject")}
                    >
                      <X aria-hidden="true" />
                      Reject
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Edit ${draft.title}`}
                      disabled={busyId !== null}
                      onClick={() => setEditingId(draft.id)}
                    >
                      <Pencil aria-hidden="true" />
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ),
          )}
        </section>
      ))}
    </div>
  );
}
