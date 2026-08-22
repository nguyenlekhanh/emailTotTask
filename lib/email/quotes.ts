/**
 * Quote and signature removal for plain-text email bodies (English
 * heuristics, conservative by design — when in doubt, text is kept).
 *
 * Cuts everything from the FIRST detected boundary:
 * - "-----Original Message-----" / "----- Forwarded message -----"
 * - a forwarded header block (two or more consecutive From:/To:/Subject:/… lines)
 * - an "On …, … wrote:" reply marker
 * - the standard signature delimiter "--"
 * - well-known device signatures ("Sent from my iPhone", "Get Outlook for …")
 *
 * Additionally drops pure ">"-prefixed quoted lines when other content
 * remains, and never returns empty: if everything looked quoted, the
 * original text is preserved.
 */

const SEPARATOR_MARKER =
  /^-{3,}\s*(original message|forwarded message|forwarded email)\s*-{3,}$/i;
const REPLY_MARKER = /^on\s+.+\b(wrote|said)\s*:?\s*$/i;
const DEVICE_SIGNATURE =
  /^(sent from my (iphone|ipad|android|blackberry|samsung)|get outlook for|sent from mail for)/i;
const SIGNATURE_DELIMITER = /^--\s?$/;
const HEADER_LINE =
  /^(from|to|cc|bcc|subject|date|sent|reply-to|reply to|forwarded to|forwarded from)\s*:/i;

export function stripQuotedText(text: string): string {
  const lines = text.split("\n");

  let cutAt = lines.length;

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i]!.trim();

    if (
      SEPARATOR_MARKER.test(trimmed) ||
      REPLY_MARKER.test(trimmed) ||
      DEVICE_SIGNATURE.test(trimmed) ||
      SIGNATURE_DELIMITER.test(trimmed)
    ) {
      cutAt = i;
      break;
    }

    // Forwarded header block: ≥2 consecutive header-style lines.
    if (HEADER_LINE.test(trimmed) && i + 1 < lines.length) {
      const next = lines[i + 1]!.trim();
      if (HEADER_LINE.test(next)) {
        cutAt = i;
        break;
      }
    }
  }

  const kept = lines.slice(0, cutAt);

  // Drop pure quoted lines ("> …") when non-quoted content remains.
  const withoutQuotes = kept.filter((line) => !/^\s*>/.test(line));
  const hasContent = withoutQuotes.some((line) => line.trim().length > 0);

  return (hasContent ? withoutQuotes : kept).join("\n").trim();
}
