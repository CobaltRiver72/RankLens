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

export function templateFingerprint(html: string): string {
  if (!html) return "";
  const src = html.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style|noscript|svg)\b[\s\S]*?<\/\1>/gi, "");
  const generator = /<meta[^>]+name\s*=\s*["']generator["'][^>]*content\s*=\s*["']([^"']*)["']/i.exec(src)?.[1]?.replace(/[\d.]+/g, "").trim().toLowerCase() ?? "";
  const body = src.slice(Math.max(0, src.search(/<body\b/i)));
  const tokens: string[] = [];
  const re = /<([a-z][a-z0-9]*)\b([^>]*)>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) {
    const tag = m[1].toLowerCase();
    if (!STRUCTURAL.has(tag)) continue;
    const token = `${tag}${layoutClasses(m[2]) ? "." + layoutClasses(m[2]) : ""}`;
    if (tokens[tokens.length - 1] !== token) tokens.push(token); // a run of identical blocks is one
  }
  if (tokens.length < MIN_TOKENS) return "";
  const edges = tokens.length <= EDGE * 2 ? tokens : [...tokens.slice(0, EDGE), "…", ...tokens.slice(-EDGE)];
  return hash53(`${generator}|${edges.join(">")}`);
}
