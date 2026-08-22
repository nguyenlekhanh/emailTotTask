import { randomInt } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";

/**
 * Inbox address generation and lookup.
 *
 * Local parts use a 32-character alphabet with ~5 bits of entropy per
 * character (20 characters ≈ 100 bits) drawn from `crypto.randomInt`, so
 * addresses cannot be enumerated or predicted. The (localPart, domain)
 * unique constraint in the database is the authoritative uniqueness
 * guarantee; the service retries on the rare collision.
 */

// RFC 4648 base32, lowercased: no ambiguous characters beyond the standard.
const ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";
export const LOCAL_PART_LENGTH = 20;
const MAX_ATTEMPTS = 5;

export type LocalPartGenerator = () => string;

export function generateLocalPart(length: number = LOCAL_PART_LENGTH): string {
  let localPart = "";
  for (let i = 0; i < length; i += 1) {
    localPart += ALPHABET[randomInt(ALPHABET.length)];
  }
  return localPart;
}

export function formatInboxAddress(localPart: string, domain: string): string {
  return `${localPart}@${domain}`;
}

export async function getActiveInboxAddress(userId: string) {
  return prisma.inboxAddress.findFirst({
    where: { userId, isActive: true },
    orderBy: { createdAt: "desc" },
  });
}

/**
 * Returns the user's active inbox address, creating one if none exists.
 * `generate` is injectable for collision-retry testing; production always
 * uses the cryptographically secure default.
 */
export async function ensureInboxAddress(
  userId: string,
  generate: LocalPartGenerator = generateLocalPart,
) {
  const existing = await getActiveInboxAddress(userId);
  if (existing) return existing;

  const domain = getEnv().INBOUND_EMAIL_DOMAIN;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      return await prisma.inboxAddress.create({
        data: { userId, localPart: generate(), domain },
      });
    } catch (error) {
      const isUniqueViolation =
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002";
      if (!isUniqueViolation || attempt === MAX_ATTEMPTS) throw error;
    }
  }

  throw new Error("ensureInboxAddress: exhausted retry attempts");
}
