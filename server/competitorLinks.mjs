// ---------------------------------------------------------------------------
// Competitors' backlinks, merged across tools (docs/BACKLINKS-PLAN.md §4.1, §4.2).
//
// The market store keeps one import per competitor + tool + report (Ahrefs, Semrush, Mangools, DataForSEO), so the same link, found by two
// tools, is two rows. Everything here reads ONE answer per link:
//
//   WHICH IMPORTS COUNT   The CURRENT ones, exactly as the summaries always counted them (marketStore currentImports): the newest complete
//                         import per competitor + tool + report, and a referring-domains import is retired by a newer links import from
//                         the same tool. An older pull of the same tool never adds rows; it is history.
//   THE KEY               competitor + the source PAGE + the target PAGE, each as the importer keys a URL (canonicalUrlKey: no scheme, one
//                         www., tracking params dropped). A row with no source page (a referring-domains report, or a links file without
//                         the column) is keyed by its source DOMAIN + target page, and is dropped when the same competitor has page-level
//                         links from that domain (the domain's links already say it): the tool still shows on the site.
//                         One tool can list the same source page + target page more than once (two anchors on one page: a text link and an
//                         image link). Those stay separate links: the Nth occurrence in one import matches the Nth occurrence in another,
//                         so two tools that both see two links make two links, not one and not four.
//   THE MERGED LINK       first seen = earliest, last seen = latest, lost only when EVERY tool says lost, DR / traffic / rank / spam = the
//                         highest any tool gave, tools = who found it and when; anchor, follow, type, placement, page rank = the newest
//                         import that has a value.
//
// Pure: it reads rows through `rowsOf(importId)` and writes nothing. Merged results are cached by the ids of the imports they came from
// (an import never changes once committed), so paging through 20,000 links merges once.
// ---------------------------------------------------------------------------

import { canonicalUrlKey } from "../src/lib/backlinks/urlKey.ts";
import { clientLinksFrom } from "../src/lib/market/linkGap.ts";
import { SPAM_REASON_LABEL } from "../src/lib/spam/engine.ts";

const DAY = 86_400_000;
const max = (a, b) => (a == null ? b : b == null ? a : Math.max(a, b));
const pageKey = (u) => (u ? canonicalUrlKey(u) ?? String(u).toLowerCase() : "");

/**
 * One competitor's merged links from its current imports.
 * @param {{ id: string, tool: string, report: string, rows: number, as_of: string | null, started_at: number }[]} imports  its current imports
 * @param {(importId: string) => Iterable<object>} rowsOf  the bl_link rows of one import
 */
