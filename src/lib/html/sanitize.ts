// ---------------------------------------------------------------------------
// The one HTML sanitizer for press releases and link articles (docs/PR-EDITOR-PLAN.md).
//
// The editor's HTML is what goes to a distribution service or a blog's owner, and what the app
// shows back, so it is cleaned in every place it is written: in the browser before a save, in
// the MCP before a write, and on the server for every vault write (guards.ts refuses a changed
// row whose HTML is not already clean). The same code runs in all three: no DOM, no
// dependencies, erasable TypeScript only (the server loads it straight from src/).
//
// It rebuilds the HTML from tokens, so the output is always well formed: only the tags and
// attributes below survive, attributes come out in one fixed order with escaped values, and
// every tag is closed. Idempotent: sanitizing clean HTML returns it unchanged.
//
//   allowed tags    p br h2 h3 h4 strong em u s ul ol li blockquote hr a figure figcaption img
//                   table thead tbody tr th td div span footer iframe
//   links           http, https, mailto, tel only; rel limited to nofollow sponsored ugc noopener noreferrer
//   images          the file store only (/api/files/<sha256>); never an outside URL, data: or javascript:
//   iframes         only Google Maps embeds and YouTube embeds (IFRAME_HOSTS); everything else is dropped
// ---------------------------------------------------------------------------

/** Where an iframe may come from. The app's CSP (server/csp.mjs, frame-src) lists the same hosts. */
export const IFRAME_HOSTS: { host: string; path: RegExp; kind: "map" | "video" }[] = [
  { host: "www.google.com", path: /^\/maps(\/|$)/, kind: "map" },
  { host: "maps.google.com", path: /^\/maps(\/|$)/, kind: "map" },
  { host: "www.youtube.com", path: /^\/embed\//, kind: "video" },
  { host: "www.youtube-nocookie.com", path: /^\/embed\//, kind: "video" },
];

export const LINK_RELS = ["nofollow", "sponsored", "ugc", "noopener", "noreferrer"] as const;
export const ANCHOR_TYPES = ["exact", "partial", "branded", "naked", "generic", "other"] as const;
export const BLOCK_KINDS = ["nap", "about", "contact", "cta", "faq", "pullquote", "embed"] as const;
/** The classes the editor's blocks use; any other class is dropped. */
export const ALLOWED_CLASSES = ["rl-block", "rl-nap", "rl-about", "rl-contact", "rl-cta", "rl-faq", "rl-pullquote", "rl-embed", "rl-img", "rl-credit", "rl-attrib", "rl-button"] as const;

const BLOCKS_BY_KIND = new Set<string>(BLOCK_KINDS);
const CLASSES = new Set<string>(ALLOWED_CLASSES);
const SIZES = new Set(["full", "half"]);
const ALIGNS = new Set(["left", "center", "right"]);
const SHA = /^[0-9a-f]{64}$/;
/** Tags that are renamed rather than dropped. */
const RENAME: Record<string, string> = { b: "strong", i: "em", strike: "s", del: "s", h1: "h2", h5: "h4", h6: "h4" };
const VOID = new Set(["br", "hr", "img"]);
const ALLOWED = new Set(["p", "br", "h2", "h3", "h4", "strong", "em", "u", "s", "ul", "ol", "li", "blockquote", "hr", "a", "figure", "figcaption", "img", "table", "thead", "tbody", "tr", "th", "td", "div", "span", "footer", "iframe"]);
/** Tags whose CONTENT goes with them (a dropped <script> must not leave its code as text). */
const DROP_WITH_CONTENT = new Set(["script", "style", "template", "noscript", "textarea", "title", "head", "svg", "math", "object", "applet", "select", "xmp", "plaintext", "noembed", "noframes", "iframe", "embed", "audio", "video", "canvas"]);
const MAX_DEPTH = 60;

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** Entities decoded the way an attribute value is read: the five basics plus numeric references. */
export function decodeAttr(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);?/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? Number.parseInt(e.slice(2), 16) : Number.parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : "";
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}

const escAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const ENTITY = /^&(#\d{1,7}|#x[0-9a-f]{1,6}|[a-z][a-z0-9]{1,31});/i;

/** Text between tags: stray '<' '>' and bare '&' escaped, real entities kept. */
function escText(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "<") out += "&lt;";
    else if (c === ">") out += "&gt;";
    else if (c === "&") out += ENTITY.test(s.slice(i, i + 40)) ? "&" : "&amp;";
    else if (c === "\u0000") continue;
    else out += c;
  }
  return out;
}

