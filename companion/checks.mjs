// RankLens companion — check implementations.
//
// Two jobs run here:
//   • live-check   — fetch each linking page, read its HTTP status + robots
//     signals, and confirm your link is still present (with its rel + anchor).
//   • index-check  — delegated to a SERP provider (see providers/); this file
//     only owns the URL normalization the providers reuse for matching.
//
// HTML is scanned with plain regex/string ops rather than a DOM library so the
// package installs with ZERO dependencies (no `npm install` step). Backlink
// pages are ordinary server-rendered HTML where `<a href>` / `<meta>` / `<link>`
// tags are literal in the markup, so a tolerant regex scan is sufficient; we
// never need to execute scripts or build a full DOM. See README "Why no deps".

// --- URL normalization ------------------------------------------------------
// Ported from the browser app's canonicalUrlKey (src/lib/backlinks/canonical.ts)
// so the companion and the app agree on what "the same URL" means: scheme is
// dropped (http and https are one link), a leading "www." is stripped, the
// fragment is dropped, tracking params are removed and the rest are sorted.

import zlib from "node:zlib";

const SCHEME_RE = /^[a-z][a-z0-9+.-]*:\/\//i;

const TRACKING_PREFIXES = ["utm_", "_hs", "mc_", "pk_", "mtm_"];
const TRACKING_EXACT = new Set([
  "gclid", "dclid", "gbraid", "wbraid", "fbclid", "msclkid", "twclid",
  "igshid", "yclid", "ref", "ref_src", "spm", "srsltid",
]);

function isTrackingParam(lowerKey) {
  if (TRACKING_EXACT.has(lowerKey)) return true;
  return TRACKING_PREFIXES.some((p) => lowerKey.startsWith(p));
}

/**
 * Normalize a URL to the deterministic key `host[:port]/path[?query]`.
 * Pass `base` to resolve a relative href against the page it was found on.
 * Returns null for anything that isn't a parseable http(s) URL.
 */
