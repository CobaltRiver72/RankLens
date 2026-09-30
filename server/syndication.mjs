// Syndication checks, the fetching side: for each syndicated URL, a 404
// CONTROL TEST (an invented page in the same folder on the same host: does the
// host say 404?), then the page check itself. The judgement is
// src/lib/pr/syndication.ts.
//
// The server fetches addresses a user pasted, so every fetch — the first
// request and each redirect hop — goes through the placement monitor's guarded
// fetch (server/placementMonitor.mjs createGuardedFetch): manual redirects,
// each hop must resolve to a public address, bodies capped at 5 MB.
// assertPublicUrl below is that guard; it judges IPv6 by its bytes, so the
// IPv4 tucked inside a mapped, NAT64 or 6to4 address is judged too.
//
// The page check (is our link in it?) is `checkPlacement`
// (src/lib/placement/checkPlacement.ts), injected as `checkLink`.
import dns from "node:dns/promises";
import net from "node:net";
import { classifyControl, controlUrl, hostOf, judgeSyndication } from "../src/lib/pr/syndication.ts";
import { templateFingerprint } from "../src/lib/pr/template.ts";
import { scanAnchors } from "../src/lib/placement/checkPlacement.ts";
import { normalizeDomain } from "../src/lib/projectDomain.ts";

/** The placement monitor's guarded fetch, loaded when needed (it imports this file for assertPublicUrl). */
async function guardedFetchFor({ fetchImpl, guard = assertPublicUrl } = {}) {
  const { createGuardedFetch } = await import("./placementMonitor.mjs");
  return createGuardedFetch({ assertPublic: guard, fetchImpl: fetchImpl ?? fetch });
}

// --- which addresses are public ---------------------------------------------------

