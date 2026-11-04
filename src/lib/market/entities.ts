// ---------------------------------------------------------------------------
// One competitor across all the places (docs/MARKET-PLAN.md, rule 5): the domain (organic), the Google listing id (map pack and grid) and the
// name in AI answers are merged into ONE entity, so "who owns what" is one row. A chosen competitor that ranks nowhere is still listed (all
// `ranks` false) and flagged in `chosenCheck`; the ones that do rank and are not chosen are the suggestions.
//
// Reuses buildCompetitorView (the organic + map merge market_competitors uses), brandMatch (a map listing with no website → its domain) and the
// AI store's own matching (`named[].who` is the competitor's domain when the answer's entity matched a tracked competitor).
//
// Pure: the server, the route and the MCP load it.
// ---------------------------------------------------------------------------

import { businessLabel } from "./businessLabel.ts";
import { normalizeDomain } from "../projectDomain.ts";
import { isDirectory, type RankedItem } from "../rank/competitors.ts";
import { brandMatch, buildCompetitorView, type CompetitorRow } from "./competitorsView.ts";
import { allMetrics, type ScanPoint } from "../grid/metrics.ts";
import type { RunRow } from "../ai/metrics.ts";
import type { ChosenCheckRow, Competitor, MarketReading, Place } from "./types.ts";

export interface CheckIn {
  id: string;
  keyword: string;
  location: string;
  /** "desktop" | "mobile": a keyword tracked on both is checked on both, and the two are not the same ranking. */
  device?: string;
  checkedAt: number;
  depth: number;
  /** Where it was asked to run from, when the check says ("Naples (city center)"). */
  from?: string | null;
  /** What kind of point that was: "home" | "point" (the shop's pin) | "city-center" | ... */
  fromKind?: string | null;
  items: readonly RankedItem[];
}

export interface GridIn {
  id: string;
  keyword: string;
  startedAt: number;
  size: number;
  /** Spacing in miles, and who made the scan: an import tool ("brightlocal") or nothing (RankLens's own). Set for imported scans so the cell says so. */
  spacingMiles?: number;
  source?: string;
  points: readonly ScanPoint[];
  businesses: Record<string, { title: string; domain: string | null }>;
}

export interface EntityInputs {
  /** rosterKey(query) → market id, for every keyword of the client. */
  marketOfKeyword: Readonly<Record<string, string>>;
  organic: readonly CheckIn[];
  maps: readonly CheckIn[];
  grid: readonly GridIn[];
  /** The newest settled AI cycle's counted runs (brand checks left out); Google AI Overview runs are `platform: "ai_overview"`. */
  aiRuns: readonly RunRow[];
  /** promptId → market id (the prompts' own markets): reads which market an answer is about. Without it the per-market AI readings stay empty. */
  marketOfPrompt?: ReadonlyMap<string, string>;
  /** The keyword typed as-is into the assistants and Google's AI Overview (docs/MARKET-PLAN-2.md §2); `keyword` is the one asked. */
  aiKeywordRuns?: readonly (RunRow & { keyword: string })[];
  ownDomain: string | null;
  ownNames: readonly string[];
  /** Chosen per market (the union of the keywords' chosen competitors) and the client-wide ones. */
  chosenByMarket: Readonly<Record<string, readonly string[]>>;
  chosenAll: readonly string[];
  /** Referring domains per competitor domain, from the stored backlink imports. */
  refDomains: Readonly<Record<string, number>>;
  rosterKey: (q: string) => string;
}

const letters = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");
const nd = (d: string | null | undefined) => normalizeDomain(d ?? undefined) ?? null;

interface Acc {
  entityId: string;
  name: string;
  domains: Set<string>;
  cids: Set<string>;
  organic: Map<string, number>; // market → best position
  mapPack: Map<string, number>;
  gridShares: number[];
  aiNamed: number;
  aiCitedHits: number;
  aiCitedOf: number;
  aoNamed: number;
  aikNamed: number;
  /** Per market readings, for the service × place map. */
  gridBy: Map<string, number[]>;
  aiBy: Map<string, number>;
  aoBy: Map<string, number>;
  aikBy: Map<string, number>;
  pageBy: Map<string, { pos: number; url: string }>;
  fromBy: Map<string, Map<string, number>>;
  rating: number | null;
  votes: number | null;
  category: string | null;
}

