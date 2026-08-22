import { htmlToText, looksLikeHtml } from "@/lib/email/sanitize";
import { stripQuotedText } from "@/lib/email/quotes";

/**
 * Raw inbound body → clean plain text for AI extraction and review.
 *
 * Pipeline: HTML detection → HTML→text conversion → whitespace
 * normalization → quote/signature removal → hard size cap.
 */

/** Hard bound on the stored clean body (also bounds the Phase 6 AI input). */
export const CLEAN_BODY_MAX_CHARS = 20_000;

/** Normalizes line endings, whitespace runs, and blank-line floods. */
function normalizeWhitespace(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Produces the cleaned body from a raw email body (plain text or HTML).
 * Always returns plain text; never returns markup; bounded in length.
 */
export function normalizeEmailBody(raw: string): string {
  const asText = looksLikeHtml(raw) ? htmlToText(raw) : raw;
  const normalized = normalizeWhitespace(asText);
  const withoutQuotes = stripQuotedText(normalized);
  return withoutQuotes.slice(0, CLEAN_BODY_MAX_CHARS).trim();
}
