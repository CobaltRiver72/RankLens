// ---------------------------------------------------------------------------
// Competitors by service (docs/MARKET-PLAN-2.md §1): ONE model every list of competitors reads. A competitor is one entity (domain + map
// listing + the name in AI answers, merged by entities.ts); its footprint is a grid of service × place:
//
//   | Ceramic coating | Google #1 in 2 of 3 markets | top 3 at 41% of points | named in 4 of 16 answers | ...
//
// - A service is the market's `service` (the same rules as markets.ts: synonyms, fillers, brands), so a keyword belongs to one service and a
//   service is a set of markets (Naples, Estero...). A competitor in all three services shows in all three.
// - Each service × place cell says whether the competitor BEATS the client there (an organic or map position above the client's, a bigger share of
//   grid points, a higher rate of AI answers). When the client is not measured in that place it says nothing (null), never "beats".
// - Threat = the number of service × place cells where it beats the client: it sorts every competitor list, the biggest first.
// - Chips (`CompetitorTag`): "Ceramic coating · Google #1", "PPF · AI 6/16", "Window tinting · Map 35%". Google results, the map (pack and grid), AI.
// - Why it wins, per service, from what RankLens already holds: how many sites link to it, the pages of its own that rank, its Business Profile
//   (categories, reviews), and the sites AI cites it from. It does not read LinkMap's page score for a competitor's page: nothing stores one.
//
// Pure: the app, the server, the MCP and LinkMap's route all call this, so they cannot disagree.
// ---------------------------------------------------------------------------

import { normalizeDomain } from "../projectDomain.ts";
import { positionOf } from "../rank/competitors.ts";
import { clientMetrics } from "../grid/metrics.ts";
import type { RunRow } from "../ai/metrics.ts";
import { mapsPositionOf } from "./competitorsView.ts";
import type { CheckIn, GridIn } from "./entities.ts";
import {
  FOOT_LABEL,
  FOOT_PLACES,
  TAG_GROUP_OF,
  type CellState,
  type ClientServiceCell,
  type Competitor,
  type CompetitorFootprint,
  type CompetitorMap,
  type CompetitorTag,
  type FootPlace,
  type FootprintCell,
  type Market,
  type MarketReading,
  type ServiceFootprint,
  type ServiceGroup,
  type TagGroup,
  type WhyTheyWin,
} from "./types.ts";

// --- the client's own reading, per market ------------------------------------------------------------------------------------------

/** How the client stands in a market, per place, in the same units as a competitor's `MarketReading`. A key that is absent: not measured. */
export interface ClientReading {
  /** Its best position (null: measured, not in the results read). */
  organic?: number | null;
  mapPack?: number | null;
  /** Its share of grid points in the top 3 (0..100). */
  grid?: number;
  ai?: { hits: number; of: number };
  aiKeyword?: { hits: number; of: number };
  aiOverview?: { hits: number; of: number };
}

export interface ClientMarketIn {
  id: string;
  organic: readonly CheckIn[];
  maps: readonly CheckIn[];
  grid: readonly GridIn[];
  ai: readonly RunRow[];
  aiKeyword: readonly RunRow[];
  aiOverview: readonly RunRow[];
}

/** The client's reading in each market, from the same checks the Market cells are made of. */
export function readClient(markets: readonly ClientMarketIn[], o: { own: string | null; names: readonly string[]; ownCid?: string | null }): Record<string, ClientReading> {
  const out: Record<string, ClientReading> = {};
  const minPos = (xs: (number | null)[]) => xs.filter((x): x is number => x != null).sort((a, b) => a - b)[0] ?? null;
  const rate = (runs: readonly RunRow[]) => ({ hits: runs.filter((r) => r.mentioned).length, of: runs.length });
  for (const m of markets) {
    const r: ClientReading = {};
    if (m.organic.length && o.own) r.organic = minPos(m.organic.map((c) => positionOf(c.items, o.own as string)));
    if (m.maps.length) r.mapPack = minPos(m.maps.map((c) => mapsPositionOf(c.items, o.own ?? "", o.names, "maps", o.ownCid ?? null)));
    if (m.grid.length) r.grid = Math.max(0, ...m.grid.map((g) => clientMetrics(g.points).shareTop3 ?? 0));
    if (m.ai.length) r.ai = rate(m.ai);
    if (m.aiKeyword.length) r.aiKeyword = rate(m.aiKeyword);
    if (m.aiOverview.length) r.aiOverview = rate(m.aiOverview);
    out[m.id] = r;
  }
  return out;
}

