import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/webhooks/inbound-email/route";
import { prisma } from "@/lib/db";
import { CLEAN_BODY_MAX_CHARS, normalizeEmailBody } from "@/lib/email/parse";
import {
  EXCERPT_MAX_CHARS,
  RAW_BODY_MAX_CHARS,
  processEmail,
  processPendingEmails,
  receiveInboundEmail,
} from "@/lib/email/service";
import { htmlToText, looksLikeHtml } from "@/lib/email/sanitize";
import { stripQuotedText } from "@/lib/email/quotes";
import { buildWebhookSignature } from "@/lib/email/verify";
import { ensureInboxAddress } from "@/lib/inbox-address";

// This file tests parsing only; AI extraction is mocked out so the e2e
// webhook test keeps its PARSED-state assertions.
vi.mock("@/lib/tasks/draft", () => ({
  generateDraftsForEmail: vi.fn(async () => ({ status: "skipped" as const })),
}));

const SECRET = "test-inbound-webhook-secret-32-chars!!";
const BASE = "http://localhost:3000";

// ---------------------------------------------------------------------------
// HTML → text sanitization
// ---------------------------------------------------------------------------

describe("htmlToText", () => {
  it("converts basic markup to readable text", () => {
    expect(htmlToText("<p>Hello <b>world</b></p>")).toBe("Hello world");
    expect(htmlToText("Line one<br>Line two")).toBe("Line one\nLine two");
    expect(htmlToText("<div>A</div><div>B</div>")).toBe("A\nB");
  });

  it("renders list items as bullets and keeps table rows apart", () => {
    expect(htmlToText("<ul><li>One</li><li>Two</li></ul>")).toContain("- One");
    expect(htmlToText("<ul><li>One</li><li>Two</li></ul>")).toContain("- Two");
    expect(htmlToText("<tr><td>A</td></tr><tr><td>B</td></tr>")).toBe("A\nB");
  });

  it("removes scripts, styles, comments, and head content entirely", () => {
    const html = [
      "<html><head><title>Ignore</title><style>body{color:red}</style></head>",
      "<body><!-- secret comment -->",
      "<script type=\"text/javascript\">alert('xss')</script>",
      "<p>Keep me</p>",
      "<style>.a{}</style>",
      "<script>steal()</script>",
      "</body></html>",
    ].join("");

    const text = htmlToText(html);

    expect(text).toContain("Keep me");
    expect(text).not.toContain("alert");
    expect(text).not.toContain("steal");
    expect(text).not.toContain("color:red");
    expect(text).not.toContain("secret comment");
    expect(text).not.toContain("Ignore");
    expect(text).not.toMatch(/<[^>]+>/);
  });

  it("strips tags with dangerous attributes (event handlers, images)", () => {
    expect(htmlToText('<a href="x" onclick="evil()">Link</a>')).toBe("Link");
    expect(htmlToText('<img src="x" onerror="alert(1)"><p>After</p>')).toBe(
      "After",
    );
    expect(htmlToText('<iframe src="https://evil.example"></iframe>ok')).toBe(
      "ok",
    );
  });

  it("decodes entities into inert literal text", () => {
    expect(htmlToText("Tom &amp; Jerry &lt;3&quot;s")).toBe('Tom & Jerry <3"s');
    expect(htmlToText("caf&eacute;&#65;&#x1F600;")).toBe("caféA😀");

    // Entity-encoded script becomes literal TEXT — the exact characters are
    // preserved, but they are inert: the value is only ever stored as plain
    // text and rendered through React text nodes, which escape it.
    const decoded = htmlToText("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(decoded).toBe("<script>alert(1)</script>");
  });

  it("leaves unknown entities untouched and ignores invalid code points", () => {
    expect(htmlToText("a &unknownentity; b")).toBe("a &unknownentity; b");
    expect(htmlToText("&#0;&#x110000;ok")).toBe("ok");
  });
});

describe("looksLikeHtml", () => {
  it("detects html documents and fragments, rejects plain text", () => {
    expect(looksLikeHtml("<html><body>hi</body></html>")).toBe(true);
    expect(looksLikeHtml("<p>hi</p>")).toBe(true);
    expect(looksLikeHtml("2 < 3 and 5 > 4")).toBe(false);
    expect(looksLikeHtml("Just a plain sentence.")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Quote / signature removal
// ---------------------------------------------------------------------------

describe("stripQuotedText", () => {
  it("removes quoted reply blocks with an 'On … wrote:' marker", () => {
    const text = [
      "Please finish the report.",
      "",
      "On Tue, Aug 22, 2026 at 9:41 AM Jane <jane@example.com> wrote:",
      "> What is the status?",
      "> Thanks",
    ].join("\n");

    expect(stripQuotedText(text)).toBe("Please finish the report.");
  });

  it("removes '-----Original Message-----' blocks", () => {
    const text = [
      "Approved.",
      "-----Original Message-----",
      "From: Bob <bob@example.com>",
      "To: me@example.com",
      "Subject: Budget",
      "",
      "Can you approve the budget?",
    ].join("\n");

    expect(stripQuotedText(text)).toBe("Approved.");
  });

  it("removes forwarded header blocks without a separator line", () => {
    const text = [
      "See below.",
      "",
      "From: alice@example.com",
      "Sent: Monday, August 21, 2026 10:00 AM",
      "To: bob@example.com",
      "Subject: Earlier thread",
      "",
      "Earlier content",
    ].join("\n");

    expect(stripQuotedText(text)).toBe("See below.");
  });

  it("removes everything after the standard signature delimiter", () => {
    const text = ["Send it today.", "--", "John Doe", "Acme Corp"].join("\n");

    expect(stripQuotedText(text)).toBe("Send it today.");
  });

  it("removes device signatures", () => {
    expect(stripQuotedText("Done.\nSent from my iPhone")).toBe("Done.");
    expect(
      stripQuotedText("Done.\nGet Outlook for iOS<https://aka.ms>\nmore"),
    ).toBe("Done.");
  });

  it("drops '>'-quoted lines even without a marker", () => {
    const text = ["New input:", "> old line", "> another old line"].join("\n");

    expect(stripQuotedText(text)).toBe("New input:");
  });

  it("keeps plain multi-line content untouched (no false positives)", () => {
    const text = [
      "Task one: review the contract.",
      "",
      "Task two: call the client.",
      "Deadline: Friday.",
    ].join("\n");

    expect(stripQuotedText(text)).toBe(text);
  });

  it("never returns empty — falls back to the original when everything looked quoted", () => {
    const allQuoted = "> line one\n> line two";

    expect(stripQuotedText(allQuoted)).toBe(allQuoted);
  });

  it("does not treat a lone header-like line as a quote block", () => {
    const text = ["Subject: not really a header block", "Body here"].join("\n");

    expect(stripQuotedText(text)).toContain("Body here");
  });
});

// ---------------------------------------------------------------------------
// Full normalization pipeline
// ---------------------------------------------------------------------------

describe("normalizeEmailBody", () => {
  it("converts a typical HTML email into clean text", () => {
    const html = [
      "<html><body>",
      "<div>Hi team,</div>",
      "<div><br></div>",
      "<div>Please <b>review the invoice</b> #A-1234 by Friday.</div>",
      '<div><a href="https://example.com/doc">Document</a></div>',
      "</body></html>",
    ].join("");

    const result = normalizeEmailBody(html);

    expect(result).toContain("Hi team,");
    expect(result).toContain("review the invoice #A-1234 by Friday.");
    expect(result).toContain("Document");
    expect(result).not.toMatch(/<[^>]+>/);
    expect(result).not.toContain("https://example.com"); // link text kept, href dropped
  });

  it("handles CRLF line endings and collapses whitespace", () => {
    const raw = "Line one.\r\n\r\n\r\nLine   two.\t\r\n";

    expect(normalizeEmailBody(raw)).toBe("Line one.\n\nLine two.");
  });

  it("strips quotes from plain-text emails", () => {
    const raw = [
      "Renew the license.",
      "On Mon, Aug 21, 2026 John wrote:",
      "> renewal please",
    ].join("\n");

    expect(normalizeEmailBody(raw)).toBe("Renew the license.");
  });

  it("applies quote stripping to entity-encoded quotes from HTML", () => {
    // "> quoted" arrives entity-encoded in HTML; decode happens before quote
    // stripping, so the quoted block is still recognized and removed.
    const html =
      "<p>Real content.</p><p>&gt; quoted reply<br>&gt; more quoted</p>";

    expect(normalizeEmailBody(html)).toBe("Real content.");
  });

  it("bounds the clean body length", () => {
    const result = normalizeEmailBody("x".repeat(CLEAN_BODY_MAX_CHARS + 5000));

    expect(result.length).toBe(CLEAN_BODY_MAX_CHARS);
  });

  it("returns empty text for a body that was only a signature", () => {
    expect(normalizeEmailBody("--\nJohn Doe\nAcme")).toBe("");
  });
});

// ---------------------------------------------------------------------------
// Processing pipeline (database)
// ---------------------------------------------------------------------------

async function createPendingEmail(raw: string) {
  const user = await prisma.user.create({
    data: {
      id: randomUUID(),
      name: "Parse Test",
      email: `parse-${Date.now()}-${randomUUID().slice(0, 8)}@example.com`,
    },
  });
  const inbox = await ensureInboxAddress(user.id);
  const email = await prisma.email.create({
    data: {
      userId: user.id,
      inboxAddressId: inbox.id,
      messageId: `<parse-${randomUUID()}@provider.example>`,
      fromAddress: "sender@example.com",
      toAddress: `${inbox.localPart}@${inbox.domain}`,
      subject: "Test subject",
      rawTextBody: raw,
      status: "RECEIVED",
    },
  });
  return email;
}

describe("processEmail", () => {
  it("parses the raw body, stores cleanBody/excerpt, and clears the raw", async () => {
    const email = await createPendingEmail(
      [
        "<p>Approve invoice #77 by Monday.</p>",
        "<p>On Fri, Aug 19, 2026 Boss wrote:</p>",
        "<p>&gt; please handle</p>",
      ].join(""),
    );

    const result = await processEmail(email.id);

    expect(result.status).toBe("PARSED");

    const stored = await prisma.email.findUnique({ where: { id: email.id } });
    expect(stored?.status).toBe("PARSED");
    expect(stored?.cleanBody).toBe("Approve invoice #77 by Monday.");
    expect(stored?.excerpt).toBe("Approve invoice #77 by Monday.");
    expect(stored?.rawTextBody).toBeNull(); // privacy: raw cleared
  });

  it("caps the excerpt independently of the clean body", async () => {
    const email = await createPendingEmail("y".repeat(CLEAN_BODY_MAX_CHARS));

    await processEmail(email.id);

    const stored = await prisma.email.findUnique({ where: { id: email.id } });
    expect(stored?.cleanBody?.length).toBe(CLEAN_BODY_MAX_CHARS);
    expect(stored?.excerpt?.length).toBe(EXCERPT_MAX_CHARS);
    expect(stored?.rawTextBody).toBeNull();
  });

  it("is idempotent — reprocessing a parsed email is a no-op", async () => {
    const email = await createPendingEmail("Only content.");
    await processEmail(email.id);
    const second = await processEmail(email.id);

    expect(second.status).toBe("SKIPPED");
    const stored = await prisma.email.findUnique({ where: { id: email.id } });
    expect(stored?.cleanBody).toBe("Only content.");
    expect(stored?.status).toBe("PARSED");
  });

  it("handles unknown email ids safely", async () => {
    expect(await processEmail("does-not-exist")).toEqual({
      status: "SKIPPED",
    });
  });
});

describe("processPendingEmails", () => {
  it("sweeps RECEIVED emails that still hold a raw body", async () => {
    const a = await createPendingEmail("First task.");
    const b = await createPendingEmail("Second task.");

    const summary = await processPendingEmails(50);

    expect(summary.processed).toBeGreaterThanOrEqual(2);
    expect(summary.parsed).toBeGreaterThanOrEqual(2);
    expect(summary.failed).toBe(0);

    for (const email of [a, b]) {
      const stored = await prisma.email.findUnique({
        where: { id: email.id },
      });
      expect(stored?.status).toBe("PARSED");
      expect(stored?.rawTextBody).toBeNull();
    }

    // A second sweep finds nothing.
    const again = await processPendingEmails(50);
    expect(again.processed).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Intake truncation (service level, before parsing)
// ---------------------------------------------------------------------------

describe("intake size guard", () => {
  it("truncates the stored raw body at intake (RAW_BODY_MAX_CHARS)", async () => {
    const user = await prisma.user.create({
      data: {
        id: randomUUID(),
        name: "Intake",
        email: `intake-${Date.now()}-${randomUUID().slice(0, 8)}@example.com`,
      },
    });
    const inbox = await ensureInboxAddress(user.id);

    const result = await receiveInboundEmail({
      messageId: `<raw-${randomUUID()}@provider.example>`,
      from: "s@example.com",
      to: `${inbox.localPart}@${inbox.domain}`,
      subject: null,
      text: "x".repeat(RAW_BODY_MAX_CHARS + 10_000),
      html: null,
      receivedAt: null,
    });

    expect(result.status).toBe("received");
    const stored = await prisma.email.findUnique({
      where: {
        id: result.status === "received" ? result.emailId : "",
      },
    });
    expect(stored?.rawTextBody?.length).toBe(RAW_BODY_MAX_CHARS);
  });
});

// ---------------------------------------------------------------------------
// End-to-end through the webhook (receive → parse in one request)
// ---------------------------------------------------------------------------

describe("webhook inline parsing", () => {
  function signedRequest(payload: unknown): Request {
    const rawBody = JSON.stringify(payload);
    const timestamp = Math.floor(Date.now() / 1000);
    return new Request(`${BASE}/api/webhooks/inbound-email`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-webhook-timestamp": String(timestamp),
        "x-webhook-signature": buildWebhookSignature(
          SECRET,
          timestamp,
          rawBody,
        ),
      },
      body: rawBody,
    });
  }

  it("stores the email parsed with the raw body cleared in the same request", async () => {
    const user = await prisma.user.create({
      data: {
        id: randomUUID(),
        name: "E2E",
        email: `e2e-${Date.now()}-${randomUUID().slice(0, 8)}@example.com`,
      },
    });
    const inbox = await ensureInboxAddress(user.id);

    const response = await POST(
      signedRequest({
        messageId: `<e2e-${randomUUID()}@provider.example>`,
        from: "boss@example.com",
        to: `${inbox.localPart}@${inbox.domain}`,
        subject: "Invoice approval",
        html: [
          "<html><body>",
          "<div>Please approve invoice <b>#991</b> by <i>Wednesday</i>.</div>",
          "<div><br></div>",
          "<div>On Mon, Aug 21, 2026 Carol wrote:</div>",
          "<div>&gt; invoice attached</div>",
          "</body></html>",
        ].join(""),
      }),
    );

    expect(response.status).toBe(200);
    const { emailId } = (await response.json()) as {
      status: string;
      emailId: string;
    };

    const stored = await prisma.email.findUnique({ where: { id: emailId } });
    expect(stored?.status).toBe("PARSED");
    expect(stored?.cleanBody).toBe("Please approve invoice #991 by Wednesday.");
    expect(stored?.excerpt).toBe("Please approve invoice #991 by Wednesday.");
    expect(stored?.rawTextBody).toBeNull();
  });
});