interface Attrs {
  [name: string]: string;
}

/** The attributes of one tag, names lower-cased, values entity-decoded. The first of a repeated name wins. */
function parseAttrs(src: string): Attrs {
  const out: Attrs = {};
  let i = 0;
  const n = src.length;
  while (i < n) {
    while (i < n && /[\s/]/.test(src[i])) i++;
    if (i >= n) break;
    let j = i;
    while (j < n && !/[\s"'<>/=]/.test(src[j])) j++;
    if (j === i) {
      i++; // a stray quote or '=': skip it
      continue;
    }
    const name = src.slice(i, j).toLowerCase();
    i = j;
    while (i < n && /\s/.test(src[i])) i++;
    let value = "";
    if (src[i] === "=") {
      i++;
      while (i < n && /\s/.test(src[i])) i++;
      const q = src[i];
      if (q === '"' || q === "'") {
        const end = src.indexOf(q, i + 1);
        value = src.slice(i + 1, end === -1 ? n : end);
        i = end === -1 ? n : end + 1;
      } else {
        let k = i;
        while (k < n && !/\s/.test(src[k])) k++;
        value = src.slice(i, k);
        i = k;
      }
    }
    if (!(name in out)) out[name] = decodeAttr(value);
  }
  return out;
}

/** The http(s) / mailto / tel URL a link may carry, or "" when it may not. */
export function safeLinkUrl(raw: string): string {
  const v = raw.replace(/[\u0000-\u0020\u007f-\u009f\u200b-\u200f\u2028\u2029\u2060\ufeff]/g, "");
  if (!v) return "";
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(v)?.[1]?.toLowerCase();
  if (!scheme || !["http", "https", "mailto", "tel"].includes(scheme)) return "";
  if (scheme === "http" || scheme === "https") {
    try {
      const u = new URL(v);
      if (u.username || u.password) return "";
      return v.length > 2000 ? "" : raw.trim().replace(/[\u0000-\u001f\u007f]/g, "");
    } catch {
      return "";
    }
  }
  return v.length > 2000 ? "" : v;
}

/** A picture's source: the file store only (the app's CSP shows nothing else, and a release should not hot-link someone else's picture). */
export function safeImageUrl(raw: string): string {
  const v = raw.trim();
  return /^\/api\/files\/[0-9a-f]{64}$/.test(v) ? v : "";
}

/** An iframe's source when it is one of the allowed embeds (re-serialised), else "". */
export function safeEmbedUrl(raw: string): string {
  const v = raw.trim();
  if (/[\u0000-\x20\u007f-\u009f]/.test(v) || v.length > 2000) return "";
  try {
    const u = new URL(v);
    if (u.protocol !== "https:" || u.username || u.password || u.port) return "";
    return IFRAME_HOSTS.some((h) => h.host === u.hostname && h.path.test(u.pathname)) ? u.toString() : "";
  } catch {
    return "";
  }
}

/** What kind of embed a URL is, or null. */
export function embedKind(url: string): "map" | "video" | null {
  try {
    const u = new URL(url);
    return IFRAME_HOSTS.find((h) => h.host === u.hostname && h.path.test(u.pathname))?.kind ?? null;
  } catch {
    return null;
  }
}

const digits = (v: string | undefined, max: number) => (v && /^\d{1,4}$/.test(v.trim()) && Number(v) >= 1 && Number(v) <= max ? String(Number(v)) : "");
const cleanText = (v: string | undefined, max: number) => (v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const classes = (v: string | undefined) => [...new Set((v ?? "").split(/\s+/).filter((c) => CLASSES.has(c)))].join(" ");

/** `name="value"` pairs for the attributes that have a value, in the order given. */
const render = (pairs: [string, string | undefined][], flags: string[] = []) =>
  pairs
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => ` ${k}="${escAttr(v as string)}"`)
    .join("") + flags.map((f) => ` ${f}`).join("");

/** The opening tag for an allowed element, or null to drop the tag (its content stays). */
function openTag(tag: string, a: Attrs): string | null {
  switch (tag) {
    case "a": {
      const href = safeLinkUrl(a.href ?? "");
      if (!href) return null;
      const rels = new Set(
        (a.rel ?? "")
          .toLowerCase()
          .split(/\s+/)
          .filter((r) => (LINK_RELS as readonly string[]).includes(r)),
      );
      const newTab = (a.target ?? "").toLowerCase() === "_blank";
      if (newTab) rels.add("noopener");
      const rel = LINK_RELS.filter((r) => rels.has(r)).join(" ");
      const type = (ANCHOR_TYPES as readonly string[]).includes(a["data-anchor-type"] ?? "") ? a["data-anchor-type"] : "";
      return `<a${render([["href", href], ["rel", rel], ["target", newTab ? "_blank" : ""], ["title", cleanText(a.title, 200)], ["class", classes(a.class)], ["data-anchor-type", type]])}>`;
    }
    case "img": {
      const src = safeImageUrl(a.src ?? "");
      if (!src) return null;
      const file = SHA.test(a["data-file"] ?? "") ? a["data-file"] : /^\/api\/files\/([0-9a-f]{64})$/.exec(src)?.[1] ?? "";
      return `<img${render([["src", src], ["alt", cleanText(a.alt, 500)], ["title", cleanText(a.title, 200)], ["width", digits(a.width, 4000)], ["height", digits(a.height, 4000)], ["data-file", file], ["data-source", cleanText(a["data-source"], 300)], ["data-license", cleanText(a["data-license"], 300)]])}>`;
    }
    case "figure":
      return `<figure${render([["class", classes(a.class)], ["data-size", SIZES.has(a["data-size"] ?? "") ? a["data-size"] : ""], ["data-align", ALIGNS.has(a["data-align"] ?? "") ? a["data-align"] : ""], ["data-featured", a["data-featured"] === "true" ? "true" : ""]])}>`;
    case "div":
      return `<div${render([["class", classes(a.class)], ["data-block", BLOCKS_BY_KIND.has(a["data-block"] ?? "") ? a["data-block"] : ""], ["data-kind", ["gbp", "youtube", "directions", "map"].includes(a["data-kind"] ?? "") ? a["data-kind"] : ""]])}>`;
    case "blockquote":
    case "p":
    case "span":
    case "footer":
    case "ul":
    case "ol": {
      const cls = classes(a.class);
      if (tag === "span" && !cls) return null; // a bare <span> carries nothing
      return `<${tag}${render([["class", cls], ["data-block", tag === "blockquote" && BLOCKS_BY_KIND.has(a["data-block"] ?? "") ? a["data-block"] : ""]])}>`;
    }
    case "td":
    case "th":
      // A span of 1 is no span (the editor writes colspan="1" rowspan="1" on every cell).
      return `<${tag}${render([["colspan", digits(a.colspan, 20) === "1" ? "" : digits(a.colspan, 20)], ["rowspan", digits(a.rowspan, 20) === "1" ? "" : digits(a.rowspan, 20)]])}>`;
    case "iframe": {
      const src = safeEmbedUrl(a.src ?? "");
      if (!src) return null;
      return `<iframe${render(
        [
          ["src", src],
          ["title", cleanText(a.title, 200)],
          ["width", digits(a.width, 2000)],
          ["height", digits(a.height, 2000)],
          ["loading", "lazy"],
          ["referrerpolicy", "no-referrer-when-downgrade"],
          ["sandbox", "allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"],
        ],
        "allowfullscreen" in a ? ["allowfullscreen"] : [],
      )}>`;
    }
    default:
      return `<${tag}>`;
  }
}

/** Clean an HTML fragment. Anything that is not in the allow-list is removed; the result is well-formed. */
export function sanitizeHtml(input: unknown): string {
  const html = typeof input === "string" ? input : "";
  let out = "";
  const stack: string[] = [];
  const n = html.length;
  let i = 0;
  while (i < n) {
    const lt = html.indexOf("<", i);
    if (lt === -1) {
      out += escText(html.slice(i));
      break;
    }
    if (lt > i) out += escText(html.slice(i, lt));
    const next = html[lt + 1] ?? "";
    // comments, doctype, processing instructions: dropped
    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      i = end === -1 ? n : end + 3;
      continue;
    }
    if (next === "!" || next === "?") {
      const end = html.indexOf(">", lt + 2);
      i = end === -1 ? n : end + 1;
      continue;
    }
    // closing tag
    if (next === "/") {
      const m = /^<\/([a-zA-Z][a-zA-Z0-9-]*)[^>]*>/.exec(html.slice(lt, lt + 300));
      if (!m) {
        out += "&lt;";
        i = lt + 1;
        continue;
      }
      i = lt + m[0].length;
      let name = m[1].toLowerCase();
      name = RENAME[name] ?? name;
      const at = stack.lastIndexOf(name);
      if (at === -1) continue;
      while (stack.length > at) out += `</${stack.pop()}>`;
      continue;
    }
    // not a tag at all: "5 < 6"
    if (!/[a-zA-Z]/.test(next)) {
      out += "&lt;";
      i = lt + 1;
      continue;
    }
    // opening tag: name, then attributes up to the '>' that is not inside a quote
    const nameMatch = /^<([a-zA-Z][a-zA-Z0-9-]*)/.exec(html.slice(lt, lt + 80))!;
    const rawName = nameMatch[1].toLowerCase();
    let j = lt + nameMatch[0].length;
    let quote = "";
    for (; j < n; j++) {
      const c = html[j];
      if (quote) {
        if (c === quote) quote = "";
      } else if (c === '"' || c === "'") quote = c;
      else if (c === ">") break;
    }
    if (j >= n) {
      // an unterminated tag: its text is shown, never run
      out += escText(html.slice(lt));
      break;
    }
    const attrSrc = html.slice(lt + nameMatch[0].length, j);
    i = j + 1;
    const selfClosed = /\/\s*$/.test(attrSrc);
    const tag = RENAME[rawName] ?? rawName;
    if (DROP_WITH_CONTENT.has(rawName)) {
      if (!selfClosed) {
        // Searched in place (lastIndex), never on a copy of the rest: thousands of <script>s must not make this quadratic.
        const close = new RegExp(`</${rawName}[\\s>/]`, "ig");
        close.lastIndex = i;
        const m = close.exec(html);
        // an allowed iframe keeps its tag (its inside is dropped); every other one goes whole
        const attrs = parseAttrs(attrSrc);
        const open = rawName === "iframe" ? openTag("iframe", attrs) : null;
        if (open && stack.length < MAX_DEPTH) out += `${open}</iframe>`;
        if (!m) {
          i = n;
        } else {
          const end = html.indexOf(">", m.index);
          i = end === -1 ? n : end + 1;
        }
      } else if (rawName === "iframe") {
        const open = openTag("iframe", parseAttrs(attrSrc));
        if (open) out += `${open}</iframe>`;
      }
      continue;
    }
    if (!ALLOWED.has(tag)) continue;
    const open = openTag(tag, parseAttrs(attrSrc));
    if (open === null) continue;
    if (VOID.has(tag)) {
      out += open;
      continue;
    }
    if (stack.length >= MAX_DEPTH) continue;
    out += open;
    stack.push(tag);
  }
  while (stack.length) out += `</${stack.pop()}>`;
  // An empty paragraph (a stray Enter, or what inserting a block leaves behind) says nothing and only adds a blank line.
  let prev: string;
  do {
    prev = out;
    out = out.replace(/<p><\/p>/g, "");
  } while (out !== prev);
  return out;
}

/** True when the HTML is already clean (what the server asks of every row it stores). */
export const isCleanHtml = (html: unknown): boolean => typeof html !== "string" || sanitizeHtml(html) === html;