const bestOf = (m: Map<string, number>) => (m.size ? Math.min(...m.values()) : null);

/** The competitors across the five places, and the chosen-competitor check per market. */
export function buildEntities(i: EntityInputs): { competitors: Competitor[]; chosenCheck: ChosenCheckRow[] } {
  const acc = new Map<string, Acc>();
  const byDomain = new Map<string, string>(); // domain → entityId
  const byCid = new Map<string, string>();
  const mk = (id: string, name: string): Acc => {
    let e = acc.get(id);
    if (!e) acc.set(id, (e = { entityId: id, name, domains: new Set(), cids: new Set(), organic: new Map(), mapPack: new Map(), gridShares: [], aiNamed: 0, aiCitedHits: 0, aiCitedOf: 0, aoNamed: 0, aikNamed: 0, gridBy: new Map(), aiBy: new Map(), aoBy: new Map(), aikBy: new Map(), pageBy: new Map(), fromBy: new Map(), rating: null, votes: null, category: null }));
    return e;
  };
  const marketOf = (kw: string) => i.marketOfKeyword[i.rosterKey(kw)] ?? null;
  const own = nd(i.ownDomain);
  const isOwn = (domain: string | null, name?: string) => (!!own && !!domain && (domain === own || domain.endsWith(`.${own}`))) || (!!name && i.ownNames.some((n) => letters(n).length >= 6 && letters(n) === letters(name)));

  // 1. Organic + map pack: the same merge market_competitors reads.
  const toView = (cs: readonly CheckIn[]) => cs.map((c) => ({ keyword: c.keyword, checkedAt: c.checkedAt, items: c.items }));
  const view = buildCompetitorView({ organic: toView(i.organic), maps: toView(i.maps), ownDomain: i.ownDomain, ownNames: i.ownNames, top: 10 });
  const rows: CompetitorRow[] = [...view.both, ...view.organicOnly, ...view.mapsOnly];
  for (const r of rows) {
    if (r.directory) continue;
    const id = r.cid ? `cid:${r.cid}` : r.domain ?? r.key;
    const e = mk(id, r.name);
    if (r.domain) {
      e.domains.add(r.domain);
      byDomain.set(r.domain, id);
    }
    if (r.cid) {
      e.cids.add(r.cid);
      byCid.set(r.cid, id);
    }
    if (r.rating != null) e.rating = r.rating;
    if (r.votes != null) e.votes = r.votes;
    if (r.category) e.category = r.category;
    for (const k of r.keywords) {
      const m = marketOf(k.keyword);
      if (!m) continue;
      if (k.organic != null) e.organic.set(m, Math.min(e.organic.get(m) ?? 99, k.organic));
      if (k.maps != null) e.mapPack.set(m, Math.min(e.mapPack.get(m) ?? 99, k.maps));
    }
  }

  // 1b. The page of theirs that ranks best on Google in each market.
  for (const c of i.organic) {
    const m = marketOf(c.keyword);
    if (!m) continue;
    for (const it of c.items) {
      if (it.type !== "organic" || it.rankGroup == null || !it.url) continue;
      const d = nd(it.domain ?? it.url);
      const id = d ? byDomain.get(d) : null;
      const e = id ? acc.get(id) : null;
      if (!e) continue;
      const cur = e.pageBy.get(m);
      if (!cur || it.rankGroup < cur.pos) e.pageBy.set(m, { pos: it.rankGroup, url: it.url });
    }
  }

  // 2. The grid: each business's share of points in the top 3, matched by domain, cid or brand.
  for (const g of i.grid) {
    const m = marketOf(g.keyword);
    if (!m) continue;
    for (const b of allMetrics(g.points)) {
      const biz = g.businesses[b.key];
      if (!biz || b.shareTop3 == null) continue;
      const rawDomain = nd(biz.domain);
      const d = rawDomain && !isDirectory(rawDomain) ? rawDomain : null;
      if (isOwn(d, biz.title)) continue;
      const id = byCid.get(b.key) || (d && byDomain.get(d)) || [...byDomain.keys()].map((x) => byDomain.get(x) as string).find((eid) => [...(acc.get(eid)?.domains ?? [])].some((dd) => brandMatch(biz.title, dd)));
      const e = id ? (acc.get(id) as Acc) : mk(`cid:${b.key}`, biz.title);
      if (!id) {
        if (d) {
          e.domains.add(d);
          byDomain.set(d, e.entityId);
        }
        e.cids.add(b.key);
        byCid.set(b.key, e.entityId);
      }
      e.gridShares.push(b.shareTop3);
      e.gridBy.set(m, [...(e.gridBy.get(m) ?? []), b.shareTop3]);
    }
  }

  // 3. AI answers: who each answer named. `who` is the competitor's domain when the answer's entity matched one that is tracked.
  const plain = i.aiRuns.filter((r) => r.platform !== "ai_overview");
  const ao = i.aiRuns.filter((r) => r.platform === "ai_overview");
  const entityForName = (name: string, who: string | null): Acc | null => {
    if (who === "client") return null;
    const rawDomain = nd(who);
    const wd = rawDomain && !isDirectory(rawDomain) ? rawDomain : null;
    if (isDirectory(name)) return null;
    const hit = (wd && byDomain.get(wd)) || [...acc.values()].find((e) => [...e.domains].some((d) => brandMatch(name, d)) || letters(e.name) === letters(name))?.entityId;
    if (hit) return acc.get(hit) as Acc;
    if (wd) {
      const e = mk(wd, name);
      e.domains.add(wd);
      byDomain.set(wd, wd);
      return e;
    }
    return mk(`name:${letters(name)}`, name);
  };
  const tally = (runs: readonly RunRow[], marketOfRun: (r: RunRow) => string | null, onNamed: (e: Acc, market: string | null, r: RunRow) => void, cited?: (e: Acc, c: boolean) => void) => {
    for (const r of runs) {
      const seen = new Set<string>();
      const market = marketOfRun(r);
      for (const n of r.named ?? []) {
        const e = entityForName(n.name, n.who);
        if (e && !seen.has(e.entityId)) {
          seen.add(e.entityId);
          onNamed(e, market, r);
        }
      }
      if (cited) for (const c of r.competitors) {
        const e = entityForName(c.name, c.key);
        if (e) cited(e, c.cited);
      }
    }
  };
  const bump = (m: Map<string, number>, k: string | null) => void (k && m.set(k, (m.get(k) ?? 0) + 1));
  const byPrompt = (r: RunRow) => i.marketOfPrompt?.get(r.promptId) ?? null;
  const byKeyword = (r: RunRow) => marketOf((r as RunRow & { keyword?: string }).keyword ?? "");
  tally(plain, byPrompt, (e, m, r) => {
    e.aiNamed++;
    bump(e.aiBy, m);
    // The sites the answer cites: where AI finds this competitor (its own site and Google's pages are not "a place it is listed").
    if (m) {
      const from = e.fromBy.get(m) ?? new Map<string, number>();
      for (const s of r.sources ?? []) {
        const d = nd(s.domain);
        if (d && !/(^|\.)google\./.test(d) && ![...e.domains].some((x) => x === d || d.endsWith(`.${x}`))) from.set(d, (from.get(d) ?? 0) + 1);
      }
      e.fromBy.set(m, from);
    }
  }, (e, c) => {
    e.aiCitedOf++;
    if (c) e.aiCitedHits++;
  });
  tally(ao, byPrompt, (e, m) => {
    e.aoNamed++;
    bump(e.aoBy, m);
  });
  const kwRuns = i.aiKeywordRuns ?? [];
  tally(kwRuns, byKeyword, (e, m) => {
    e.aikNamed++;
    bump(e.aikBy, m);
  });
  // The answers read per market (the "of" of every reading).
  const ofBy = (runs: readonly RunRow[], marketOfRun: (r: RunRow) => string | null) => {
    const m = new Map<string, number>();
    for (const r of runs) bump(m, marketOfRun(r));
    return m;
  };
  const aiOfBy = ofBy(plain, byPrompt);
  const aoOfBy = ofBy(ao, byPrompt);
  const aikOfBy = ofBy(kwRuns, byKeyword);

  // 4. Chosen competitors that rank nowhere are still listed.
  const chosenSet = new Set(i.chosenAll.map((d) => nd(d)).filter((d): d is string => !!d && !isDirectory(d)));
  for (const d of chosenSet) if (!byDomain.has(d)) {
    const e = mk(d, d);
    e.domains.add(d);
    byDomain.set(d, d);
  }

  const aiOf = plain.length;
  const aikOf = kwRuns.length;
  const top = (m: Map<string, number> | undefined) => (m ? [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3).map(([d]) => d) : []);
  const readingsOf = (e: Acc): Record<string, MarketReading> => {
    const out: Record<string, MarketReading> = {};
    const at = (m: string) => (out[m] ??= {});
    for (const [m, p] of e.organic) at(m).organic = p;
    for (const [m, p] of e.mapPack) at(m).mapPack = p;
    for (const [m, xs] of e.gridBy) at(m).grid = Math.round(xs.reduce((a, b) => a + b, 0) / xs.length);
    for (const [m, n] of e.aiBy) at(m).ai = { named: n, of: aiOfBy.get(m) ?? n };
    for (const [m, n] of e.aoBy) at(m).aiOverview = { named: n, of: aoOfBy.get(m) ?? n };
    for (const [m, n] of e.aikBy) at(m).aiKeyword = { named: n, of: aikOfBy.get(m) ?? n };
    for (const [m, p] of e.pageBy) if (out[m]) out[m].page = p.url;
    for (const [m, f] of e.fromBy) if (out[m]) out[m].aiFrom = top(f);
    return out;
  };
  const competitors: Competitor[] = [...acc.values()]
    .filter((e) => businessLabel(e.name))
    .filter((e) => !isDirectory([...e.domains][0] ?? "") || [...e.domains].some((d) => chosenSet.has(d)))
    .map((e) => {
      const domains = [...e.domains];
      const chosen = domains.some((d) => chosenSet.has(d));
      const ref = domains.map((d) => i.refDomains[d]).find((n) => n != null) ?? null;
      const gridShare = e.gridShares.length ? Math.round(e.gridShares.reduce((a, b) => a + b, 0) / e.gridShares.length) : null;
      return {
        entityId: e.entityId,
        name: e.name,
        domains,
        cids: [...e.cids],
        places: {
          organic: e.organic.size ? { markets: e.organic.size, best: bestOf(e.organic) } : null,
          mapPack: e.mapPack.size ? { markets: e.mapPack.size, best: bestOf(e.mapPack) } : null,
          grid: gridShare != null ? { shareTop3: gridShare } : null,
          ai: e.aiNamed ? { named: e.aiNamed, of: aiOf } : null,
          aiKeyword: e.aikNamed ? { named: e.aikNamed, of: aikOf } : null,
        },
        aiCited: e.aiCitedOf ? { hits: e.aiCitedHits, of: e.aiCitedOf } : null,
        strengths: { refDomains: ref, linkWeight: null, gbpCategories: e.category ? [e.category] : [], gbpReviews: e.votes, gbpRating: e.rating },
        chosen,
        ranks: { organic: e.organic.size > 0, mapPack: e.mapPack.size > 0, grid: e.gridShares.length > 0, ai: e.aiNamed > 0, aiOverview: e.aoNamed > 0, aiKeyword: e.aikNamed > 0 } as Record<Place, boolean>,
        byMarket: readingsOf(e),
      };
    });
  const presence = (c: Competitor) => Object.values(c.ranks).filter(Boolean).length;
  competitors.sort((a, b) => Number(b.chosen) - Number(a.chosen) || presence(b) - presence(a) || (a.places.organic?.best ?? 99) - (b.places.organic?.best ?? 99) || a.name.localeCompare(b.name));

  return { competitors: competitors.slice(0, 40), chosenCheck: chosenCheckOf(i, view, own) };
}