export function normalizeUrl(raw, base) {
  if (raw == null) return null;
  let s = String(raw).trim();
  if (!s) return null;
  let u;
  try {
    if (base) u = new URL(s, base);
    else u = new URL(SCHEME_RE.test(s) ? s : "https://" + s);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;

  const host = u.hostname.replace(/\.$/, "").replace(/^www\./, "").toLowerCase();
  const port = u.port ? ":" + u.port : "";

  let path = u.pathname.replace(/%[0-9a-fA-F]{2}/g, (m) => m.toUpperCase());
  path = path.replace(/\/{2,}/g, "/");
  if (path !== "/") path = path.replace(/\/+$/, "");
  if (path === "") path = "/";

  let query = "";
  if (u.search) {
    const params = [];
    for (const part of u.search.slice(1).split("&")) {
      if (!part) continue;
      const eq = part.indexOf("=");
      const key = eq === -1 ? part : part.slice(0, eq);
      const val = eq === -1 ? "" : part.slice(eq + 1);
      if (val === "") continue; // drop empty-valued
      if (isTrackingParam(key.toLowerCase())) continue;
      params.push(key + "=" + val);
    }
    if (params.length) {
      params.sort();
      query = "?" + params.join("&");
    }
  }
  return host + port + path + query;
}

// --- fetch helpers ----------------------------------------------------------

const UA = "RankLensCompanion/0.1 (+local link verification)";

async function fetchWithTimeout(url, opts, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

// --- HTML scanning (regex, zero-dependency) ---------------------------------

// The attribute must START a token — (^|whitespace) — not merely fall on a word
// boundary. "\b" treats the hyphen in data-type as a boundary, so asking for
// `type` matched `data-type`, and a script tag carrying both had its real type
// read from the wrong attribute and its JSON-LD skipped.
const ATTR_RE = (name) =>
  new RegExp("(?:^|\\s)" + name + "\\s*=\\s*(\"([^\"]*)\"|'([^']*)'|([^\\s>]+))", "i");

function attr(tag, name) {
  const m = ATTR_RE(name).exec(tag);
  if (!m) return null;
  return m[2] ?? m[3] ?? m[4] ?? null;
}

/** Join every <meta name="robots"|"googlebot"> content value found. */
function extractMetaRobots(html) {
  const re = /<meta\b[^>]*>/gi;
  const vals = [];
  let m;
  while ((m = re.exec(html))) {
    const name = (attr(m[0], "name") || "").toLowerCase();
    if (name === "robots" || name === "googlebot") {
      const c = attr(m[0], "content");
      if (c) vals.push(c.trim());
    }
  }
  return vals.length ? vals.join(", ") : undefined;
}

/** Absolute href of the first <link rel="canonical">, resolved against base. */
function extractCanonical(html, base) {
  const re = /<link\b[^>]*>/gi;
  let m;
  while ((m = re.exec(html))) {
    const rel = (attr(m[0], "rel") || "").toLowerCase().split(/\s+/);
    if (!rel.includes("canonical")) continue;
    const href = attr(m[0], "href");
    if (!href) continue;
    try {
      return new URL(href, base).toString();
    } catch {
      return href;
    }
  }
  return undefined;
}

/**
 * Scan anchors for each target URL. Returns one entry per target:
 * { targetUrl, found, rel[], anchorText? }. rel tokens are unioned and the
 * first non-empty anchor text wins when a target is linked more than once.
 * `found` is true only when the target's normalized key was actually matched
 * against an `<a href>` — a bare presence flag, never inferred from rel/anchor.
 */
function scanLinks(html, base, targets) {
  const acc = new Map(); // normalized target key -> { rel:Set, anchorText, seen }
  const keyByTarget = new Map(); // original target -> normalized key
  for (const t of targets) {
    const k = normalizeUrl(t);
    keyByTarget.set(t, k);
    if (k && !acc.has(k)) acc.set(k, { rel: new Set(), anchorText: undefined, seen: false });
  }

  if (html && acc.size) {
    const re = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
    let m;
    while ((m = re.exec(html))) {
      const href = attr(m[1], "href");
      if (!href) continue;
      const key = normalizeUrl(href, base);
      if (!key || !acc.has(key)) continue;
      const rec = acc.get(key);
      rec.seen = true;
      const relRaw = attr(m[1], "rel");
      if (relRaw) for (const tok of relRaw.trim().split(/\s+/)) if (tok) rec.rel.add(tok.toLowerCase());
      if (!rec.anchorText) {
        const text = m[2].replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
        if (text) rec.anchorText = text;
      }
    }
  }

  return targets.map((t) => {
    const key = keyByTarget.get(t);
    const rec = key ? acc.get(key) : null;
    const out = { targetUrl: t, found: !!(rec && rec.seen), rel: rec ? [...rec.rel] : [] };
    if (rec && rec.anchorText) out.anchorText = rec.anchorText;
    return out;
  });
}

// --- robots.txt (best-effort) -----------------------------------------------

function parseRobots(txt) {
  const groups = [];
  let cur = null;
  let lastWasAgent = false;
  for (let line of txt.split(/\r?\n/)) {
    line = line.replace(/#.*$/, "").trim();
    if (!line) continue;
    const idx = line.indexOf(":");
    if (idx === -1) continue;
    const field = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (field === "user-agent") {
      if (!lastWasAgent || !cur) {
        cur = { agents: [], allow: [], disallow: [] };
        groups.push(cur);
      }
      cur.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else if (field === "allow" || field === "disallow") {
      if (!cur) {
        cur = { agents: ["*"], allow: [], disallow: [] };
        groups.push(cur);
      }
      (field === "allow" ? cur.allow : cur.disallow).push(value);
      lastWasAgent = false;
    } else {
      lastWasAgent = false;
    }
  }
  return groups;
}

function ruleMatches(path, rule) {
  let re = "";
  for (const ch of rule) {
    if (ch === "*") re += ".*";
    else if (ch === "$") re += "$";
    else re += ch.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
  }
  try {
    return new RegExp("^" + re).test(path);
  } catch {
    return path.startsWith(rule.replace(/[*$].*/, ""));
  }
}

/** Longest-match Allow/Disallow for * and Googlebot groups. */
function isDisallowed(path, groups) {
  const relevant = groups.filter(
    (g) => g.agents.includes("*") || g.agents.includes("googlebot"),
  );
  let dis = -1;
  let allow = -1;
  for (const g of relevant) {
    for (const d of g.disallow) {
      if (d !== "" && ruleMatches(path, d)) dis = Math.max(dis, d.length);
    }
    for (const a of g.allow) {
      if (a !== "" && ruleMatches(path, a)) allow = Math.max(allow, a.length);
    }
  }
  return dis > -1 && dis > allow;
}

/**
 * Takes a URL object OR a string.
 *
 * It used to take only a URL object and read `.origin` off it. The newest
 * caller passed `target.href` — a string — so `.origin` was undefined, the
 * fetch went to "undefined/robots.txt", it threw, and the catch below turned
 * that into "not blocked". The schema scanner therefore performed no robots
 * check at all, silently, for its whole life. Accepting both shapes makes the
 * mistake unrepeatable rather than merely fixed once.
 */
async function robotsBlocked(pageUrl, timeoutMs) {
  try {
    const u = typeof pageUrl === "string" ? new URL(pageUrl) : pageUrl;
    const robotsUrl = u.origin + "/robots.txt";
    const res = await fetchWithTimeout(
      robotsUrl,
      { redirect: "follow", headers: { "user-agent": UA } },
      timeoutMs,
    );
    if (!res.ok) return false; // no usable robots.txt → not blocked
    const txt = await res.text();
    return isDisallowed(u.pathname || "/", parseRobots(txt));
  } catch {
    return false; // best-effort: never block on a robots fetch failure
  }
}

// --- politeness: per-host delay + concurrency -------------------------------

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/** Reserve the next allowed fetch slot for a host so requests stay spaced out. */
function makeHostGate(delayMs) {
  const nextAt = new Map();
  return async (host) => {
    const now = Date.now();
    const at = nextAt.get(host) || 0;
    const wait = Math.max(0, at - now);
    nextAt.set(host, Math.max(now, at) + delayMs);
    if (wait > 0) await sleep(wait);
  };
}

async function runPool(items, concurrency, worker) {
  let i = 0;
  const width = Math.max(1, Math.min(concurrency, items.length));
  const runners = Array.from({ length: width }, async () => {
    while (true) {
      const idx = i++;
      if (idx >= items.length) break;
      await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
}

// --- live-check -------------------------------------------------------------

async function liveCheckOne(item, settings, gate) {
  const pageUrl = item.pageUrl;
  const result = { id: item.id, pageUrl, fetchedAt: Date.now(), httpStatus: null, links: [] };
  const targets = Array.isArray(item.targetUrls) ? item.targetUrls.filter(Boolean) : [];

  let parsed;
  try {
    parsed = new URL(SCHEME_RE.test(pageUrl) ? pageUrl : "https://" + pageUrl);
  } catch {
    result.error = "Invalid page URL";
    return result; // never emit a false "link gone" on error → leave links []
  }

  if (settings.respectRobots !== false) {
    const blocked = await robotsBlocked(parsed, settings.timeoutMs);
    if (blocked) {
      result.robotsTxtBlocked = true;
      result.error = "Blocked by robots.txt";
      return result;
    }
  }

  await gate(parsed.host);

  let res;
  try {
    res = await fetchWithTimeout(
      parsed.toString(),
      { redirect: "follow", headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml,*/*" } },
      settings.timeoutMs,
    );
  } catch (e) {
    result.error = e && e.name === "AbortError" ? "Request timed out" : "Fetch failed: " + (e?.message || e);
    return result;
  }

  result.httpStatus = res.status;
  const xr = res.headers.get("x-robots-tag");
  if (xr) result.xRobotsTag = xr;
  if (res.url && normalizeUrl(res.url) !== normalizeUrl(parsed.toString())) {
    result.redirectedTo = res.url;
  }

  let html = "";
  const ctype = (res.headers.get("content-type") || "").toLowerCase();
  if (ctype.includes("html") || ctype === "") {
    try {
      html = await res.text();
    } catch {
      /* leave html empty; targets will report found:false honestly */
    }
  }

  if (html) {
    const mr = extractMetaRobots(html);
    if (mr) result.metaRobots = mr;
    const can = extractCanonical(html, res.url || parsed.toString());
    if (can) result.canonical = can;
  }

  result.links = scanLinks(html, res.url || parsed.toString(), targets);
  return result;
}

/**
 * Run a live-check batch. Calls onResult(result) as each item finishes so the
 * server can report progress. Resolves once every item is done.
 */
export async function runLiveCheck(items, settings = {}, onResult) {
  const cfg = {
    concurrency: clampInt(settings.concurrency, 4, 1, 16),
    perHostDelayMs: clampInt(settings.perHostDelayMs, 1000, 0, 60000),
    timeoutMs: clampInt(settings.timeoutMs, 15000, 1000, 120000),
    respectRobots: settings.respectRobots,
  };
  const gate = makeHostGate(cfg.perHostDelayMs);
  await runPool(items, cfg.concurrency, async (item) => {
    let result;
    try {
      result = await liveCheckOne(item, cfg, gate);
    } catch (e) {
      result = { id: item.id, pageUrl: item.pageUrl, fetchedAt: Date.now(), httpStatus: null, links: [], error: String(e?.message || e) };
    }
    if (onResult) onResult(result);
  });
}

function clampInt(v, dflt, min, max) {
  const n = Number(v);
  if (!Number.isFinite(n)) return dflt;
  return Math.max(min, Math.min(max, Math.round(n)));
}

// Exported only so a future unit test could exercise the scanner directly.
/**
 * Walk a URL's redirect chain hop by hop, recording every step.
 *
 * `redirect: "follow"` — what the live check uses — hands back only the final
 * URL, which answers "where does this land" and not "how". The how is the part
 * that matters when a redirect is about to be removed: a two-hop chain through a
 * domain you are retiring breaks differently from a direct hop, and a chain that
 * ends on a 404 is already broken today. So this is "manual" and does the
 * walking itself.
 *
 * HEAD first, GET on fallback: plenty of sites answer HEAD with 405 or lie about
 * it, and a redirect is cheap to read from a GET's headers. Nothing is charged
 * for any of this — it is ordinary HTTP, not a metrics API — so it can be re-run
 * as often as the operator likes.
 */
export async function traceRedirects(items, settings = {}, onResult) {
  const cfg = {
    concurrency: clampInt(settings.concurrency, 4, 1, 16),
    perHostDelayMs: clampInt(settings.perHostDelayMs, 500, 0, 60000),
    timeoutMs: clampInt(settings.timeoutMs, 15000, 1000, 120000),
    maxHops: clampInt(settings.maxHops, 10, 1, 20),
  };
  const gate = makeHostGate(cfg.perHostDelayMs);

  await runPool(items, cfg.concurrency, async (item) => {
    let result;
    try {
      result = await traceOne(item, cfg, gate);
    } catch (e) {
      result = { id: item.id, url: item.pageUrl, chain: [], error: String(e?.message || e) };
    }
    if (onResult) onResult(result);
  });
}

/**
 * A fetchable URL, as distinct from normalizeUrl's KEY.
 *
 * normalizeUrl returns "host/path" with the scheme stripped — right for
 * comparing and de-duplicating, useless for fetching. Conflating the two is
 * what made the first version of this tracer report every URL as unfetchable.
 */
function toFetchUrl(raw, base) {
  try {
    const u = base ? new URL(String(raw), base) : new URL(SCHEME_RE.test(String(raw).trim()) ? String(raw).trim() : "https://" + String(raw).trim());
    return u.protocol === "http:" || u.protocol === "https:" ? u : null;
  } catch {
    return null;
  }
}

async function traceOne(item, cfg, gate) {
  let current = toFetchUrl(item.pageUrl);
  const out = { id: item.id, url: current ? current.href : item.pageUrl, chain: [], checkedAt: Date.now() };
  if (!current) {
    out.error = "Not a URL we can fetch";
    return out;
  }

  // Keyed, not href-keyed: http->https and a trailing slash are the same stop on
  // the journey, and a loop that alternates between them is still a loop.
  const seen = new Set();

  for (let hop = 0; hop <= cfg.maxHops; hop++) {
    const key = normalizeUrl(current.href);
    if (key && seen.has(key)) {
      out.loop = true;
      break;
    }
    if (key) seen.add(key);

    await gate(current.host);

    let res;
    try {
      res = await fetchWithTimeout(
        current.href,
        { redirect: "manual", method: hop === 0 ? "HEAD" : "GET", headers: { "user-agent": UA } },
        cfg.timeoutMs,
      );
      // A refused HEAD says nothing about the redirect; ask again properly.
      if (res.status === 405 || res.status === 501) {
        res = await fetchWithTimeout(
          current.href,
          { redirect: "manual", method: "GET", headers: { "user-agent": UA } },
          cfg.timeoutMs,
        );
      }
    } catch (e) {
      out.error = e && e.name === "AbortError" ? "Request timed out" : "Fetch failed: " + (e?.message || e);
      break;
    }

    const location = res.headers.get("location");
    out.chain.push({ url: current.href, status: res.status, location: location || undefined });

    if (res.status >= 300 && res.status < 400 && location) {
      const next = toFetchUrl(location, current.href);
      if (!next) {
        out.error = "Redirect target is not a URL we can follow: " + location;
        break;
      }
      current = next;
      continue;
    }

    out.finalUrl = current.href;
    out.finalStatus = res.status;
    return out;
  }

  // Fell out: hop cap, loop, or an error mid-chain. Report how far it got.
  const last = out.chain[out.chain.length - 1];
  if (last) {
    const nxt = last.location ? toFetchUrl(last.location, last.url) : null;
    out.finalUrl = nxt ? nxt.href : last.url;
    out.finalStatus = last.status;
  }
  if (!out.loop && !out.error && out.chain.length > cfg.maxHops) {
    out.error = `Still redirecting after ${cfg.maxHops} hops`;
  }
  return out;
}


// --- sitemap discovery ------------------------------------------------------
//
// Finding every page on a client's site, so the rest of RankLens has something
// to attach facts to. Discovery only: this reads robots.txt and the sitemaps it
// points at, and does NOT fetch the pages themselves. That distinction is the
// whole safety story — a sitemap crawl is a handful of XML fetches with a known
// end, while a page crawl is unbounded work on a host that runs the app server
// in the same process.
//
// Sitemaps are read with the same tolerant regex approach as the HTML scanner
// above, for the same reason: zero dependencies. Well-formed XML is not assumed
// anywhere — plenty of generators emit sitemaps a strict parser would reject,
// and a strict parser failing means the operator sees nothing at all.

/**
 * Sitemap: lines from robots.txt.
 *
 * Deliberately separate from parseRobots rather than an extra field on it: that
 * function feeds the live-check's Allow/Disallow decisions, and changing its
 * return shape to carry something only the crawler wants would put proven code
 * at risk for no gain.
 */
function sitemapsFromRobots(txt) {
  const out = [];
  for (let line of String(txt).split(/\r?\n/)) {
    line = line.replace(/#.*$/, "").trim();
    const m = /^sitemap\s*:\s*(\S+)/i.exec(line);
    if (m) out.push(m[1]);
  }
  return out;
}

/** The five XML entities, plus numeric escapes. &amp; is last or it re-escapes. */
function decodeXmlEntities(s) {
  return String(s)
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, "&");
}

/**
 * Read a sitemap or a sitemap index.
 *
 * <loc> is matched inside its own <url>/<sitemap> block so a <lastmod> can only
 * ever pair with the URL it actually belongs to. If no blocks are recognised —
 * a generator using an odd namespace prefix, say — every bare <loc> is taken
 * instead, because a list of URLs with no dates still answers the question.
 */
function parseSitemap(xml) {
  const isIndex = /<sitemapindex[\s>]/i.test(xml);
  const blockRe = isIndex ? /<sitemap[\s>][\s\S]*?<\/sitemap\s*>/gi : /<url[\s>][\s\S]*?<\/url\s*>/gi;
  const entries = [];
  let m;
  while ((m = blockRe.exec(xml)) !== null) {
    const loc = /<loc>\s*([\s\S]*?)\s*<\/loc\s*>/i.exec(m[0]);
    if (!loc) continue;
    const lastmod = /<lastmod>\s*([\s\S]*?)\s*<\/lastmod\s*>/i.exec(m[0]);
    entries.push({ loc: decodeXmlEntities(loc[1].trim()), lastmod: lastmod ? lastmod[1].trim() : undefined });
  }
  if (entries.length === 0) {
    const locRe = /<loc>\s*([\s\S]*?)\s*<\/loc\s*>/gi;
    let l;
    while ((l = locRe.exec(xml)) !== null) entries.push({ loc: decodeXmlEntities(l[1].trim()) });
  }
  return { isIndex, entries };
}

/**
 * Fetch one sitemap as text, gunzipping when the body is gzip.
 *
 * The decision is made on the gzip magic number, not on the URL ending in .gz
 * and not on Content-Encoding: fetch() already undoes transport-level gzip, so
 * the only case left is a body that IS a .gz file, and its first two bytes are
 * the only thing that reliably says so.
 */
/**
 * Read a response body, stopping at a byte budget.
 *
 * `await resp.arrayBuffer()` and THEN checking the length is not a cap — the
 * whole body is in memory by the time the check runs, so a host serving a 2 GB
 * "sitemap" wins. Counting while reading is what actually bounds it.
 */
async function readCapped(resp, maxBytes) {
  const declared = Number(resp.headers.get("content-length") || 0);
  if (declared && declared > maxBytes) throw new Error(`Body declares ${declared} bytes, over the ${maxBytes} cap`);
  if (!resp.body) return Buffer.from(await resp.arrayBuffer());
  const chunks = [];
  let total = 0;
  for await (const chunk of resp.body) {
    total += chunk.length;
    if (total > maxBytes) throw new Error(`Body exceeded the ${maxBytes} byte cap`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function fetchSitemapText(url, cfg, gate) {
  await gate(url.host);
  let resp;
  try {
    resp = await fetchWithTimeout(
      url.href,
      { redirect: "follow", headers: { "user-agent": cfg.userAgent, accept: "application/xml,text/xml,*/*" } },
      cfg.timeoutMs,
    );
  } catch (e) {
    return { status: 0, text: null, error: String(e?.message || e) };
  }
  if (!resp.ok) return { status: resp.status, text: null, error: `HTTP ${resp.status}` };
  let buf;
  try {
    buf = await readCapped(resp, cfg.maxBytes);
  } catch (e) {
    return { status: resp.status, text: null, error: String(e?.message || e) };
  }
  if (buf[0] === 0x1f && buf[1] === 0x8b) {
    try {
      // maxOutputLength, because the cap above bounds the COMPRESSED bytes and
      // being much smaller is gzip's whole point. A few hundred KB of zeroes
      // inflates to gigabytes, and this process is also the app server.
      buf = zlib.gunzipSync(buf, { maxOutputLength: cfg.maxBytes });
    } catch (e) {
      return { status: resp.status, text: null, error: "Could not gunzip: " + String(e?.message || e) };
    }
  }
  return { status: resp.status, text: buf.toString("utf8") };
}

/** Same site as the root, treating www and the bare host as one. */
function sameSite(host, rootHost) {
  const a = String(host).toLowerCase().replace(/^www\./, "");
  const b = String(rootHost).toLowerCase().replace(/^www\./, "");
  return a === b;
}

/** Tried in order when robots.txt names no sitemap. Covers WordPress, Yoast,
 *  Rank Math, Webflow, Wix, Squarespace and Duda between them. */
const SITEMAP_GUESSES = [
  "/sitemap.xml",
  "/sitemap_index.xml",
  "/sitemap-index.xml",
  "/wp-sitemap.xml",
  "/sitemap/sitemap.xml",
  "/page-sitemap.xml",
];

async function discoverOne(item, cfg, gate) {
  const root = toFetchUrl(item.pageUrl);
  const out = {
    id: item.id,
    site: root ? root.origin : item.pageUrl,
    pages: [],
    sitemaps: [],
    robotsSitemaps: 0,
    offSite: 0,
    truncated: false,
    checkedAt: Date.now(),
  };
  if (!root) {
    out.error = "Not a URL we can fetch";
    return out;
  }

  const seenSitemap = new Set();
  const seenPage = new Set();
  let fetched = 0;

  // A plain queue rather than runPool: a sitemap index pushes more work as it is
  // read, and runPool iterates a fixed array. It is one host either way, so the
  // per-host gate would serialise these regardless.
  const drain = async (queue, quiet404) => {
    while (queue.length > 0) {
      if (fetched >= cfg.maxSitemaps) {
        out.truncated = true;
        return;
      }
      const { url, depth } = queue.shift();
      const key = normalizeUrl(url.href);
      if (!key || seenSitemap.has(key)) continue;
      seenSitemap.add(key);
      fetched++;

      const got = await fetchSitemapText(url, cfg, gate);
      const record = { url: url.href, status: got.status, urls: 0, index: false };
      if (!got.text) {
        // A guessed path that 404s is the normal case, not a failure to report.
        if (!(quiet404 && got.status === 404)) record.error = got.error;
        out.sitemaps.push(record);
        continue;
      }
      const { isIndex, entries } = parseSitemap(got.text);
      record.index = isIndex;
      if (isIndex) {
        if (depth < cfg.maxDepth) {
          for (const e of entries) {
            // maxSitemaps caps how many are FETCHED, not how many are QUEUED.
            // An index listing 200,000 children built that whole array in memory
            // before the fetch cap ever came up.
            if (queue.length + fetched >= cfg.maxSitemaps) { out.truncated = true; break; }
            const f = toFetchUrl(e.loc, url.href);
            if (f) queue.push({ url: f, depth: depth + 1 });
          }
        }
        record.urls = entries.length;
        out.sitemaps.push(record);
        continue;
      }
      for (const e of entries) {
        const f = toFetchUrl(e.loc, url.href);
        if (!f) continue;
        if (!sameSite(f.host, root.host)) {
          out.offSite++;
          continue;
        }
        const pk = normalizeUrl(f.href);
        if (!pk || seenPage.has(pk)) continue;
        if (out.pages.length >= cfg.maxUrls) {
          out.truncated = true;
          break;
        }
        seenPage.add(pk);
        out.pages.push({ url: f.href, urlKey: pk, lastmod: e.lastmod, sitemap: url.href });
        record.urls++;
      }
      out.sitemaps.push(record);
      if (out.truncated) return;
    }
  };

  // robots.txt first: a Sitemap: directive is the site telling us where its index
  // really lives, which beats guessing at paths.
  const fromRobots = [];
  const robots = await fetchSitemapText(new URL("/robots.txt", root.origin), cfg, gate);
  if (robots.text) {
    for (const u of sitemapsFromRobots(robots.text)) {
      const f = toFetchUrl(u, root.origin);
      if (f) fromRobots.push({ url: f, depth: 0 });
    }
    out.robotsSitemaps = fromRobots.length;
  }
  if (fromRobots.length > 0) await drain(fromRobots, false);

  // Falling back to the guesses even when robots.txt DID name sitemaps, because
  // it can name dead ones: Rank Math writes Sitemap: lines on install and they
  // keep pointing at a host or a path that later stops serving them. Trusting
  // robots.txt over the evidence would report a site as having no pages while
  // its sitemap sits at the very next path we would have tried.
  if (out.pages.length === 0 && !out.truncated) {
    await drain(SITEMAP_GUESSES.map((g) => ({ url: new URL(g, root.origin), depth: 0 })), true);
  }

  if (out.pages.length === 0 && !out.error) {
    out.error =
      out.robotsSitemaps > 0
        ? `robots.txt named ${out.robotsSitemaps} sitemap(s), but none of them served a page on this site — and nor did ${SITEMAP_GUESSES.length} common paths.`
        : `No sitemap found. Checked robots.txt and ${SITEMAP_GUESSES.length} common paths.`;
  }
  return out;
}

/**
 * Discover every page a site lists in its sitemaps.
 *
 * Sites run one at a time rather than through runPool. In practice a run is one
 * site, and the work per site is already serialised by the per-host gate, so a
 * pool would buy nothing and would make the caps harder to reason about.
 */
export async function discoverSitePages(items, settings = {}, onResult) {
  const cfg = {
    perHostDelayMs: clampInt(settings.perHostDelayMs, 300, 0, 60000),
    timeoutMs: clampInt(settings.timeoutMs, 20000, 1000, 120000),
    maxSitemaps: clampInt(settings.maxSitemaps, 50, 1, 500),
    maxUrls: clampInt(settings.maxUrls, 5000, 1, 50000),
    maxDepth: clampInt(settings.maxDepth, 3, 1, 5),
    maxBytes: clampInt(settings.maxBytes, 20 * 1024 * 1024, 1024, 64 * 1024 * 1024),
    userAgent: typeof settings.userAgent === "string" && settings.userAgent ? settings.userAgent : "RankLensBot/1.0",
  };
  const gate = makeHostGate(cfg.perHostDelayMs);
  for (const item of items) {
    let result;
    try {
      result = await discoverOne(item, cfg, gate);
    } catch (e) {
      result = { id: item.id, site: item.pageUrl, pages: [], sitemaps: [], checkedAt: Date.now(), error: String(e?.message || e) };
    }
    if (onResult) onResult(result);
  }
}


// --- reading the schema a page already publishes ----------------------------

/**
 * Pull every JSON-LD block out of a page's HTML.
 *
 * Same tolerant-regex approach as the rest of this file, and for the same
 * reason: zero dependencies. A <script type="application/ld+json"> body is
 * literal text in server-rendered markup, so no DOM is needed to find it.
 *
 * Invalid JSON is REPORTED, never skipped. A block a parser chokes on is a block
 * Google also chokes on, and silently dropping it would hide the most severe
 * problem a page can have behind a clean-looking report.
 */
function extractJsonLd(html) {
  const out = [];
  // Commented-out markup is not live markup. A page carrying an old block inside
  // <!-- --> was read as real, which manufactured drift findings between a
  // page's actual entity and one nobody publishes.
  const text = String(html).replace(/<!--[\s\S]*?-->/g, "");
  const lower = text.toLowerCase();

  // Scanned with indexOf rather than a lazy regex. `<script\b([^>]*)>([\s\S]*?)`
  // backtracks quadratically on a page with many script tags and one unclosed,
  // and this runs in the same process as the app server — one page at the size
  // cap could hang the whole host, not merely the scan.
  let i = 0;
  while (out.length < 50) {
    const open = lower.indexOf("<script", i);
    if (open === -1) break;
    const gt = text.indexOf(">", open);
    if (gt === -1) break;
    const close = lower.indexOf("</script", gt);
    if (close === -1) break;
    const attrs = text.slice(open + 7, gt);
    const body = text.slice(gt + 1, close).trim();
    i = close + 8;

    if (!/ld\+json/i.test(attr("<x " + attrs + ">", "type") || "")) continue;
    if (!body) continue;
    try {
      out.push({ ok: true, node: JSON.parse(body) });
    } catch (e) {
      out.push({ ok: false, error: String(e?.message || e), excerpt: body.slice(0, 200) });
    }
  }
  return out;
}

/**
 * Fetch pages and return the JSON-LD each one publishes.
 *
 * Read-only and free — ordinary HTTP against the operator's own client sites,
 * through the same host gate and pool the other checks use, so a scan of 60
 * pages stays polite and cannot starve the app server it shares a process with.
 */
export async function scanPageSchema(items, settings = {}, onResult) {
  const cfg = {
    concurrency: clampInt(settings.concurrency, 3, 1, 8),
    perHostDelayMs: clampInt(settings.perHostDelayMs, 400, 0, 60000),
    timeoutMs: clampInt(settings.timeoutMs, 20000, 1000, 120000),
    maxBytes: clampInt(settings.maxBytes, 4 * 1024 * 1024, 1024, 32 * 1024 * 1024),
    userAgent: typeof settings.userAgent === "string" && settings.userAgent ? settings.userAgent : "RankLensBot/1.0",
  };
  const gate = makeHostGate(cfg.perHostDelayMs);

  await runPool(items, cfg.concurrency, async (item) => {
    const result = { id: item.id, url: item.pageUrl, blocks: [], checkedAt: Date.now() };
    const target = toFetchUrl(item.pageUrl);
    if (!target) {
      result.error = "Not a URL we can fetch";
      if (onResult) onResult(result);
      return;
    }
    try {
      // robots.txt, like every other page fetcher in this file. These are the
      // operator's own clients, but a crawler that ignores robots on its own
      // authority is not one to run from a shared host.
      if (await robotsBlocked(target, cfg.timeoutMs)) {
        result.error = "robots.txt disallows fetching this page";
        if (onResult) onResult(result);
        return;
      }
      await gate(target.host);
      const resp = await fetchWithTimeout(
        target.href,
        { redirect: "follow", headers: { "user-agent": cfg.userAgent, accept: "text/html,*/*" } },
        cfg.timeoutMs,
      );
      result.status = resp.status;
      result.finalUrl = resp.url || target.href;
      if (!resp.ok) {
        result.error = `HTTP ${resp.status}`;
      } else {
        const buf = await readCapped(resp, cfg.maxBytes);
        result.blocks = extractJsonLd(buf.toString("utf8"));
      }
    } catch (e) {
      result.error = String(e?.message || e);
    }
    if (onResult) onResult(result);
  });
}

export const __test = { scanLinks, extractMetaRobots, extractCanonical, parseRobots, isDisallowed, traceOne, parseSitemap, sitemapsFromRobots, decodeXmlEntities, sameSite, discoverOne, extractJsonLd };
