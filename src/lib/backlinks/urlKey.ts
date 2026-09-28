// ---------------------------------------------------------------------------
// URL keys for backlink matching: `host/path?query` with the scheme, one
// leading "www.", tracking params and empty params dropped (canonicalUrlKey),
// and a looser form for fuzzy matching (lenientUrlKey).
//
// Moved out of canonical.ts unchanged, so code that cannot load the browser
// app's imports (the MCP server, through Node's type stripping) keys a URL
// exactly the way the importer did. Pure: no imports.
// ---------------------------------------------------------------------------

// --- Tracking-param filter --------------------------------------------------

/** Prefix-matched tracking params (case-insensitive on the lowercased key). */
const TRACKING_PREFIXES = ["utm_", "_hs", "mc_", "pk_", "mtm_"];
/** Exact-match tracking params. */
const TRACKING_EXACT = new Set([
  "gclid",
  "dclid",
  "gbraid",
  "wbraid",
  "fbclid",
  "msclkid",
  "twclid",
  "igshid",
  "yclid",
  "ref",
  "ref_src",
  "spm",
  "srsltid",
]);

function isTrackingParam(lowerKey: string): boolean {
  if (TRACKING_EXACT.has(lowerKey)) return true;
  return TRACKING_PREFIXES.some((p) => lowerKey.startsWith(p));
}

// --- Helpers ----------------------------------------------------------------

/** Strip surrounding quotes and angle brackets, then trim. */
export function unwrap(raw: string): string {
  return String(raw ?? "")
    .trim()
    .replace(/^[<"']+/, "")
    .replace(/[>"']+$/, "")
    .trim();
}

export const SCHEME_RE = /^[a-z][a-z0-9+.-]*:\/\//i;
/** A leading "scheme:" — but not "host:8080", where the colon starts a port. */
const ANY_SCHEME_RE = /^([a-z][a-z0-9+.-]*):(?!\d)/i;

/** Parse a raw string into a URL, prepending https:// when scheme-less. Null on failure or non-http(s). */
export function parseUrl(raw: string): URL | null {
  // Tabs and newlines first: the URL parser ignores them, so "java\tscript:"
  // is javascript: to it and to a browser alike.
  let s = unwrap(raw).replace(/[\t\n\r]/g, "");
  if (!s) return null;
  // A scheme written WITHOUT "//" used to be taken for a bare host: https:// went
  // in front, "javascript:/**/alert(1)" parsed as host "javascript" plus an empty
  // port, the row was kept, and its raw value became a link someone could click.
  // "mailto:a@b.com" came out as "b.com/" the same way. Anything with a scheme
  // other than http(s) is refused; "https:/x.com" still parses, as it always did.
  const scheme = ANY_SCHEME_RE.exec(s);
  if (scheme && !/^https?$/i.test(scheme[1])) return null;
  if (!scheme && !SCHEME_RE.test(s)) s = "https://" + s;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  return u;
}

/** Host, lowercased ASCII, one leading "www." stripped, trailing dot stripped. */
export function hostForKey(u: URL): string {
  return u.hostname.replace(/\.$/, "").replace(/^www\./, "");
}

/** Canonicalize the path: uppercase %-triplets, collapse slashes, strip trailing slash (case preserved). */
function pathForKey(u: URL): string {
  let path = u.pathname.replace(/%[0-9a-fA-F]{2}/g, (m) => m.toUpperCase());
  path = path.replace(/\/{2,}/g, "/");
  if (path !== "/") path = path.replace(/\/+$/, "");
  return path === "" ? "/" : path;
}

/** Rebuild the query: drop tracking + empty-valued params, sort the rest by "key=value". */
function queryForKey(u: URL): string {
  if (!u.search) return "";
  const params: string[] = [];
  for (const part of u.search.slice(1).split("&")) {
    if (!part) continue;
    const eq = part.indexOf("=");
    const key = eq === -1 ? part : part.slice(0, eq);
    const val = eq === -1 ? "" : part.slice(eq + 1);
    if (val === "") continue; // drop empty-valued
    if (isTrackingParam(key.toLowerCase())) continue;
    params.push(key + "=" + val);
  }
  if (params.length === 0) return "";
  params.sort();
  return "?" + params.join("&");
}

// --- Public: URL keys -------------------------------------------------------

/**
 * Strict canonical key: `host[:port]/path[?query]` (scheme dropped, fragment
 * dropped). Null when the input isn't a parseable http(s) URL.
 */
export function canonicalUrlKey(raw: string): string | null {
  const u = parseUrl(raw);
  if (!u) return null;
  const host = hostForKey(u);
  const port = u.port ? ":" + u.port : "";
  return host + port + pathForKey(u) + queryForKey(u);
}

/**
 * Lenient key (match tier 3): strict key with the query dropped, path
 * lowercased, and a trailing /index.(htm|html|php) removed.
 */
export function lenientUrlKey(raw: string): string | null {
  const strict = canonicalUrlKey(raw);
  if (strict === null) return null;
  const q = strict.indexOf("?");
  let key = (q === -1 ? strict : strict.slice(0, q)).toLowerCase();
  key = key.replace(/\/index\.(html?|php)$/i, "");
  return key;
}