/** Per market: chosen competitors not in the market's top 10 on Google, and the domains that are there and not chosen. */
function chosenCheckOf(i: EntityInputs, view: ReturnType<typeof buildCompetitorView>, own: string | null): ChosenCheckRow[] {
  const out: ChosenCheckRow[] = [];
  const topByMarket = new Map<string, Map<string, number>>(); // market → domain → best organic position
  for (const c of i.organic) {
    const m = i.marketOfKeyword[i.rosterKey(c.keyword)];
    if (!m) continue;
    const t = topByMarket.get(m) ?? new Map<string, number>();
    for (const it of c.items) {
      if (it.type !== "organic" || it.rankGroup == null || it.rankGroup > 10) continue;
      const d = nd(it.domain ?? it.url);
      if (!d || (own && (d === own || d.endsWith(`.${own}`)))) continue;
      t.set(d, Math.min(t.get(d) ?? 99, it.rankGroup));
    }
    topByMarket.set(m, t);
  }
  void view;
  for (const [market, chosen] of Object.entries(i.chosenByMarket)) {
    const top = topByMarket.get(market);
    if (!top) continue; // no organic check for this market: nothing to say
    const chosenSet = new Set(chosen.map((d) => nd(d)).filter((d): d is string => !!d && !isDirectory(d)));
    const notRanking = [...chosenSet].filter((d) => ![...top.keys()].some((t) => t === d || t.endsWith(`.${d}`)));
    const suggested = [...top.entries()]
      .filter(([d]) => !chosenSet.has(d) && !isDirectory(d))
      .sort((a, b) => a[1] - b[1])
      .slice(0, 3)
      .map(([d]) => d);
    if (notRanking.length || (chosenSet.size && suggested.length)) out.push({ market, notRanking, suggested });
  }
  return out;
}

