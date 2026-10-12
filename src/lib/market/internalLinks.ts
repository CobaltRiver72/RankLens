// ---------------------------------------------------------------------------
// LinkMap's internal-link summary of the client and the chosen competitors (contract §14.2): what is checked on arrival, and how one
// side of it is read back into the backlink comparison (§14.1 `internal`).
//
//   { schemaVersion: 1, crawledAt, keyword, sites: [{ domain, isClient, pagesCrawled, crawlCap,
//       pages: [{ url, isRankingPage, inContent, menuFooter, anchorMix, clickDepth }], topPages: [{ url, inContent }] }] }
//
// Numbers and anchor text only, never page text: a string longer than a URL or an anchor is refused. At most 300 pages a site.
// Pure: the server and the tests load it.
// ---------------------------------------------------------------------------

import { normalizeDomain } from "../projectDomain.ts";

export const MAX_INTERNAL_PAGES = 300;
const MAX_SITES = 12;
const MAX_URL = 2000;
const MAX_KEY = 80;

export interface InternalPage {
  url: string;
  isRankingPage: boolean;
  /** In-content internal links coming in. */
  inContent: number;
  /** Menu and footer links coming in. */
  menuFooter: number;
  /** The page's internal anchor mix, as LinkMap sends it (class → share or count). */
  anchorMix: Record<string, number>;
  clickDepth: number | null;
}
export interface InternalSite {
  domain: string;
  isClient: boolean;
  pagesCrawled: number;
  crawlCap: number | null;
  pages: InternalPage[];
  topPages: { url: string; inContent: number }[];
}
export interface InternalSummary {
  schemaVersion: 1;
  /** ms since the epoch. */
  crawledAt: number;
  keyword: string;
  sites: InternalSite[];
}

export class InternalError extends Error {}
const bad = (m: string): never => {
  throw new InternalError(m);
};
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const nat = (v: unknown, what: string): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : bad(`${what} must be a number, 0 or more`));
const str = (v: unknown, what: string, max = MAX_URL): string => (typeof v === "string" && v.length > 0 && v.length <= max ? v : bad(`${what} must be a short text (at most ${max} characters)`));

/** Check a posted summary and return it in the stored shape (or throw InternalError with the reason: a 400). */
export function checkInternalPayload(body: unknown): InternalSummary {
  if (!isObj(body)) return bad("The body must be a JSON object.");
  if (body.schemaVersion !== 1) bad("schemaVersion must be 1.");
  const crawledAt = typeof body.crawledAt === "string" ? Date.parse(body.crawledAt) : typeof body.crawledAt === "number" ? body.crawledAt : NaN;
  if (!Number.isFinite(crawledAt)) bad("crawledAt must be a date.");
  const keyword = str(body.keyword, "keyword", 200);
  if (!Array.isArray(body.sites) || !body.sites.length || body.sites.length > MAX_SITES) bad(`sites must list 1 to ${MAX_SITES} sites.`);
  const sites = (body.sites as unknown[]).map((s, i): InternalSite => {
    if (!isObj(s)) return bad(`sites[${i}] must be an object.`);
    const domain = normalizeDomain(str(s.domain, `sites[${i}].domain`, 255));
    if (!domain) bad(`sites[${i}].domain isn't a domain.`);
    const pagesIn = s.pages == null ? [] : s.pages;
    if (!Array.isArray(pagesIn)) bad(`sites[${i}].pages must be a list.`);
    if ((pagesIn as unknown[]).length > MAX_INTERNAL_PAGES) bad(`sites[${i}].pages: at most ${MAX_INTERNAL_PAGES} pages a site.`);
    const pages = (pagesIn as unknown[]).map((p, j): InternalPage => {
      if (!isObj(p)) return bad(`sites[${i}].pages[${j}] must be an object.`);
      const mix: Record<string, number> = {};
      if (p.anchorMix != null) {
        if (!isObj(p.anchorMix) || Object.keys(p.anchorMix).length > 20) bad(`sites[${i}].pages[${j}].anchorMix must be an object of up to 20 classes.`);
        for (const [k, v] of Object.entries(p.anchorMix as Record<string, unknown>)) {
          if (k.length > MAX_KEY) bad(`sites[${i}].pages[${j}].anchorMix: a class name is too long.`);
          mix[k] = nat(v, `anchorMix.${k}`);
        }
      }
      return {
        url: str(p.url, `sites[${i}].pages[${j}].url`),
        isRankingPage: p.isRankingPage === true,
        inContent: nat(p.inContent ?? 0, "inContent"),
        menuFooter: nat(p.menuFooter ?? 0, "menuFooter"),
        anchorMix: mix,
        clickDepth: p.clickDepth == null ? null : nat(p.clickDepth, "clickDepth"),
      };
    });
    const topIn = s.topPages == null ? [] : s.topPages;
    if (!Array.isArray(topIn) || topIn.length > MAX_INTERNAL_PAGES) bad(`sites[${i}].topPages must be a list of at most ${MAX_INTERNAL_PAGES}.`);
    return {
      domain: domain as string,
      isClient: s.isClient === true,
      pagesCrawled: nat(s.pagesCrawled ?? pages.length, "pagesCrawled"),
      crawlCap: s.crawlCap == null ? null : nat(s.crawlCap, "crawlCap"),
      pages,
      topPages: (topIn as unknown[]).map((t, j) => (isObj(t) ? { url: str(t.url, `sites[${i}].topPages[${j}].url`), inContent: nat(t.inContent ?? 0, "inContent") } : bad(`sites[${i}].topPages[${j}] must be an object.`))),
    };
  });
  if (sites.filter((s) => s.isClient).length > 1) bad("At most one site may be the client.");
  return { schemaVersion: 1, crawledAt, keyword, sites };
}

/** One side of the newest summary, for §14.1 `internal`: the client's, or a competitor's by domain. null: LinkMap hasn't sent one. */
export function internalSide(summary: { crawledAt: number; body: InternalSummary } | null | undefined, who: { client: true } | { domain: string }): (InternalSite & { crawledAt: string }) | null {
  if (!summary) return null;
  const want = "domain" in who ? normalizeDomain(who.domain) : null;
  const site = summary.body.sites.find((s) => ("client" in who ? s.isClient : normalizeDomain(s.domain) === want));
  return site ? { ...site, crawledAt: new Date(summary.crawledAt).toISOString() } : null;
}
