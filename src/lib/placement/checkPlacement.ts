// ---------------------------------------------------------------------------
// Fetch a live page and look for a link to the client: the placement check.
//
// Moved here (round 7, session D) from mcp/tools/marketplace.mjs, which
// re-exports it, so the MCP and the server's weekly re-check
// (server/placementMonitor.mjs) run ONE implementation. What checkPlacement
// returns has not changed.
//
// Pure apart from the fetch it is given. No Node-only imports: the MCP and the
// server load it by Node's type stripping, like cannibalisation.ts, so it uses
// erasable TypeScript only.
// ---------------------------------------------------------------------------

import { normalizeDomain } from "../projectDomain.ts";
import { pageKey } from "../rank/trackedPositions.ts";
import type { PlacementCheck } from "../linkplan/model.ts";
import { classifyListing, hasOwnListing, parseListingUrl, type ListingIds, type ListingLink, type ListingSide, type OwnListing, type PointsTo } from "../linkplan/gbpListing.ts";
import { lowerKeepLength } from "./lowerHtml.ts";

/** The part of a fetch Response the check reads. The server hands in a guarded one. */
export interface FetchedPage {
  status: number;
  url: string;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
  body?: { cancel?: () => Promise<unknown> } | null;
  /** Drop an unread body now (companion/net.mjs's safeFetch has this instead of a stream). */
  cancel?: () => void;
}
export type PageFetcher = (url: string, init?: RequestInit) => Promise<FetchedPage>;

export interface AnchorTag {
  href: string;
  rel: string;
  text: string;
  /** Offsets in the HTML: `<a` … just past `</a>`. */
  start: number;
  end: number;
}

export interface PageLink extends AnchorTag {
  abs: string;
  /** dofollow / nofollow / ugc / sponsored, with a page-level robots nofollow applied. */
  relKind: "dofollow" | "nofollow" | "ugc" | "sponsored";
  relRaw?: string;
  resolvedUrl?: string;
  pointsToTarget?: boolean | null;
}

/** Decode the HTML entities an href or anchor text carries ("&amp;" in a query string above all). */
export function decodeEntities(s: unknown): string {
  const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  return String(s ?? "").replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? Number.parseInt(e.slice(2), 16) : Number.parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return named[e.toLowerCase()] ?? m;
  });
}

/**
 * The text of an HTML fragment with its tags removed. One pass: a '<' with no
 * '>' after it is text to the end, never a rescan (the regex /<[^>]*>/g is
 * quadratic on a page of unclosed '<').
 */
export function stripTags(s: string, sep = " "): string {
  const parts: string[] = [];
  let i = 0;
  let gt = -2; // the next '>' at or after the last '<', found once: with none left, never searched for again
  for (;;) {
    const lt = s.indexOf("<", i);
    if (lt === -1) break;
    if (gt !== -1 && gt <= lt) gt = s.indexOf(">", lt + 1);
    if (gt === -1) break;
    parts.push(s.slice(i, lt), sep);
    i = gt + 1;
  }
  parts.push(s.slice(i));
  return parts.join("");
}

const MAX_TAG = 4000;

/**
 * Every <meta …> tag as its attributes, scanned linearly: each '<meta' is read
 * up to its '>' (or MAX_TAG characters), and the attributes are read from that
 * slice only. The page is never re-scanned from each candidate.
 */
