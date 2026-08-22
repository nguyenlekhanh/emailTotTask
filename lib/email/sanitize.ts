/**
 * HTML → plain-text conversion for inbound email bodies.
 *
 * Security model: the output is PLAIN TEXT ONLY and is never rendered as
 * HTML anywhere (the UI displays it through React text nodes, which escape
 * by default). The converter therefore only needs to guarantee that no
 * markup survives as markup and that hidden payloads (scripts, styles,
 * comments) are removed entirely rather than leaked into the text:
 *
 * 1. comments, <script>/<style>/<head> blocks are dropped WITH their content
 * 2. structural tags (<br>, </p>, </div>, <li>, …) become newlines / bullets
 * 3. every remaining tag is stripped
 * 4. HTML entities are decoded AFTER stripping, so entity-encoded markup
 *    (e.g. "&lt;script&gt;") decodes into inert literal text
 */

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  enspace: " ",
  emsp: " ",
  thinsp: " ",
  copy: "©",
  reg: "®",
  trade: "™",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  bull: "•",
  middot: "·",
  deg: "°",
  euro: "€",
  pound: "£",
  eacute: "é",
  egrave: "è",
  ecirc: "ê",
  agrave: "à",
  acirc: "â",
  ccedil: "ç",
  uuml: "ü",
  ugrave: "ù",
  ouml: "ö",
  ograve: "ò",
  auml: "ä",
  ntilde: "ñ",
  szlig: "ß",
};

function safeCodePoint(code: number): string {
  if (!Number.isInteger(code) || code < 1 || code > 0x10ffff) return "";
  try {
    return String.fromCodePoint(code);
  } catch {
    return "";
  }
}

export function decodeEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) =>
      safeCodePoint(parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, dec: string) => safeCodePoint(parseInt(dec, 10)))
    .replace(
      /&([a-z][a-z0-9]*);/gi,
      (match, name: string) => NAMED_ENTITIES[name.toLowerCase()] ?? match,
    );
}

/** Heuristic detection of HTML content (covers full documents and fragments). */
export function looksLikeHtml(raw: string): boolean {
  return /<(!doctype|html|head|body|div|span|p|br|table|tr|td|ul|ol|li|a|b|i|strong|em|img|font|h[1-6]|blockquote|script|style)[\s/>]/i.test(
    raw,
  );
}

export function htmlToText(html: string): string {
  let text = html;

  // 1. Drop hidden payloads with their content.
  text = text.replace(/<!--[\s\S]*?-->/g, "");
  text = text.replace(/<script\b[\s\S]*?<\/script\s*>/gi, "");
  text = text.replace(/<style\b[\s\S]*?<\/style\s*>/gi, "");
  text = text.replace(/<head\b[\s\S]*?<\/head\s*>/gi, "");

  // 2. Structural tags → text structure.
  text = text.replace(/<br\s*\/?>/gi, "\n");
  text = text.replace(
    /<\/(p|div|tr|h[1-6]|blockquote|section|article)\s*>/gi,
    "\n",
  );
  text = text.replace(/<li[^>]*>/gi, "- ");
  text = text.replace(
    /<\/?(table|thead|tbody|tfoot|ul|ol|dl)\s*[^>]*>/gi,
    "\n",
  );

  // 3. Strip all remaining tags (attributes, event handlers, images, links…).
  text = text.replace(/<[^>]*>/g, "");

  // 4. Decode entities into literal text; trim structural trailing newlines.
  return decodeEntities(text).trim();
}