export function mergeCompetitor(competitor, imports, rowsOf) {
  const byKey = new Map();
  /** domain -> Map(tool -> asOf): every tool that has the site, links report or referring-domains report */
  const domainTools = new Map();
  const toolsOut = new Map();
  const pageDomains = new Set();
  /** domain -> the best DR / rank / spam and the earliest first-seen over ALL its rows, so a skipped referring-domains row still counts */
  const domainStats = new Map();
  // Newest first: the first import with a value for a field wins; backlinks before referring-domains so a domain's page-level links are known.
  const ordered = [...imports].sort((a, b) => (a.report === b.report ? 0 : a.report === "backlinks" ? -1 : 1) || b.started_at - a.started_at);
  for (const imp of ordered) {
    const t = toolsOut.get(imp.tool) ?? { tool: imp.tool, asOf: null, rows: 0 };
    t.rows += imp.rows ?? 0;
    if (imp.as_of && (!t.asOf || imp.as_of > t.asOf)) t.asOf = imp.as_of;
    toolsOut.set(imp.tool, t);
    const pageLevel = imp.report === "backlinks";
    const seen = new Map();
    for (const r of rowsOf(imp.id)) {
      const dt = domainTools.get(r.source_domain) ?? new Map();
      if (!dt.has(imp.tool)) dt.set(imp.tool, imp.as_of ?? null);
      domainTools.set(r.source_domain, dt);
      const st = domainStats.get(r.source_domain) ?? { dr: null, rank: null, spam: null, firstSeen: null };
      st.dr = max(st.dr, r.dr ?? null);
      st.rank = max(st.rank, r.rank ?? null);
      st.spam = max(st.spam, r.spam ?? null);
      if (r.first_seen && (!st.firstSeen || r.first_seen < st.firstSeen)) st.firstSeen = r.first_seen;
      domainStats.set(r.source_domain, st);
      if (!pageLevel && pageDomains.has(r.source_domain)) continue;
      const target = pageKey(r.target_url);
      const base = r.source_url ? `s|${pageKey(r.source_url)}|${target}` : `d|${r.source_domain}|${target}`;
      const nth = seen.get(base) ?? 0;
      seen.set(base, nth + 1);
      const key = `${base}#${nth}`;
      if (pageLevel) pageDomains.add(r.source_domain);
      let rec = byKey.get(key);
      if (!rec) {
        rec = {
          competitor,
          sourceDomain: r.source_domain,
          sourceUrl: r.source_url ?? null,
          targetUrl: r.target_url ?? null,
          anchor: r.anchor ?? "",
          nofollow: r.nofollow == null ? undefined : !!r.nofollow,
          linkType: r.link_type ?? null,
          firstSeen: r.first_seen ?? null,
          lastSeen: r.last_seen ?? null,
          lostAll: !!r.lost,
          dr: r.dr ?? null,
          traffic: r.traffic ?? null,
          rank: r.rank ?? null,
          spamScore: r.spam ?? null,
          pageRank: r.page_rank ?? null,
          placement: r.placement ?? null,
          linkCount: r.links ?? null,
          pageLevel,
          toolMap: new Map([[imp.tool, imp.as_of ?? null]]),
        };
        byKey.set(key, rec);
        continue;
      }
      if (!rec.toolMap.has(imp.tool)) rec.toolMap.set(imp.tool, imp.as_of ?? null);
      if (!rec.sourceUrl && r.source_url) rec.sourceUrl = r.source_url;
      if (!rec.targetUrl && r.target_url) rec.targetUrl = r.target_url;
      if (!rec.anchor && r.anchor) rec.anchor = r.anchor;
      if (rec.nofollow === undefined && r.nofollow != null) rec.nofollow = !!r.nofollow;
      if (!rec.linkType && r.link_type) rec.linkType = r.link_type;
      if (r.first_seen && (!rec.firstSeen || r.first_seen < rec.firstSeen)) rec.firstSeen = r.first_seen;
      if (r.last_seen && (!rec.lastSeen || r.last_seen > rec.lastSeen)) rec.lastSeen = r.last_seen;
      if (!r.lost) rec.lostAll = false;
      rec.dr = max(rec.dr, r.dr ?? null);
      rec.traffic = max(rec.traffic, r.traffic ?? null);
      rec.rank = max(rec.rank, r.rank ?? null);
      rec.spamScore = max(rec.spamScore, r.spam ?? null);
      rec.linkCount = max(rec.linkCount, r.links ?? null);
      if (rec.pageRank == null && r.page_rank != null) rec.pageRank = r.page_rank;
      if (!rec.placement && r.placement) rec.placement = r.placement;
      if (pageLevel) rec.pageLevel = true;
    }
  }
  return { competitor, recs: [...byKey.values()], domainTools, domainStats, tools: [...toolsOut.values()].sort((a, b) => a.tool.localeCompare(b.tool)), domains: new Set(domainTools.keys()) };
}

/** A competitor's numbers, each link once: the shape competitorSummaries has always had, plus `tools`. */
export function summaryOf(m, imports) {
  let links = 0;
  let followed = 0;
  let withRel = 0;
  for (const r of m.recs) {
    if (!r.pageLevel) continue;
    links++;
    if (r.nofollow !== undefined) {
      withRel++;
      if (!r.nofollow) followed++;
    }
  }
  return {
    competitor: m.competitor,
    referringDomains: m.domains.size,
    links,
    dofollowShare: withRel ? +(followed / withRel).toFixed(3) : null,
    tools: m.tools,
    imports: imports.map((i) => ({ id: i.id, tool: i.tool, report: i.report, rows: i.rows, asOf: i.as_of, at: i.started_at, fileName: i.file_name, source: i.source })),
  };
}

