import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/webhooks/inbound-email/route";
import { prisma } from "@/lib/db";
import { CLEAN_BODY_MAX_CHARS } from "@/lib/email/parse";
import {
  EXCERPT_MAX_CHARS,
  RAW_BODY_MAX_CHARS,
  receiveInboundEmail,
} from "@/lib/email/service";

// This file tests intake + parsing; AI extraction is mocked out so emails
// remain in the PARSED state (extraction behavior is covered by
// tests/ai-extraction.test.ts and tests/webhook-ai.test.ts).
vi.mock("@/lib/tasks/draft", () => ({
  generateDraftsForEmail: vi.fn(async () => ({ status: "skipped" as const })),
}));
import {
  buildWebhookSignature,
  verifyWebhookSignature,
} from "@/lib/email/verify";
import { ensureInboxAddress } from "@/lib/inbox-address";

/** Must match vitest.config.ts test.env INBOUND_EMAIL_WEBHOOK_SECRET. */
const SECRET = "test-inbound-webhook-secret-32-chars!!";
const BASE = "http://localhost:3000";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

type SignedOptions = {
  secret?: string;
  timestamp?: number;
  signature?: string;
  omitTimestamp?: boolean;
  omitSignature?: boolean;
  raw?: string;
};

function signedRequest(payload: unknown, options: SignedOptions = {}): Request {
  const rawBody = options.raw ?? JSON.stringify(payload);
  const timestamp = options.timestamp ?? Math.floor(Date.now() / 1000);
  const signature =
    options.signature ??
    buildWebhookSignature(options.secret ?? SECRET, timestamp, rawBody);

  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (!options.omitTimestamp)
    headers["x-webhook-timestamp"] = String(timestamp);
  if (!options.omitSignature) headers["x-webhook-signature"] = signature;

  return new Request(`${BASE}/api/webhooks/inbound-email`, {
    method: "POST",
    headers,
    body: rawBody,
  });
}

let recipientCounter = 0;

async function createRecipient() {
  recipientCounter += 1;
  const user = await prisma.user.create({
    data: {
      id: randomUUID(),
      name: "Inbound Recipient",
      email: `inbound-${Date.now()}-${recipientCounter}@example.com`,
    },
  });
  const inbox = await ensureInboxAddress(user.id);
  return {
    user,
    inbox,
    address: `${inbox.localPart}@${inbox.domain}`,
  };
}

function validPayload(address: string, messageId: string) {
  return {
    messageId,
    from: "Sender@Example.com",
    to: address,
    subject: "Quarterly report",
    text: "Please review the quarterly report by Friday.",
    html: "<p>Please review the quarterly report by Friday.</p>",
    receivedAt: "2026-08-22T10:00:00.000Z",
  };
}

// ---------------------------------------------------------------------------
// Signature verification (unit)
// ---------------------------------------------------------------------------

