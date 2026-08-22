import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { PATCH as patchTaskRoute } from "@/app/api/tasks/[id]/route";
import { GET as listDraftsRoute } from "@/app/api/tasks/drafts/route";
import { PATCH as editDraftRoute } from "@/app/api/tasks/drafts/[id]/route";
import { POST as approveDraftRoute } from "@/app/api/tasks/drafts/[id]/approve/route";
import { POST as rejectDraftRoute } from "@/app/api/tasks/drafts/[id]/reject/route";
import { POST as approveAllRoute } from "@/app/api/tasks/drafts/approve-all/route";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { ensureInboxAddress } from "@/lib/inbox-address";
import {
  approveAllDrafts,
  approveDraft,
  countDrafts,
  editDraft,
  listDrafts,
  rejectDraft,
} from "@/lib/tasks/approval";
import { TaskServiceError, listTasks, updateTask } from "@/lib/tasks/service";

const BASE = "http://localhost:3000";
const PASSWORD = "correct-horse-battery";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function createUser(email: string) {
  return prisma.user.create({
    data: { id: randomUUID(), name: "Review Test", email },
  });
}

async function createEmailFor(userId: string, subject = "Source email") {
  const inbox = await ensureInboxAddress(userId);
  return prisma.email.create({
    data: {
      userId,
      inboxAddressId: inbox.id,
      messageId: `<rv-${randomUUID()}@provider.example>`,
      fromAddress: "sender@example.com",
      toAddress: `${inbox.localPart}@${inbox.domain}`,
      subject,
      cleanBody: "Cleaned body",
      status: "PROCESSED",
    },
  });
}

