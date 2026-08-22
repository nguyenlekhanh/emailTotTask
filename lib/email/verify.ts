import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Webhook signature verification for inbound email.
 *
 * Contract (provider-agnostic; Mailgun-style native HMAC signing maps 1:1
 * via a thin adapter at deployment time):
 *
 *   x-webhook-timestamp: unix seconds
 *   x-webhook-signature: hex( HMAC-SHA256( secret, `${timestamp}.${rawBody}` ) )
 *
 * - Compare is constant-time (crypto.timingSafeEqual).
 * - Requests without headers, with a timestamp outside the replay window,
 *   or with a wrong/malformed signature are rejected.
 */

const REPLAY_WINDOW_SECONDS = 300; // ±5 minutes

export function buildWebhookSignature(
  secret: string,
  timestamp: number,
  rawBody: string,
): string {
  return createHmac("sha256", secret)
    .update(`${timestamp}.${rawBody}`)
    .digest("hex");
}

export function verifyWebhookSignature({
  rawBody,
  timestampHeader,
  signatureHeader,
  secret,
  now = Math.floor(Date.now() / 1000),
}: {
  rawBody: string;
  timestampHeader: string | null;
  signatureHeader: string | null;
  secret: string;
  /** Current unix time in seconds — injectable for tests. */
  now?: number;
}): boolean {
  if (!timestampHeader || !signatureHeader) return false;

  const timestamp = Number(timestampHeader);
  if (
    !Number.isInteger(timestamp) ||
    Math.abs(now - timestamp) > REPLAY_WINDOW_SECONDS
  ) {
    return false;
  }

  const expected = buildWebhookSignature(secret, timestamp, rawBody);
  const provided = signatureHeader.trim().toLowerCase();
  if (provided.length !== expected.length) return false;

  return timingSafeEqual(
    Buffer.from(provided, "utf8"),
    Buffer.from(expected, "utf8"),
  );
}