// --- one competitor, one place, one market ----------------------------------------------------------------------------------------

type Rate = { named: number; of: number } | undefined;
const rateOf = (r: Rate) => (r && r.of > 0 ? r.named / r.of : 0);

/** Is the competitor present in this place of this market, and does it beat the client there (null: the client is not measured there). */
function compare(place: FootPlace, rival: MarketReading, client: ClientReading | undefined): { present: boolean; beats: boolean | null } {
  const c = client ?? {};
  switch (place) {
    case "organic":
    case "mapPack": {
      const v = rival[place];
      if (v == null) return { present: false, beats: null };
      const mine = c[place];
      return { present: true, beats: mine === undefined ? null : mine === null || v < mine };
    }
    case "grid": {
      const v = rival.grid;
      if (v == null) return { present: false, beats: null };
      return { present: true, beats: c.grid === undefined ? null : v > c.grid };
    }
    default: {
      const v = rival[place] as Rate;
      if (!v || v.named <= 0) return { present: false, beats: null };
      const mine = c[place];
      return { present: true, beats: mine === undefined ? null : v.named / Math.max(v.of, 1) > (mine.of ? mine.hits / mine.of : 0) };
    }
  }
}

const unique = <T>(xs: readonly T[]) => [...new Set(xs)];

function labelOf(place: FootPlace, c: { best: number | null; named: number | null; read: number | null; markets: number }, of: number): string {
  const mk = of > 1 ? ` in ${c.markets} of ${of} markets` : "";
  switch (place) {
    case "organic":
      return `#${c.best}${of > 1 ? mk : " on Google"}`;
    case "mapPack":
      return `#${c.best} in the pack${mk}`;
    case "grid":
      return `top 3 at ${c.best}% of points${mk}`;
    default:
      return `named in ${c.named} of ${c.read} answers`;
  }
}

function footprintOf(service: string, marketIds: readonly string[], c: Competitor, client: Record<string, ClientReading>): ServiceFootprint | null {
  const cells: Partial<Record<FootPlace, FootprintCell>> = {};
  for (const place of FOOT_PLACES) {
    let markets = 0;
    let best: number | null = null;
    let named = 0;
    let read = 0;
    let beatsIn = 0;
    let compared = 0;
    for (const id of marketIds) {
      const rival = c.byMarket?.[id];
      if (!rival) continue;
      const cmp = compare(place, rival, client[id]);
      if (!cmp.present) continue;
      markets++;
      if (place === "organic" || place === "mapPack") best = Math.min(best ?? 999, rival[place] as number);
      else if (place === "grid") best = Math.max(best ?? 0, rival.grid as number);
      else {
        const v = rival[place] as { named: number; of: number };
        named += v.named;
        read += v.of;
      }
      if (cmp.beats != null) {
        compared++;
        if (cmp.beats) beatsIn++;
      }
    }
    if (!markets) continue;
    const ai = place !== "organic" && place !== "mapPack" && place !== "grid";
    const parts = { best, named: ai ? named : null, read: ai ? read : null, markets };
    cells[place] = { ...parts, of: marketIds.length, beatsIn, compared, beats: compared ? beatsIn > 0 : null, label: labelOf(place, parts, marketIds.length) };
  }
  if (!Object.keys(cells).length) return null;
  const beats = FOOT_PLACES.filter((p) => cells[p]?.beats === true);

  // The chips: one per group (Google, map, AI) the competitor shows in.
  const tags: CompetitorTag[] = [];
  for (const group of ["google", "map", "ai"] as TagGroup[]) {
    const places = FOOT_PLACES.filter((p) => TAG_GROUP_OF[p] === group && cells[p]);
    if (!places.length) continue;
    const cell = (p: FootPlace) => cells[p] as FootprintCell;
    let text = "";
    if (group === "google") text = `Google #${cell("organic").best}`;
    else if (group === "map") {
      const pack = cells.mapPack ? `#${cells.mapPack.best}` : null;
      const grid = cells.grid ? `${cells.grid.best}%` : null;
      text = `Map ${[pack, grid].filter(Boolean).join(" · ")}`;
    } else {
      const q = cells.ai ? `AI ${cells.ai.named}/${cells.ai.read}` : null;
      const kw = cells.aiKeyword ? `${q ? "" : "AI "}kw ${cells.aiKeyword.named}/${cells.aiKeyword.read}` : null;
      const ov = cells.aiOverview ? `${q || kw ? "" : "AI "}Overview ${cells.aiOverview.named}/${cells.aiOverview.read}` : null;
      text = [q, kw, ov].filter(Boolean).join(" · ");
    }
    const hits = places.map((p) => cell(p).beats);
    tags.push({ service, group, text, beats: hits.some((b) => b === true) ? true : hits.some((b) => b === false) ? false : null });
  }

  return { service, markets: [...marketIds], cells, beats, tags, why: whyOf(c, marketIds) };
}

