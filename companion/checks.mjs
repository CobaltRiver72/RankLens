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

const ATTR_RE = (name) =>
  new RegExp("\\b" + name + "\\s*=\\s*(\"([^\"]*)\"|'([^']*)'|([^\\s>]+))", "i");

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

async function robotsBlocked(pageUrl, timeoutMs) {
  try {
    const robotsUrl = pageUrl.origin + "/robots.txt";
    const res = await fetchWithTimeout(
      robotsUrl,
      { redirect: "follow", headers: { "user-agent": UA } },
      timeoutMs,
    );
    if (!res.ok) return false; // no usable robots.txt → not blocked
    const txt = await res.text();
    return isDisallowed(pageUrl.pathname || "/", parseRobots(txt));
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

export const __test = { scanLinks, extractMetaRobots, extractCanonical, parseRobots, isDisallowed, traceOne };