describe("verifyWebhookSignature", () => {
  const rawBody = JSON.stringify({ hello: "world" });
  const now = 1_800_000_000;

  it("accepts a correctly signed request", () => {
    const timestamp = now - 10;
    const signature = buildWebhookSignature(SECRET, timestamp, rawBody);

    expect(
      verifyWebhookSignature({
        rawBody,
        timestampHeader: String(timestamp),
        signatureHeader: signature,
        secret: SECRET,
        now,
      }),
    ).toBe(true);
  });

  it("accepts an uppercase-hex signature", () => {
    const timestamp = now;
    const signature = buildWebhookSignature(SECRET, timestamp, rawBody);

    expect(
      verifyWebhookSignature({
        rawBody,
        timestampHeader: String(timestamp),
        signatureHeader: signature.toUpperCase(),
        secret: SECRET,
        now,
      }),
    ).toBe(true);
  });

  it("rejects a signature made with the wrong secret", () => {
    const timestamp = now;
    const signature = buildWebhookSignature("other-secret", timestamp, rawBody);

    expect(
      verifyWebhookSignature({
        rawBody,
        timestampHeader: String(timestamp),
        signatureHeader: signature,
        secret: SECRET,
        now,
      }),
    ).toBe(false);
  });

  it("rejects a tampered body", () => {
    const timestamp = now;
    const signature = buildWebhookSignature(SECRET, timestamp, rawBody);

    expect(
      verifyWebhookSignature({
        rawBody: rawBody.replace("world", "attacker"),
        timestampHeader: String(timestamp),
        signatureHeader: signature,
        secret: SECRET,
        now,
      }),
    ).toBe(false);
  });

  it("rejects missing headers", () => {
    const timestamp = now;
    const signature = buildWebhookSignature(SECRET, timestamp, rawBody);

    expect(
      verifyWebhookSignature({
        rawBody,
        timestampHeader: null,
        signatureHeader: signature,
        secret: SECRET,
        now,
      }),
    ).toBe(false);
    expect(
      verifyWebhookSignature({
        rawBody,
        timestampHeader: String(timestamp),
        signatureHeader: null,
        secret: SECRET,
        now,
      }),
    ).toBe(false);
  });

  it("rejects stale timestamps outside the replay window", () => {
    const timestamp = now - 301;
    const signature = buildWebhookSignature(SECRET, timestamp, rawBody);

    expect(
      verifyWebhookSignature({
        rawBody,
        timestampHeader: String(timestamp),
        signatureHeader: signature,
        secret: SECRET,
        now,
      }),
    ).toBe(false);
  });

  it("rejects future timestamps outside the replay window", () => {
    const timestamp = now + 301;
    const signature = buildWebhookSignature(SECRET, timestamp, rawBody);

    expect(
      verifyWebhookSignature({
        rawBody,
        timestampHeader: String(timestamp),
        signatureHeader: signature,
        secret: SECRET,
        now,
      }),
    ).toBe(false);
  });

  it("accepts the exact window boundary", () => {
    const timestamp = now - 300;
    const signature = buildWebhookSignature(SECRET, timestamp, rawBody);

    expect(
      verifyWebhookSignature({
        rawBody,
        timestampHeader: String(timestamp),
        signatureHeader: signature,
        secret: SECRET,
        now,
      }),
    ).toBe(true);
  });

  it("rejects malformed signatures and non-integer timestamps", () => {
    const timestamp = now;

    expect(
      verifyWebhookSignature({
        rawBody,
        timestampHeader: String(timestamp),
        signatureHeader: "not-hex-at-all",
        secret: SECRET,
        now,
      }),
    ).toBe(false);
    expect(
      verifyWebhookSignature({
        rawBody,
        timestampHeader: "yesterday",
        signatureHeader: buildWebhookSignature(SECRET, timestamp, rawBody),
        secret: SECRET,
        now,
      }),
    ).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Webhook endpoint (integration through the route handler)
// ---------------------------------------------------------------------------

describe("POST /api/webhooks/inbound-email", () => {
  it("accepts a signed valid email, parses it inline, and clears the raw body", async () => {
    const { user, inbox, address } = await createRecipient();
    const messageId = `<happy-${randomUUID()}@provider.example>`;

    const response = await POST(
      signedRequest(validPayload(address, messageId)),
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as { status: string; emailId: string };
    expect(body.status).toBe("received");
    expect(body.emailId).toBeTruthy();

    const stored = await prisma.email.findUnique({
      where: { id: body.emailId },
    });
    expect(stored).not.toBeNull();
    // Phase 5: the webhook parses in the same request.
    expect(stored?.status).toBe("PARSED");
    expect(stored?.userId).toBe(user.id);
    expect(stored?.inboxAddressId).toBe(inbox.id);
    expect(stored?.messageId).toBe(messageId);
    expect(stored?.fromAddress).toBe("sender@example.com"); // normalized
    expect(stored?.toAddress).toBe(address);
    expect(stored?.cleanBody).toBe(
      "Please review the quarterly report by Friday.",
    );
    expect(stored?.rawTextBody).toBeNull(); // privacy: raw cleared after parsing
    expect(stored?.receivedAt.toISOString()).toBe("2026-08-22T10:00:00.000Z");
  });

  it("normalizes mixed-case recipients", async () => {
    const { inbox } = await createRecipient();
    const to = `${inbox.localPart.toUpperCase()}@${inbox.domain.toUpperCase()}`;

    const response = await POST(
      signedRequest({
        ...validPayload(to, `<case-${randomUUID()}@provider.example>`),
        to,
      }),
    );

    expect(response.status).toBe(200);
    expect(((await response.json()) as { status: string }).status).toBe(
      "received",
    );
  });

  it("is idempotent for duplicate deliveries", async () => {
    const { address } = await createRecipient();
    const messageId = `<dup-${randomUUID()}@provider.example>`;

    const first = await POST(signedRequest(validPayload(address, messageId)));
    const second = await POST(signedRequest(validPayload(address, messageId)));
    const third = await POST(
      signedRequest({ ...validPayload(address, messageId), text: "changed" }),
    );

    expect(((await first.json()) as { status: string }).status).toBe(
      "received",
    );
    expect(((await second.json()) as { status: string }).status).toBe(
      "duplicate",
    );
    expect(((await third.json()) as { status: string }).status).toBe(
      "duplicate",
    );
    expect(second.status).toBe(200);
    expect(third.status).toBe(200);

    // Exactly one row exists; the original content was not overwritten.
    const rows = await prisma.email.findMany({
      where: { messageId, inboxAddress: { localPart: address.split("@")[0] } },
    });
    expect(rows.length).toBe(1);
    expect(rows[0]?.cleanBody).toBe(
      "Please review the quarterly report by Friday.",
    );
    expect(rows[0]?.status).toBe("PARSED");
  });

  it("deduplicates per inbox: same messageId to another inbox is received", async () => {
    const a = await createRecipient();
    const b = await createRecipient();
    const messageId = `<shared-${randomUUID()}@provider.example>`;

    const first = await POST(signedRequest(validPayload(a.address, messageId)));
    const second = await POST(
      signedRequest(validPayload(b.address, messageId)),
    );

    expect(((await first.json()) as { status: string }).status).toBe(
      "received",
    );
    expect(((await second.json()) as { status: string }).status).toBe(
      "received",
    );
  });

  it("rejects unknown recipients with 404 and stores nothing", async () => {
    const response = await POST(
      signedRequest(
        validPayload(
          "nosuchuser@in.localhost",
          `<unknown-${randomUUID()}@provider.example>`,
        ),
      ),
    );

    expect(response.status).toBe(404);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe("UNKNOWN_RECIPIENT");

    const count = await prisma.email.count({
      where: { toAddress: "nosuchuser@in.localhost" },
    });
    expect(count).toBe(0);
  });

  it("rejects inactive inbox addresses with 404", async () => {
    const { address } = await createRecipient();
    await prisma.inboxAddress.updateMany({
      where: { localPart: address.split("@")[0] },
      data: { isActive: false },
    });

    const response = await POST(
      signedRequest(
        validPayload(address, `<inactive-${randomUUID()}@provider.example>`),
      ),
    );

    expect(response.status).toBe(404);
  });

  it("rejects invalid signatures before any recipient information", async () => {
    const recipient = await createRecipient();
    const payload = validPayload(
      recipient.address,
      `<sig-${randomUUID()}@provider.example>`,
    );
    const signed = JSON.stringify(payload);

    // Tampered body: signature computed over different content.
    const tampered = await POST(
      signedRequest(null, {
        raw: JSON.stringify({ ...payload, text: "tampered" }),
        signature: buildWebhookSignature(
          SECRET,
          Math.floor(Date.now() / 1000),
          signed,
        ),
      }),
    );
    expect(tampered.status).toBe(401);

    // Wrong secret — even for an unknown recipient, signature is checked first.
    const wrongSecret = await POST(
      signedRequest(
        validPayload("unknown@in.localhost", `<x-${randomUUID()}@p.example>`),
        { secret: "wrong-secret-altogether-32-characters!!" },
      ),
    );
    expect(wrongSecret.status).toBe(401);

    // Missing headers.
    const unsigned = await POST(
      signedRequest(payload, { omitSignature: true, omitTimestamp: true }),
    );
    expect(unsigned.status).toBe(401);

    // Stale timestamp with an otherwise valid signature.
    const stale = Math.floor(Date.now() / 1000) - 3600;
    const staleResponse = await POST(
      signedRequest(payload, {
        timestamp: stale,
        signature: buildWebhookSignature(SECRET, stale, signed),
      }),
    );
    expect(staleResponse.status).toBe(401);

    const created = await prisma.email.count({
      where: { inboxAddressId: recipient.inbox.id },
    });
    expect(created).toBe(0);
  });

  it("rejects invalid JSON and invalid payloads with 400", async () => {
    const invalidJson = await POST(
      signedRequest(null, { raw: "{not-valid-json" }),
    );
    expect(invalidJson.status).toBe(400);
    expect(
      ((await invalidJson.json()) as { error: { code: string } }).error.code,
    ).toBe("INVALID_JSON");

    const { address } = await createRecipient();
    const invalidPayloads: unknown[] = [
      { from: "s@example.com", to: address }, // missing messageId
      { messageId: "<m@p>", to: address }, // missing from
      { messageId: "<m@p>", from: "s@example.com" }, // missing to
      {
        messageId: "<m@p>",
        from: "s@example.com",
        to: "not-an-email",
      },
      {
        messageId: "<m@p>",
        from: "s@example.com",
        to: address,
        subject: "s".repeat(999), // subject over 998 chars
      },
      {
        messageId: "<m@p>",
        from: "s@example.com",
        to: address,
        receivedAt: "not-a-date",
      },
    ];

    for (const payload of invalidPayloads) {
      const response = await POST(signedRequest(payload));
      expect(response.status).toBe(400);
      expect(
        ((await response.json()) as { error: { code: string } }).error.code,
      ).toBe("VALIDATION_ERROR");
    }
  });

  it("rejects oversized bodies with 413", async () => {
    const { address } = await createRecipient();

    const response = await POST(
      signedRequest({
        messageId: `<big-${randomUUID()}@provider.example>`,
        from: "s@example.com",
        to: address,
        text: "x".repeat(1_100_000),
      }),
    );

    expect(response.status).toBe(413);
  });

  it("bounds the stored clean body when the raw is oversized", async () => {
    const { address } = await createRecipient();

    const response = await POST(
      signedRequest({
        messageId: `<trunc-${randomUUID()}@provider.example>`,
        from: "s@example.com",
        to: address,
        text: "y".repeat(RAW_BODY_MAX_CHARS + 50_000),
      }),
    );

    expect(response.status).toBe(200);
    const { emailId } = (await response.json()) as { emailId: string };
    const stored = await prisma.email.findUnique({ where: { id: emailId } });
    // Intake truncates the raw to RAW_BODY_MAX_CHARS (service-level test);
    // parsing then bounds the clean body to its own cap and clears the raw.
    expect(stored?.status).toBe("PARSED");
    expect(stored?.cleanBody?.length).toBe(CLEAN_BODY_MAX_CHARS);
    expect(stored?.excerpt?.length).toBe(EXCERPT_MAX_CHARS);
    expect(stored?.rawTextBody).toBeNull();
  });

  it("falls back to the html body when no text body is provided", async () => {
    const { address } = await createRecipient();
    const payload = {
      messageId: `<html-${randomUUID()}@provider.example>`,
      from: "s@example.com",
      to: address,
      html: "<p>html only</p>",
    };

    const response = await POST(signedRequest(payload));

    expect(response.status).toBe(200);
    const { emailId } = (await response.json()) as { emailId: string };
    const stored = await prisma.email.findUnique({ where: { id: emailId } });
    // The html fallback was used as raw input and parsed to plain text.
    expect(stored?.cleanBody).toBe("html only");
    expect(stored?.excerpt).toBe("html only");
    expect(stored?.rawTextBody).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Service-level check (outside HTTP)
// ---------------------------------------------------------------------------

describe("receiveInboundEmail service", () => {
  it("stores the provisional excerpt capped at the limit", async () => {
    const { address } = await createRecipient();

    const result = await receiveInboundEmail({
      messageId: `<exc-${randomUUID()}@provider.example>`,
      from: "S@Example.com",
      to: address,
      subject: null,
      text: "z".repeat(EXCERPT_MAX_CHARS + 500),
      html: null,
      receivedAt: null,
    });

    expect(result.status).toBe("received");
    const stored = await prisma.email.findUnique({
      where: { id: result.status === "received" ? result.emailId : "" },
    });
    expect(stored?.excerpt?.length).toBe(EXCERPT_MAX_CHARS);
  });
});
