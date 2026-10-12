// ---------------------------------------------------------------------------
// LinkMap's internal-link summary of the client and the chosen competitors (contract §14.2, agreed 2026-10-12): what is checked on
// arrival, and how one side of it is read back into the backlink comparison (§14.1 `internal`).
//
//   { schemaVersion: 1, crawledAt, keywords: [{ keyword,
//       pages: [{ domain, url, isClient, crawledAt, pagesCrawled, inContent, inMenuFooter, linkingPages,
//                 anchorMix: { exact, partial, branded, generic }, clickDepth }],
//       topPages: { <domain>: [{ url, inContent }] } }] }
//
// Numbers and anchor-class shares only, never page text or anchor text: an anchorMix with any other key is refused, a string longer than
// a URL is refused. At most 300 pages a site (per keyword), 1 MB a body (the route's cap). Pure: the server and the tests load it.
// ---------------------------------------------------------------------------

import { normalizeDomain } from "../projectDomain.ts";
import { lenientUrlKey } from "../backlinks/urlKey.ts";

export const MAX_INTERNAL_PAGES = 300;
const MAX_KEYWORDS = 60;
const MAX_URL = 2000;
const MIX_KEYS = ["exact", "partial", "branded", "generic"] as const;

export interface InternalPage {
  domain: string;
  url: string;
  isClient: boolean;
  /** ms since the epoch. */
  crawledAt: number | null;
  pagesCrawled: number | null;
  /** In-content internal links coming in. */
  inContent: number;
  /** Menu and footer links coming in. */
  inMenuFooter: number;
  /** Distinct pages that link to this one. */
  linkingPages: number | null;
  anchorMix: Partial<Record<(typeof MIX_KEYS)[number], number>>;
  clickDepth: number | null;
}
export interface InternalKeyword {
  keyword: string;
  pages: InternalPage[];
  topPages: Record<string, { url: string; inContent: number }[]>;
}
export interface InternalPost {
  schemaVersion: 1;
  /** ms since the epoch. */
  crawledAt: number;
  keywords: InternalKeyword[];
}

