import {
  internalError,
  jsonError,
  payloadTooLarge,
  validationError,
} from "@/lib/api/http";
import {
  InboundEmailError,
  processEmail,
  receiveInboundEmail,
} from "@/lib/email/service";
import { generateDraftsForEmail } from "@/lib/tasks/draft";
import { verifyWebhookSignature } from "@/lib/email/verify";
import { getEnv } from "@/lib/env";
import { inboundEmailSchema } from "@/lib/validation/email";

/**
 * Provider-facing inbound email webhook.
 *
 * Security model:
 * - No session: the HMAC signature IS the authentication.
 * - 503 when the webhook secret is not configured.
 * - 1MB request guard before reading the body.
 * - Signature verified against the RAW body (constant-time) with a ±5 min
 *   replay window; unsigned/stale/invalid → 401.
 * - Unknown or inactive recipient → 404 (no user enumeration; addresses are
 *   100-bit random values).
 * - Duplicate delivery → 200 {status:"duplicate"} (idempotent).
 * - Logs carry ids and byte sizes only — never email content.
 */

const MAX_REQUEST_BYTES = 1_048_576;

export async function POST(request: Request) {
  const secret = getEnv().INBOUND_EMAIL_WEBHOOK_SECRET;
  if (!secret) {
    console.warn("[inbound] rejected: webhook secret not configured");
    return jsonError(
      503,
      "WEBHOOK_NOT_CONFIGURED",
      "Inbound email webhook is not configured.",
    );
  }

  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) {
    return payloadTooLarge();
  }

  const rawBody = await request.text();
  if (rawBody.length > MAX_REQUEST_BYTES) return payloadTooLarge();

  const signatureValid = verifyWebhookSignature({
    rawBody,
    timestampHeader: request.headers.get("x-webhook-timestamp"),
    signatureHeader: request.headers.get("x-webhook-signature"),
    secret,
  });
  if (!signatureValid) {
    // Log byte size only — never body, subject, or addresses.
    console.warn("[inbound] rejected: invalid signature", {
      bytes: rawBody.length,
    });
    return jsonError(401, "INVALID_SIGNATURE", "Invalid webhook signature.");
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return jsonError(400, "INVALID_JSON", "Request body must be valid JSON.");
  }

  const parsed = inboundEmailSchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);

  try {
    const result = await receiveInboundEmail(parsed.data);
    if (result.status === "received") {
      // Phase 5: parse/normalize inline so the transient raw body is
      // consumed and cleared within the same request. A parsing failure
      // marks the email FAILED (retryable) — the delivery itself was valid.
      const processing = await processEmail(result.emailId);
      // Phase 6: extract draft tasks (AI) right after a successful parse.
      // Extraction failures mark the email AI_FAILED (retryable via the
      // sweep) — the delivery itself remains valid and acknowledged.
      let extraction: string | undefined;
      if (processing.status === "PARSED") {
        extraction = (await generateDraftsForEmail(result.emailId)).status;
      }
      console.info("[inbound] email received", {
        emailId: result.emailId,
        bytes: rawBody.length,
        parsed: processing.status,
        extracted: extraction,
      });
    } else {
      console.info("[inbound] duplicate delivery ignored", {
        bytes: rawBody.length,
      });
    }
    return Response.json(result, { status: 200 });
  } catch (error) {
    if (error instanceof InboundEmailError) {
      console.warn("[inbound] unknown recipient", { bytes: rawBody.length });
      return jsonError(
        404,
        "UNKNOWN_RECIPIENT",
        "Recipient address not found.",
      );
    }
    console.error("[inbound] processing failed:", {
      message: error instanceof Error ? error.message : "unknown",
    });
    return internalError();
  }
}
