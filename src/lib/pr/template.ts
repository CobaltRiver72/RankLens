// ---------------------------------------------------------------------------
// Page template fingerprint: two syndicated copies of one release on the same
// distributor's template share their page skeleton (header, navigation, footer,
// widgets) even though the article text differs. The fingerprint is a hash of
// that skeleton, taken from the top and the bottom of the page so the length
// of the article in the middle does not change it.
//
// "Same template" is one of the signals that groups placements into a network
// (networks.ts). It is a hint, never proof: a popular theme can collide, so
// networks.ts only acts on it together with the same week, and it takes at
// least MIN_TOKENS blocks (a short skeleton is every theme's).
//
// Pure: no I/O. Returns "" when the page has too little structure to tell.
// ---------------------------------------------------------------------------

import { lowerKeepLength } from "../placement/lowerHtml.ts";

const STRUCTURAL = new Set(["header", "footer", "nav", "main", "aside", "article", "section", "div", "ul", "ol", "form", "figure", "table", "h1", "h2", "h3", "iframe", "button"]);
const EDGE = 30;
// Real pages carry dozens of structural blocks; a page with few shares its skeleton with any theme.
const MIN_TOKENS = 20;

/** cyrb53: a fast, well-spread 53-bit hash, as 14 hex digits. */
function hash53(str: string, seed = 0): string {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, "0");
}

/** The class names that describe layout; ones with digits are per-post ("post-123") and dropped. */
function layoutClasses(attrs: string): string {
  const m = /\bclass\s*=\s*("([^"]*)"|'([^']*)')/i.exec(attrs);
  if (!m) return "";
  return (m[2] ?? m[3] ?? "")
    .split(/\s+/)
    .filter((c) => c && !/\d/.test(c))
    .sort()
    .slice(0, 4)
    .join(".");
}

/** A page is read up to here; a hostile one can't cost more. */
const MAX_HTML = 2 * 1024 * 1024;
/** A tag's attributes are read up to here. */
const MAX_ATTRS = 2000;
const RAW_TEXT = ["script", "style", "noscript", "svg"];

/**
 * The page's structural tags, in order, with its generator. ONE linear pass of
 * indexOf calls — no regex runs over the page — so unclosed tags (a hostile
 * "<script " repeated for megabytes) cost the same as closed ones. Comments and
 * script/style/noscript/svg bodies are skipped; an unclosed one ends the page.
 */
function scan(html: string): { tokens: string[]; generator: string } {
  const src = html.length > MAX_HTML ? html.slice(0, MAX_HTML) : html;
  const lower = lowerKeepLength(src);
  const tokens: string[] = [];
  // Every structural block, for a page with no <body> tag (the old reading).
  const all: string[] = [];
  let generator = "";
  let inBody = false;
  let gt = -2; // the next ">" at or after i, found once and reused
  let i = 0;
  while ((i = lower.indexOf("<", i)) !== -1) {
    if (lower.startsWith("<!--", i)) {
      const end = lower.indexOf("-->", i + 4);
      if (end === -1) break;
      i = end + 3;
      continue;
    }
    let j = i + 1;
    while (j < lower.length && j - i <= 16 && /[a-z0-9]/.test(lower[j])) j++;
    const tag = lower.slice(i + 1, j);
    if (!tag || !/[a-z]/.test(tag[0])) {
      i++;
      continue;
    }
    if (gt < i) {
      gt = lower.indexOf(">", i);
      if (gt === -1) break; // no tag ends after this point
    }
    const attrs = src.slice(j, Math.min(gt, j + MAX_ATTRS));
    const next = gt + 1;
    if (RAW_TEXT.includes(tag)) {
      const close = lower.indexOf(`</${tag}`, next);
      if (close === -1) break;
      i = close + tag.length + 2;
      continue;
    }
    if (tag === "meta" && !generator) {
      const name = /\bname\s*=\s*["']?generator\b/i.test(attrs);
      const content = name ? /\bcontent\s*=\s*("([^"]*)"|'([^']*)')/i.exec(attrs) : null;
      if (content) generator = (content[2] ?? content[3] ?? "").replace(/[\d.]+/g, "").trim().toLowerCase();
    }
    if (tag === "body") inBody = true;
    if (STRUCTURAL.has(tag)) {
      const cls = layoutClasses(attrs);
      const token = cls ? `${tag}.${cls}` : tag;
      if (inBody && tokens[tokens.length - 1] !== token) tokens.push(token); // a run of identical blocks is one
      if (all[all.length - 1] !== token) all.push(token);
    }
    i = next;
  }
  return { tokens: inBody ? tokens : all, generator };
}

export function templateFingerprint(html: string): string {
  if (!html) return "";
  const { tokens, generator } = scan(html);
  if (tokens.length < MIN_TOKENS) return "";
  const edges = tokens.length <= EDGE * 2 ? tokens : [...tokens.slice(0, EDGE), "…", ...tokens.slice(-EDGE)];
  return hash53(`${generator}|${edges.join(">")}`);
}
