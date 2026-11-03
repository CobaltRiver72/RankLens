// ---------------------------------------------------------------------------
// Editing sanitized HTML without a DOM: what Claude's helpers do to a release or an article through the MCP
// (add a link on words that are already there, add a block after paragraph 3). The editor does the same by hand in the browser.
//
// Works on sanitized HTML only (well formed, double quotes): the callers sanitize first.
// Pure: the MCP and the tests load it.
// ---------------------------------------------------------------------------
import { decodeAttr, sanitizeHtml } from "./sanitize.ts";

const VOID = new Set(["br", "hr", "img"]);
const escText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The top-level pieces of the HTML, in order: each element with everything inside it, and each run of text between elements. */
export function splitBlocks(html: string): string[] {
  const out: string[] = [];
  const re = /<(\/?)([a-z0-9]+)(?:\s[^>]*)?>|[^<]+/gi;
  let depth = 0;
  let start = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    if (m[2] === undefined) {
      if (depth === 0) out.push(m[0]);
      continue;
    }
    const closing = m[1] === "/";
    const tag = m[2].toLowerCase();
    if (!closing) {
      if (depth === 0) start = m.index;
      if (VOID.has(tag)) {
        if (depth === 0) out.push(m[0]);
      } else depth++;
    } else if (depth > 0) {
      depth--;
      if (depth === 0) out.push(html.slice(start, m.index + m[0].length));
    }
  }
  return out;
}

/** Where a block goes: the start, the end, or after the nth top-level paragraph (a <p>; 1-based). */
export type At = "start" | "end" | { afterParagraph: number };

/** The HTML with `block` inserted. After a paragraph number the text does not have, it goes at the end. */
export function insertBlock(html: string, block: string, at: At = "end"): string {
  const parts = splitBlocks(html);
  let index = parts.length;
  if (at === "start") index = 0;
  else if (typeof at === "object") {
    let n = 0;
    for (let i = 0; i < parts.length; i++) {
      if (/^<p[\s>]/.test(parts[i]) && ++n === at.afterParagraph) {
        index = i + 1;
        break;
      }
    }
  }
  parts.splice(index, 0, block);
  return sanitizeHtml(parts.join(""));
}

export interface WrapResult {
  html: string;
  /** The words as they were written (the link's text), or null when the anchor was not found. */
  anchor: string | null;
  /** How many places the anchor words occur outside links. */
  found: number;
}

/**
 * Turn words that are already in the text into a link: the nth place (1-based) the anchor occurs, outside any link and any embed,
 * within ONE run of text (a phrase cut by bold or another tag is not found). The match ignores case and keeps the writer's own
 * letters. `link(text)` builds the <a> for the words found.
 */
export function wrapAnchor(html: string, anchor: string, link: (text: string) => string | null, occurrence = 1): WrapResult {
  const want = anchor.trim().toLowerCase();
  if (!want) return { html, anchor: null, found: 0 };
  const re = /(<[^>]*>)|([^<]+)/g;
  const tokens: { raw: string; tag: boolean }[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) tokens.push({ raw: m[0], tag: m[1] !== undefined });
  let inLink = 0;
  let inEmbed = 0;
  let found = 0;
  let done: string | null = null;
  const out = tokens.map((t) => {
    if (t.tag) {
      const name = /^<\/?([a-z0-9]+)/i.exec(t.raw)?.[1]?.toLowerCase();
      const closing = t.raw.startsWith("</");
      if (name === "a") inLink += closing ? -1 : 1;
      if (name === "iframe") inEmbed += closing ? -1 : 1;
      return t.raw;
    }
    if (inLink > 0 || inEmbed > 0 || done !== null) return t.raw;
    const text = decodeAttr(t.raw);
    const lower = text.toLowerCase();
    let from = 0;
    for (;;) {
      const at = lower.indexOf(want, from);
      if (at === -1) return t.raw;
      found++;
      if (found === occurrence) {
        const words = text.slice(at, at + want.length);
        const a = link(words);
        if (!a) return t.raw;
        done = words;
        return escText(text.slice(0, at)) + a + escText(text.slice(at + want.length));
      }
      from = at + want.length;
    }
  });
  // `found` counted only up to the occurrence asked for: count the rest so the caller can say how many there were.
  if (done !== null) {
    let total = 0;
    let linkDepth = 0;
    let embedDepth = 0;
    for (const t of tokens) {
      if (t.tag) {
        const name = /^<\/?([a-z0-9]+)/i.exec(t.raw)?.[1]?.toLowerCase();
        const closing = t.raw.startsWith("</");
        if (name === "a") linkDepth += closing ? -1 : 1;
        if (name === "iframe") embedDepth += closing ? -1 : 1;
      } else if (linkDepth <= 0 && embedDepth <= 0) {
        const lower = decodeAttr(t.raw).toLowerCase();
        for (let from = 0; (from = lower.indexOf(want, from)) !== -1; from += want.length) total++;
      }
    }
    found = total;
  }
  return { html: done === null ? html : sanitizeHtml(out.join("")), anchor: done, found };
}
