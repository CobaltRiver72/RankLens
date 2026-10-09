// ---------------------------------------------------------------------------
// What the page watch reads off a page, and what counts as a change (docs/DATA-PLAN.md §4). Pure: HTML text in, facts out.
//
//   title, meta description, first H1 (and how many H1s), visible word count of the main content, schema types (JSON-LD @type),
//   canonical, internal links (distinct pages on the same site), and whether the page says noindex.
//
// The pages are the client's own (target pages and top pages), but the scanning is still linear-time and bounded like
// companion/checks.mjs's: no regex that can backtrack over a whole document, nothing that grows with the number of tags.
// ---------------------------------------------------------------------------

const isBoundary = (c) => c === 32 || c === 9 || c === 10 || c === 12 || c === 13 || c === 47 || c === 62;

/** Every `<name …>` opening tag in document order: { start, end, attrs }. `lower` is html.toLowerCase(). */
function* openTags(html, lower, name) {
  const needle = `<${name}`;
  let i = 0;
  for (;;) {
    const at = lower.indexOf(needle, i);
    if (at === -1) return;
    if (!isBoundary(lower.charCodeAt(at + needle.length))) {
      i = at + needle.length;
      continue;
    }
    // The end of the tag: the first > outside quotes.
    let j = at + needle.length;
    let quote = 0;
    for (; j < html.length; j++) {
      const c = html.charCodeAt(j);
      if (quote) {
        if (c === quote) quote = 0;
      } else if (c === 34 || c === 39) quote = c;
      else if (c === 62) break;
    }
    yield { start: at, end: Math.min(j + 1, html.length), attrs: html.slice(at + needle.length, j) };
    i = j + 1;
  }
}