/** The public form of one merged link. */
const toolsOf = (map) => [...map.entries()].map(([tool, asOf]) => ({ tool, asOf })).sort((a, b) => a.tool.localeCompare(b.tool));
export const linkOut = (r, ctx) => ({
  competitor: r.competitor,
  sourceDomain: r.sourceDomain,
  sourceUrl: r.sourceUrl,
  targetUrl: r.targetUrl,
  anchor: r.anchor,
  ...(r.nofollow === undefined ? {} : { nofollow: r.nofollow }),
  linkType: r.linkType,
  firstSeen: r.firstSeen,
  lastSeen: r.lastSeen,
  lost: r.lostAll,
  dr: r.dr,
  traffic: r.traffic,
  rank: r.rank,
  spamScore: r.spamScore,
  pageRank: r.pageRank,
  placement: r.placement,
  ...(r.pageLevel ? {} : { linksFromSite: r.linkCount, siteOnly: true }),
  tools: toolsOf(r.toolMap),
  clientHasLink: ctx.ours ? clientLinksFrom(ctx.ours, r.sourceDomain) : null,
  spam: spamOf(ctx.reasons, r.sourceDomain),
});
const spamOf = (reasons, domain) => {
  const reason = reasons?.get(domain) ?? null;
  return reason ? { is: true, reason, label: SPAM_REASON_LABEL[reason] ?? reason } : { is: false, reason: null };
};

const SORTS = ["dr", "firstSeen", "lastSeen", "anchor", "links"];
const ASC_BY_DEFAULT = new Set(["anchor"]);
const badRequest = (message) => Object.assign(new Error(message), { status: 400 });

export function encodeCursor(offset) {
  return Buffer.from(JSON.stringify({ o: offset })).toString("base64url");
}
export function decodeCursor(c) {
  if (!c) return 0;
  try {
    const o = JSON.parse(Buffer.from(String(c), "base64url").toString("utf8"))?.o;
    if (Number.isInteger(o) && o >= 0) return o;
  } catch {
    /* falls through */
  }
  throw badRequest("cursor is not one this route gave");
}

/** The query options a request carries, checked. `q` is a function name → string reader. */
export function parseLinkQuery(q, { defaultLimit = 200 } = {}) {
  const num = (k) => {
    const v = q(k);
    if (v == null || v === "") return null;
    const n = Number(v);
    if (!Number.isFinite(n)) throw badRequest(`${k} must be a number`);
    return n;
  };
  const flag = (k) => q(k) === "1" || q(k) === "true";
  const tri = (k) => {
    const v = q(k);
    if (v == null || v === "") return null;
    if (v === "1" || v === "true") return true;
    if (v === "0" || v === "false") return false;
    throw badRequest(`${k} must be 1 or 0`);
  };
  const view = q("view") || "links";
  if (!["links", "sites"].includes(view)) throw badRequest('view must be "links" or "sites"');
  const sort = q("sort") || "dr";
  if (!SORTS.includes(sort)) throw badRequest(`sort must be one of ${SORTS.join(", ")}`);
  const dir = q("dir") || (ASC_BY_DEFAULT.has(sort) ? "asc" : "desc");
  if (!["asc", "desc"].includes(dir)) throw badRequest('dir must be "asc" or "desc"');
  const limit = Math.min(Math.max(1, Math.floor(num("limit") ?? defaultLimit)), 1000);
  return {
    view,
    // New-mode default: spam hidden (Show spam is off until asked). includeSpam=0 says it outright.
    includeSpam: flag("includeSpam"),
    spamOnly: flag("spamOnly"),
    tool: q("tool") || null,
    followed: tri("followed"),
    minDr: num("minDr"),
    maxDr: num("maxDr"),
    target: (q("target") || "").trim().toLowerCase() || null,
    newDays: num("newDays"),
    lost: tri("lost"),
    notToClient: flag("notToClient"),
    sort,
    dir,
    limit,
    offset: decodeCursor(q("cursor")),
  };
}

/** The params only the merged route understands: any of them (or no competitor) selects the new answer. */
export const NEW_PARAMS = ["merge", "view", "includeSpam", "spamOnly", "tool", "followed", "minDr", "maxDr", "target", "newDays", "lost", "notToClient", "sort", "dir", "cursor"];

/**
 * The answer for the merged route.
 * @param {ReturnType<typeof mergeCompetitor>[]} merged  one per competitor in scope
 * @param {{ ours: Set<string> | null, reasons: Map<string, string> | null, today?: number }} ctx
 */