const V4_RESERVED = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 3],
];
const v4int = (p) => ((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0;

/** An IPv4 address, as four numbers. */
function isPrivateV4(parts) {
  const n = v4int(parts);
  return V4_RESERVED.some(([base, bits]) => {
    const b = v4int(base.split(".").map(Number));
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    return (n & mask) === (b & mask);
  });
}

/** The 16 bytes of an IPv6 address (net.isIPv6 has already vouched for it). */
function v6Bytes(ip) {
  let s = ip.toLowerCase().replace(/%.*$/, "");
  const tail = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (tail) {
    const [a, b, c, d] = tail[2].split(".").map(Number);
    s = `${tail[1]}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, rest, extra] = s.split("::");
  if (extra !== undefined) return null;
  const h = head ? head.split(":") : [];
  const t = rest ? rest.split(":") : [];
  const fill = rest === undefined ? 0 : 8 - h.length - t.length;
  if (fill < 0 || (rest === undefined && h.length !== 8)) return null;
  const groups = [...h, ...Array(fill).fill("0"), ...t].map((g) => Number.parseInt(g, 16));
  if (groups.length !== 8 || groups.some((g) => !Number.isInteger(g) || g < 0 || g > 0xffff)) return null;
  return groups.flatMap((g) => [g >> 8, g & 255]);
}

const zeros = (b, from, to) => b.slice(from, to).every((x) => x === 0);

/** Is this IPv6 address one we must not fetch: judged by its bytes, including any IPv4 inside it. */
function isPrivateV6(b) {
  if (!b) return true;
  if (zeros(b, 0, 12)) return true; // ::, ::1 and the deprecated IPv4-compatible ::/96 (::7f00:1 is 127.0.0.1)
  if (zeros(b, 0, 10) && b[10] === 0xff && b[11] === 0xff) return isPrivateV4(b.slice(12)); // IPv4-mapped ::ffff:a.b.c.d
  if (zeros(b, 0, 8) && b[8] === 0xff && b[9] === 0xff && b[10] === 0 && b[11] === 0) return isPrivateV4(b.slice(12)); // IPv4-translated ::ffff:0:a.b.c.d
  if (b[0] === 0x00 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b) {
    if (zeros(b, 4, 12)) return isPrivateV4(b.slice(12)); // NAT64 64:ff9b::/96
    return true; // 64:ff9b:1::/48 and the rest of 64:ff9b::/32: local-use translation
  }
  if (b[0] === 0x20 && b[1] === 0x02) return isPrivateV4(b.slice(2, 6)); // 6to4 2002::/16
  if ((b[0] & 0xe0) !== 0x20) return true; // not global unicast (2000::/3): unique-local, link-local, site-local, multicast, discard, ...
  if (b[0] === 0x20 && b[1] === 0x01 && (b[2] & 0xfe) === 0) return true; // 2001::/23: Teredo, benchmarking, ORCHID, protocol assignments
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x0d && b[3] === 0xb8) return true; // 2001:db8::/32 documentation
  if (b[0] === 0x3f && b[1] === 0xff && (b[2] & 0xf0) === 0) return true; // 3fff::/20 documentation
  return false;
}

/** True for any address we must not fetch: private, loopback, link-local, reserved, multicast, or IPv6 carrying such an IPv4. */
export function isPrivateAddress(ip) {
  if (net.isIPv4(ip)) return isPrivateV4(ip.split(".").map(Number));
  if (net.isIPv6(ip)) return isPrivateV6(v6Bytes(ip));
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
  if (/(^|\.)(localhost|local|internal|lan|home|corp)\.?$/i.test(host)) throw new Error("private host refused");
  const addrs = await lookup(host);
  if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address))) throw new Error("private address refused");
}

// --- the control test ---------------------------------------------------------------

const linksToClient = (html, clientDomain, base) => {
  if (!clientDomain || !html) return false;
  for (const a of scanAnchors(html)) {
    try {
      const d = normalizeDomain(new URL(a.href, base).hostname);
      if (d && (d === clientDomain || d.endsWith(`.${clientDomain}`))) return true;
    } catch {
      /* not a URL */
    }
  }
  return false;
};

/**
 * The 404 control test for one syndicated URL: an invented page in the same
 * FOLDER on the same host. Never throws. When the host answers it with a page,
 * that page is also read for a link to the client (a "latest releases" box
 * puts the client on every page), and where it ended up is kept so a syndicated
 * URL that lands in the same place can be called gone.
 */
export async function controlTest(url, { fetchImpl, timeoutMs = 15_000, guard = assertPublicUrl, now = Date.now, clientDomain, guarded } = {}) {
  const host = hostOf(url);
  const cUrl = controlUrl(url);
  try {
    const gf = guarded ?? (await guardedFetchFor({ fetchImpl, guard }));
    const r = await gf(cUrl, { method: "GET", signal: AbortSignal.timeout(timeoutMs), headers: { "user-agent": "Mozilla/5.0 (compatible; RankLens link check)", accept: "text/html,*/*" } });
    const soft = r.status >= 200 && r.status < 300;
    const html = soft ? await r.text().catch(() => "") : (r.body?.cancel?.().catch?.(() => {}), "");
    const result = classifyControl({ host, controlUrl: cUrl, statusCode: r.status, finalUrl: r.url, hops: r.url !== cUrl ? 1 : 0, checkedAt: now() });
    return soft ? { ...result, clientLinkOnControl: linksToClient(html, clientDomain, r.url) } : result;
  } catch (e) {
    return { ...classifyControl({ host, controlUrl: cUrl, statusCode: null, checkedAt: now() }), note: `The host could not be reached (${String(e?.message || e)}).` };
  }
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

/**
 * One control test per distinct (host, folder). Map<controlUrl, ControlResult>;
 * stops starting new ones after `deadlineAt`. A `cache` Map (controlUrl ->
 * result) carries answers from one chunk of a long batch to the next.
 */
export async function controlTests(urls, opts = {}) {
  const gf = opts.guarded ?? (await guardedFetchFor(opts));
  const cache = opts.cache ?? new Map();
  const byControl = new Map();
  for (const u of urls) if (!byControl.has(controlUrl(u))) byControl.set(controlUrl(u), u);
  const keys = [...byControl.keys()];
  await mapLimit(keys, opts.concurrency ?? 4, async (k) => {
    if (cache.has(k) || (opts.deadlineAt && Date.now() > opts.deadlineAt)) return;
    cache.set(k, await controlTest(byControl.get(k), { ...opts, guarded: gf }));
  });
  return new Map(keys.filter((k) => cache.has(k)).map((k) => [k, cache.get(k)]));
}

/**
 * The page check for checkSyndicationBatch, built on checkPlacement. It asks the
 * same question and also reads the page it fetched, for its template
 * fingerprint, without a second request. Every fetch goes through the guarded
 * fetch (manual redirects, each hop checked, 5 MB cap). The client's own links
 * are followed once per batch, not once per page: the answer is cached.
 *
 * @param {Function} checkPlacement
 */
export function makeCheckLink(checkPlacement, { fetchImpl, guard = assertPublicUrl } = {}) {
  let guarded;
  const followCache = new Map(); // "METHOD url" -> Promise<response shape>
  return async (url, clientDomain, opts) => {
    guarded ??= await guardedFetchFor({ fetchImpl, guard });
    let pageHtml = null;
    const capturing = async (u, init = {}) => {
      if (u === url) {
        const page = await guarded(u, init);
        if (pageHtml === null) {
          const read = page.text.bind(page);
          page.text = () => (pageHtml = read());
        }
        return page;
      }
      // Following a link to the client: the same answer for every page of the batch.
      const key = `${init.method ?? "GET"} ${u}`;
      if (!followCache.has(key)) {
        followCache.set(
          key,
          guarded(u, init).then((r) => {
            r.body?.cancel?.().catch?.(() => {});
            return { status: r.status, url: r.url, headers: r.headers, body: null, text: async () => "" };
          }),
        );
      }
      return followCache.get(key);
    };
    const res = await checkPlacement(url, clientDomain, { ...opts, fetchImpl: capturing });
    const html = pageHtml ? (await pageHtml).slice(0, 5 * 1024 * 1024) : "";
    return { ...res, templateFingerprint: templateFingerprint(html) || undefined };
  };
}

/**
 * Check a batch of syndication URLs for one client: the control test per host
 * folder, then each page through `checkLink(url, clientDomain, { targetPage,
 * anchorText })`, which answers like checkPlacement does ({ statusCode, found,
 * rel, anchor, linkUrl, resolvedUrl, finalUrl, checkedAt, ... }; statusCode
 * null = unreachable).
 *
 * Returns one row per URL, in order:
 *   { url, host, statusCode, finalUrl, linkPresent, rel, anchor, target, control,
 *     state, statusTrusted, reason, checkedAt, error? }
 * A checkLink that throws gives an "unreachable" row for that URL only. After
 * `deadlineAt` (ms) no new URL is started: its row is `{ url, skipped: true }`.
 */
export async function checkSyndicationBatch(urls, { clientDomain, targetPage, anchorText, checkLink, concurrency = 4, deadlineAt, ...netOpts }) {
  if (typeof checkLink !== "function") throw new Error("checkSyndicationBatch needs a checkLink function");
  const controls = await controlTests(urls, { ...netOpts, clientDomain, concurrency, deadlineAt });
  return mapLimit(urls, concurrency, async (url) => {
    const host = hostOf(url);
    const control = controls.get(controlUrl(url)) ?? null;
    if (!control || (deadlineAt && Date.now() > deadlineAt)) return { url, host, skipped: true };
    let res;
    let error;
    try {
      res = await checkLink(url, clientDomain, { targetPage, anchorText });
    } catch (e) {
      error = String(e?.message || e);
    }
    const statusCode = res?.statusCode ?? null;
    const linkPresent = !!res?.found;
    const finalUrl = res?.finalUrl ?? url;
    const judged = judgeSyndication({ statusCode, linkPresent, control, finalUrl, url });
    return {
      url,
      host,
      statusCode,
      finalUrl,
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