const ATTR = (name) => new RegExp(`(?:^|\\s)${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i");
function attr(attrs, name) {
  const m = ATTR(name).exec(attrs);
  return m ? (m[2] ?? m[3] ?? m[4] ?? null) : null;
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", copy: "©", reg: "®", trade: "™", eacute: "é" };
export function decodeEntities(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === "#") {
      const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

function stripTags(s) {
  let out = "";
  let i = 0;
  for (;;) {
    const lt = s.indexOf("<", i);
    if (lt === -1) return out + s.slice(i);
    out += s.slice(i, lt);
    const gt = s.indexOf(">", lt);
    if (gt === -1) return out;
    out += " ";
    i = gt + 1;
  }
}

/** The html with whole `<name …>…</name>` blocks removed (linear). */
function removeBlocks(html, names) {
  let out = html;
  for (const name of names) {
    const lower = out.toLowerCase();
    const close = `</${name}`;
    let res = "";
    let i = 0;
    for (;;) {
      const at = lower.indexOf(`<${name}`, i);
      if (at === -1 || !isBoundary(lower.charCodeAt(at + name.length + 1))) {
        if (at !== -1) {
          res += out.slice(i, at + name.length + 1);
          i = at + name.length + 1;
          continue;
        }
        res += out.slice(i);
        break;
      }
      res += out.slice(i, at);
      const end = lower.indexOf(close, at);
      if (end === -1) break; // unclosed: drop the rest, as a browser would hide it
      const gt = lower.indexOf(">", end);
      i = gt === -1 ? out.length : gt + 1;
    }
    out = res;
  }
  return out;
}

const clean = (s) => decodeEntities(stripTags(String(s))).replace(/\s+/g, " ").trim();

/** The text between the first `<name …>` and its `</name>`. */
function firstElement(html, lower, name) {
  for (const t of openTags(html, lower, name)) {
    const end = lower.indexOf(`</${name}`, t.end);
    return html.slice(t.end, end === -1 ? Math.min(html.length, t.end + 200_000) : end);
  }
  return null;
}

function schemaTypes(html, lower) {
  const types = new Set();
  const visit = (v, depth) => {
    if (depth > 8 || types.size >= 50 || v == null) return;
    if (Array.isArray(v)) return void v.forEach((x) => visit(x, depth + 1));
    if (typeof v !== "object") return;
    const t = v["@type"];
    for (const x of Array.isArray(t) ? t : t ? [t] : []) if (typeof x === "string") types.add(x.slice(0, 60));
    for (const k of Object.keys(v)) if (k !== "@context" && k !== "@type") visit(v[k], depth + 1);
  };
  for (const t of openTags(html, lower, "script")) {
    if (!/ld\+json/i.test(attr(t.attrs, "type") ?? "")) continue;
    const end = lower.indexOf("</script", t.end);
    const body = html.slice(t.end, end === -1 ? Math.min(html.length, t.end + 500_000) : end);
    try {
      visit(JSON.parse(body), 0);
    } catch {
      /* not valid JSON-LD: a page with broken schema simply lists nothing from this block */
    }
  }
  return [...types].sort();
}

const hostKey = (h) => h.toLowerCase().replace(/^www\./, "");

/**
 * @param {string} html
 * @param {string} pageUrl  the address the page was fetched from (after redirects)
 */
export function extractPageFacts(html, pageUrl) {
  const text = String(html ?? "");
  const lower = text.toLowerCase();
  const base = new URL(pageUrl);

  const title = clean(firstElement(text, lower, "title") ?? "") || null;
  let meta = null;
  let noindex = false;
  for (const t of openTags(text, lower, "meta")) {
    const name = (attr(t.attrs, "name") ?? "").toLowerCase();
    if (name === "description" && meta === null) meta = clean(attr(t.attrs, "content") ?? "") || null;
    if (name === "robots" || name === "googlebot") if (/noindex/i.test(attr(t.attrs, "content") ?? "")) noindex = true;
  }
  const h1Html = firstElement(text, lower, "h1");
  const h1 = h1Html == null ? null : clean(h1Html) || null;
  let h1Count = 0;
  for (const _ of openTags(text, lower, "h1")) h1Count++;

  let canonical = null;
  for (const t of openTags(text, lower, "link")) {
    if (!(attr(t.attrs, "rel") ?? "").toLowerCase().split(/\s+/).includes("canonical")) continue;
    const href = attr(t.attrs, "href");
    if (!href) continue;
    try {
      canonical = new URL(decodeEntities(href), base).href;
    } catch {
      canonical = href;
    }
    break;
  }

  // Words of the main content: <main>, else <article>, else the body, without scripts, styles and the like.
  const body = firstElement(text, lower, "main") ?? firstElement(text, lower, "article") ?? firstElement(text, lower, "body") ?? text;
  const visible = decodeEntities(stripTags(removeBlocks(body, ["script", "style", "noscript", "svg", "template", "iframe"])));
  const words = (visible.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).length;

  // Internal links: distinct pages on the same site (any part of the document), not counting the page itself or fragments.
  const pages = new Set();
  const here = `${hostKey(base.hostname)}${base.pathname.replace(/\/+$/, "")}${base.search}`;
  for (const t of openTags(text, lower, "a")) {
    const href = attr(t.attrs, "href");
    if (!href || /^(#|mailto:|tel:|javascript:|sms:|data:)/i.test(href.trim())) continue;
    try {
      const u = new URL(decodeEntities(href.trim()), base);
      if (u.protocol !== "http:" && u.protocol !== "https:") continue;
      if (hostKey(u.hostname) !== hostKey(base.hostname)) continue;
      const key = `${hostKey(u.hostname)}${u.pathname.replace(/\/+$/, "")}${u.search}`;
      if (key !== here) pages.add(key);
      if (pages.size >= 5000) break;
    } catch {
      /* not a link we can read */
    }
  }

  return { title, meta, h1, h1Count, words, schema: schemaTypes(text, lower), canonical, internalLinks: pages.size, noindex };
}

// --- what counts as a change -------------------------------------------------------------------------------------------------

/** field → the kind a logged change of that sort has (lib/timeline/changeKinds.ts). */
export const FIELD_KIND = { title: "title", meta: "meta", h1: "content", content: "content", schema: "schema", "internal-links": "internal-links", canonical: "technical", noindex: "technical", redirect: "technical", gone: "technical" };

const norm = (v) => (v == null ? "" : String(v).replace(/\s+/g, " ").trim());
const show = (v, n = 160) => (v == null || v === "" ? "(none)" : norm(v).length > n ? `${norm(v).slice(0, n - 1)}…` : norm(v));

/**
 * The changes between two successful reads of a page: [{ field, before, after, summary }].
 * A title, meta description, H1, canonical or noindex flag that differs; schema types added or removed; the visible word count
 * moving by 20% and 50 words; the internal links moving by 10% and 3 pages. Small drifts (a date in the footer, a related-posts
 * widget) are not changes.
 */
export function diffFacts(prev, next, where = "") {
  if (!prev || !next) return [];
  const at = where ? ` on ${where}` : "";
  const out = [];
  const textField = (field, label, a, b) => {
    if (norm(a) !== norm(b)) out.push({ field, before: a ?? null, after: b ?? null, summary: `${label} changed${at}: ${show(a)} → ${show(b)}` });
  };
  textField("title", "Title", prev.title, next.title);
  textField("meta", "Meta description", prev.meta, next.meta);
  textField("h1", "H1", prev.h1, next.h1);
  textField("canonical", "Canonical", prev.canonical, next.canonical);
  if (!!prev.noindex !== !!next.noindex) out.push({ field: "noindex", before: prev.noindex ? "noindex" : "indexable", after: next.noindex ? "noindex" : "indexable", summary: `Page is now ${next.noindex ? "noindex" : "indexable"}${at}` });
  const a = new Set(prev.schema ?? []);
  const b = new Set(next.schema ?? []);
  const added = [...b].filter((t) => !a.has(t));
  const removed = [...a].filter((t) => !b.has(t));
  if (added.length || removed.length) out.push({ field: "schema", before: [...a].join(", ") || null, after: [...b].join(", ") || null, summary: `Schema changed${at}:${added.length ? ` added ${added.join(", ")}` : ""}${removed.length ? ` removed ${removed.join(", ")}` : ""}` });
  const dw = next.words - prev.words;
  if (Math.abs(dw) >= Math.max(50, prev.words * 0.2)) out.push({ field: "content", before: String(prev.words), after: String(next.words), summary: `Content ${dw > 0 ? "grew" : "shrank"}${at}: ${prev.words} → ${next.words} words` });
  const dl = next.internalLinks - prev.internalLinks;
  if (Math.abs(dl) >= Math.max(3, prev.internalLinks * 0.1)) out.push({ field: "internal-links", before: String(prev.internalLinks), after: String(next.internalLinks), summary: `Internal links ${dl > 0 ? "went up" : "went down"}${at}: ${prev.internalLinks} → ${next.internalLinks}` });
  return out;
}

// --- robots.txt, read for this watcher ---------------------------------------------------------------------------------------

function ruleMatches(path, rule) {
  let r = String(rule);
  const anchored = r.endsWith("$");
  if (anchored) r = r.slice(0, -1);
  const parts = r.split("*");
  if (!path.startsWith(parts[0])) return false;
  let pos = parts[0].length;
  if (parts.length === 1) return anchored ? pos === path.length : true;
  for (let k = 1; k < parts.length; k++) {
    const part = parts[k];
    if (k === parts.length - 1 && anchored) return path.length - part.length >= pos && path.endsWith(part);
    const at = path.indexOf(part, pos);
    if (at === -1) return false;
    pos = at + part.length;
  }
  return true;
}

/**
 * May `path` be fetched by an agent called one of `agents` (most specific group wins; `*` otherwise)? An empty or unreadable
 * robots.txt allows everything; the longest matching rule wins and Allow beats Disallow on a tie.
 */
/**
 * A read that is not the page: a bot challenge, a maintenance or error page, a suspended account (all answer 200 often enough), or a page
 * that suddenly lost almost all its words. Recording it would write title, meta, content and schema "changes", then the same again the
 * week the site is back, and take the page's keywords out of every comparison for months. Returns why, or null when it looks real.
 */
const NOT_THE_PAGE = /\b(just a moment|attention required|access denied|checking your browser|verify(ing)? (that )?you are (a )?human|are you a robot|captcha|ddos protection|under maintenance|down for maintenance|maintenance mode|temporarily unavailable|service unavailable|bad gateway|gateway time-?out|account (has been )?suspended|website (is )?(suspended|expired)|domain (has )?expired|403 forbidden|404 not found|page not found|internal server error|error establishing a database connection|coming soon)\b/i;
export function notThePage(facts, prev = null) {
  const head = `${facts?.title ?? ""} | ${facts?.h1 ?? ""}`;
  const m = head.match(NOT_THE_PAGE);
  // Only when the page itself was not already titled so (a real "Coming soon" page stays what it is).
  if (m && !(prev && NOT_THE_PAGE.test(`${prev.title ?? ""} | ${prev.h1 ?? ""}`))) return `looks like a block or error page ("${m[0]}")`;
  if (prev && prev.words >= 150 && facts.words < prev.words * 0.2) return `almost all the words went (${prev.words} → ${facts.words}): read again next time before calling it a change`;
  return null;
}

export function robotsAllows(txt, path, agents = ["ranklens-pagewatch", "ranklens"]) {
  const groups = [];
  let cur = null;
  let lastAgent = false;
  for (let line of String(txt ?? "").slice(0, 500 * 1024).split(/\r?\n/)) {
    line = line.replace(/#.*$/, "").trim();
    const idx = line.indexOf(":");
    if (!line || idx === -1) continue;
    const field = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (field === "user-agent") {
      if (!lastAgent || !cur) groups.push((cur = { agents: [], allow: [], disallow: [] }));
      cur.agents.push(value.toLowerCase());
      lastAgent = true;
    } else if (field === "allow" || field === "disallow") {
      if (!cur) groups.push((cur = { agents: ["*"], allow: [], disallow: [] }));
      (field === "allow" ? cur.allow : cur.disallow).push(value);
      lastAgent = false;
    } else lastAgent = false;
  }
  const mine = groups.filter((g) => g.agents.some((a) => agents.some((x) => a !== "*" && (a === x || x.startsWith(a)))));
  const use = mine.length ? mine : groups.filter((g) => g.agents.includes("*"));
  let dis = -1;
  let allow = -1;
  for (const g of use) {
    for (const d of g.disallow) if (d !== "" && ruleMatches(path, d)) dis = Math.max(dis, d.length);
    for (const a of g.allow) if (a !== "" && ruleMatches(path, a)) allow = Math.max(allow, a.length);
  }
  return !(dis > -1 && dis > allow);
}
