/**
 * Cleans HTML from the dashboard's rich-text editor (Quill 2) so it can be
 * printed as HTML. The output is rebuilt token by token: only the tags the
 * editor offers survive, with no attributes except a list item's `data-list`
 * and a link's checked `href`. Everything else, including any text that looks
 * like markup, is escaped; scripts and styles are dropped with their contents.
 * Nothing from the input reaches the output unchecked, so malformed HTML can
 * only lose formatting, never inject any.
 *
 * Mirrors the backend's `richText.util.js` allowlist, for fields the API does
 * not clean before sending (product specifications).
 */

const TAGS = new Set(["h1", "h2", "h3", "h4", "p", "br", "strong", "b", "em", "i", "u", "s", "ol", "ul", "li", "blockquote", "a"]);
const VOID = new Set(["br"]);
const SAFE_LINK = /^(https?:\/\/|mailto:|tel:)/i;
// Quill 2 writes both kinds of list as <ol>, marking each item instead
const LIST_KINDS = new Set(["bullet", "ordered"]);

const escapeText = (text: string) =>
  text
    // Keep the editor's own entities (&nbsp;, &amp;); escape a bare ampersand
    .replace(/&(?!(#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);)/gi, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

const attr = (attrs: string, name: string) =>
  attrs.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"))?.slice(1).find((v) => v !== undefined);

function openTag(tag: string, attrs: string): string {
  if (tag === "li") {
    const kind = attr(attrs, "data-list");
    return kind && LIST_KINDS.has(kind) ? `<li data-list="${kind}">` : "<li>";
  }
  if (tag === "a") {
    const href = attr(attrs, "href")?.trim() ?? "";
    if (!SAFE_LINK.test(href) || /[<>"'`\s]/.test(href)) return "<a>";
    return `<a href="${escapeText(href)}" target="_blank" rel="noopener noreferrer">`;
  }
  return `<${tag}>`;
}

export function cleanRichText(html: string): string {
  const source = (html ?? "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|iframe|object|noscript|template|textarea)\b[\s\S]*?<\/\1\s*>/gi, "");

  let out = "";
  for (const token of source.match(/<[^<>]*>|[^<]+|</g) ?? []) {
    const tag = token.match(/^<\s*(\/?)\s*([a-z][a-z0-9]*)([^>]*)>$/i);
    if (!tag) {
      // Text, or a "<" that opens no tag
      out += token.startsWith("<") && token.length > 1 ? "" : escapeText(token);
      continue;
    }
    const [, closing, rawName, attrs] = tag;
    const name = rawName.toLowerCase();
    if (!TAGS.has(name)) continue;
    if (VOID.has(name)) out += "<br>";
    else out += closing ? `</${name}>` : openTag(name, attrs);
  }
  return out.trim();
}

/** True when nothing readable is left, e.g. the editor's empty "<p><br></p>" */
export const isBlankRichText = (html: string) =>
  !(html ?? "").replace(/<[^>]*>/g, "").replace(/&nbsp;/gi, " ").trim();
