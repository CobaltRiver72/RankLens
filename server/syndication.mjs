// Syndication checks, the fetching side: for each syndicated URL, one 404
// CONTROL TEST per host (a made-up page on the same host: does it say 404?),
// then the page check itself. The judgement is src/lib/pr/syndication.ts.
//
// The server fetches addresses a user pasted, so every hop (the first request
// and each redirect) must resolve to a public address: a pasted
// http://169.254.169.254/ or a redirect into the LAN is refused, not fetched.
//
// The page check (is our link in it?) is injected as `checkLink`, which is
// `checkPlacement` once it lives in its shared module (round 7, session D);
// nothing here imports the MCP.
import dns from "node:dns/promises";
import net from "node:net";
import { classifyControl, controlUrl, hostOf, judgeSyndication } from "../src/lib/pr/syndication.ts";
import { templateFingerprint } from "../src/lib/pr/template.ts";

const UA = "Mozilla/5.0 (compatible; RankLens link check)";
const MAX_HOPS = 4;

/** True for loopback, private, link-local, CGNAT, multicast, unspecified and IPv4-mapped-private addresses. */
export function isPrivateAddress(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    if (v === "::" || v === "::1") return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v);
    if (mapped) return isPrivateAddress(mapped[1]);
    return /^f[cd]/.test(v) || /^fe[89ab]/.test(v) || /^ff/.test(v);
  }
  return true;
}

/** Throws unless the URL is http(s) and its host resolves only to public addresses. */
export async function assertPublicUrl(url, { lookup = (h) => dns.lookup(h, { all: true }) } = {}) {
  let u;
  try {
    u = new URL(url);
  } catch {
    throw new Error("not a web address");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("only http and https addresses are fetched");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(host)) {
    if (isPrivateAddress(host)) throw new Error("private address refused");
    return;
  }
  if (/(^|\.)(localhost|local|internal|lan|home|corp)$/i.test(host)) throw new Error("private host refused");
  const addrs = await lookup(host);
  if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address))) throw new Error("private address refused");
}

/**
 * GET with redirects followed by hand, so each hop is checked. Returns
 * { statusCode, finalUrl, hops } or { statusCode: null, error }.
 */
async function getFollowing(url, { fetchImpl, timeoutMs, guard }) {
  let current = url;
  for (let hops = 0; hops <= MAX_HOPS; hops++) {
    try {
      await guard(current);
      const r = await fetchImpl(current, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
        headers: { "user-agent": UA, accept: "text/html,*/*" },
      });
      r.body?.cancel?.().catch?.(() => {});
      const loc = r.headers?.get?.("location");
      if (r.status >= 300 && r.status < 400 && loc) {
        current = new URL(loc, current).href;
        continue;
      }
      return { statusCode: r.status, finalUrl: current, hops };
    } catch (e) {
      return { statusCode: null, finalUrl: current, hops, error: String(e?.message || e) };
    }
  }
  return { statusCode: null, finalUrl: current, hops: MAX_HOPS, error: "too many redirects" };
}

/** The 404 control test for one syndicated URL's host. Never throws. */
export async function controlTest(url, { fetchImpl = fetch, timeoutMs = 15_000, guard = assertPublicUrl, now = Date.now } = {}) {
  const host = hostOf(url);
  const cUrl = controlUrl(url);
  const r = await getFollowing(cUrl, { fetchImpl, timeoutMs, guard });
  const result = classifyControl({ host, controlUrl: cUrl, statusCode: r.statusCode, finalUrl: r.finalUrl, hops: r.hops, checkedAt: now() });
  return r.error ? { ...result, note: `${result.note} (${r.error})` } : result;
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i], i);
      }
    }),
  );
  return out;
}

/** One control test per distinct host. Map<host, ControlResult>. */
export async function controlTests(urls, opts = {}) {
  const firstByHost = new Map();
  for (const u of urls) if (!firstByHost.has(hostOf(u))) firstByHost.set(hostOf(u), u);
  const hosts = [...firstByHost.keys()].filter(Boolean);
  const results = await mapLimit(hosts, opts.concurrency ?? 4, (h) => controlTest(firstByHost.get(h), opts));
  return new Map(hosts.map((h, i) => [h, results[i]]));
}

/**
 * Check a batch of syndication URLs for one client: the control test per host,
 * then each page through `checkLink(url, clientDomain, { targetPage, anchorText })`,
 * which answers like checkPlacement does ({ statusCode, found, rel, anchor,
 * linkUrl, resolvedUrl, checkedAt, ... }; statusCode null = unreachable).
 *
 * Returns one row per URL, in order:
 *   { url, host, statusCode, linkPresent, rel, anchor, target, control, state,
 *     statusTrusted, reason, checkedAt, error? }
 * A checkLink that throws gives an "unreachable" row for that URL only.
 */
export async function checkSyndicationBatch(urls, { clientDomain, targetPage, anchorText, checkLink, concurrency = 4, ...netOpts }) {
  if (typeof checkLink !== "function") throw new Error("checkSyndicationBatch needs a checkLink function");
  const controls = await controlTests(urls, { ...netOpts, concurrency });
  return mapLimit(urls, concurrency, async (url) => {
    const host = hostOf(url);
    const control = controls.get(host) ?? null;
    let res;
    let error;
    try {
      res = await checkLink(url, clientDomain, { targetPage, anchorText });
    } catch (e) {
      error = String(e?.message || e);
    }
    const statusCode = res?.statusCode ?? null;
    const linkPresent = !!res?.found;
    const judged = judgeSyndication({ statusCode, linkPresent, control });
    return {
      url,
      host,
      statusCode,
      linkPresent,
      templateFingerprint: res?.templateFingerprint,
      rel: res?.rel ?? null,
      anchor: res?.anchor ?? null,
      target: res?.resolvedUrl ?? res?.linkUrl ?? null,
      control,
      ...judged,
      checkedAt: res?.checkedAt ?? Date.now(),
      ...(error || res?.error ? { error: error ?? res.error } : {}),
    };
  });
}

/**
 * The page check for checkSyndicationBatch, built on checkPlacement (the link
 * check the Link Plan uses, in mcp/tools/marketplace.mjs). It asks the same
 * question and also reads the page it fetched, for its template fingerprint,
 * without a second request. Every fetch goes through the public-address guard.
 *
 * @param {Function} checkPlacement
 */
export function makeCheckLink(checkPlacement, { fetchImpl = fetch, guard = assertPublicUrl } = {}) {
  return async (url, clientDomain, opts) => {
    let pageHtml = null;
    const capturing = async (u, init) => {
      await guard(u);
      const r = await fetchImpl(u, init);
      if (pageHtml === null && u === url) pageHtml = r.clone().text().catch(() => "");
      return r;
    };
    const res = await checkPlacement(url, clientDomain, { ...opts, fetchImpl: capturing });
    const html = pageHtml ? (await pageHtml).slice(0, 2 * 1024 * 1024) : "";
    return { ...res, templateFingerprint: templateFingerprint(html) || undefined };
  };
}
