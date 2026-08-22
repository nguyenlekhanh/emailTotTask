import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { CLEAN_BODY_MAX_CHARS, normalizeEmailBody } from "@/lib/email/parse";
import type { InboundEmailInput } from "@/lib/validation/email";

/**
 * Inbound email intake + parsing pipeline.
 *
 * Intake (`receiveInboundEmail`): validate recipient → resolve inbox →
 * deduplicate → persist. Called only after webhook signature verification.
 *
 * Parsing (`processEmail`, Phase 5): converts the transient `rawTextBody`
 * into a sanitized, quote-free, size-bounded plain text stored in
 * `cleanBody`, replaces the provisional `excerpt`, and CLEARS the raw body —
 * raw email is never permanent storage. Attachments are never accepted.
 */

export const RAW_BODY_MAX_CHARS = 256_000;
export const EXCERPT_MAX_CHARS = 2_000;

export type ReceiveResult =
  { status: "received"; emailId: string } | { status: "duplicate" };

export class InboundEmailError extends Error {
  constructor(public readonly code: "UNKNOWN_RECIPIENT") {
    super("Unknown recipient.");
    this.name = "InboundEmailError";
  }
}

export async function receiveInboundEmail(
  input: InboundEmailInput,
): Promise<ReceiveResult> {
  const to = input.to.trim().toLowerCase();
  const [localPart, domain] = to.split("@");
  if (!localPart || !domain) throw new InboundEmailError("UNKNOWN_RECIPIENT");

  // Recipient validation → user lookup via the unique inbox address.
  const inbox = await prisma.inboxAddress.findUnique({
    where: { localPart_domain: { localPart, domain } },
  });
  if (!inbox || !inbox.isActive)
    throw new InboundEmailError("UNKNOWN_RECIPIENT");

  const rawSource = input.text ?? input.html ?? null;
  const rawTextBody = rawSource ? rawSource.slice(0, RAW_BODY_MAX_CHARS) : null;
  const excerpt = input.text ? input.text.slice(0, EXCERPT_MAX_CHARS) : null;

  try {
    const email = await prisma.email.create({
      data: {
        userId: inbox.userId,
        inboxAddressId: inbox.id,
        messageId: input.messageId.trim(),
        fromAddress: input.from.trim().toLowerCase(),
        toAddress: to,
        subject: input.subject?.trim() || null,
        excerpt,
        rawTextBody,
        receivedAt: input.receivedAt ? new Date(input.receivedAt) : new Date(),
        status: "RECEIVED",
      },
      select: { id: true },
    });
    return { status: "received", emailId: email.id };
  } catch (error) {
    // Duplicate delivery: the (inboxAddressId, messageId) unique constraint
    // is the authoritative dedup — return success so the provider stops
    // retrying, without reprocessing.
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return { status: "duplicate" };
    }
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Phase 5: parsing / normalization
// ---------------------------------------------------------------------------

export type ProcessResult = {
  status: "PARSED" | "FAILED" | "SKIPPED";
};

/**
 * Parses one email's transient raw body into the sanitized clean body and
 * clears the raw (privacy contract). Idempotent: emails without a raw body
 * (already parsed, or never had one) are skipped.
 */
export async function processEmail(emailId: string): Promise<ProcessResult> {
  const email = await prisma.email.findUnique({
    where: { id: emailId },
    select: { id: true, rawTextBody: true },
  });
  if (!email || email.rawTextBody === null) return { status: "SKIPPED" };

  try {
    const cleanBody = normalizeEmailBody(email.rawTextBody);

    await prisma.email.update({
      where: { id: email.id },
      data: {
        cleanBody,
        excerpt: cleanBody.slice(0, EXCERPT_MAX_CHARS) || null,
        rawTextBody: null,
        status: "PARSED",
      },
    });

    console.info("[email] parsed", {
      emailId: email.id,
      cleanChars: cleanBody.length,
    });
    return { status: "PARSED" };
  } catch (error) {
    // Parsing failures mark the email retryable-FAILED; intake already
    // succeeded so the provider is not asked to redeliver.
    await prisma.email
      .update({ where: { id: email.id }, data: { status: "FAILED" } })
      .catch(() => undefined);
    console.error("[email] parsing failed:", {
      emailId: email.id,
      message: error instanceof Error ? error.message : "unknown",
    });
    return { status: "FAILED" };
  }
}

/**
 * Sweeps all RECEIVED emails that still hold a raw body (e.g. left behind
 * by an interrupted run) and parses them. Intended for a cron in Phase 9;
 * also usable manually.
 */
export async function processPendingEmails(
  limit = 50,
): Promise<{ processed: number; parsed: number; failed: number }> {
  const pending = await prisma.email.findMany({
    where: { status: "RECEIVED", rawTextBody: { not: null } },
    orderBy: { createdAt: "asc" },
    take: limit,
    select: { id: true },
  });

  let parsed = 0;
  let failed = 0;
  for (const { id } of pending) {
    const result = await processEmail(id);
    if (result.status === "PARSED") parsed += 1;
    else if (result.status === "FAILED") failed += 1;
  }

  return { processed: pending.length, parsed, failed };
}

// Re-exported for callers/tests that need the clean-body bound.
export { CLEAN_BODY_MAX_CHARS };