export function metaTags(html: string): Record<string, string>[] {
  const out: Record<string, string>[] = [];
  const lower = lowerKeepLength(html);
  let i = 0;
  // The next '>' at or after i, found once and reused: with none left it stays -1 and is never searched for again.
  let gt = -2;
  while ((i = lower.indexOf("<meta", i)) !== -1) {
    const c = lower[i + 5];
    if (c !== " " && c !== "\n" && c !== "\t" && c !== "\r" && c !== "/") {
      i += 5;
      continue;
    }
    if (gt !== -1 && gt < i) gt = lower.indexOf(">", i);
    let end = gt;
    if (end === -1 || end - i > MAX_TAG) end = Math.min(html.length - 1, i + MAX_TAG);
    const tag = html.slice(i + 5, end);
    const attrs: Record<string, string> = {};
    const re = /([a-z][a-z0-9:_-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;
    for (let m = re.exec(tag); m; m = re.exec(tag)) attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? "";
    out.push(attrs);
    i = end + 1;
  }
  return out;
}

/** Does the page (or its headers) tell robots not to follow its links. */
export function pageSaysNofollow(html: string, xRobotsTag: string | null): boolean {
  if (/nofollow/i.test(xRobotsTag || "")) return true;
  return metaTags(html).some((m) => (m.name || "").toLowerCase() === "robots" && /nofollow/i.test(m.content || ""));
}

/** Every <a …href…>…</a> on a page with where it sits, entities decoded. Linear scan; no regex over the whole tag body. */
export function scanAnchors(html: string): AnchorTag[] {
  const out: AnchorTag[] = [];
  const lower = lowerKeepLength(html);
  let i = 0;
  // The next "</a" at or after the last anchor's '>', found once and reused: with none left (-1) it is never searched for again.
  // (Looking it up afresh for every anchor made a page of unclosed <a href> tags quadratic: 5 MB took minutes.)
  let closeAt = -2;
  while ((i = lower.indexOf("<a", i)) !== -1) {
    const c = lower[i + 2];
    if (c !== " " && c !== "\n" && c !== "\t" && c !== "\r") {
      i += 2;
      continue;
    }
    const end = lower.indexOf(">", i);
    if (end === -1) break;
    const tag = html.slice(i, end + 1);
    if (closeAt !== -1 && closeAt < end) closeAt = lower.indexOf("</a", end);
    const close = closeAt;
    const inner = close === -1 ? "" : html.slice(end + 1, close);
    const attr = (name: string): string | null => {
      const m = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
      return m ? (m[2] ?? m[3] ?? m[4] ?? "") : null;
    };
    const href = attr("href");
    const after = close === -1 ? end + 1 : close + 3;
    if (href !== null) {
      const text = decodeEntities(stripTags(inner)).replace(/\s+/g, " ").trim();
      const alt = text ? null : imgAlt(inner);
      out.push({
        href: decodeEntities(href).trim(),
        rel: decodeEntities(attr("rel") ?? ""),
        text: text || (alt !== null ? `[img] ${decodeEntities(alt)}` : ""),
        start: i,
        end: close === -1 ? end + 1 : Math.min(html.length, (lower.indexOf(">", close) + 1) || after),
      });
    }
    i = after;
  }
  return out;
}

/**
 * The first <img>'s alt text in a link, or null. One pass, tag by tag: a regex over the whole
 * link re-scanned from every "<img " with no ">" after it (12 s on 400 KB of hostile markup).
 */
function imgAlt(inner: string): string | null {
  const lower = lowerKeepLength(inner);
  let at = lower.indexOf("<img");
  while (at !== -1) {
    const end = inner.indexOf(">", at);
    if (end === -1) return null;
    const m = /\salt\s*=\s*("([^"]*)"|'([^']*)')/i.exec(inner.slice(at, end + 1));
    if (m) return m[2] ?? m[3] ?? "";
    at = lower.indexOf("<img", end);
  }
  return null;
}

/** Every <a …href…>…</a> on a page, as {href, rel, text}, entities decoded. */
export function extractLinks(html: string): { href: string; rel: string; text: string }[] {
  return scanAnchors(html).map(({ href, rel, text }) => ({ href, rel, text }));
}

export function relOf(raw: unknown): "dofollow" | "nofollow" | "ugc" | "sponsored" {
  const r = String(raw || "").toLowerCase();
  if (/\bsponsored\b/.test(r)) return "sponsored";
  if (/\bugc\b/.test(r)) return "ugc";
  if (/\bnofollow\b/.test(r)) return "nofollow";
  return "dofollow";
}

export const normAnchor = (s: unknown): string => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** How the anchor on the page compares with the one that was planned. */
export function anchorMatch(found: unknown, planned: unknown): "exact" | "partial" | "different" | "not-planned" {
  if (!planned) return "not-planned";
  const a = normAnchor(found);
  const b = normAnchor(planned);
  if (!a) return "different";
  if (a === b) return "exact";
  return a.includes(b) || b.includes(a) ? "partial" : "different";
}

/** Where a link ends up after redirects. The href itself when it cannot be followed. */
async function resolveLink(href: string, fetchImpl: PageFetcher, timeoutMs: number): Promise<{ url: string; status: number | null }> {
  for (const method of ["HEAD", "GET"]) {
    try {
      const r = await fetchImpl(href, {
        method,
        redirect: "follow",
        signal: AbortSignal.timeout(timeoutMs),
        headers: { "user-agent": "Mozilla/5.0 (compatible; RankLens link check)" },
      });
      if (method === "GET") {
        r.body?.cancel?.()?.catch?.(() => {});
        r.cancel?.();
      }
      if (r.status === 405 && method === "HEAD") continue;
      return { url: r.url || href, status: r.status };
    } catch {
      /* try GET, then give up */
    }
  }
  return { url: href, status: null };
}

export interface CheckOptions {
  targetPage?: string;
  anchorText?: string;
  fetchImpl?: PageFetcher;
  timeoutMs?: number;
  /** What the link is planned to point to (FIX 16). Default: a website page, judged exactly as before. */
  pointsTo?: PointsTo;
  /** The client's own saved Google listing (ownListingOf). Without it a Google listing side cannot be judged. */
  ownListing?: OwnListing | null;
}

const MAX_LISTING_LINKS = 12;

/**
 * The Google listing side of a check: every link on the page that is a Google listing address, short links followed, each judged against the client's
 * own listing (cid, place id, ftid or kgmid). A listing link to ANOTHER business is kept and flagged; it never counts as the client's.
 */
async function checkListingSide(
  html: string,
  base: string,
  own: OwnListing | null | undefined,
  pageNofollow: boolean,
  fetchImpl: PageFetcher,
  timeoutMs: number,
): Promise<{ side: ListingSide; links: ListingLink[] }> {
  const none = (note: string): { side: ListingSide; links: ListingLink[] } => ({ side: { found: false, ok: false, matches: 0, note }, links: [] });
  if (!own || !hasOwnListing(own)) return none("No Google listing is saved for this client (Client → Location).");
  // A saved short link carries no id until it is followed: follow it once.
  let ownIds: ListingIds = { ...own.ids };
  if (!Object.keys(ownIds).length && own.saved) {
    const r = await resolveLink(own.saved, fetchImpl, timeoutMs);
    ownIds = parseListingUrl(r.url).ids;
    if (!Object.keys(ownIds).length) return none("The saved Google listing link could not be read (a short link that did not resolve). Save the listing's full address in Client → Location.");
  }
  const links: ListingLink[] = [];
  const followed = new Map<string, string>();
  let seen = 0;
  for (const l of scanAnchors(html)) {
    let abs: string;
    try {
      abs = new URL(l.href, base).href;
    } catch {
      continue;
    }
    if (!/^https?:/i.test(abs)) continue;
    const parsed = parseListingUrl(abs);
    if (!parsed.isListing) continue;
    if (++seen > MAX_LISTING_LINKS * 2) break;
    let resolved = abs;
    if (parsed.needsResolve) {
      if (!followed.has(abs)) {
        if (followed.size >= MAX_LISTING_LINKS) continue;
        followed.set(abs, (await resolveLink(abs, fetchImpl, timeoutMs)).url);
      }
      resolved = followed.get(abs)!;
    }
    const c = classifyListing(abs, resolved, ownIds);
    if (!c) continue;
    links.push({ href: abs, resolved, ...c, rel: pageNofollow ? "nofollow" : relOf(l.rel), anchor: l.text });
  }
  const own1 = links.filter((x) => x.kind === "own");
  const best = [...own1].sort((a, b) => (b.rel === "dofollow" ? 1 : 0) - (a.rel === "dofollow" ? 1 : 0))[0];
  const other = links.filter((x) => x.kind === "other");
  const unreadable = links.filter((x) => x.kind === "unknown").length;
  const side: ListingSide = {
    found: !!best,
    ok: !!best,
    matches: own1.length,
    ...(best ? { linkUrl: best.href, ...(best.resolved !== best.href ? { resolvedUrl: best.resolved } : {}), matchedBy: best.matchedBy, rel: best.rel, anchor: best.anchor } : {}),
    ...(other.length ? { otherBusiness: other.slice(0, 5).map((x) => ({ url: x.href, ...(x.resolved !== x.href ? { resolvedUrl: x.resolved } : {}), ...(x.name ? { name: x.name } : {}) })) } : {}),
    ...(unreadable ? { unreadable } : {}),
  };
  return { side, links };
}

/** The check's result with what it was worked out from: the page, and every link to the client. */
export interface DetailedCheck {
  result: PlacementCheck & { finalUrl?: string; pageNofollow?: true };
  /** The page's HTML (capped at 5 MB); empty when it could not be fetched. */
  html: string;
  /** Where the page ended up after redirects. */
  pageUrl: string;
  /** Every link to the client on the page (the first 8 distinct ones followed through redirects). */
  matches: PageLink[];
  best: PageLink | null;
}

const refuseUnguardedFetch: PageFetcher = async () => {
  throw new Error("no guarded fetch was supplied");
};

/**
 * checkPlacement, and the page and links it read — what a live version and its
 * link context are made from. checkPlacement itself returns `.result` and
 * nothing else, unchanged.
 */
export async function checkPlacementDetailed(liveUrl: string, clientDomain: string, opts: CheckOptions = {}): Promise<DetailedCheck> {
  // No default: the global fetch reaches loopback, the LAN and link-local addresses (security audit 2026-10-27). Every caller passes the guarded fetch
  // (server/placementWorker.mjs createPageFetch, server/placementMonitor.mjs guardedFetch); one that forgets gets an unreachable page, not a request.
  const { targetPage, anchorText, fetchImpl = refuseUnguardedFetch, timeoutMs = 20_000 } = opts;
  const checkedAt = Date.now();
  let res: FetchedPage;
  try {
    res = await fetchImpl(liveUrl, {
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
      headers: { "user-agent": "Mozilla/5.0 (compatible; RankLens link check)", accept: "text/html,*/*" },
    });
  } catch (e) {
    const error = `fetch failed: ${(e as Error)?.message || e}`;
    return { result: { checkedAt, statusCode: null, found: false, outcome: "unreachable", error }, html: "", pageUrl: liveUrl, matches: [], best: null };
  }
  const raw = await res.text().catch(() => "");
  const html = raw.slice(0, 5 * 1024 * 1024);
  const pageNofollow = pageSaysNofollow(html, res.headers.get("x-robots-tag"));
  const base = res.url || liveUrl;
  const isClient = (u: string) => {
    const d = normalizeDomain(new URL(u).hostname);
    return d === clientDomain || (!!d && d.endsWith(`.${clientDomain}`));
  };
  const matches: PageLink[] = [];
  for (const l of scanAnchors(html)) {
    let abs: string;
    try {
      abs = new URL(l.href, base).href;
    } catch {
      continue;
    }
    if (!/^https?:/i.test(abs) || !isClient(abs)) continue;
    matches.push({ ...l, abs, relKind: pageNofollow ? "nofollow" : relOf(l.rel), relRaw: l.rel || undefined });
  }
  const want: PointsTo = opts.pointsTo ?? "website";
  // The website side. A listing-only link has no website page to judge, so its website links are counted, not followed.
  const targetKey = want !== "listing" && targetPage ? pageKey(targetPage) : null;
  const seen = new Map<string, { url: string; status: number | null }>();
  if (want !== "listing") {
    // Follow each distinct link (a page rarely carries more than a few to one client).
    for (const m of matches.slice(0, 8)) {
      if (!seen.has(m.abs)) seen.set(m.abs, await resolveLink(m.abs, fetchImpl, timeoutMs));
      const r = seen.get(m.abs)!;
      m.resolvedUrl = r.url;
      m.pointsToTarget = targetKey ? pageKey(r.url) === targetKey || pageKey(m.abs) === targetKey : null;
    }
  }
  const score = (m: PageLink) => (m.pointsToTarget ? 2 : 0) + (m.relKind === "dofollow" ? 1 : 0);
  const best = [...matches].sort((a, b) => score(b) - score(a))[0] ?? null;
  const siteOutcome: "verified" | "wrong-target" | "lost" = !best || best.relKind !== "dofollow" ? "lost" : targetKey && !best.pointsToTarget ? "wrong-target" : "verified";
  // The Google listing side: judged when planned for it, and always read when the client has a listing saved, so a page's real links are known.
  const listing = want !== "website" || (opts.ownListing && hasOwnListing(opts.ownListing)) ? await checkListingSide(html, base, opts.ownListing, pageNofollow, fetchImpl, timeoutMs) : null;
  const listingOutcome: "verified" | "lost" = listing?.side.found ? "verified" : "lost";
  const outcome: "verified" | "wrong-target" | "lost" =
    want === "website" ? siteOutcome : want === "listing" ? listingOutcome : siteOutcome === "verified" && listingOutcome === "verified" ? "verified" : !best && !listing?.side.found ? "lost" : "wrong-target";
  const siteFields = best
    ? {
        linkUrl: best.abs,
        resolvedUrl: best.resolvedUrl && best.resolvedUrl !== best.abs ? best.resolvedUrl : undefined,
        pointsToTarget: best.pointsToTarget ?? undefined,
        targetPage: targetPage ?? undefined,
        rel: best.relKind,
        relRaw: best.relRaw,
        anchor: best.text,
        anchorMatch: anchorMatch(best.text, anchorText),
        matches: matches.length,
      }
    : {};
  const ls = listing?.side;
  const listingFields =
    want === "listing" && ls?.found
      ? { linkUrl: ls.linkUrl, resolvedUrl: ls.resolvedUrl, pointsToTarget: true, targetPage: targetPage ?? undefined, rel: ls.rel, anchor: ls.anchor, anchorMatch: anchorMatch(ls.anchor, anchorText), matches: ls.matches }
      : {};
  const detected = { site: matches.length > 0, listing: !!ls?.found };
  const result = {
    checkedAt,
    statusCode: res.status,
    finalUrl: res.url && res.url !== liveUrl ? res.url : undefined,
    found: want === "listing" ? !!ls?.found : want === "both" ? !!best && !!ls?.found : !!best,
    outcome,
    ...(want === "listing" ? listingFields : siteFields),
    ...(pageNofollow ? { pageNofollow: true as const } : {}),
    // FIX 16: only what is new, and only when it says something, so a plain website check keeps its old shape.
    ...(want !== "website" ? { pointsTo: want } : {}),
    ...(want === "both" ? { site: { found: !!best, ok: siteOutcome === "verified", outcome: siteOutcome, linkUrl: best?.abs, rel: best?.relKind, pointsToTarget: best?.pointsToTarget ?? undefined } } : {}),
    ...(ls && (want !== "website" || ls.found || ls.otherBusiness) ? { listing: ls } : {}),
    ...(want !== "website" || detected.listing ? { detected: { ...detected, suggestedPointsTo: (detected.site && detected.listing ? "both" : detected.listing ? "listing" : detected.site ? "website" : undefined) as PointsTo | undefined } } : {}),
  } as DetailedCheck["result"];
  return { result, html, pageUrl: base, matches, best };
}

/**
 * Fetch a page and look for a link to the client.
 *
 * With a target page, a link only counts when it reaches THAT page once its
 * redirects are followed — a homepage link with "Visit website" on it is not a
 * paid placement for /paint-protection-film/. The outcome is:
 *   verified      a dofollow link that reaches the target page
 *   wrong-target  a dofollow link to the client, but to another page
 *   lost          no link to the client, or only nofollow / ugc / sponsored ones
 *   unreachable   the page itself could not be fetched (nothing concluded)
 * The anchor is compared with the planned one separately (anchorMatch).
 */
export async function checkPlacement(liveUrl: string, clientDomain: string, opts: CheckOptions = {}): Promise<DetailedCheck["result"]> {
  return (await checkPlacementDetailed(liveUrl, clientDomain, opts)).result;
}