/** Why it wins in a service, from what RankLens holds: links, the pages that rank, the Business Profile, where AI finds it. */
function whyOf(c: Competitor, marketIds: readonly string[]): WhyTheyWin {
  const pages = unique(marketIds.map((id) => c.byMarket?.[id]?.page).filter((x): x is string => !!x)).slice(0, 3);
  const from = new Map<string, number>();
  for (const id of marketIds) for (const d of c.byMarket?.[id]?.aiFrom ?? []) from.set(d, (from.get(d) ?? 0) + 1);
  const aiFrom = [...from.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3).map(([d]) => d);
  const s = c.strengths;
  const lines: string[] = [];
  if (s.refDomains != null) lines.push(`${s.refDomains} sites link to it${s.linkWeight != null ? `, link weight ${s.linkWeight}` : ""}`);
  if (pages.length) lines.push(`ranks with ${pages.map((u) => u.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "")).join(", ")}`);
  if (s.gbpReviews != null) lines.push(`${s.gbpReviews} reviews${s.gbpRating != null ? ` at ${s.gbpRating}` : ""}`);
  if (s.gbpCategories.length) lines.push(s.gbpCategories.join(", "));
  if (aiFrom.length) lines.push(`AI cites it from ${aiFrom.join(", ")}`);
  return { refDomains: s.refDomains, linkWeight: s.linkWeight, pages, gbpCategories: s.gbpCategories, gbpReviews: s.gbpReviews, gbpRating: s.gbpRating, aiFrom, lines };
}

// --- the map ------------------------------------------------------------------------------------------------------------------------

const STATE_RANK: Record<CellState, number> = { win: 0, close: 1, losing: 2, hardToWin: 3, off: 4 };

/** The client's cell in a place of a service: the best cell over the service's markets. */
function clientCell(markets: readonly Pick<Market, "cells">[], place: FootPlace): ClientServiceCell | null {
  let best: { state: CellState; label: string } | null = null;
  for (const m of markets) {
    const cell = (m.cells as Record<string, { state: CellState; label: string } | undefined>)[place];
    if (cell && (!best || STATE_RANK[cell.state] < STATE_RANK[best.state])) best = { state: cell.state, label: cell.label };
  }
  return best;
}

