// ---------------------------------------------------------------------------
// More reads for LinkMap (docs/LINKMAP-API-CONTRACT.md §13), scope `read`, beside the read API (v1Read.mjs) and built on its helpers:
//
//   GET /api/v1/clients/:id/work-results[?since=&workItemId=&limit=]        "Did it work?" for finished work, and the rank / map / AI outcomes (§13.1)
//   GET /api/v1/clients/:id/gbp/reviews[?since=&competitor=<domain>]        the stored Google reviews: words, rating, dates, the owner's reply (§13.2)
//   GET /api/v1/clients/:id/gbp/gap?keyword=<query>                         the business profile gap of one keyword against its chosen map competitors (§14.2)
//   GET /api/v1/clients/:id/competitors/links?domain=<competitor>[&gap=1&includeSpam=1]   a competitor's stored backlinks, or the gap (§13.3)
//   GET /api/v1/clients/:id/competitors/compare?keyword=<query>[&maxGapSites=]   the backlink comparison: client vs each chosen competitor, the median, the gap sites (§14.1)
//   POST /api/v1/clients/:id/competitors/internal                           scope results: LinkMap's internal-link summary of the client and the competitors (§14.2)
//   GET /api/v1/clients/:id/indexing                                        Google's URL Inspection answer per known page (§13.7)
//
// (§13.4 is aiApi.mjs's `?answers=1`; §13.5's decisions read is lmApi.mjs.)
//
// NOTHING HERE SPENDS and nothing writes. Each read calls THE SAME functions as the MCP tool it mirrors (work_results, change_outcome,
// link_gap, competitor_backlinks), so the numbers cannot differ. Every text passes the hard-rule guard (lmGuard.mjs). Errors carry no
// client data.
// ---------------------------------------------------------------------------

import { normalizeDomain } from "../src/lib/projectDomain.ts";
import { normalizeTracking } from "../src/lib/gbp/tracking.ts";
import { clientDomainSet, clientLinksFrom, linkGap } from "../src/lib/market/linkGap.ts";
import { SPAM_REASON_LABEL } from "../src/lib/spam/engine.ts";
import { indexingView, knownPages } from "../src/lib/gsc/indexing.ts";
import { InternalError, checkInternalPayload } from "../src/lib/market/internalLinks.ts";
import { anchorClassifier, linksWithQuarantine } from "../mcp/anchors.mjs";
import { computeBacklinkGap, spamReasons, storeMarketData } from "../mcp/tools/competitorBacklinks.mjs";
import { doneWorkItems, workResultsOf } from "../mcp/tools/workResults.mjs";
import { outcomeView } from "../mcp/tools/timeline.mjs";
import { clearTableCache, readTables } from "../mcp/vaultWrite.mjs";
import { gbpCompare, gbpGap } from "./gbpTracker.mjs";
import { guardPayload } from "./lmGuard.mjs";
import { pageOf } from "./v1Paging.mjs";
import { readJsonBody } from "./v1Api.mjs";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const REVIEW_CAP = 5000;
// A link's `pageRank` (§13.3) is DataForSEO's page rank of the linking page, on its default 0–1000 scale (rank_scale one_thousand).
const PAGE_RANK_SCALE = "dataforseo-0-1000";
const fail = (status, code, message) => Object.assign(new Error(message), { status, code });
const iso = (ms) => (Number.isFinite(ms) && ms ? new Date(ms).toISOString() : null);
/** A date (yyyy-mm-dd or a full time) as ms, or null; 400 when it isn't one. */
function sinceOf(url) {
  const v = url.searchParams.get("since");
  if (!v) return null;
  const ms = Date.parse(DAY_RE.test(v) ? `${v}T00:00:00Z` : v);
  if (!Number.isFinite(ms)) throw fail(400, "bad-request", "since must be a date (yyyy-mm-dd)");
  return ms;
}