export class InternalError extends Error {}
const bad = (m: string): never => {
  throw new InternalError(m);
};
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const nat = (v: unknown, what: string): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : bad(`${what} must be a number, 0 or more`));
const str = (v: unknown, what: string, max = MAX_URL): string => (typeof v === "string" && v.length > 0 && v.length <= max ? v : bad(`${what} must be a short text (at most ${max} characters)`));
const when = (v: unknown, what: string): number => {
  const ms = typeof v === "string" ? Date.parse(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(ms) ? ms : bad(`${what} must be a date`);
};
const kwKey = (k: string) => k.trim().replace(/\s+/g, " ").toLowerCase();

/** Check a posted summary and return it in the stored shape (or throw InternalError with the reason: a 400). */
export function checkInternalPayload(body: unknown): InternalPost {
  if (!isObj(body)) return bad("The body must be a JSON object.");
  if (body.schemaVersion !== 1) bad("schemaVersion must be 1.");
  const crawledAt = when(body.crawledAt, "crawledAt");
  if (!Array.isArray(body.keywords) || !body.keywords.length || body.keywords.length > MAX_KEYWORDS) bad(`keywords must list 1 to ${MAX_KEYWORDS} keywords.`);
  const seen = new Set<string>();
  const keywords = (body.keywords as unknown[]).map((k, i): InternalKeyword => {
    if (!isObj(k)) return bad(`keywords[${i}] must be an object.`);
    const keyword = str(k.keyword, `keywords[${i}].keyword`, 200);
    if (seen.has(kwKey(keyword))) bad(`keywords[${i}]: "${keyword}" is listed twice.`);
    seen.add(kwKey(keyword));
    if (!Array.isArray(k.pages)) return bad(`keywords[${i}].pages must be a list.`);
    const perSite = new Map<string, number>();
    let client: string | null = null;
    const pages = (k.pages as unknown[]).map((p, j): InternalPage => {
      const at = `keywords[${i}].pages[${j}]`;
      if (!isObj(p)) return bad(`${at} must be an object.`);
      const domain = normalizeDomain(str(p.domain, `${at}.domain`, 255));
      if (!domain) return bad(`${at}.domain isn't a domain.`);
      const n = (perSite.get(domain) ?? 0) + 1;
      perSite.set(domain, n);
      if (n > MAX_INTERNAL_PAGES) bad(`keywords[${i}]: at most ${MAX_INTERNAL_PAGES} pages a site (${domain}).`);
      const isClient = p.isClient === true;
      if (isClient) {
        if (client && client !== domain) bad(`keywords[${i}]: only one site may be the client.`);
        client = domain;
      }
      const mix: InternalPage["anchorMix"] = {};
      if (p.anchorMix != null) {
        if (!isObj(p.anchorMix)) return bad(`${at}.anchorMix must be an object.`);
        for (const [key, v] of Object.entries(p.anchorMix)) {
          if (!(MIX_KEYS as readonly string[]).includes(key)) bad(`${at}.anchorMix: only ${MIX_KEYS.join(", ")} (class shares, never anchor text).`);
          mix[key as (typeof MIX_KEYS)[number]] = nat(v, `${at}.anchorMix.${key}`);
        }
      }
      return {
        domain,
        url: str(p.url, `${at}.url`),
        isClient,
        crawledAt: p.crawledAt == null ? null : when(p.crawledAt, `${at}.crawledAt`),
        pagesCrawled: p.pagesCrawled == null ? null : nat(p.pagesCrawled, `${at}.pagesCrawled`),
        inContent: nat(p.inContent ?? 0, `${at}.inContent`),
        inMenuFooter: nat(p.inMenuFooter ?? 0, `${at}.inMenuFooter`),
        linkingPages: p.linkingPages == null ? null : nat(p.linkingPages, `${at}.linkingPages`),
        anchorMix: mix,
        clickDepth: p.clickDepth == null ? null : nat(p.clickDepth, `${at}.clickDepth`),
      };
    });
    const topPages: InternalKeyword["topPages"] = {};
    if (k.topPages != null) {
      if (!isObj(k.topPages)) bad(`keywords[${i}].topPages must be an object keyed by domain.`);
      for (const [d, list] of Object.entries(k.topPages as Record<string, unknown>)) {
        const domain = normalizeDomain(d);
        if (!domain) bad(`keywords[${i}].topPages: "${d.slice(0, 60)}" isn't a domain.`);
        if (!Array.isArray(list) || list.length > MAX_INTERNAL_PAGES) bad(`keywords[${i}].topPages.${domain} must be a list of at most ${MAX_INTERNAL_PAGES}.`);
        topPages[domain as string] = (list as unknown[]).map((t, j) => (isObj(t) ? { url: str(t.url, `keywords[${i}].topPages.${domain}[${j}].url`), inContent: nat(t.inContent ?? 0, "inContent") } : bad(`keywords[${i}].topPages.${domain}[${j}] must be an object.`)));
      }
    }
    return { keyword, pages, topPages };
  });
  return { schemaVersion: 1, crawledAt, keywords };
}

export interface InternalSide {
  crawledAt: string | null;
  /** How many of its pages LinkMap crawled (the newest row's count). */
  pagesCrawled: number | null;
  /** The page rows LinkMap sent for this site and keyword. */
  pages: InternalPage[];
  /** The row for the page that ranks (the client's target page), when LinkMap sent it. */
  rankingPage: InternalPage | null;
  topPages: { url: string; inContent: number }[];
}

/**
 * One side of a post for one keyword, for §14.1 `internal`: the client's, or a competitor's by domain. `page` is the page that ranks
 * (the client's target page, a competitor's ranking page), to pick out its row. null: LinkMap sent nothing for that side.
 */
export function internalSide(post: { crawledAt: number; body: InternalPost } | null | undefined, keyword: string, who: { client: true } | { domain: string }, page?: string | null): InternalSide | null {
  if (!post) return null;
  const k = post.body.keywords.find((x) => kwKey(x.keyword) === kwKey(keyword));
  if (!k) return null;
  const want = "domain" in who ? normalizeDomain(who.domain) : null;
  const rows = k.pages.filter((p) => ("client" in who ? p.isClient : p.domain === want));
  if (!rows.length) return null;
  const domain = rows[0].domain;
  const key = page ? lenientUrlKey(page) : null;
  const crawled = Math.max(0, ...rows.map((r) => r.crawledAt ?? 0)) || post.crawledAt;
  return {
    crawledAt: new Date(crawled).toISOString(),
    pagesCrawled: rows.reduce<number | null>((m, r) => (r.pagesCrawled == null ? m : Math.max(m ?? 0, r.pagesCrawled)), null),
    pages: rows,
    rankingPage: key ? (rows.find((r) => lenientUrlKey(r.url) === key) ?? null) : null,
    topPages: k.topPages[domain] ?? [],
  };
}
