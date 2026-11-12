// ---------------------------------------------------------------------------
// The Market overview, assembled (docs/MARKET-PLAN.md): the stores' readings go in as plain data (`OverviewInputs`), the one shape of
// types.ts comes out. The route, LinkMap's /api/v1 route and the MCP's market_overview all call this, so they cannot disagree.
//
// Every number comes from a check located in that market's city (rule 2): the cell says where, and a Search Console average is never read
// as a position. Without volumes every market weighs the same, and a note says so (rule 3).
//
// Pure: no I/O, no clock (the caller passes `now`).
// ---------------------------------------------------------------------------

import { MIN_AI_READINGS, overviewWords } from "../ai/sample.ts";
import { primaryDevice, settingsOf, type ReportSettings } from "../report/settings.ts";
import { aiCell, gridCell, hardToWin, isFarFromShop, mapPackCell, marketStatus, offCell, organicCell } from "./visibility.ts";
import { DEFAULT_SERVICE_RULES, groupMarkets, marketForText, marketIdOf, type MarketKeyword, type ServiceRules, type StoredVolumeIn } from "./markets.ts";
import { aheadMap, aheadOrganic, buildEntities, type CheckIn, type GridIn } from "./entities.ts";
import { coverageRows, type CoverageKeyword } from "./coverage.ts";
import { annotateCompetitors, buildCompetitorMap, readClient } from "./competitorMap.ts";
import { buildCauses, type IssueIn } from "./causes.ts";
import { buildMoves, type PlaybookRowIn } from "./moves.ts";
import { positionOf, type KeywordCompetitor } from "../rank/competitors.ts";
import { pageKey } from "../rank/trackedPositions.ts";
import { mapsPositionOf } from "./competitorsView.ts";
import { clientMetrics, allMetrics } from "../grid/metrics.ts";
import { latestCycle, type RunRow } from "../ai/metrics.ts";
import { platformOf } from "../ai/platforms.ts";
import { OVERVIEW_PLATFORM, type KeywordRun, type OverviewState } from "../ai/keywords.ts";
import { expectedCtr } from "../engine/ctrCurve.ts";
import { rosterKey } from "../rank/types.ts";
import type { AiPrompt, AiTracking } from "../ai/types.ts";
import type { RankSchedule } from "../rank/schedule.ts";
import type { MapsSchedule } from "../rank/mapsSchedule.ts";
import type { MapGridSetting } from "../grid/schedule.ts";
import type { Cell, Market, MarketFleet, MarketOverview, Place, TimelineChange, TimelinePoint } from "./types.ts";
import { clientCid } from "../client/listingId.ts";

export interface TrackedIn extends MarketKeyword {
  competitors?: readonly KeywordCompetitor[];
  mapCompetitors?: readonly { cid?: string; domain?: string | null; name?: string }[];
  schedule?: CoverageKeyword["schedule"];
  device?: "desktop" | "mobile";
}

