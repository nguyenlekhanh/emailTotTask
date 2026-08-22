import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/webhooks/inbound-email/route";
import { buildWebhookSignature } from "@/lib/email/verify";
import { prisma } from "@/lib/db";
import { ensureInboxAddress } from "@/lib/inbox-address";

/**
 * End-to-end webhook tests with the AI extraction module mocked: intake →
 * parse → extract → draft tasks, all within one webhook request.
 */

const SECRET = "test-inbound-webhook-secret-32-chars!!";
const BASE = "http://localhost:3000";

vi.mock("@/lib/ai/extract", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/extract")>();
  return { ...actual, extractTasks: vi.fn() };
});

import { extractTasks } from "@/lib/ai/extract";

const mockExtract = vi.mocked(extractTasks);

function signedRequest(payload: unknown): Request {
  const rawBody = JSON.stringify(payload);
  const timestamp = Math.floor(Date.now() / 1000);
  return new Request(`${BASE}/api/webhooks/inbound-email`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-webhook-timestamp": String(timestamp),
      "x-webhook-signature": buildWebhookSignature(SECRET, timestamp, rawBody),
    },
    body: rawBody,
  });
}

async function createRecipient() {
  const user = await prisma.user.create({
    data: {
      id: randomUUID(),
      name: "AI E2E",
      email: `ai-e2e-${Date.now()}-${randomUUID().slice(0, 8)}@example.com`,
    },
  });
  const inbox = await ensureInboxAddress(user.id);
  return { user, inbox, address: `${inbox.localPart}@${inbox.domain}` };
}

const okResult = (tasks: unknown[]) => ({
  kind: "ok" as const,
  tasks: tasks as never,
  model: "test-model",
  attempts: 1,
  rawOutput: JSON.stringify({ tasks }),
});

beforeEach(() => {
  mockExtract.mockReset();
});

describe("webhook → parse → AI extraction pipeline", () => {
  it("creates DRAFT tasks inline for an actionable email", async () => {
    const { user, address } = await createRecipient();
    mockExtract.mockResolvedValue(
      okResult([
        {
          title: "Review contract #C-9",
          description: "Check clause 3.",
          dueDate: "2026-09-02T09:00:00.000Z",
          priority: "HIGH",
          confidence: 88,
          references: ["Contract #C-9"],
        },
      ]),
    );

    const response = await POST(
      signedRequest({
        messageId: `<ai-e2e-${randomUUID()}@provider.example>`,
        from: "partner@example.com",
        to: address,
        subject: "Contract",
        text: "Please review contract #C-9 and check clause 3 by Wednesday.",
      }),
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as { status: string; emailId: string };
    expect(body.status).toBe("received");

    const email = await prisma.email.findUnique({
      where: { id: body.emailId },
    });
    expect(email?.status).toBe("PROCESSED");
    expect(email?.rawTextBody).toBeNull();

    const tasks = await prisma.task.findMany({ where: { emailId: email?.id } });
    expect(tasks.length).toBe(1);
    expect(tasks[0]?.status).toBe("DRAFT");
    expect(tasks[0]?.userId).toBe(user.id);
    expect(tasks[0]?.confidence).toBe(88);
    expect(tasks[0]?.description).toContain("Contract #C-9");

    // The mocked extractor received the PARSED clean body, not raw HTML.
    expect(mockExtract).toHaveBeenCalledTimes(1);
    const input = mockExtract.mock.calls[0]?.[0];
    expect(input?.body).toContain("review contract #C-9");

    const generation = await prisma.aIGeneration.findFirst({
      where: { emailId: email?.id },
    });
    expect(generation?.status).toBe("SUCCEEDED");
    expect(generation?.tasksFound).toBe(1);
  });

  it("marks the email NO_TASKS when the model finds nothing actionable", async () => {
    const { address } = await createRecipient();
    mockExtract.mockResolvedValue(okResult([]));

    const response = await POST(
      signedRequest({
        messageId: `<ai-none-${randomUUID()}@provider.example>`,
        from: "friend@example.com",
        to: address,
        text: "Happy birthday!",
      }),
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as { emailId: string };
    const email = await prisma.email.findUnique({
      where: { id: body.emailId },
    });
    expect(email?.status).toBe("NO_TASKS");
    expect(await prisma.task.count({ where: { emailId: email?.id } })).toBe(0);
  });

  it("still acknowledges delivery when extraction fails (AI_FAILED)", async () => {
    const { address } = await createRecipient();
    mockExtract.mockResolvedValue({
      kind: "error",
      reason: "provider_error",
      message: "provider returned HTTP 503",
      model: "test-model",
      attempts: 2,
      rawOutput: null,
    });

    const response = await POST(
      signedRequest({
        messageId: `<ai-fail-${randomUUID()}@provider.example>`,
        from: "boss@example.com",
        to: address,
        text: "Please do the thing.",
      }),
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as { emailId: string };
    const email = await prisma.email.findUnique({
      where: { id: body.emailId },
    });
    expect(email?.status).toBe("AI_FAILED");
    expect(await prisma.task.count({ where: { emailId: email?.id } })).toBe(0);

    const generation = await prisma.aIGeneration.findFirst({
      where: { emailId: email?.id },
    });
    expect(generation?.status).toBe("FAILED");
    expect(generation?.reason).toBe("provider_error");
  });
});
