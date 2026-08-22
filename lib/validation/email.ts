import { z } from "zod";

/**
 * Server-side validation for the inbound email webhook payload.
 *
 * Canonical JSON contract (provider adapters map into this at deployment):
 *
 *   {
 *     "messageId":  "<provider message id>",        // required, dedup key
 *     "from":       "sender@example.com",           // required, bare address
 *     "to":         "abc123@in.example.com",        // required, bare address
 *     "subject":    "Optional subject",
 *     "text":       "Plain text body",
 *     "html":       "<p>HTML body</p>",
 *     "receivedAt": "2026-08-22T10:00:00Z"          // optional, ISO 8601
 *   }
 */

export const EMAIL_SUBJECT_MAX = 998;
export const EMAIL_MESSAGE_ID_MAX = 998;
const BODY_MAX = 1_000_000;

export const inboundEmailSchema = z
  .object({
    messageId: z.string().trim().min(1).max(EMAIL_MESSAGE_ID_MAX),
    from: z.email("A valid sender address is required."),
    to: z.email("A valid recipient address is required."),
    subject: z.string().max(EMAIL_SUBJECT_MAX).nullish(),
    text: z.string().max(BODY_MAX).nullish(),
    html: z.string().max(BODY_MAX).nullish(),
    receivedAt: z.iso.datetime({ offset: true }).nullish(),
  })
  .strip();

export type InboundEmailInput = z.output<typeof inboundEmailSchema>;