/**
 * @param {{
 *   base: ReturnType<typeof import("./v1Read.mjs").createV1Read>,
 *   store: any,
 *   sendJson: (res: any, code: number, body: object) => void,
 *   gsc?: () => ({ info(site: string): { tracked: boolean }, inspections(site: string): any[] } | null),
 *   learn?: () => Promise<any>,
 *   now?: () => number,
 * }} o
 */
export function createV1MoreReads({ base, store, sendJson, gsc = () => null, learn = async () => null, now = Date.now }) {
  const R = [];
  const route = (path, handler) => R.push({ method: "GET", path, scope: "read", handler });
  const needStore = () => {
    if (!store) throw fail(503, "market-store-unavailable", "The market store isn't available on this server.");
  };

  // --- §13.1 work-results ----------------------------------------------------------------------------------------------------------------
  /** The rank / map grid / AI outcome of each finished item (change_outcome's computation), one row per item that has a reading. */
  async function outcomesFor(p, done) {
    const l = await learn().catch(() => null);
    if (!l) return [];
    const ev = await l.events(p.id, {});
    if (!ev) return [];
    const out = [];
    for (const w of done) {
      const scope = w.subjectKind === "page" && w.subjectValue ? { kind: "page", value: w.subjectValue } : w.subjectKind === "keyword" && w.subjectValue ? { kind: "keyword", value: w.subjectValue } : { kind: "site" };
      // The item's own timeline event is the change: it is not also listed as "another change near this day".
      const o = await l.outcome(p.id, { scope, day: w.doneOn, exceptEventId: `wk|${w.id}`, eventsOut: ev });
      if (!o) continue;
      const v = outcomeView(o);
      if (!v.results.some((r) => r.verdict !== "no-history")) continue;
      out.push({ id: w.id, title: w.title, kind: w.kind, ...v });
    }
    return out;
  }

  route(/^\/api\/v1\/clients\/([^/]+)\/work-results$/, async ({ res, url, params }) => {
    const p = await base.projectOf(params[0]);
    const since = url.searchParams.get("since") || undefined;
    if (since && !DAY_RE.test(since)) throw fail(400, "bad-request", "since must be yyyy-mm-dd");
    const workItemId = url.searchParams.get("workItemId") || undefined;
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 40));
    try {
      const body = await base.passRateLimit(() => workResultsOf(p, { since, workItemId, limit }));
      const { tables } = await readTables(["workItem"]);
      const done = doneWorkItems(base.forClient(tables.workItem, p), { since, workItemId });
      if (workItemId && !done.length) throw fail(404, "not-found", "No finished work item with that id for this client.");
      const outcomes = await outcomesFor(p, done.slice(0, limit));
      // `results[].id` is the work item id, the same as /watch and the site plan give as workItemId.
      const { project: _name, ...rest } = body;
      sendJson(res, 200, { ...base.envelope(p), ...guardPayload({ ...rest, outcomes }).payload, nextCursor: null });
    } finally {
      clearTableCache();
    }
  });

  // --- §13.2 gbp/reviews -----------------------------------------------------------------------------------------------------------------
  route(/^\/api\/v1\/clients\/([^/]+)\/gbp\/reviews$/, async ({ res, url, params }) => {
    const p = await base.projectOf(params[0]);
    needStore();
    const since = sinceOf(url);
    const tracking = normalizeTracking(p.gbpTracking).on;
    const kws = base.forClient((await base.tablesOf(["trackedKeyword"])).trackedKeyword, p);
    const g = gbpCompare(store, p, now(), kws);
    const competitor = url.searchParams.get("competitor");
    let biz = g.table.you ?? null;
    if (competitor) {
      const d = normalizeDomain(competitor);
      if (!d) throw fail(400, "bad-request", "competitor must be a domain");
      biz = [...g.table.rows, ...g.trackedBusinesses].find((r) => !r.isYou && r.cid && r.domain && normalizeDomain(r.domain) === d) ?? null;
      if (!biz) throw fail(404, "not-found", "That domain isn't one of the businesses tracked for this client.");
    }
    // Reviews are read only while GBP tracking is on: off, the list is empty.
    const all = tracking && biz?.cid ? store.reviewsOf(p.id, biz.cid, { limit: 100_000 }) : [];
    const rows = all
      .filter((r) => since == null || (r.at ?? 0) >= since)
      .map((r) => {
        const t = String(r.text ?? "");
        // A customer's words: never edited, only capped (and withheld whole if they break a hard rule). No reviewer name or photo.
        return { reviewId: r.reviewId, rating: r.rating ?? null, text: r.text == null ? null : t.slice(0, REVIEW_CAP), truncated: t.length > REVIEW_CAP, postedAt: iso(r.at), ownerReply: r.ownerAnswer ?? null, ownerReplyAt: iso(r.ownerAt) };
      });
    const pg = pageOf(rows, url);
    sendJson(res, 200, {
      ...base.envelope(p),
      gbpTracking: tracking,
      business: biz ? { cid: biz.cid ?? null, name: biz.name ?? null, domain: biz.domain ?? null, isYou: !!biz.isYou } : null,
      total: pg.total,
      ...guardPayload({ items: pg.items }).payload,
      nextCursor: pg.nextCursor,
    });
  });

  // --- §14.2 gbp/gap -----------------------------------------------------------------------------------------------------------------------
  // The pure gap (src/lib/gbp/gap.ts) over the stored map checks and, where GBP tracking has read them, the daily profiles, reviews and
  // posts. EVIDENCE only: which businesses, read on which day. Jev decides, the owner changes the profile; RankLens never writes to one.
  // Spends nothing and reads nothing from Google. Business names, categories and services are Google's words about a business: guarded.
  route(/^\/api\/v1\/clients\/([^/]+)\/gbp\/gap$/, async ({ res, url, params }) => {
    const p = await base.projectOf(params[0]);
    needStore();
    const keyword = (url.searchParams.get("keyword") ?? "").trim();
    if (!keyword) throw fail(400, "bad-request", "keyword (a tracked keyword of the client) is required");
    const kws = base.forClient((await base.tablesOf(["trackedKeyword"])).trackedKeyword, p);
    const g = gbpGap(store, p, kws, keyword, now());
    if (!g) throw fail(404, "not-found", "That isn't an active tracked keyword of this client.");
    const { fingerprint, ...rest } = g;
    sendJson(res, 200, {
      ...base.envelope(p),
      ...guardPayload({ ...rest, label: "evidence-not-a-decision", ...(g.mapCompetitors.length ? {} : { note: "No map competitors are chosen for this keyword yet: the owner chooses them in RankLens (SERP Tracker → the keyword → Competitors → Use the top 5 in the map pack)." }) }).payload,
      fingerprint,
    });
  });

  // --- §13.3 competitors/links -------------------------------------------------------------------------------------------------------------
  route(/^\/api\/v1\/clients\/([^/]+)\/competitors\/links$/, async ({ res, url, params }) => {
    const p = await base.projectOf(params[0]);
    needStore();
    const domain = normalizeDomain(url.searchParams.get("domain") ?? "");
    if (!domain) throw fail(400, "bad-request", "domain (the competitor's) is required");
    const gap = url.searchParams.get("gap") === "1";
    const includeSpam = url.searchParams.get("includeSpam") === "1";
    // How fresh: the competitor's current imports. "import" is a file the owner imported; otherwise the API it was pulled from.
    const imports = store.currentImports(p.id, domain);
    const sourceOf = (i) => (i.source === "api" ? i.tool : "import");
    const fresh = {
      competitor: domain,
      pulledAt: iso(Math.max(0, ...imports.map((i) => i.started_at))),
      sources: [...new Set(imports.map(sourceOf))],
      imports: imports.map((i) => ({ source: sourceOf(i), tool: i.tool, report: i.report, rows: i.rows, asOf: i.as_of ?? null, at: iso(i.started_at) })),
    };
    if (!imports.length) return sendJson(res, 200, { ...base.envelope(p), ...fresh, gap, includeSpam, total: 0, items: [], nextCursor: null, note: "No links are stored for this competitor. RankLens never pulls here: the owner pulls or imports them in the app." });
    try {
      const exp = await base.passRateLimit(() => base.expFor(p));
      const mine = await base.passRateLimit(() => linksWithQuarantine(exp));
      const ours = clientDomainSet(mine.domains);
      // The competitors' referring domains, ranked as link_gap ranks them (most competitors first, then DR), and the spam rules of the Compare tab.
      const domains = store.competitorDomains(p.id, { limit: 20_000 });
      const reasons = await spamReasons(exp, mine, domains);
      const spam = (d) => (reasons.has(d) ? { spam: SPAM_REASON_LABEL[reasons.get(d)] } : {});
      let rows;
      if (gap) {
        rows = linkGap(domains, ours, { min: 1, competitor: domain })
          .filter((d) => includeSpam || !reasons.has(d.domain))
          .map((d, i) => ({ rank: i + 1, domain: d.domain, dr: d.dr, ...(d.rank != null ? { dataforseoRank: d.rank } : {}), firstSeen: d.firstSeen, linksTo: d.competitors, ...spam(d.domain) }));
      } else {
        const links = store.competitorLinks(p.id, domain);
        const withLinks = new Set(links.map((l) => l.sourceDomain));
        // A referring-domains export knows only the domain: listed once, with no source URL.
        const domainOnly = store.competitorDomains(p.id, { competitor: domain, limit: 20_000 }).filter((d) => !withLinks.has(d.domain));
        rows = [
          ...links.map((l) => ({ sourceUrl: l.sourceUrl ?? null, sourceDomain: l.sourceDomain, targetUrl: l.targetUrl ?? null, anchor: l.anchor ?? "", rel: l.nofollow === undefined ? null : l.nofollow ? "nofollow" : "dofollow", linkType: l.linkType ?? null, dr: l.dr ?? null, firstSeen: l.firstSeen ?? null, lastSeen: l.lastSeen ?? null, lost: !!l.lost, pageRank: l.pageRank ?? null, placement: l.placement ?? null })),
          ...domainOnly.map((d) => ({ sourceUrl: null, sourceDomain: d.domain, targetUrl: d.competitors[0]?.targets?.[0] ?? null, anchor: null, rel: null, linkType: null, dr: d.dr ?? null, firstSeen: d.firstSeen ?? null, lastSeen: null, lost: false, pageRank: null, placement: null })),
        ]
          .filter((l) => includeSpam || !reasons.has(l.sourceDomain))
          .map((l) => ({ ...l, clientHasLink: clientLinksFrom(ours, l.sourceDomain), ...spam(l.sourceDomain) }))
          .sort((a, b) => a.sourceDomain.localeCompare(b.sourceDomain) || String(a.sourceUrl ?? "").localeCompare(String(b.sourceUrl ?? "")));
      }
      const pg = pageOf(rows, url);
      sendJson(res, 200, { ...base.envelope(p), ...fresh, gap, includeSpam, ...(gap ? {} : { pageRankScale: PAGE_RANK_SCALE }), total: pg.total, ...guardPayload({ items: pg.items }).payload, nextCursor: pg.nextCursor });
    } finally {
      clearTableCache();
    }
  });

  // --- §14.1 competitors/compare ---------------------------------------------------------------------------------------------------------
  // The backlink gap for one keyword (mcp/tools/competitorBacklinks.mjs computeBacklinkGap: the MCP's backlink_gap is the same function),
  // read straight from the market store: nothing is pulled, nothing is spent.
  route(/^\/api\/v1\/clients\/([^/]+)\/competitors\/compare$/, async ({ res, url, params }) => {
    const p = await base.projectOf(params[0]);
    needStore();
    const keyword = url.searchParams.get("keyword");
    if (!keyword) throw fail(400, "bad-request", "keyword is required");
    const maxGapSites = Math.min(200, Math.max(0, Number(url.searchParams.get("maxGapSites") ?? 25) || 0));
    try {
      const h = { resolveExp: async () => base.expFor(p), quarantinedLinks: (exp) => linksWithQuarantine(exp), anchorClassifier: (exp) => anchorClassifier(exp) };
      let result;
      try {
        result = await base.passRateLimit(() => computeBacklinkGap(h, p.id, { keyword, data: storeMarketData(store, p.id), maxGapSites }));
      } catch (e) {
        // The tool's own refusals (not tracked, no competitors chosen) are plain statements, not server errors.
        const m = String(e?.message || e);
        if (/is not tracked|No competitors chosen/.test(m)) throw fail(404, "not-ready", m.replace(/: (suggest_competitors).*$/, ""));
        throw e;
      }
      // The result's `client` is the client's side of the comparison: the envelope keeps {id, name, domain}, so the comparison sits under `result`.
      const { project: _name, mode: _mode, ...rest } = result;
      sendJson(res, 200, { ...base.envelope(p), pageRankScale: PAGE_RANK_SCALE, result: guardPayload(rest).payload });
    } finally {
      clearTableCache();
    }
  });

  // --- §14.2 competitors/internal (LinkMap → RankLens) -------------------------------------------------------------------------------------
  R.push({
    method: "POST",
    path: /^\/api\/v1\/clients\/([^/]+)\/competitors\/internal$/,
    // The same scope as the other things LinkMap posts (findings, observations). **[RankLens build]** The contract says `write`; there is no such scope.
    scope: "results",
    handler: async ({ req, res, params }) => {
      const p = await base.projectOf(params[0]);
      needStore();
      if (!p.linkmapSync?.on) throw fail(403, "sync-off", "Send to LinkMap is off for this client: internal-link summaries aren't taken.");
      let summary;
      try {
        summary = checkInternalPayload(await readJsonBody(req, 1_000_000));
      } catch (e) {
        if (e instanceof InternalError) throw fail(400, "bad-request", e.message);
        throw e;
      }
      // Kept as received, dated: the newest crawl is the current summary, an older one is never overwritten; a retry (the same bytes) is kept once.
      const { id, duplicate } = store.addInternal(p.id, { crawledAt: summary.crawledAt, receivedAt: now(), body: summary });
      sendJson(res, 200, { ok: true, schemaVersion: 1, id, duplicate, crawledAt: iso(summary.crawledAt), keywords: summary.keywords.length, pages: summary.keywords.reduce((n, k) => n + k.pages.length, 0) });
    },
  });

  // --- §13.7 indexing ------------------------------------------------------------------------------------------------------------------------
  route(/^\/api\/v1\/clients\/([^/]+)\/indexing$/, async ({ res, url, params }) => {
    const p = await base.projectOf(params[0]);
    const g = gsc();
    const property = p.gscProperty ?? null;
    // Connected: the owner set the client's property and the store keeps it in sync. Not connected is an empty list, never "every page unknown".
    const connected = !!property && !!g && !!g.info(property).tracked;
    if (!connected) return sendJson(res, 200, { ...base.envelope(p), connected: false, checked: 0, total: 0, items: [], nextCursor: null, note: "This client isn't connected to Search Console (the owner connects it on Imports), so Google can't be asked." });
    const t = await base.tablesOf(["sitePage", "servicePage", "trackedKeyword"]);
    const pages = knownPages({
      sitePages: base.forClient(t.sitePage, p),
      servicePages: base.forClient(t.servicePage, p),
      targetPages: base.forClient(t.trackedKeyword, p).filter((k) => k.status === "active").map((k) => k.pageUrl),
      property,
    });
    const v = indexingView(pages, g.inspections?.(property) ?? []);
    const pg = pageOf(v.items, url);
    sendJson(res, 200, { ...base.envelope(p), connected: true, property, checked: v.checked, total: v.total, ...guardPayload({ items: pg.items }).payload, nextCursor: pg.nextCursor });
  });

  return { routes: R };
}
