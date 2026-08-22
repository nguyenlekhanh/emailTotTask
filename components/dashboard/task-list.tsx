"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Trash2, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type { TaskPayload } from "@/lib/tasks/service";
import { TASK_PRIORITIES, TASK_STATUSES } from "@/lib/tasks/types";

const priorityBadge: Record<string, "default" | "secondary" | "destructive"> = {
  HIGH: "destructive",
  MEDIUM: "default",
  LOW: "secondary",
};

function formatDate(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  return date.toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export function TaskList({ tasks }: { tasks: TaskPayload[] }) {
  const router = useRouter();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function mutate(id: string, init: RequestInit): Promise<boolean> {
    setBusyId(id);
    setError(null);
    try {
      const response = await fetch(`/api/tasks/${id}`, init);
      if (!response.ok && response.status !== 204) {
        const data = (await response.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setError(data?.error?.message ?? "The action failed. Please retry.");
        return false;
      }
      router.refresh();
      return true;
    } finally {
      setBusyId(null);
    }
  }

  async function handleStatusChange(id: string, status: string) {
    await mutate(id, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status }),
    });
  }

  async function handleDelete(id: string) {
    await mutate(id, { method: "DELETE" });
  }

  async function handleEditSubmit(
    event: React.FormEvent<HTMLFormElement>,
    task: TaskPayload,
  ) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const dueDateRaw = String(formData.get("dueDate") ?? "");
    const ok = await mutate(task.id, {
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

  if (tasks.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        No tasks yet — create your first one above.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}

      {tasks.map((task) => (
        <Card key={task.id} size="sm">
          <CardContent className="flex flex-col gap-3">
            {editingId === task.id ? (
              <form
                onSubmit={(event) => handleEditSubmit(event, task)}
                className="flex flex-col gap-3"
              >
                <Input
                  name="title"
                  defaultValue={task.title}
                  maxLength={200}
                  required
                  aria-label="Title"
                />
                <Input
                  name="description"
                  defaultValue={task.description ?? ""}
                  maxLength={5000}
                  aria-label="Description"
                />
                <div className="grid gap-3 sm:grid-cols-3">
                  <select
                    name="priority"
                    defaultValue={task.priority}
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
                      task.dueDate
                        ? new Date(task.dueDate).toISOString().slice(0, 16)
                        : ""
                    }
                    aria-label="Due date"
                  />
                  <div className="flex gap-2">
                    <Button
                      type="submit"
                      size="sm"
                      disabled={busyId === task.id}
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
            ) : (
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={
                        task.status === "COMPLETED" ||
                        task.status === "CANCELLED"
                          ? "font-medium line-through opacity-60"
                          : "font-medium"
                      }
                    >
                      {task.title}
                    </span>
                    <Badge
                      variant={priorityBadge[task.priority] ?? "secondary"}
                    >
                      {task.priority}
                    </Badge>
                  </div>
                  {task.description && (
                    <p className="text-muted-foreground text-sm">
                      {task.description}
                    </p>
                  )}
                  {task.dueDate && (
                    <p className="text-muted-foreground text-xs">
                      Due {formatDate(task.dueDate)}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={task.status}
                    aria-label={`Status of ${task.title}`}
                    disabled={busyId === task.id}
                    onChange={(event) =>
                      handleStatusChange(task.id, event.target.value)
                    }
                    className="border-input bg-background h-7 rounded-lg border px-2 text-xs"
                  >
                    {TASK_STATUSES.map((status) => (
                      <option key={status} value={status}>
                        {status}
                      </option>
                    ))}
                  </select>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Edit ${task.title}`}
                    onClick={() => setEditingId(task.id)}
                  >
                    <Pencil aria-hidden="true" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Delete ${task.title}`}
                    disabled={busyId === task.id}
                    onClick={() => handleDelete(task.id)}
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