export function buildCompetitorMap(i: { markets: readonly Pick<Market, "id" | "service" | "area" | "cells" | "keywords">[]; competitors: readonly Competitor[]; client: Record<string, ClientReading> }): CompetitorMap {
  // The services, in the order the markets come (money markets first).
  const byService = new Map<string, Pick<Market, "id" | "service" | "area" | "cells" | "keywords">[]>();
  for (const m of i.markets) byService.set(m.service, [...(byService.get(m.service) ?? []), m]);

  const competitors: CompetitorFootprint[] = i.competitors.map((c) => {
    const services: ServiceFootprint[] = [];
    const beaten = new Set<string>();
    for (const [service, ms] of byService) {
      const f = footprintOf(service, ms.map((m) => m.id), c, i.client);
      if (!f) continue;
      services.push(f);
      for (const id of f.markets) {
        const rival = c.byMarket?.[id];
        if (rival && FOOT_PLACES.some((p) => compare(p, rival, i.client[id]).beats === true)) beaten.add(id);
      }
    }
    // Inside a competitor: the service it threatens most first.
    services.sort((a, b) => b.beats.length - a.beats.length || Object.keys(b.cells).length - Object.keys(a.cells).length || a.service.localeCompare(b.service));
    return {
      entityId: c.entityId,
      name: c.name,
      domains: c.domains,
      cids: c.cids,
      chosen: c.chosen,
      services,
      threat: services.reduce((n, s) => n + s.beats.length, 0),
      beatsMarkets: beaten.size,
      tags: services.flatMap((s) => s.tags),
    };
  });
  competitors.sort((a, b) => b.threat - a.threat || b.beatsMarkets - a.beatsMarkets || Number(b.chosen) - Number(a.chosen) || b.services.length - a.services.length || a.name.localeCompare(b.name));

  const services: ServiceGroup[] = [...byService.entries()].map(([service, ms]) => {
    const client: ServiceGroup["client"] = {};
    for (const p of FOOT_PLACES) {
      const cell = clientCell(ms, p);
      if (cell) client[p] = cell;
    }
    const inService = competitors
      .map((c) => ({ c, f: c.services.find((s) => s.service === service) }))
      .filter((x): x is { c: CompetitorFootprint; f: ServiceFootprint } => !!x.f)
      .sort((a, b) => b.f.beats.length - a.f.beats.length || Object.keys(b.f.cells).length - Object.keys(a.f.cells).length || Number(b.c.chosen) - Number(a.c.chosen) || a.c.name.localeCompare(b.c.name));
    return { service, markets: ms.map((m) => ({ id: m.id, area: m.area, keywords: m.keywords })), client, competitors: inService.map((x) => x.c.entityId) };
  });
  return { services, competitors };
}

/** Writes each competitor's services, threat and chips onto the entity list, and sorts it the way the map does (the biggest threat first). */
export function annotateCompetitors(competitors: readonly Competitor[], map: CompetitorMap): Competitor[] {
  const by = new Map(map.competitors.map((c) => [c.entityId, c]));
  const order = new Map(map.competitors.map((c, n) => [c.entityId, n]));
  return competitors
    .map((c) => {
      const f = by.get(c.entityId);
      return f ? { ...c, services: f.services.map((s) => s.service), threat: f.threat, tags: f.tags } : c;
    })
    .sort((a, b) => (order.get(a.entityId) ?? 999) - (order.get(b.entityId) ?? 999));
}

// --- lookups the lists use ----------------------------------------------------------------------------------------------------------

const nd = (d: string | null | undefined) => normalizeDomain(d ?? undefined) ?? null;
const letters = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");

/** The footprint of a business seen in a list: by domain, else the map listing's cid, else its name (a listing with no website). */
export function footprintFor(map: CompetitorMap | null | undefined, who: { domain?: string | null; cid?: string | null; name?: string | null }): CompetitorFootprint | null {
  if (!map) return null;
  const d = nd(who.domain);
  if (d) {
    const hit = map.competitors.find((c) => c.domains.some((x) => x === d || d.endsWith(`.${x}`)));
    if (hit) return hit;
  }
  if (who.cid) {
    const hit = map.competitors.find((c) => c.cids.includes(String(who.cid)));
    if (hit) return hit;
  }
  const n = who.name ? letters(who.name) : "";
  if (n.length >= 6) return map.competitors.find((c) => letters(c.name) === n) ?? null;
  return null;
}

/** The service a tracked keyword belongs to (the market whose keywords hold it), or null. */
export function serviceOfKeyword(map: CompetitorMap | null | undefined, keyword: string, rosterKey: (q: string) => string): ServiceGroup | null {
  if (!map) return null;
  const key = rosterKey(keyword);
  return map.services.find((s) => s.markets.some((m) => m.keywords.some((k) => rosterKey(k) === key))) ?? null;
}

/** The chip's words: "Ceramic coating · Google #1". */
export const tagText = (t: CompetitorTag): string => `${t.service} · ${t.text}`;

export { FOOT_LABEL };