export function linkView(merged, ctx, o) {
  const today = ctx.today ?? Date.now();
  const newSince = o.newDays != null ? new Date(today - o.newDays * DAY).toISOString().slice(0, 10) : null;
  const keep = (r) => {
    if (o.tool && !r.toolMap.has(o.tool)) return false;
    if (o.followed !== null && (r.nofollow === undefined || r.nofollow === o.followed)) return false;
    if (o.minDr != null && !(r.dr != null && r.dr >= o.minDr)) return false;
    if (o.maxDr != null && !(r.dr != null && r.dr <= o.maxDr)) return false;
    if (o.target && !(r.targetUrl ?? "").toLowerCase().includes(o.target)) return false;
    if (newSince && !(r.firstSeen && r.firstSeen >= newSince)) return false;
    if (o.lost !== null && r.lostAll !== o.lost) return false;
    if (o.notToClient && (!ctx.ours || clientLinksFrom(ctx.ours, r.sourceDomain))) return false;
    return true;
  };
  const matched = [];
  for (const m of merged) for (const r of m.recs) if (keep(r)) matched.push(r);
  const isSpam = (r) => !!ctx.reasons?.has(r.sourceDomain);
  const sign = o.dir === "asc" ? 1 : -1;
  const cmpNum = (a, b) => (a == null ? (b == null ? 0 : 1) : b == null ? -1 : (a - b) * sign);
  const cmpStr = (a, b) => (!a ? (!b ? 0 : 1) : !b ? -1 : a < b ? -sign : a > b ? sign : 0);

  let rows;
  let spamInList;
  let hiddenSpam = 0;
  // Links the filtered set has from each site (the "links" sort, and `siteLinks` on a link).
  const siteLinks = new Map();
  for (const r of matched) siteLinks.set(r.sourceDomain, (siteLinks.get(r.sourceDomain) ?? 0) + (r.pageLevel ? 1 : r.linkCount ?? 1));
  if (o.view === "links") {
    spamInList = matched.filter(isSpam).length;
    rows = o.spamOnly ? matched.filter(isSpam) : o.includeSpam ? matched : matched.filter((r) => !isSpam(r));
    if (!o.includeSpam && !o.spamOnly) hiddenSpam = spamInList;
    const by = {
      dr: (a, b) => cmpNum(a.dr, b.dr),
      firstSeen: (a, b) => cmpStr(a.firstSeen, b.firstSeen),
      lastSeen: (a, b) => cmpStr(a.lastSeen, b.lastSeen),
      anchor: (a, b) => cmpStr(a.anchor?.toLowerCase(), b.anchor?.toLowerCase()),
      links: (a, b) => cmpNum(siteLinks.get(a.sourceDomain), siteLinks.get(b.sourceDomain)),
    }[o.sort];
    rows.sort((a, b) => by(a, b) || a.sourceDomain.localeCompare(b.sourceDomain) || String(a.sourceUrl ?? "").localeCompare(String(b.sourceUrl ?? "")) || String(a.targetUrl ?? "").localeCompare(String(b.targetUrl ?? "")) || a.competitor.localeCompare(b.competitor));
  } else {
    const sites = new Map();
    // A tool that has the site only as a referring domain (no page-level link of its own) still shows on it, unless a tool filter is on.
    const siteTools = new Map();
    if (!o.tool) for (const m of merged) for (const [domain, tools] of m.domainTools) if (siteLinks.has(domain)) siteTools.set(domain, new Map([...(siteTools.get(domain) ?? []), ...tools]));
    for (const r of matched) {
      const s = sites.get(r.sourceDomain) ?? { sourceDomain: r.sourceDomain, links: 0, followed: 0, withRel: 0, bestDr: null, traffic: null, rank: null, spamScore: null, firstSeen: null, lastSeen: null, lostAll: true, anchors: new Map(), targets: new Map(), competitors: new Map(), toolMap: new Map(), types: new Set() };
      const n = r.pageLevel ? 1 : r.linkCount ?? 1;
      s.links += n;
      if (r.nofollow !== undefined) {
        s.withRel += n;
        if (!r.nofollow) s.followed += n;
      }
      s.bestDr = max(s.bestDr, r.dr);
      s.traffic = max(s.traffic, r.traffic);
      s.rank = max(s.rank, r.rank);
      s.spamScore = max(s.spamScore, r.spamScore);
      if (r.firstSeen && (!s.firstSeen || r.firstSeen < s.firstSeen)) s.firstSeen = r.firstSeen;
      if (r.lastSeen && (!s.lastSeen || r.lastSeen > s.lastSeen)) s.lastSeen = r.lastSeen;
      if (!r.lostAll) s.lostAll = false;
      if (r.anchor) s.anchors.set(r.anchor, (s.anchors.get(r.anchor) ?? 0) + 1);
      if (r.targetUrl) s.targets.set(r.targetUrl, (s.targets.get(r.targetUrl) ?? 0) + n);
      s.competitors.set(r.competitor, (s.competitors.get(r.competitor) ?? 0) + n);
      for (const [t, asOf] of r.toolMap) if (!s.toolMap.has(t)) s.toolMap.set(t, asOf);
      for (const [t, asOf] of siteTools.get(r.sourceDomain) ?? []) if (!s.toolMap.has(t)) s.toolMap.set(t, asOf);
      sites.set(r.sourceDomain, s);
    }
    const all = [...sites.values()];
    spamInList = all.filter((s) => ctx.reasons?.has(s.sourceDomain)).length;
    const siteSpam = (s) => ctx.reasons?.has(s.sourceDomain);
    rows = o.spamOnly ? all.filter(siteSpam) : o.includeSpam ? all : all.filter((s) => !siteSpam(s));
    if (!o.includeSpam && !o.spamOnly) hiddenSpam = spamInList;
    const by = {
      dr: (a, b) => cmpNum(a.bestDr, b.bestDr),
      firstSeen: (a, b) => cmpStr(a.firstSeen, b.firstSeen),
      lastSeen: (a, b) => cmpStr(a.lastSeen, b.lastSeen),
      anchor: (a, b) => cmpStr(a.sourceDomain, b.sourceDomain),
      links: (a, b) => cmpNum(a.links, b.links),
    }[o.sort];
    rows.sort((a, b) => by(a, b) || b.competitors.size - a.competitors.size || a.sourceDomain.localeCompare(b.sourceDomain));
  }

  const total = rows.length;
  const page = rows.slice(o.offset, o.offset + o.limit);
  const items =
    o.view === "links"
      ? page.map((r) => ({ ...linkOut(r, ctx), siteLinks: siteLinks.get(r.sourceDomain) }))
      : page.map((s) => ({
          sourceDomain: s.sourceDomain,
          links: s.links,
          followed: s.followed,
          bestDr: s.bestDr,
          traffic: s.traffic,
          rank: s.rank,
          spamScore: s.spamScore,
          firstSeen: s.firstSeen,
          lastSeen: s.lastSeen,
          lost: s.lostAll,
          anchors: [...s.anchors.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5).map(([anchor, links]) => ({ anchor, links })),
          targets: [...s.targets.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5).map(([url, links]) => ({ url, links })),
          targetCount: s.targets.size,
          competitors: [...s.competitors.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([competitor, links]) => ({ competitor, links })),
          competitorsLinked: s.competitors.size,
          tools: toolsOf(s.toolMap),
          clientHasLink: ctx.ours ? clientLinksFrom(ctx.ours, s.sourceDomain) : null,
          spam: spamOf(ctx.reasons, s.sourceDomain),
        }));
  // What spam there is per competitor in this filtered set (links or sites), for a "Spam (N)" count beside the picker.
  const spamLinksByCompetitor = {};
  const spamSites = new Map();
  if (ctx.reasons?.size)
    for (const r of matched) {
      if (!isSpam(r)) continue;
      spamLinksByCompetitor[r.competitor] = (spamLinksByCompetitor[r.competitor] ?? 0) + 1;
      (spamSites.get(r.competitor) ?? spamSites.set(r.competitor, new Set()).get(r.competitor)).add(r.sourceDomain);
    }
  const spamSitesByCompetitor = Object.fromEntries([...spamSites].map(([c, set]) => [c, set.size]));
  // Distinct spam sites in this filtered set by why they are spam.
  const spamDomains = new Map();
  for (const r of matched) if (isSpam(r)) spamDomains.set(r.sourceDomain, ctx.reasons.get(r.sourceDomain));
  const spamSitesByReason = {};
  for (const reason of spamDomains.values()) spamSitesByReason[reason] = (spamSitesByReason[reason] ?? 0) + 1;
  return {
    view: o.view,
    total,
    nextCursor: o.offset + o.limit < total ? encodeCursor(o.offset + o.limit) : null,
    includeSpam: o.includeSpam,
    hiddenSpam,
    spamInList,
    spamLinksByCompetitor,
    spamSitesByCompetitor,
    spamSitesByReason,
    items,
  };
}