async function createDraft(
  userId: string,
  overrides: Partial<{
    title: string;
    emailId: string | null;
    confidence: number;
    priority: string;
  }> = {},
) {
  return prisma.task.create({
    data: {
      userId,
      title: overrides.title ?? "AI draft task",
      status: "DRAFT",
      priority: overrides.priority ?? "MEDIUM",
      confidence: overrides.confidence ?? 80,
      description: "extracted from an email",
      emailId: overrides.emailId ?? null,
    },
  });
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
  return signUp.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .find((pair) => pair.includes("session_token"))!;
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

const capture = async (promise: Promise<unknown>) => {
  try {
    return { ok: await promise };
  } catch (error) {
    return { error: error as TaskServiceError };
  }
};

// ---------------------------------------------------------------------------
// State machine (service)
// ---------------------------------------------------------------------------

describe("draft state machine", () => {
  it("approves a DRAFT → TODO, preserving ownership, email link, and confidence", async () => {
    const user = await createUser(`sm-approve-${Date.now()}@example.com`);
    const email = await createEmailFor(user.id);
    const draft = await createDraft(user.id, {
      emailId: email.id,
      confidence: 77,
    });

    const result = await approveDraft(user.id, draft.id);

    expect(result).toEqual({ result: "approved" });
    const task = await prisma.task.findUnique({ where: { id: draft.id } });
    expect(task?.status).toBe("TODO");
    expect(task?.userId).toBe(user.id);
    expect(task?.emailId).toBe(email.id);
    expect(task?.confidence).toBe(77); // AI audit value preserved
  });

  it("double approval is an idempotent no-op success", async () => {
    const user = await createUser(`sm-dbl-ap-${Date.now()}@example.com`);
    const draft = await createDraft(user.id);

    const first = await approveDraft(user.id, draft.id);
    const second = await approveDraft(user.id, draft.id);
    const third = await approveDraft(user.id, draft.id);

    expect(first).toEqual({ result: "approved" });
    expect(second).toEqual({ result: "already_approved" });
    expect(third).toEqual({ result: "already_approved" });
    expect(await prisma.task.count({ where: { id: draft.id } })).toBe(1);
    const task = await prisma.task.findUnique({ where: { id: draft.id } });
    expect(task?.status).toBe("TODO");
  });

  it("rejects a DRAFT → REJECTED; double rejection is idempotent", async () => {
    const user = await createUser(`sm-reject-${Date.now()}@example.com`);
    const draft = await createDraft(user.id);

    const first = await rejectDraft(user.id, draft.id);
    const second = await rejectDraft(user.id, draft.id);

    expect(first).toEqual({ result: "rejected" });
    expect(second).toEqual({ result: "already_rejected" });
    const task = await prisma.task.findUnique({ where: { id: draft.id } });
    expect(task?.status).toBe("REJECTED");
  });

  it("rejects conflicting transitions with INVALID_STATE", async () => {
    const user = await createUser(`sm-conflict-${Date.now()}@example.com`);

    const rejected = await createDraft(user.id);
    await rejectDraft(user.id, rejected.id);
    const approveRejected = await capture(approveDraft(user.id, rejected.id));
    expect(approveRejected.error).toBeInstanceOf(TaskServiceError);
    expect(approveRejected.error?.code).toBe("INVALID_STATE");

    const approved = await createDraft(user.id);
    await approveDraft(user.id, approved.id);
    const rejectApproved = await capture(rejectDraft(user.id, approved.id));
    expect(rejectApproved.error?.code).toBe("INVALID_STATE");

    // Manual-status tasks cannot be approved/rejected either.
    const manual = await prisma.task.create({
      data: { userId: user.id, title: "Manual", status: "IN_PROGRESS" },
    });
    const approveManual = await capture(approveDraft(user.id, manual.id));
    expect(approveManual.error?.code).toBe("INVALID_STATE");
  });

  it("edits a DRAFT's fields without touching ownership, email, confidence, or status", async () => {
    const user = await createUser(`sm-edit-${Date.now()}@example.com`);
    const email = await createEmailFor(user.id);
    const draft = await createDraft(user.id, {
      emailId: email.id,
      confidence: 55,
    });

    const updated = await editDraft(user.id, draft.id, {
      title: "Edited title",
      description: "Edited description",
      priority: "HIGH",
      dueDate: "2026-10-01T12:00:00.000Z",
    });

    expect(updated.title).toBe("Edited title");
    expect(updated.priority).toBe("HIGH");
    expect(updated.dueDate).toBe("2026-10-01T12:00:00.000Z");
    expect(updated.status).toBe("DRAFT"); // editing never transitions

    const stored = await prisma.task.findUnique({ where: { id: draft.id } });
    expect(stored?.userId).toBe(user.id);
    expect(stored?.emailId).toBe(email.id);
    expect(stored?.confidence).toBe(55);
  });

  it("refuses to edit after approval (INVALID_STATE)", async () => {
    const user = await createUser(`sm-edit-af-${Date.now()}@example.com`);
    const draft = await createDraft(user.id);
    await approveDraft(user.id, draft.id);

    const result = await capture(
      editDraft(user.id, draft.id, { title: "too late" }),
    );
    expect(result.error?.code).toBe("INVALID_STATE");
    const stored = await prisma.task.findUnique({ where: { id: draft.id } });
    expect(stored?.title).toBe("AI draft task");
  });

  it("supports edit-then-approve", async () => {
    const user = await createUser(`sm-edit-ap-${Date.now()}@example.com`);
    const draft = await createDraft(user.id);

    await editDraft(user.id, draft.id, { title: "Refined", priority: "LOW" });
    const approval = await approveDraft(user.id, draft.id);

    expect(approval).toEqual({ result: "approved" });
    const stored = await prisma.task.findUnique({ where: { id: draft.id } });
    expect(stored?.title).toBe("Refined");
    expect(stored?.priority).toBe("LOW");
    expect(stored?.status).toBe("TODO");
  });
});

// ---------------------------------------------------------------------------
// Concurrency / races
// ---------------------------------------------------------------------------

describe("concurrent review operations", () => {
  it("two concurrent approves: exactly one transition, both succeed idempotently", async () => {
    const user = await createUser(`race-approve-${Date.now()}@example.com`);
    const draft = await createDraft(user.id);

    const [a, b] = await Promise.all([
      approveDraft(user.id, draft.id),
      approveDraft(user.id, draft.id),
    ]);

    const results = [a.result, b.result].sort();
    expect(results).toEqual(["already_approved", "approved"]);
    const task = await prisma.task.findUnique({ where: { id: draft.id } });
    expect(task?.status).toBe("TODO");
    expect(await prisma.task.count({ where: { userId: user.id } })).toBe(1);
  });

  it("two concurrent rejects: exactly one transition, both succeed idempotently", async () => {
    const user = await createUser(`race-reject-${Date.now()}@example.com`);
    const draft = await createDraft(user.id);

    const [a, b] = await Promise.all([
      rejectDraft(user.id, draft.id),
      rejectDraft(user.id, draft.id),
    ]);

    const results = [a.result, b.result].sort();
    expect(results).toEqual(["already_rejected", "rejected"]);
    const task = await prisma.task.findUnique({ where: { id: draft.id } });
    expect(task?.status).toBe("REJECTED");
  });

  it("concurrent approve+reject: exactly one wins, the other gets INVALID_STATE", async () => {
    const user = await createUser(`race-mix-${Date.now()}@example.com`);
    const draft = await createDraft(user.id);

    const [approveResult, rejectResult] = await Promise.allSettled([
      approveDraft(user.id, draft.id),
      rejectDraft(user.id, draft.id),
    ]);

    const winners = [approveResult, rejectResult].filter(
      (r) => r.status === "fulfilled",
    );
    const losers = [approveResult, rejectResult].filter(
      (r) => r.status === "rejected",
    );
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(1);
    expect((losers[0] as PromiseRejectedResult).reason.code).toBe(
      "INVALID_STATE",
    );

    // The stored state matches exactly the winner — never both, never neither.
    const task = await prisma.task.findUnique({ where: { id: draft.id } });
    const fulfilled = winners[0] as PromiseFulfilledResult<{ result: string }>;
    expect(task?.status).toBe(
      fulfilled.value.result === "approved" ? "TODO" : "REJECTED",
    );
  });
});

// ---------------------------------------------------------------------------
// Authorization / IDOR
// ---------------------------------------------------------------------------

describe("review authorization", () => {
  it("cross-user approve/reject/edit/list all fail safely (NOT_FOUND, victim intact)", async () => {
    const a = await createUser(`idor-a-${Date.now()}@example.com`);
    const b = await createUser(`idor-b-${Date.now()}@example.com`);
    const draft = await createDraft(a.id);

    const approve = await capture(approveDraft(b.id, draft.id));
    const reject = await capture(rejectDraft(b.id, draft.id));
    const edit = await capture(editDraft(b.id, draft.id, { title: "stolen" }));

    expect(approve.error?.code).toBe("NOT_FOUND");
    expect(reject.error?.code).toBe("NOT_FOUND");
    expect(edit.error?.code).toBe("NOT_FOUND");

    // B sees none of A's drafts.
    expect(await listDrafts(b.id)).toEqual([]);
    expect(await countDrafts(b.id)).toBe(0);

    // A's draft is untouched.
    const stored = await prisma.task.findUnique({ where: { id: draft.id } });
    expect(stored?.status).toBe("DRAFT");
    expect(stored?.title).toBe("AI draft task");
  });

  it("approve-all is scoped by ownership; foreign email ids approve nothing", async () => {
    const a = await createUser(`all-a-${Date.now()}@example.com`);
    const b = await createUser(`all-b-${Date.now()}@example.com`);
    const emailA1 = await createEmailFor(a.id, "Email one");
    const emailA2 = await createEmailFor(a.id, "Email two");
    const emailB = await createEmailFor(b.id, "B's email");

    await createDraft(a.id, { emailId: emailA1.id });
    await createDraft(a.id, { emailId: emailA1.id, title: "Second" });
    await createDraft(a.id, { emailId: emailA2.id, title: "Other email" });
    await createDraft(b.id, { emailId: emailB.id, title: "B's draft" });
    await createDraft(a.id, { title: "No email draft" });

    // Scoped to one email: only that email's drafts.
    const scoped = await approveAllDrafts(a.id, emailA1.id);
    expect(scoped).toEqual({ approved: 2 });

    // Foreign email id: matches none of A's drafts.
    const foreign = await approveAllDrafts(a.id, emailB.id);
    expect(foreign).toEqual({ approved: 0 });

    // Bulk: everything A has left (other email + email-less draft), never B's.
    const bulk = await approveAllDrafts(a.id, null);
    expect(bulk).toEqual({ approved: 2 });

    const bTask = await prisma.task.findFirst({ where: { userId: b.id } });
    expect(bTask?.status).toBe("DRAFT");
    expect(await countDrafts(b.id)).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Review bypass protection
// ---------------------------------------------------------------------------

describe("review bypass protection", () => {
  it("manual task PATCH cannot modify a draft (409 at the API level)", async () => {
    const email = `bypass-${Date.now()}@example.com`;
    const cookie = await registerAndSignIn(email);
    const user = (await prisma.user.findUnique({ where: { email } }))!;
    const draft = await createDraft(user.id);

    const response = await patchTaskRoute(
      jsonRequest(
        `/api/tasks/${draft.id}`,
        "PATCH",
        { status: "TODO" },
        cookie,
      ),
      idContext(draft.id),
    );

    expect(response.status).toBe(409);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe("INVALID_STATE");
    const stored = await prisma.task.findUnique({ where: { id: draft.id } });
    expect(stored?.status).toBe("DRAFT"); // still a draft — review not bypassed
  });

  it("manual updateTask service refuses drafts and rejected tasks", async () => {
    const user = await createUser(`bypass-svc-${Date.now()}@example.com`);
    const draft = await createDraft(user.id);
    const rejected = await createDraft(user.id, { title: "Rejected one" });
    await rejectDraft(user.id, rejected.id);

    const draftResult = await capture(
      updateTask(user.id, draft.id, { status: "TODO" }),
    );
    const rejectedResult = await capture(
      updateTask(user.id, rejected.id, { title: "edit rejected" }),
    );

    expect(draftResult.error?.code).toBe("INVALID_STATE");
    expect(rejectedResult.error?.code).toBe("INVALID_STATE");
  });

  it("normal listings exclude REJECTED alongside DRAFT", async () => {
    const user = await createUser(`list-ex-${Date.now()}@example.com`);
    await createDraft(user.id);
    const rejected = await createDraft(user.id, { title: "to reject" });
    await rejectDraft(user.id, rejected.id);
    await prisma.task.create({
      data: { userId: user.id, title: "Visible", status: "TODO" },
    });

    const listing = await listTasks(user.id, {
      page: 1,
      pageSize: 50,
      status: undefined,
    });

    expect(listing.pagination.total).toBe(1);
    expect(listing.tasks[0]?.title).toBe("Visible");
  });
});

// ---------------------------------------------------------------------------
// Draft listing
// ---------------------------------------------------------------------------

describe("listDrafts", () => {
  it("returns only the caller's drafts with source email info, newest first", async () => {
    const user = await createUser(`list-${Date.now()}@example.com`);
    const other = await createUser(`list-o-${Date.now()}@example.com`);
    const email = await createEmailFor(user.id, "Quarterly planning");

    const older = await createDraft(user.id, {
      emailId: email.id,
      title: "Older draft",
    });
    // Ensure deterministic ordering.
    await prisma.task.update({
      where: { id: older.id },
      data: { createdAt: new Date(Date.now() - 60_000) },
    });
    await createDraft(user.id, {
      emailId: email.id,
      title: "Newer draft",
    });
    await createDraft(other.id, { title: "Someone else's draft" });

    const drafts = await listDrafts(user.id);

    expect(drafts.map((d) => d.title)).toEqual(["Newer draft", "Older draft"]);
    expect(drafts[0]?.email?.subject).toBe("Quarterly planning");
    expect(drafts[0]?.email?.fromAddress).toBe("sender@example.com");
    expect(drafts[0]?.confidence).toBe(80);
    expect(await countDrafts(user.id)).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// API routes
// ---------------------------------------------------------------------------

describe("review API", () => {
  it("requires authentication on every review endpoint", async () => {
    const list = await listDraftsRoute(jsonRequest("/api/tasks/drafts", "GET"));
    expect(list.status).toBe(401);

    const approve = await approveDraftRoute(
      jsonRequest("/api/tasks/drafts/x/approve", "POST"),
      idContext("x"),
    );
    expect(approve.status).toBe(401);

    const reject = await rejectDraftRoute(
      jsonRequest("/api/tasks/drafts/x/reject", "POST"),
      idContext("x"),
    );
    expect(reject.status).toBe(401);

    const edit = await editDraftRoute(
      jsonRequest("/api/tasks/drafts/x", "PATCH", { title: "y" }),
      idContext("x"),
    );
    expect(edit.status).toBe(401);

    const approveAll = await approveAllRoute(
      jsonRequest("/api/tasks/drafts/approve-all", "POST", {}),
    );
    expect(approveAll.status).toBe(401);
  });

  it("full flow via API: list → edit → approve (idempotent) → reject another → approve-all", async () => {
    const email = `api-review-${Date.now()}@example.com`;
    const cookie = await registerAndSignIn(email);
    const user = (await prisma.user.findUnique({ where: { email } }))!;

    const emailRow = await createEmailFor(user.id, "API source");
    const draft1 = await createDraft(user.id, {
      emailId: emailRow.id,
      title: "API draft 1",
    });
    const draft2 = await createDraft(user.id, {
      emailId: emailRow.id,
      title: "API draft 2",
    });

    // List shows both drafts with email info.
    const listResponse = await listDraftsRoute(
      jsonRequest("/api/tasks/drafts", "GET", undefined, cookie),
    );
    expect(listResponse.status).toBe(200);
    const listBody = (await listResponse.json()) as {
      drafts: { id: string; email: { subject: string } | null }[];
    };
    expect(listBody.drafts.map((d) => d.id).sort()).toEqual(
      [draft1.id, draft2.id].sort(),
    );
    expect(listBody.drafts[0]?.email?.subject).toBe("API source");

    // Edit before approval.
    const editResponse = await editDraftRoute(
      jsonRequest(
        `/api/tasks/drafts/${draft1.id}`,
        "PATCH",
        { title: "API draft 1 (edited)", priority: "HIGH" },
        cookie,
      ),
      idContext(draft1.id),
    );
    expect(editResponse.status).toBe(200);
    expect(((await editResponse.json()) as { title: string }).title).toBe(
      "API draft 1 (edited)",
    );

    // Empty edit body → 400.
    const badEdit = await editDraftRoute(
      jsonRequest(`/api/tasks/drafts/${draft1.id}`, "PATCH", {}, cookie),
      idContext(draft1.id),
    );
    expect(badEdit.status).toBe(400);

    // Approve, then approve again (idempotent via API).
    const approve1 = await approveDraftRoute(
      jsonRequest(
        `/api/tasks/drafts/${draft1.id}/approve`,
        "POST",
        undefined,
        cookie,
      ),
      idContext(draft1.id),
    );
    expect(approve1.status).toBe(200);
    expect(((await approve1.json()) as { result: string }).result).toBe(
      "approved",
    );

    const approve2 = await approveDraftRoute(
      jsonRequest(
        `/api/tasks/drafts/${draft1.id}/approve`,
        "POST",
        undefined,
        cookie,
      ),
      idContext(draft1.id),
    );
    expect(approve2.status).toBe(200);
    expect(((await approve2.json()) as { result: string }).result).toBe(
      "already_approved",
    );

    // Approving the approved draft again via reject → 409.
    const rejectApproved = await rejectDraftRoute(
      jsonRequest(
        `/api/tasks/drafts/${draft1.id}/reject`,
        "POST",
        undefined,
        cookie,
      ),
      idContext(draft1.id),
    );
    expect(rejectApproved.status).toBe(409);

    // Approve-all for the source email picks up the remaining draft.
    const approveAll = await approveAllRoute(
      jsonRequest(
        "/api/tasks/drafts/approve-all",
        "POST",
        { emailId: emailRow.id },
        cookie,
      ),
    );
    expect(approveAll.status).toBe(200);
    expect(((await approveAll.json()) as { approved: number }).approved).toBe(
      1,
    );

    // Drafts are gone from the queue and appear as TODO tasks.
    const afterList = await listDraftsRoute(
      jsonRequest("/api/tasks/drafts", "GET", undefined, cookie),
    );
    expect(((await afterList.json()) as { drafts: unknown[] }).drafts).toEqual(
      [],
    );
    const tasks = await listTasks(user.id, {
      page: 1,
      pageSize: 50,
      status: undefined,
    });
    expect(tasks.pagination.total).toBe(2);
    expect(tasks.tasks.every((t) => t.status === "TODO")).toBe(true);

    // Reject flow on a fresh draft.
    const draft3 = await createDraft(user.id, { title: "API draft 3" });
    const reject1 = await rejectDraftRoute(
      jsonRequest(
        `/api/tasks/drafts/${draft3.id}/reject`,
        "POST",
        undefined,
        cookie,
      ),
      idContext(draft3.id),
    );
    const reject2 = await rejectDraftRoute(
      jsonRequest(
        `/api/tasks/drafts/${draft3.id}/reject`,
        "POST",
        undefined,
        cookie,
      ),
      idContext(draft3.id),
    );
    expect(((await reject1.json()) as { result: string }).result).toBe(
      "rejected",
    );
    expect(((await reject2.json()) as { result: string }).result).toBe(
      "already_rejected",
    );
    // Rejected tasks stay out of normal listings.
    const finalTasks = await listTasks(user.id, {
      page: 1,
      pageSize: 50,
      status: undefined,
    });
    expect(finalTasks.pagination.total).toBe(2);
  });

  it("cross-user review actions via API return 404 and leave the victim intact", async () => {
    const emailA = `api-idor-a-${Date.now()}@example.com`;
    const cookieA = await registerAndSignIn(emailA);
    const cookieB = await registerAndSignIn(
      `api-idor-b-${Date.now()}@example.com`,
    );
    const userA = (await prisma.user.findUnique({ where: { email: emailA } }))!;
    const draft = await createDraft(userA.id, { title: "A's private draft" });

    const approve = await approveDraftRoute(
      jsonRequest(
        `/api/tasks/drafts/${draft.id}/approve`,
        "POST",
        undefined,
        cookieB,
      ),
      idContext(draft.id),
    );
    const reject = await rejectDraftRoute(
      jsonRequest(
        `/api/tasks/drafts/${draft.id}/reject`,
        "POST",
        undefined,
        cookieB,
      ),
      idContext(draft.id),
    );
    const edit = await editDraftRoute(
      jsonRequest(
        `/api/tasks/drafts/${draft.id}`,
        "PATCH",
        { title: "hijack" },
        cookieB,
      ),
      idContext(draft.id),
    );
    const approveAll = await approveAllRoute(
      jsonRequest("/api/tasks/drafts/approve-all", "POST", {}, cookieB),
    );

    expect(approve.status).toBe(404);
    expect(reject.status).toBe(404);
    expect(edit.status).toBe(404);
    expect(((await approveAll.json()) as { approved: number }).approved).toBe(
      0,
    );

    const stored = await prisma.task.findUnique({ where: { id: draft.id } });
    expect(stored?.status).toBe("DRAFT");
    expect(stored?.title).toBe("A's private draft");
    void cookieA;
  });
});
