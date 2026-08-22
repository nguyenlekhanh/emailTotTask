import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { DELETE as deleteTaskRoute } from "@/app/api/tasks/[id]/route";
import { GET as getTaskRoute } from "@/app/api/tasks/[id]/route";
import { PATCH as patchTaskRoute } from "@/app/api/tasks/[id]/route";
import {
  GET as listTasksRoute,
  POST as createTaskRoute,
} from "@/app/api/tasks/route";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { ensureInboxAddress } from "@/lib/inbox-address";
import {
  TaskServiceError,
  createTask,
  deleteTask,
  getTask,
  listTasks,
  updateTask,
} from "@/lib/tasks/service";
import {
  createTaskSchema,
  listTasksSchema,
  updateTaskSchema,
} from "@/lib/validation/task";

const BASE = "http://localhost:3000";
const PASSWORD = "correct-horse-battery";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function createTestUser(email: string) {
  // The Better Auth User model has no id default (the library supplies ids),
  // so direct Prisma creates must provide one.
  return prisma.user.create({
    data: { id: randomUUID(), name: "Task Test", email },
  });
}

function sessionCookies(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .find((pair) => pair.includes("session_token"))!;
}

async function registerAndSignIn(email: string): Promise<string> {
  const signUp = await auth.handler(
    new Request(`${BASE}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { origin: BASE, "content-type": "application/json" },
      body: JSON.stringify({ email, password: PASSWORD, name: "API User" }),
    }),
  );
  expect(signUp.status).toBe(200);
  return sessionCookies(signUp);
}

function jsonRequest(
  path: string,
  method: string,
  body?: unknown,
  cookie?: string,
): Request {
  return new Request(`${BASE}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(cookie ? { cookie } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

function idContext(id: string) {
  return { params: Promise.resolve({ id }) };
}

async function createEmailFor(userId: string, messageId: string) {
  const inbox = await ensureInboxAddress(userId);
  return prisma.email.create({
    data: {
      userId,
      inboxAddressId: inbox.id,
      messageId,
      fromAddress: "sender@example.com",
      toAddress: `${inbox.localPart}@${inbox.domain}`,
      subject: "Test email",
    },
  });
}

// ---------------------------------------------------------------------------
// Database: relationships, constraints, cascades
// ---------------------------------------------------------------------------

describe("database relationships and integrity", () => {
  it("supports user → inbox → email → task relations", async () => {
    const user = await createTestUser(`rel-${Date.now()}@example.com`);
    const email = await createEmailFor(user.id, `rel-${Date.now()}`);

    const task = await createTask(user.id, {
      title: "Relation task",
      description: "from an email",
      priority: "HIGH",
      status: "TODO",
      dueDate: null,
      emailId: email.id,
    });

    expect(task.emailId).toBe(email.id);

    const storedEmail = await prisma.email.findUnique({
      where: { id: email.id },
      include: { tasks: true, inboxAddress: true, user: true },
    });
    expect(storedEmail?.tasks.map((t) => t.id)).toEqual([task.id]);
    expect(storedEmail?.inboxAddress.userId).toBe(user.id);
    expect(storedEmail?.user.id).toBe(user.id);
  });

  it("enforces per-inbox email deduplication at the database level", async () => {
    const user = await createTestUser(`dedup-${Date.now()}@example.com`);
    const messageId = `dup-${Date.now()}`;

    await createEmailFor(user.id, messageId);
    await expect(createEmailFor(user.id, messageId)).rejects.toMatchObject({
      code: "P2002",
    });

    // The same messageId in a different inbox is fine.
    const other = await createTestUser(`dedup2-${Date.now()}@example.com`);
    await expect(createEmailFor(other.id, messageId)).resolves.toBeTruthy();
  });

  it("nulls the task's email link when the source email is deleted (task kept)", async () => {
    const user = await createTestUser(
      `cascade-email-${Date.now()}@example.com`,
    );
    const email = await createEmailFor(user.id, `c1-${Date.now()}`);
    const task = await createTask(user.id, {
      title: "Survives email deletion",
      description: null,
      priority: "MEDIUM",
      status: "TODO",
      dueDate: null,
      emailId: email.id,
    });

    await prisma.email.delete({ where: { id: email.id } });

    const survivor = await getTask(user.id, task.id);
    expect(survivor.emailId).toBeNull();
    expect(survivor.title).toBe("Survives email deletion");
  });

  it("cascades inbox deletion to emails but keeps tasks", async () => {
    const user = await createTestUser(
      `cascade-inbox-${Date.now()}@example.com`,
    );
    const email = await createEmailFor(user.id, `c2-${Date.now()}`);
    const task = await createTask(user.id, {
      title: "Survives inbox deletion",
      description: null,
      priority: "MEDIUM",
      status: "TODO",
      dueDate: null,
      emailId: email.id,
    });
    const inboxId = email.inboxAddressId;

    await prisma.inboxAddress.delete({ where: { id: inboxId } });

    expect(await prisma.email.count({ where: { id: email.id } })).toBe(0);
    const survivor = await getTask(user.id, task.id);
    expect(survivor.emailId).toBeNull();
  });

  it("cascades user deletion to addresses, emails, and tasks", async () => {
    const user = await createTestUser(`cascade-user-${Date.now()}@example.com`);
    const email = await createEmailFor(user.id, `c3-${Date.now()}`);
    await createTask(user.id, {
      title: "Goes with the user",
      description: null,
      priority: "LOW",
      status: "TODO",
      dueDate: null,
      emailId: email.id,
    });

    await prisma.user.delete({ where: { id: user.id } });

    expect(
      await prisma.inboxAddress.count({ where: { userId: user.id } }),
    ).toBe(0);
    expect(await prisma.email.count({ where: { userId: user.id } })).toBe(0);
    expect(await prisma.task.count({ where: { userId: user.id } })).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Task service (user-scoped CRUD + authorization)
// ---------------------------------------------------------------------------

describe("task service", () => {
  it("creates a task with defaults", async () => {
    const user = await createTestUser(`svc-create-${Date.now()}@example.com`);

    const task = await createTask(user.id, {
      title: "Defaults",
      description: null,
      priority: "MEDIUM",
      status: "TODO",
      dueDate: null,
      emailId: null,
    });

    expect(task.status).toBe("TODO");
    expect(task.priority).toBe("MEDIUM");
    expect(task.dueDate).toBeNull();
    expect(task.id).toBeTruthy();

    const stored = await prisma.task.findUnique({ where: { id: task.id } });
    expect(stored?.userId).toBe(user.id);
  });

  it("creates a task with explicit fields", async () => {
    const user = await createTestUser(`svc-full-${Date.now()}@example.com`);

    const task = await createTask(user.id, {
      title: "Full",
      description: "with details",
      priority: "HIGH",
      status: "IN_PROGRESS",
      dueDate: "2026-09-01T12:00:00.000Z",
      emailId: null,
    });

    expect(task.priority).toBe("HIGH");
    expect(task.status).toBe("IN_PROGRESS");
    expect(task.dueDate).toBe("2026-09-01T12:00:00.000Z");
  });

  it("lists only the caller's tasks, newest first", async () => {
    const a = await createTestUser(`svc-list-a-${Date.now()}@example.com`);
    const b = await createTestUser(`svc-list-b-${Date.now()}@example.com`);
    await createTask(a.id, {
      title: "A task",
      description: null,
      priority: "MEDIUM",
      status: "TODO",
      dueDate: null,
      emailId: null,
    });
    await createTask(b.id, {
      title: "B task",
      description: null,
      priority: "MEDIUM",
      status: "TODO",
      dueDate: null,
      emailId: null,
    });
    await createTask(a.id, {
      title: "A task 2",
      description: null,
      priority: "MEDIUM",
      status: "TODO",
      dueDate: null,
      emailId: null,
    });

    const result = await listTasks(a.id, {
      page: 1,
      pageSize: 20,
      status: undefined,
    });

    expect(result.pagination.total).toBe(2);
    expect(result.tasks.map((t) => t.title)).toEqual(["A task 2", "A task"]);
  });

  it("updates permitted fields and preserves ownership", async () => {
    const user = await createTestUser(`svc-upd-${Date.now()}@example.com`);
    const task = await createTask(user.id, {
      title: "Before",
      description: null,
      priority: "MEDIUM",
      status: "TODO",
      dueDate: null,
      emailId: null,
    });

    const updated = await updateTask(user.id, task.id, {
      title: "After",
      description: "changed",
      priority: "HIGH",
      status: "COMPLETED",
      dueDate: "2026-10-01T09:30:00.000Z",
    });

    expect(updated.title).toBe("After");
    expect(updated.status).toBe("COMPLETED");
    expect(updated.dueDate).toBe("2026-10-01T09:30:00.000Z");

    const stored = await prisma.task.findUnique({ where: { id: task.id } });
    expect(stored?.userId).toBe(user.id); // ownership untouched
  });

  it("deletes the caller's task (hard delete)", async () => {
    const user = await createTestUser(`svc-del-${Date.now()}@example.com`);
    const task = await createTask(user.id, {
      title: "Doomed",
      description: null,
      priority: "MEDIUM",
      status: "TODO",
      dueDate: null,
      emailId: null,
    });

    await deleteTask(user.id, task.id);
    expect(await prisma.task.count({ where: { id: task.id } })).toBe(0);
    await expect(getTask(user.id, task.id)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("hides another user's task behind NOT_FOUND (read, update, delete)", async () => {
    const a = await createTestUser(`svc-idor-a-${Date.now()}@example.com`);
    const b = await createTestUser(`svc-idor-b-${Date.now()}@example.com`);
    const taskA = await createTask(a.id, {
      title: "A's private task",
      description: null,
      priority: "MEDIUM",
      status: "TODO",
      dueDate: null,
      emailId: null,
    });

    await expect(getTask(b.id, taskA.id)).rejects.toBeInstanceOf(
      TaskServiceError,
    );
    await expect(
      updateTask(b.id, taskA.id, { title: "hijacked" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(deleteTask(b.id, taskA.id)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });

    // A's task is untouched.
    expect((await getTask(a.id, taskA.id)).title).toBe("A's private task");
  });

  it("refuses to attach another user's email to a task", async () => {
    const a = await createTestUser(`svc-email-a-${Date.now()}@example.com`);
    const b = await createTestUser(`svc-email-b-${Date.now()}@example.com`);
    const emailB = await createEmailFor(b.id, `x-${Date.now()}`);

    await expect(
      createTask(a.id, {
        title: "Stolen email link",
        description: null,
        priority: "MEDIUM",
        status: "TODO",
        dueDate: null,
        emailId: emailB.id,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    // And nothing was created.
    expect(await prisma.task.count({ where: { userId: a.id } })).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// REST API handlers (authorization end-to-end)
// ---------------------------------------------------------------------------

describe("task API", () => {
  it("rejects anonymous requests", async () => {
    const listResponse = await listTasksRoute(jsonRequest("/api/tasks", "GET"));
    const createResponse = await createTaskRoute(
      jsonRequest("/api/tasks", "POST", { title: "anon" }),
    );

    expect(listResponse.status).toBe(401);
    expect(createResponse.status).toBe(401);
  });

  it("creates, lists, retrieves, updates, and deletes own tasks", async () => {
    const cookie = await registerAndSignIn(
      `api-crud-${Date.now()}@example.com`,
    );

    const createResponse = await createTaskRoute(
      jsonRequest(
        "/api/tasks",
        "POST",
        {
          title: "API task",
          description: "created via handler",
          priority: "HIGH",
          dueDate: "2026-09-15T00:00:00.000Z",
        },
        cookie,
      ),
    );
    expect(createResponse.status).toBe(201);
    const created = (await createResponse.json()) as Record<string, unknown>;
    expect(created.title).toBe("API task");
    expect("userId" in created).toBe(false); // internal field never exposed

    const id = created.id as string;

    const listResponse = await listTasksRoute(
      jsonRequest("/api/tasks", "GET", undefined, cookie),
    );
    expect(listResponse.status).toBe(200);
    const listBody = (await listResponse.json()) as {
      tasks: { id: string }[];
      pagination: { total: number };
    };
    expect(listBody.pagination.total).toBe(1);
    expect(listBody.tasks[0]?.id).toBe(id);

    const getResponse = await getTaskRoute(
      jsonRequest(`/api/tasks/${id}`, "GET", undefined, cookie),
      idContext(id),
    );
    expect(getResponse.status).toBe(200);

    const patchResponse = await patchTaskRoute(
      jsonRequest(
        `/api/tasks/${id}`,
        "PATCH",
        { status: "IN_PROGRESS" },
        cookie,
      ),
      idContext(id),
    );
    expect(patchResponse.status).toBe(200);
    expect(((await patchResponse.json()) as { status: string }).status).toBe(
      "IN_PROGRESS",
    );

    const deleteResponse = await deleteTaskRoute(
      jsonRequest(`/api/tasks/${id}`, "DELETE", undefined, cookie),
      idContext(id),
    );
    expect(deleteResponse.status).toBe(204);

    const afterDelete = await getTaskRoute(
      jsonRequest(`/api/tasks/${id}`, "GET", undefined, cookie),
      idContext(id),
    );
    expect(afterDelete.status).toBe(404);
  });

  it("blocks cross-user access with a safe 404 (IDOR)", async () => {
    const cookieA = await registerAndSignIn(
      `api-idor-a-${Date.now()}@example.com`,
    );
    const cookieB = await registerAndSignIn(
      `api-idor-b-${Date.now()}@example.com`,
    );

    const createResponse = await createTaskRoute(
      jsonRequest("/api/tasks", "POST", { title: "A's task" }, cookieA),
    );
    const id = ((await createResponse.json()) as { id: string }).id;

    const read = await getTaskRoute(
      jsonRequest(`/api/tasks/${id}`, "GET", undefined, cookieB),
      idContext(id),
    );
    const update = await patchTaskRoute(
      jsonRequest(`/api/tasks/${id}`, "PATCH", { title: "hijack" }, cookieB),
      idContext(id),
    );
    const remove = await deleteTaskRoute(
      jsonRequest(`/api/tasks/${id}`, "DELETE", undefined, cookieB),
      idContext(id),
    );

    expect(read.status).toBe(404);
    expect(update.status).toBe(404);
    expect(remove.status).toBe(404);

    // A's task is intact after B's attempts.
    const stillThere = await getTaskRoute(
      jsonRequest(`/api/tasks/${id}`, "GET", undefined, cookieA),
      idContext(id),
    );
    expect(stillThere.status).toBe(200);
    expect(((await stillThere.json()) as { title: string }).title).toBe(
      "A's task",
    );
  });

  it("refuses to link another user's email via the API", async () => {
    const cookieA = await registerAndSignIn(
      `api-email-a-${Date.now()}@example.com`,
    );
    const userB = await createTestUser(`api-email-b-${Date.now()}@example.com`);
    const emailB = await createEmailFor(userB.id, `api-${Date.now()}`);

    const response = await createTaskRoute(
      jsonRequest(
        "/api/tasks",
        "POST",
        { title: "link theft", emailId: emailB.id },
        cookieA,
      ),
    );

    expect(response.status).toBe(404);
  });

  it("rejects invalid input with 400 and safe messages", async () => {
    const cookie = await registerAndSignIn(
      `api-valid-${Date.now()}@example.com`,
    );

    const cases: unknown[] = [
      { title: "" },
      { title: " ".repeat(10) },
      { title: "x".repeat(201) },
      { title: "ok", description: "y".repeat(5001) },
      { title: "ok", status: "WAITING" },
      { title: "ok", priority: "URGENT" },
      { title: "ok", dueDate: "not-a-date" },
      { title: "ok", dueDate: "2026-09-01" },
    ];

    for (const body of cases) {
      const response = await createTaskRoute(
        jsonRequest("/api/tasks", "POST", body, cookie),
      );
      expect(response.status).toBe(400);
      const errorBody = (await response.json()) as { error: { code: string } };
      expect(errorBody.error.code).toBe("VALIDATION_ERROR");
    }

    // Empty update body is rejected too.
    const created = await createTaskRoute(
      jsonRequest("/api/tasks", "POST", { title: "to patch" }, cookie),
    );
    const id = ((await created.json()) as { id: string }).id;
    const patch = await patchTaskRoute(
      jsonRequest(`/api/tasks/${id}`, "PATCH", {}, cookie),
      idContext(id),
    );
    expect(patch.status).toBe(400);
  });

  it("handles unknown and malformed resource IDs safely", async () => {
    const cookie = await registerAndSignIn(`api-ids-${Date.now()}@example.com`);

    for (const id of ["does-not-exist", "../../etc/passwd", "x".repeat(200)]) {
      const response = await getTaskRoute(
        jsonRequest(
          `/api/tasks/${encodeURIComponent(id)}`,
          "GET",
          undefined,
          cookie,
        ),
        idContext(id),
      );
      expect(response.status).toBe(404);
      const body = (await response.json()) as {
        error: { code: string; message: string };
      };
      expect(body.error.code).toBe("NOT_FOUND");
      // Exactly the generic message — no internals or resource details leaked.
      expect(body.error.message).toBe("Resource not found.");
    }
  });
});

// ---------------------------------------------------------------------------
// Validation schemas (input rejection)
// ---------------------------------------------------------------------------

describe("task validation schemas", () => {
  it("rejects invalid create payloads", () => {
    const invalid: unknown[] = [
      {},
      { title: "" },
      { title: "   " },
      { title: "x".repeat(201) },
      { title: "ok", description: "y".repeat(5001) },
      { title: "ok", priority: "URGENT" },
      { title: "ok", status: "DONE" },
      { title: "ok", dueDate: "tomorrow" },
    ];

    for (const body of invalid) {
      expect(createTaskSchema.safeParse(body).success).toBe(false);
    }
  });

  it("accepts a valid create payload with defaults", () => {
    const parsed = createTaskSchema.parse({ title: "  Valid title  " });

    expect(parsed.title).toBe("Valid title");
    expect(parsed.priority).toBe("MEDIUM");
    expect(parsed.status).toBe("TODO");
    expect(parsed.dueDate).toBeNull();
    expect(parsed.emailId).toBeNull();
  });

  it("rejects update payloads without fields and invalid values", () => {
    expect(updateTaskSchema.safeParse({}).success).toBe(false);
    expect(updateTaskSchema.safeParse({ status: "ARCHIVED" }).success).toBe(
      false,
    );
    expect(updateTaskSchema.safeParse({ dueDate: "31/12/2026" }).success).toBe(
      false,
    );
    expect(updateTaskSchema.safeParse({ title: "ok" }).success).toBe(true);
  });

  it("bounds pagination parameters", () => {
    expect(listTasksSchema.safeParse({ page: 0 }).success).toBe(false);
    expect(listTasksSchema.safeParse({ pageSize: 101 }).success).toBe(false);
    expect(listTasksSchema.parse({}).page).toBe(1);
    expect(listTasksSchema.parse({}).pageSize).toBe(20);
    expect(listTasksSchema.parse({ page: "3", pageSize: "50" })).toMatchObject({
      page: 3,
      pageSize: 50,
    });
  });
});

// ---------------------------------------------------------------------------
// Pagination behavior
// ---------------------------------------------------------------------------

describe("task pagination", () => {
  it("pages deterministically and never queries unbounded", async () => {
    const user = await createTestUser(`page-${Date.now()}@example.com`);
    const base = new Date("2026-01-01T00:00:00.000Z").getTime();

    await prisma.task.createMany({
      data: Array.from({ length: 25 }, (_, i) => ({
        userId: user.id,
        title: `Task ${String(i + 1).padStart(2, "0")}`,
        status: i % 5 === 0 ? "COMPLETED" : "TODO",
        createdAt: new Date(base + i * 1000),
        updatedAt: new Date(base + i * 1000),
      })),
    });

    const page1 = await listTasks(user.id, {
      page: 1,
      pageSize: 10,
      status: undefined,
    });
    expect(page1.tasks.length).toBe(10);
    expect(page1.pagination).toEqual({
      page: 1,
      pageSize: 10,
      total: 25,
      totalPages: 3,
    });
    // Newest first, deterministic.
    expect(page1.tasks[0]?.title).toBe("Task 25");
    expect(page1.tasks[9]?.title).toBe("Task 16");

    const page3 = await listTasks(user.id, {
      page: 3,
      pageSize: 10,
      status: undefined,
    });
    expect(page3.tasks.map((t) => t.title)).toEqual([
      "Task 05",
      "Task 04",
      "Task 03",
      "Task 02",
      "Task 01",
    ]);

    const repeat = await listTasks(user.id, {
      page: 1,
      pageSize: 10,
      status: undefined,
    });
    expect(repeat.tasks.map((t) => t.id)).toEqual(page1.tasks.map((t) => t.id));

    const completed = await listTasks(user.id, {
      page: 1,
      pageSize: 20,
      status: "COMPLETED",
    });
    expect(completed.pagination.total).toBe(5);
    expect(completed.tasks.every((t) => t.status === "COMPLETED")).toBe(true);
  });

  it("bounds page size through the API", async () => {
    const cookie = await registerAndSignIn(
      `api-page-${Date.now()}@example.com`,
    );

    const tooLarge = await listTasksRoute(
      jsonRequest("/api/tasks?page=1&pageSize=1000", "GET", undefined, cookie),
    );
    expect(tooLarge.status).toBe(400);

    const zeroPage = await listTasksRoute(
      jsonRequest("/api/tasks?page=0", "GET", undefined, cookie),
    );
    expect(zeroPage.status).toBe(400);

    const valid = await listTasksRoute(
      jsonRequest("/api/tasks?page=1&pageSize=100", "GET", undefined, cookie),
    );
    expect(valid.status).toBe(200);
  });
});