/** Who is ahead of the client on Google in one market: the best organic position per domain over the market's checks, those above the client's (or the top 3 when it isn't there). */
export function aheadOrganic(checks: readonly CheckIn[], ownDomain: string | null, clientBest: number | null, cap = 3): { domain: string; position: number }[] {
  const own = nd(ownDomain);
  const best = new Map<string, number>();
  for (const c of checks) {
    for (const it of c.items) {
      if (it.type !== "organic" || it.rankGroup == null) continue;
      const d = nd(it.domain ?? it.url);
      if (!d || (own && (d === own || d.endsWith(`.${own}`))) || isDirectory(d)) continue;
      best.set(d, Math.min(best.get(d) ?? 99, it.rankGroup));
    }
  }
  const limit = clientBest ?? 4;
  return [...best.entries()].filter(([, p]) => p < limit).sort((a, b) => a[1] - b[1]).slice(0, cap).map(([domain, position]) => ({ domain, position }));
}

/** The same for the map pack (by the listing's domain or name). */
export function aheadMap(checks: readonly CheckIn[], ownDomain: string | null, ownNames: readonly string[], clientBest: number | null, cap = 3): { name: string; domain: string | null; cid?: string; position: number }[] {
  const best = new Map<string, { name: string; domain: string | null; cid?: string; position: number }>();
  for (const c of checks) {
    for (const it of c.items) {
      if (it.type !== "maps" || it.rankGroup == null) continue;
      const d = nd(it.domain ?? it.url);
      const name = it.title ?? d ?? "";
      const own = nd(ownDomain);
      if ((own && d && (d === own || d.endsWith(`.${own}`))) || (name && ownNames.some((n) => letters(n).length >= 6 && letters(n) === letters(name)))) continue;
      const key = it.cid ? `cid:${it.cid}` : d ?? letters(name);
      const cur = best.get(key);
      if (!cur || it.rankGroup < cur.position) best.set(key, { name, domain: d && !isDirectory(d) ? d : null, cid: it.cid, position: it.rankGroup });
    }
  }
  const limit = clientBest ?? 4;
  return [...best.values()].filter((b) => b.position < limit).sort((a, b) => a.position - b.position).slice(0, cap);
}