export interface OverviewInputs {
  now: number;
  coreServices?: string[];
  gscImpressions?: readonly { query: string; impressions: number }[];
  project: {
    id: string;
    reportSettings?: ReportSettings;
    name: string;
    domain: string | null;
    /** The business's names (project name, Google Business name): how its map listing is recognised. */
    names: string[];
    cities: string[];
    homePoint?: { lat: number; lng: number; cid?: string; confirmedAt?: number } | null;
    competitorDomains?: string[];
    rankSchedule?: RankSchedule | null;
    mapsSchedule?: MapsSchedule | null;
    mapGrid?: MapGridSetting | null;
    aiTracking?: Partial<AiTracking> | null;
    keywordVolumes?: { on?: boolean } | null;
  };
  keywords: readonly TrackedIn[];
  aiPrompts: readonly AiPrompt[];
  /** The newest good check per keyword (any location), with its items. */
  organic: readonly CheckIn[];
  maps: readonly CheckIn[];
  /** The newest finished scan of each keyword, with its points. */
  grid: readonly GridIn[];
  /** Every counted AI run of the last months (brand checks already left out). */
  aiRuns: readonly RunRow[];
  /**
   * The answers to each tracked KEYWORD as typed (src/lib/ai/keywords.ts), the last ~45 days, brand keywords already left out: the paid runs (AI Mode and
   * the chat assistants) and Google's AI Overview read out of the SERP checks (`platform: "ai_overview"`, id `serp|<check id>`). Absent: none read.
   */
  aiKeywordRuns?: readonly KeywordRun[];
  /** What each SERP check said about the AI Overview on its keyword: shown / none / unread. Lets the cell say "Google showed none on 3 of 4". */
  aiKeywordOverviews?: readonly { keyword: string; state: OverviewState; at: number; checkId: string }[];
  volumes: readonly StoredVolumeIn[];
  /** Miles from each keyword's check point to the shop (rosterKey → miles); absent when either is unknown. */
  distanceMiles: Readonly<Record<string, number>>;
  issues: readonly IssueIn[];
  cannibalisation: readonly { keyword: string; pages: string[]; evidence?: string; issueId?: string; url?: string; subject?: string }[];
  aiSources: { runs: number; clientCitedRuns: number; uncited: { domain: string; citations: number }[] } | null;
  backlinkGap: { title: string; evidence: string; marketIds: string[] } | null;
  gbpGap: { title: string; evidence: string; marketIds: string[] } | null;
  refDomains: Readonly<Record<string, number>>;
  playbook: readonly PlaybookRowIn[];
  citationUnitUsd: number | null;
  plannedIssueIds?: ReadonlySet<string>;
  /** The web team's hourly rate in USD, when the cost settings hold one. */
  webTeamHourlyUsd?: number | null;
  /** A client's own service rules (docs/MARKET-FIXES.md §2); the default table when absent. */
  serviceRules?: ServiceRules;
  measuredPrices?: Record<string, number>;
  /** Dated readings for the timelines (last ~90 days). */
  history: {
    organic: readonly { keyword: string; at: number; position: number | null }[];
    maps: readonly { keyword: string; at: number; position: number | null }[];
    grid: readonly { keyword: string; at: number; shareTop3: number | null }[];
  };
  /** Dated changes of the client (work items, page patches, citations, GBP changes, notes). `keywords`/`url` say what they are about; neither = the whole site. */
  changes: readonly { at: number; kind: string; title: string; ref: string | null; keywords?: string[]; url?: string }[];
  /** How many volumes / readings the stores hold, for coverage. */
  volumesAt: number | null;
  gridAt: number | null;
}

const iso = (ms: number) => new Date(ms).toISOString();
/**
 * The check that stands for each keyword: the newest COMPUTER check, or, when it has none, the newest phone check. A keyword tracked on both devices
 * is checked on both, the phone's pass runs last, and "the newest" read the phone's position as the keyword's (SERP Tracker shows the computer's).
 */
const newestPerKeyword = (checks: readonly CheckIn[]): CheckIn[] => {
  const by = new Map<string, CheckIn>();
  const better = (c: CheckIn, cur: CheckIn) => {
    const cd = c.device === "mobile" ? 1 : 0;
    const ud = cur.device === "mobile" ? 1 : 0;
    return cd !== ud ? cd < ud : c.checkedAt > cur.checkedAt;
  };
  for (const c of checks) {
    const cur = by.get(rosterKey(c.keyword));
    if (!cur || better(c, cur)) by.set(rosterKey(c.keyword), c);
  }
  return [...by.values()];
};

/** Where a check was made from, in words ("Naples (city center)", never an object). */
const fromOf = (c: CheckIn): string => {
  const f = c.from as unknown;
  if (typeof f === "string" && f) return f;
  if (f && typeof f === "object" && typeof (f as { label?: unknown }).label === "string") return (f as { label: string }).label;
  return String(c.location ?? "").replace(/,\s*United States$/i, "").replace(/\s*,\s*/g, ", ");
};
/** Whether a check ran from the shop's pin (a placed or confirmed point), from what the check itself says it ran from. */
const fromPin = (c: CheckIn): boolean | null => (c.fromKind ? c.fromKind === "home" || c.fromKind === "point" : null);

