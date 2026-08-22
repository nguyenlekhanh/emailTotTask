import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { InboundEmailInput } from "@/lib/validation/email";

/**
 * Inbound email intake: validate recipient → resolve inbox → deduplicate →
 * persist. Called only after webhook signature verification.
 *
 * Privacy: the raw body (text preferred, html fallback) is stored truncated
 * in `rawTextBody` as TRANSIENT storage for Phase 5 parsing, which consumes
 * and clears it. `excerpt` holds a small provisional text excerpt for
 * display until Phase 5 replaces it with the cleaned body. Attachments are
 * never accepted.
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