export function buildOverview(i: OverviewInputs): MarketOverview {
  const p = i.project;
  const keywords = i.keywords.filter((k) => k.status !== "retired");
  const settings = settingsOf({ settings: p.reportSettings });
  const core = new Set((i.coreServices ?? []).map((s) => marketIdOf(s, [], undefined, i.serviceRules).split("|")[0]));
  const intents = groupMarkets(keywords, { cities: p.cities, volumes: i.volumes, rules: i.serviceRules })
    .filter((m) => settings.markets === "all" || (settings.markets === "pick" ? settings.marketIds.includes(m.id) : core.has(m.service.toLowerCase())))
    .map((m) => {
      if (m.demand || !settings.sources.searchConsole) return m;
      const impressions = (i.gscImpressions ?? []).filter((r) => m.keywords.some((k) => rosterKey(k) === rosterKey(r.query))).reduce((n, r) => n + r.impressions, 0);
      return impressions ? { ...m, demand: { searches: impressions, worthUsd: null, source: "Search Console impressions" } } : m;
    });
  const haveDemand = intents.some((m) => m.demand);
  const marketOfKeyword: Record<string, string> = Object.fromEntries(keywords.map((k) => [rosterKey(k.query), marketIdOf(k.query, p.cities, k.location, i.serviceRules)]));
  const kwOfMarket = (id: string) => Object.entries(marketOfKeyword).filter(([, m]) => m === id).map(([k]) => k);

  const organic = newestPerKeyword(i.organic.filter((c) => (c.device ?? "desktop") === primaryDevice(p.reportSettings)));
  const maps = newestPerKeyword(i.maps);
  const own = p.domain;
  const ownCid = clientCid(p);

  // --- AI: the newest settled cycle, per market through the prompts' keywords ---
  const cyc = latestCycle(i.aiRuns);
  const aiRows = cyc.rows;
  // A prompt belongs to a market by the same normalisation as the keywords, run on the prompt's own text (the prompts carry no keyword): its service
  // (synonyms, fillers) and the town it names. A prompt that names a keyword of the client uses that keyword's market.
  const rules = i.serviceRules ?? DEFAULT_SERVICE_RULES;
  const promptMarket = new Map<string, string>();
  for (const pr of i.aiPrompts) {
    if (pr.active === false) continue;
    const byKeyword = pr.keyword ? marketOfKeyword[rosterKey(pr.keyword)] : undefined;
    const id = byKeyword ?? marketForText(pr.text, intents, rules);
    if (id) promptMarket.set(pr.id, id);
  }
  // --- AI for the keyword itself: the newest answer per keyword × platform (a paid run, or Google's AI Overview from the newest SERP check) ---
  const date = new Date(i.now);
  const kwWindowStart = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
  const kwNewest = new Map<string, KeywordRun>();
  for (const r of i.aiKeywordRuns ?? []) {
    if (r.at < kwWindowStart || r.at > i.now) continue;
    const k = r.id;
    const cur = kwNewest.get(k);
    if (!cur || r.at > cur.at) kwNewest.set(k, r);
  }
  const kwReadsOf = (market: string) => [...kwNewest.values()].filter((r) => marketOfKeyword[rosterKey(r.keyword)] === market);
  const aiRunsOf = (market: string, ao: boolean) => aiRows.filter((r) => promptMarket.get(r.promptId) === market && (r.platform === "ai_overview") === ao);

  const markets: Market[] = intents.map((m) => {
    const ks = kwOfMarket(m.id);
    const orgChecks = organic.filter((c) => ks.includes(rosterKey(c.keyword)));
    const mapChecks = maps.filter((c) => ks.includes(rosterKey(c.keyword)));
    const scans = i.grid.filter((g) => ks.includes(rosterKey(g.keyword)));
    const miles = ks.map((k) => i.distanceMiles[k]).filter((x): x is number => x != null)[0] ?? null;
    const far = isFarFromShop(miles);

    const cells = {} as Record<Place, Cell>;
    // Google results: the client's best position over the market's variants; the proof is the check it came from.
    if (!orgChecks.length || !own) cells.organic = offCell();
    else {
      const rated = orgChecks.map((c) => ({ c, pos: positionOf(c.items, own) }));
      const best = rated.reduce((a, b) => ((b.pos ?? 999) < (a.pos ?? 999) ? b : a));
      cells.organic = organicCell({ position: best.pos, depth: best.c.depth, checkedAt: best.c.checkedAt, place: fromOf(best.c), proof: { kind: "serp", id: best.c.id, keyword: best.c.keyword } });
    }
    // Map pack
    if (!mapChecks.length) cells.mapPack = offCell();
    else {
      const rated = mapChecks.map((c) => ({ c, pos: mapsPositionOf(c.items, own ?? "", p.names, "maps", ownCid) }));
      const best = rated.reduce((a, b) => ((b.pos ?? 999) < (a.pos ?? 999) ? b : a));
      cells.mapPack = mapPackCell({ position: best.pos, depth: best.c.depth, checkedAt: best.c.checkedAt, place: fromOf(best.c), proof: { kind: "map", id: best.c.id, keyword: best.c.keyword } });
    }
    // Grid
    if (!scans.length) cells.grid = offCell();
    else {
      const rated = scans.map((g) => ({ g, m: clientMetrics(g.points) }));
      const best = rated.reduce((a, b) => ((b.m.shareTop3 ?? -1) > (a.m.shareTop3 ?? -1) ? b : a));
      cells.grid = gridCell({ shareTop3: best.m.shareTop3, points: best.m.points, size: best.g.size, source: best.g.source, spacingMiles: best.g.spacingMiles, checkedAt: best.g.startedAt, proof: { kind: "grid", id: best.g.id, keyword: best.g.keyword } });
    }
    // AI answers and the AI Overview
    for (const ao of [false, true]) {
      const runs = aiRunsOf(m.id, ao);
      const place: Place = ao ? "aiOverview" : "ai";
      if (!runs.length) {
        cells[place] = offCell();
        continue;
      }
      const hits = runs.filter((r) => r.mentioned).length;
      const prompts = new Set(runs.map((r) => r.promptId)).size;
      const plats = [...new Set(runs.map((r) => platformOf(r.platform)?.label ?? r.platform))];
      const last = Math.max(...runs.map((r) => r.at));
      const pick = runs.find((r) => r.mentioned) ?? runs[0];
      cells[place] = aiCell({ hits, of: runs.length, checkedAt: last, place: m.area === "near me" ? null : `${m.area}`, detail: `${prompts} prompt${prompts === 1 ? "" : "s"}, ${runs.length} answer${runs.length === 1 ? "" : "s"}; ${plats.join(", ")}`, proof: { kind: "ai", id: `${pick.promptId}|${pick.platform}` }, noun: "answers" });
    }
    // AI for the keyword as typed: Google's AI Overview on it (free, from the SERP check), AI Mode and the chat assistants given it.
    {
      const reads = kwReadsOf(m.id).filter((r) => r.platform !== OVERVIEW_PLATFORM);
      if (!reads.length) cells.aiKeyword = offCell();
      else {
        const hits = reads.filter((r) => r.mentioned).length;
        const kws = new Set(reads.map((r) => rosterKey(r.keyword))).size;
        const plats = [...new Set(reads.map((r) => platformOf(r.platform)?.label ?? r.platform))];
        const pick = reads.find((r) => r.mentioned) ?? reads[0];
        const none = (i.aiKeywordOverviews ?? []).filter((v) => v.state === "none" && marketOfKeyword[rosterKey(v.keyword)] === m.id).length;
        const proof = pick.id.startsWith("serp|") ? { kind: "serp" as const, id: pick.id.slice(5), keyword: pick.keyword } : { kind: "ai" as const, id: `${pick.promptId}|${pick.platform}`, keyword: pick.keyword };
        const last = Math.max(...reads.map((r) => r.at));
        cells.aiKeyword = aiCell({
          hits,
          of: reads.length,
          checkedAt: last,
          place: m.area === "near me" ? null : `${m.area}`,
          detail: `${kws} keyword${kws === 1 ? "" : "s"} as typed, ${reads.length} answer${reads.length === 1 ? "" : "s"}; ${plats.join(", ")}${none ? `; Google showed no AI Overview on ${none}` : ""}`,
          proof,
          noun: "answers",
        });
      }
    }
    // The Google AI box comes from every eligible Google check in this calendar month.
    const ovs = (i.aiKeywordOverviews ?? []).filter((v) => v.at >= kwWindowStart && v.at <= i.now && marketOfKeyword[rosterKey(v.keyword)] === m.id);
    const aoReads = kwReadsOf(m.id).filter((r) => r.platform === OVERVIEW_PLATFORM);
    if (ovs.length) {
      const counts = { searches: ovs.length, shown: ovs.filter((v) => v.state !== "none").length, readable: ovs.filter((v) => v.state === "shown").length, named: aoReads.filter((r) => r.mentioned).length };
      const c = aiCell({ hits: counts.named, of: counts.readable, checkedAt: Math.max(...ovs.map((v) => v.at)), place: m.area, detail: null, proof: null });
      cells.aiOverview = { ...c, label: overviewWords(counts) };
    } else cells.aiOverview = offCell();
    const paidGroups = new Map<string, number>();
    for (const r of kwReadsOf(m.id).filter((r) => r.platform !== OVERVIEW_PLATFORM)) {
      const key = `${rosterKey(r.keyword)}|${r.platform}`;
      paidGroups.set(key, (paidGroups.get(key) ?? 0) + 1);
    }
    if ([...paidGroups.values()].some((n) => n < MIN_AI_READINGS)) cells.aiKeyword = { ...cells.aiKeyword, state: "off", value: null, label: `${cells.aiKeyword.label}; too few readings yet` };
    // A map or grid cell far outside the shop's area is shown but never counted.
    if (far && miles != null) {
      cells.mapPack = hardToWin(cells.mapPack, miles);
      cells.grid = hardToWin(cells.grid, miles);
    }

    const sources = settings.sources;
    if (!sources.ranks) { cells.organic = offCell(); cells.mapPack = offCell(); }
    if (!sources.mapGrid) cells.grid = offCell();
    if (!sources.aiAnswers) { cells.ai = offCell(); cells.aiKeyword = offCell(); }
    if (!sources.aiOverview || !sources.ranks) cells.aiOverview = offCell();
    // Who is ahead, per place.
    const ahead: Market["ahead"] = [];
    if (cells.organic.state !== "off" && cells.organic.state !== "win") {
      const clientBest = orgChecks.map((c) => (own ? positionOf(c.items, own) : null)).filter((x): x is number => x != null).sort((a, b) => a - b)[0] ?? null;
      for (const a of aheadOrganic(orgChecks, own, clientBest)) ahead.push({ entityId: a.domain, why: `Google #${a.position}`, place: "organic", rank: a.position });
    }
    if (cells.mapPack.state === "close" || cells.mapPack.state === "losing") {
      const clientBest = mapChecks.map((c) => mapsPositionOf(c.items, own ?? "", p.names, "maps", ownCid)).filter((x): x is number => x != null).sort((a, b) => a - b)[0] ?? null;
      for (const a of aheadMap(mapChecks, own, p.names, clientBest)) ahead.push({ entityId: a.cid ? `cid:${a.cid}` : a.domain ?? `name:${a.name}`, name: a.name, why: `Map pack #${a.position}`, place: "mapPack", rank: a.position });
    }
    if (cells.grid.state === "close" || cells.grid.state === "losing") {
      const g = scans[0];
      const mine = clientMetrics(g.points).shareTop3 ?? 0;
      for (const b of allMetrics(g.points).filter((x) => (x.shareTop3 ?? 0) > mine).slice(0, 3)) {
        const biz = g.businesses[b.key];
        if (biz) ahead.push({ entityId: `cid:${b.key}`, name: biz.title, why: `Grid ${b.shareTop3}% of points`, place: "grid" });
      }
    }
    if (cells.ai.state === "close" || cells.ai.state === "losing") {
      const runs = aiRunsOf(m.id, false);
      const tally = new Map<string, { name: string; n: number }>();
      for (const r of runs) for (const c of r.named ?? []) if (c.who && c.who !== "client") tally.set(c.who, { name: c.name, n: (tally.get(c.who)?.n ?? 0) + 1 });
      for (const [who, t] of [...tally.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 3)) if (t.n * 2 > runs.length) ahead.push({ entityId: who, why: `AI ${t.n} of ${runs.length}`, place: "ai", named: t.n, of: runs.length });
    }

    if (cells.aiKeyword.state === "close" || cells.aiKeyword.state === "losing") {
      const reads = kwReadsOf(m.id).filter((r) => r.platform !== OVERVIEW_PLATFORM);
      const tally = new Map<string, number>();
      for (const r of reads) for (const c of r.named ?? []) if (c.who && c.who !== "client") tally.set(c.who, (tally.get(c.who) ?? 0) + 1);
      for (const [who, n] of [...tally.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3)) if (n * 2 > reads.length) ahead.push({ entityId: who, why: `AI keyword ${n} of ${reads.length}`, place: "aiKeyword", named: n, of: reads.length });
    }

    return { id: m.id, service: m.service, area: m.area, tier: m.tier, keywords: m.keywords, targetPage: m.targetPage, demand: m.demand, cells, ahead, status: marketStatus(cells) };
  });

  // --- coverage ---
  const countCycles = new Set(i.aiRuns.filter((r) => r.kind === "cycle").map((r) => r.cycleAt)).size;
  const aiNonAo = i.aiRuns.filter((r) => r.platform !== "ai_overview");
  const aiAo = i.aiRuns.filter((r) => r.platform === "ai_overview");
  const lastOf = (xs: readonly { at: number }[]) => (xs.length ? Math.max(...xs.map((x) => x.at)) : null);
  const coverage = coverageRows({
    project: p,
    keywords,
    aiPrompts: i.aiPrompts,
    organic: { read: organic.length, lastAt: organic.length ? Math.max(...organic.map((c) => c.checkedAt)) : null, checks: organic.map((c) => ({ keyword: c.keyword, at: c.checkedAt })) },
    maps: { read: maps.length, lastAt: maps.length ? Math.max(...maps.map((c) => c.checkedAt)) : null, checks: maps.map((c) => ({ keyword: c.keyword, at: c.checkedAt })) },
    now: i.now,
    grid: { read: i.grid.length, lastAt: i.gridAt },
    ai: { answers: aiNonAo.length, cycles: countCycles, lastAt: lastOf(aiNonAo), aoAnswers: aiAo.length, aoLastAt: lastOf(aiAo) },
    aiKeyword: {
      answers: kwNewest.size,
      paid: [...kwNewest.values()].filter((r) => r.platform !== OVERVIEW_PLATFORM).length,
      overviews: [...kwNewest.values()].filter((r) => r.platform === OVERVIEW_PLATFORM).length,
      cycles: new Set((i.aiKeywordRuns ?? []).filter((r) => r.platform !== OVERVIEW_PLATFORM && r.kind === "cycle").map((r) => r.cycleAt)).size,
      lastAt: kwNewest.size ? Math.max(...[...kwNewest.values()].map((r) => r.at)) : null,
    },
    // Of the keywords tracked now: `read` has a number, `asked` was asked at all ("no data at Google" is a final answer).
    volumes: { read: new Set(i.volumes.filter((v) => v.volume != null && marketOfKeyword[rosterKey(v.keyword)] !== undefined).map((v) => rosterKey(v.keyword))).size, asked: new Set(i.volumes.filter((v) => marketOfKeyword[rosterKey(v.keyword)] !== undefined).map((v) => rosterKey(v.keyword))).size, lastAt: i.volumesAt },
    measuredPrices: i.measuredPrices,
  });

  // --- competitors ---
  const chosenByMarket: Record<string, string[]> = {};
  const chosenAll = new Set<string>(p.competitorDomains ?? []);
  for (const k of keywords) {
    const m = marketOfKeyword[rosterKey(k.query)];
    for (const c of k.competitors ?? []) {
      (chosenByMarket[m] ??= []).push(c.domain);
      chosenAll.add(c.domain);
    }
  }
  // The keyword runs (the keyword as typed, in the assistants and Google's AI Overview): AI-KW's input, kept as it comes.
  const aiKeywordRuns = i.aiKeywordRuns ?? [];
  const allowedKeywords = new Set(intents.flatMap((m) => m.keywords.map(rosterKey)));
  const entities = buildEntities({
    marketOfKeyword,
    organic: organic.filter((c) => allowedKeywords.has(rosterKey(c.keyword))),
    maps: maps.filter((c) => allowedKeywords.has(rosterKey(c.keyword))),
    grid: i.grid.filter((g) => allowedKeywords.has(rosterKey(g.keyword))),
    aiRuns: aiRows,
    marketOfPrompt: promptMarket,
    aiKeywordRuns,
    ownDomain: own,
    ownNames: p.names,
    chosenByMarket,
    chosenAll: [...chosenAll],
    refDomains: i.refDomains,
    rosterKey,
  });
  const chosenCheck = entities.chosenCheck;
  // Competitors by service (docs/MARKET-PLAN-2.md §1): the same entities over service × place, with the threat and the chips.
  const clientReadings = readClient(
    markets.map((m) => {
      const ks = kwOfMarket(m.id);
      return {
        id: m.id,
        organic: organic.filter((c) => ks.includes(rosterKey(c.keyword))),
        maps: maps.filter((c) => ks.includes(rosterKey(c.keyword))),
        grid: i.grid.filter((g) => ks.includes(rosterKey(g.keyword))),
        ai: aiRunsOf(m.id, false),
        aiKeyword: aiKeywordRuns.filter((r) => marketOfKeyword[rosterKey(r.keyword)] === m.id),
        aiOverview: aiRunsOf(m.id, true),
      };
    }),
    { own, names: p.names, ownCid },
  );
  const competitorMap = buildCompetitorMap({ markets, competitors: entities.competitors, client: clientReadings });
  const competitors = annotateCompetitors(entities.competitors, competitorMap);

  // --- causes, moves ---
  const rivalDomains = new Set(competitors.flatMap((c) => c.domains.map((d) => d.toLowerCase().replace(/^www\./, ""))));
  const causes = buildCauses({
    markets,
    coverage,
    issues: i.issues,
    // An issue's market: its page when that is a market's target page, else its keyword read as text (a keyword nobody tracks, "southwest florida
    // ceramic coatings", still lands on the ceramic coating market of the home town).
    cannibalisation: i.cannibalisation.map((c) => {
      const byPage = [c.url, ...c.pages].filter((u): u is string => !!u).map((u) => markets.find((m) => m.targetPage && pageKey(m.targetPage) === pageKey(u))?.id).find(Boolean);
      return { ...c, marketId: byPage ?? marketOfKeyword[rosterKey(c.keyword)] ?? marketForText(c.subject || c.keyword, intents, rules) };
    }),
    // A competitor's own site is never a "place that could list you": every competitor's domains are left out, not only those ahead.
    aiSources: i.aiSources ? { ...i.aiSources, uncited: i.aiSources.uncited.filter((u) => !rivalDomains.has(u.domain.toLowerCase().replace(/^www\./, ""))) } : null,
    backlinkGap: i.backlinkGap,
    gbpGap: i.gbpGap,
  }).filter((c) => !/disavow/i.test(`${c.title} ${c.evidence}`));
  const moves = buildMoves({ markets, coverage, causes, playbook: i.playbook, citationUnitUsd: i.citationUnitUsd, webTeamHourlyUsd: i.webTeamHourlyUsd, plannedIssueIds: i.plannedIssueIds });

  // --- timelines ---
  const timeline: MarketOverview["timeline"] = { markets: {} };
  for (const m of markets) {
    const ks = new Set(kwOfMarket(m.id));
    const series: Partial<Record<Place, TimelinePoint[]>> = {};
    const byDay = (rows: readonly { keyword: string; at: number }[], value: (r: any) => number | null, pick: "min" | "max") => {
      const days = new Map<string, number>();
      for (const r of rows) {
        if (!ks.has(rosterKey(r.keyword))) continue;
        const v = value(r);
        if (v == null) continue;
        const d = iso(r.at).slice(0, 10);
        const cur = days.get(d);
        days.set(d, cur == null ? v : pick === "max" ? Math.max(cur, v) : Math.min(cur, v));
      }
      return [...days.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([d, v]) => ({ at: `${d}T12:00:00.000Z`, value: v }));
    };
    const org = byDay(i.history.organic, (r) => (r.position == null ? 0 : ctr(r.position)), "max");
    if (org.length) series.organic = org;
    const map = byDay(i.history.maps, (r) => (r.position == null || r.position > 3 ? 0 : ctr(r.position)), "max");
    if (map.length) series.mapPack = map;
    const grd = byDay(i.history.grid, (r) => (r.shareTop3 == null ? null : r.shareTop3 / 100), "max");
    if (grd.length) series.grid = grd;
    const aiPts = aiCyclePoints(i.aiRuns, m.id, promptMarket);
    if (aiPts.ai.length) series.ai = aiPts.ai;
    if (aiPts.ao.length) series.aiOverview = aiPts.ao;
    const kwPts = keywordDayPoints(i.aiKeywordRuns ?? [], ks);
    if (kwPts.length) series.aiKeyword = kwPts;
    const changes: TimelineChange[] = i.changes
      .filter((c) => (c.keywords?.length ? c.keywords.some((k) => ks.has(rosterKey(k))) : c.url ? !!m.targetPage && sameUrl(c.url, m.targetPage) : true))
      .sort((a, b) => a.at - b.at)
      .slice(-30)
      .map((c) => ({ at: iso(c.at), kind: c.kind, title: c.title, ref: c.ref }));
    if (Object.keys(series).length || changes.length) timeline.markets[m.id] = { series, changes };
  }

  // --- where checks were made from, and the notes ---
  const checks = [...organic, ...maps];
  const froms = checks.map(fromOf).filter(Boolean);
  const topFrom = [...froms.reduce((a, f) => a.set(f, (a.get(f) ?? 0) + 1), new Map<string, number>()).entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  // The pin is the shop's only when the checks themselves say they ran from it; with no word from the checks, when the owner confirmed it.
  const kinds = checks.map(fromPin).filter((x): x is boolean => x !== null);
  const pinOk = kinds.length ? kinds.filter(Boolean).length * 2 >= kinds.length : !!p.homePoint?.confirmedAt;
  const checkedFrom = topFrom ? `${topFrom}${pinOk ? ", the shop's confirmed pin" : "; the shop's pin is not confirmed"}` : "no check stored yet";
  const notes: string[] = [];
  if (settings.markets === "core" && !core.size) notes.push("Choose the client’s Core services to measure their market share, or choose All tracked in Report settings.");
  if (!haveDemand) notes.push("No search volumes are read, so every market weighs the same.");
  if (!pinOk && topFrom) notes.push("The shop's pin is not confirmed: checks are made from the city, not the shop.");
  if (i.aiRuns.length) notes.push("AI answers exclude the client's own brand checks, as AI Visibility does.");
  if (countCycles === 1) notes.push("AI has one reading: a single cycle can swing; the cell shows how many answers it is made of.");
  if (kwNewest.size) notes.push("AI · keyword counts each tracked keyword as typed, brand keywords left out; Google's AI Overview comes from the SERP check, the other platforms from the keyword switch.");

  return { reportSettings: settings, client: { id: p.id, name: p.name, domain: p.domain }, asOf: iso(i.now), checkedFrom, coverage, markets, competitors, chosenCheck, causes, moves, competitorMap, timeline, notes };
}

const ctr = (pos: number) => Math.round((expectedCtr(pos) / expectedCtr(1)) * 1000) / 1000;

function aiCyclePoints(runs: readonly RunRow[], market: string, promptMarket: ReadonlyMap<string, string>): { ai: TimelinePoint[]; ao: TimelinePoint[] } {
  const out = { ai: [] as TimelinePoint[], ao: [] as TimelinePoint[] };
  const cycles = [...new Set(runs.filter((r) => r.kind === "cycle").map((r) => r.cycleAt))].sort((a, b) => a - b);
  for (const at of cycles) {
    for (const ao of [false, true]) {
      const mine = runs.filter((r) => r.kind === "cycle" && r.cycleAt === at && promptMarket.get(r.promptId) === market && (r.platform === "ai_overview") === ao);
      if (mine.length) (ao ? out.ao : out.ai).push({ at: iso(at), value: Math.round((mine.filter((r) => r.mentioned).length / mine.length) * 1000) / 1000 });
    }
  }
  return out;
}

/** The share of the market's keyword answers that named the client, per day (a cycle's answers arrive over some hours of one day). */
function keywordDayPoints(runs: readonly KeywordRun[], keywords: ReadonlySet<string>): TimelinePoint[] {
  const days = new Map<string, { hit: number; of: number }>();
  for (const r of runs) {
    if (!keywords.has(rosterKey(r.keyword))) continue;
    const d = iso(r.at).slice(0, 10);
    const e = days.get(d) ?? { hit: 0, of: 0 };
    e.of++;
    if (r.mentioned) e.hit++;
    days.set(d, e);
  }
  return [...days.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([d, e]) => ({ at: `${d}T12:00:00.000Z`, value: Math.round((e.hit / e.of) * 1000) / 1000 }));
}

const trimUrl = (u: string) => u.toLowerCase().replace(/^https?:\/\/(www\.)?/, "").replace(/[?#].*$/, "").replace(/\/+$/, "");
const sameUrl = (a: string, b: string) => trimUrl(a) === trimUrl(b);

// --- fleet --------------------------------------------------------------------------------------------------------------------------

/** A market's status a week ago, for the "this week" counts: `before` is { marketId → status } read as of 7 days earlier. */
export function fleetRow(o: MarketOverview, before: Readonly<Record<string, Market["status"]>> | null): MarketFleet["clients"][number] {
  const by = new Map<string, Market[]>();
  for (const m of o.markets) by.set(m.service, [...(by.get(m.service) ?? []), m]);
  const services = [...by.entries()].map(([service, ms]) => {
    let gained = 0;
    let lost = 0;
    for (const m of ms) {
      const was = before?.[m.id];
      if (!was || was === "unmeasured") continue;
      if (m.status === "won" && was !== "won") gained++;
      if (m.status !== "won" && was === "won") lost++;
    }
    return {
      service,
      markets: ms.length,
      won: ms.filter((m) => m.status === "won").length,
      close: ms.filter((m) => m.status === "close").length,
      lost: ms.filter((m) => m.status === "lost").length,
      unmeasured: ms.filter((m) => m.status === "unmeasured").length,
      gainedThisWeek: gained,
      lostThisWeek: lost,
    };
  });
  services.sort((a, b) => b.markets - a.markets || a.service.localeCompare(b.service));
  return {
    client: { id: o.client.id, name: o.client.name },
    markets: o.markets.length,
    won: o.markets.filter((m) => m.status === "won").length,
    lost: o.markets.filter((m) => m.status === "lost").length,
    coverage: { measured: o.coverage.filter((c) => c.place !== "demand" && c.state === "measured").length, partial: o.coverage.filter((c) => c.place !== "demand" && c.state === "partial").length, off: o.coverage.filter((c) => c.place !== "demand" && c.state === "off").length },
    services,
  };
}

export const statusMap = (o: MarketOverview): Record<string, Market["status"]> => Object.fromEntries(o.markets.map((m) => [m.id, m.status]));
