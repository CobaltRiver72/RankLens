import { CALCULATION_VERSION } from "../report/measurement.ts";
// ---------------------------------------------------------------------------
// Share of market (docs/MARKET-PLAN.md, "Share of market"): the Market overview's numbers frozen once a month, so the Market page and the
// monthly client report can say what a client holds NOW against last month.
//
//   snapshotOf(overview, …)   the stored shape: per market and per place the client's value, label and who leads; one share per market (the mean of
//                             the measured places' values, 0..100; null when fewer than 2 places are measured) and one overall share (markets weighted by
//                             demand, or equally when no volumes are read); the places "not measured" (never a zero).
//   viewOf(now, before)       the same numbers with each change against the month before: up / down / same, or "first" when there is no history.
//
// Five places count and are shown to a client: Google results, the map pack, the map grid, AI answers and Google's AI Overview. The keyword-as-typed AI
// cell (`aiKeyword`) is stored too and shown on the Market page, but is in neither the share nor the client copy. A map or grid cell for a market far from
// the shop ("hard to win") is stored as it is and left out of the share.
//
// Pure: the report service, the Market page, the report and the MCP all load it. Nothing here reads a store or spends.
// ---------------------------------------------------------------------------

import { businessLabel } from "./businessLabel.ts";
import type { ReportSettings } from "../report/settings.ts";
import type { CellState, Market, MarketOverview, Place } from "./types.ts";
import { PLACES } from "./types.ts";

export const SHARE_PLACES = ["organic", "mapPack", "grid", "ai", "aiOverview"] as const;
export type SharePlace = (typeof SHARE_PLACES)[number];

/** Fewer measured places than this and a market has no share: one Google position is not a share of a market. */
export const MIN_SHARE_PLACES = 2;
/** A change smaller than this (share: points of 100; place value: 0..1) is "same", not a move. */
export const SHARE_NOISE = 2;
export const VALUE_NOISE = 0.05;

export interface ShareLeader {
  name: string;
  /** "Google #1", "Map pack #2", "Grid 38% of points", "AI 11 of 16". */
  why: string;
}

export interface ShareCell {
  checkedAt?: string | null;
  supportingQuery?: string;
  sourceScope?: string | null;
  /** A reading the share counts: the place was read and is not a hard-to-win cell. */
  measured: boolean;
  state: CellState;
  /** 0..1, as the Market page's cell; null when nothing was read. */
  value: number | null;
  /** "#4", "top 3 at 22% of points", "named in 2 of 9 answers"; "not measured" when nothing was read. */
  label: string;
  /** The business that leads here (the first one ahead of the client); null when none is named. */
  leader: ShareLeader | null;
  /** The client leads here: a measured cell that is a win with nobody ahead. */
  youLead: boolean;
}

export interface ShareMarket {
  definition?: string;
  id: string;
  /** "PPF in Naples", "Window tinting near me". */
  title: string;
  service: string;
  area: string;
  tier: Market["tier"];
  /** Searches a month, when volumes are read. */
  demand: number | null;
  /** 0..100, or null when fewer than MIN_SHARE_PLACES places are measured. */
  share: number | null;
  /** How many of the five places the share is made of. */
  measured: number;
  cells: Record<Place, ShareCell>;
  /** The places with no reading ("not measured"): on the Market page and in the MCP, never in the client copy. */
  notMeasured: Place[];
}

export type ShareKind = "final" | "sofar" | "unavailable";

export interface ShareSnapshot {
  calculationVersion?: string;
  v: 1;
  settings?: ReportSettings;
  client: { id: string; name: string };
  month: string;
  /** final: the month's end, frozen. sofar: the month still running, replaced as it goes. unavailable: nothing stored to rebuild it from (`note` says why). */
  kind: ShareKind;
  /** ISO time the numbers are as of. */
  asOf: string;
  /** Rebuilt later from what was stored (no paid call), not taken in the month. */
  backfilled?: boolean;
  note?: string;
  overall: { share: number | null; markets: number };
  markets: ShareMarket[];
  /** Places not measured for ANY market, with what switching one on costs a month (null: cannot be priced). */
  notMeasured: { place: Place; costPerMonthUsd: number | null }[];
}

const ACRONYMS = new Set(["ppf", "gbp", "ai", "seo", "led", "uv"]);
function serviceWord(service: string): string {
  if (/[A-Z]/.test(service)) return service;
  return service
    .split(" ")
    .map((w) => (ACRONYMS.has(w.toLowerCase()) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}
/** "PPF in Naples"; a market with no place in the query is "Window tinting near me". */
export const shareTitle = (m: Pick<Market, "service" | "area">): string => (m.area === "near me" ? `${serviceWord(m.service)} near me` : `${serviceWord(m.service)} in ${m.area}`);

const isMeasured = (state: CellState) => state === "win" || state === "close" || state === "losing";
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

/** One market's share (0..100) from its cells; null when fewer than MIN_SHARE_PLACES of the five are measured. */
export function marketShareOf(cells: Partial<Record<Place, Pick<ShareCell, "measured" | "value">>>): { share: number | null; measured: number } {
  const vals = SHARE_PLACES.map((p) => cells[p]).filter((c): c is Pick<ShareCell, "measured" | "value"> => !!c && c.measured && c.value != null).map((c) => c.value as number);
  return { share: vals.length >= MIN_SHARE_PLACES ? Math.round(mean(vals) * 100) : null, measured: vals.length };
}

/** The overall share: markets weighted by their searches, or equally when no market has volumes. Null when no market has a share. */
export function overallShare(rows: { share: number | null; demand: number | null }[]): { share: number | null; markets: number } {
  const have = rows.filter((r) => r.share != null);
  if (!have.length) return { share: null, markets: 0 };
  const weighted = have.some((r) => r.demand);
  const w = (r: { demand: number | null }) => (weighted ? r.demand ?? 0 : 1);
  const total = have.reduce((n, r) => n + w(r), 0);
  return { share: total ? Math.round(have.reduce((n, r) => n + (r.share as number) * w(r), 0) / total) : Math.round(mean(have.map((r) => r.share as number))), markets: have.length };
}

/** The stored snapshot of a client's overview. `takenAt` is the ISO time the numbers are as of. */
export function snapshotOf(o: MarketOverview, x: { month: string; kind: Exclude<ShareKind, "unavailable">; backfilled?: boolean }): ShareSnapshot {
  const names = new Map(o.competitors.map((c) => [c.entityId, c.name]));
  const markets: ShareMarket[] = o.markets.map((m) => {
    const cells = {} as Record<Place, ShareCell>;
    for (const p of PLACES) {
      const c = m.cells[p];
      const ahead = m.ahead.find((a) => a.place === p);
      const name = ahead ? businessLabel(ahead.name) ?? businessLabel(names.get(ahead.entityId)) ?? businessLabel(ahead.entityId) : null;
      cells[p] = {
        checkedAt:c?.checkedAt??null, supportingQuery:c?.proof?.keyword, sourceScope:c?.place,
        measured: !!c && isMeasured(c.state),
        state: c?.state ?? "off",
        value: c?.value ?? null,
        label: c?.label || "not measured",
        leader: ahead && name ? { name, why: ahead.why } : null,
        youLead: !!c && c.state === "win" && !ahead,
      };
    }
    const { share, measured } = marketShareOf(cells);
    return {
      id: m.id,
      definition:JSON.stringify({version:CALCULATION_VERSION,keywords:[...m.keywords].sort(),settings:o.reportSettings??null,places:SHARE_PLACES.filter(p=>cells[p]?.measured),weight:m.demand?.searches??null,supporting:SHARE_PLACES.map(p=>({query:cells[p].supportingQuery,scope:cells[p].sourceScope}))}),
      title: shareTitle(m),
      service: m.service,
      area: m.area,
      tier: m.tier,
      demand: m.demand?.searches ?? null,
      share,
      measured,
      cells,
      notMeasured: PLACES.filter((p) => !m.cells[p] || m.cells[p].state === "off"),
    };
  });
  const everywhereOff = SHARE_PLACES.filter((p) => markets.length > 0 && markets.every((m) => m.notMeasured.includes(p)));
  return {
    v: 1, calculationVersion:CALCULATION_VERSION,
    settings: o.reportSettings,
    client: { id: o.client.id, name: o.client.name },
    month: x.month,
    kind: x.kind,
    asOf: o.asOf,
    ...(x.backfilled ? { backfilled: true } : {}),
    overall: overallShare(markets),
    markets,
    notMeasured: everywhereOff.map((p) => ({ place: p, costPerMonthUsd: o.coverage.find((c) => c.place === p)?.costPerMonthUsd ?? null })),
  };
}

/** A month nothing could be rebuilt for. It says why; the Market page shows the line, the report has no history to compare with. */
export const unavailableSnapshot = (client: { id: string; name: string }, month: string, note: string, asOf: string): ShareSnapshot => ({ v: 1, client, month, kind: "unavailable", asOf, note, overall: { share: null, markets: 0 }, markets: [], notMeasured: [] });

/** A snapshot with nothing measured in it is not a reading of the market: it is "unavailable", not a month of zeros. */
export const hasReading = (s: ShareSnapshot) => s.markets.some((m) => m.share != null || m.measured > 0);

export type ShareMove = "up" | "down" | "same" | "first";

export const moveOfShare = (now: number | null, before: number | null | undefined): ShareMove => (now == null || before == null ? "first" : now - before >= SHARE_NOISE ? "up" : before - now >= SHARE_NOISE ? "down" : "same");
export const moveOfValue = (now: number | null, before: number | null | undefined): ShareMove => (now == null || before == null ? "first" : now - before >= VALUE_NOISE ? "up" : before - now >= VALUE_NOISE ? "down" : "same");

export interface PlaceView extends ShareCell {
  place: Place;
  /** What it read last month (null: not read then, or no history). */
  before: { label: string; value: number | null } | null;
  move: ShareMove;
}
export interface MarketView {
  id: string;
  title: string;
  tier: Market["tier"];
  demand: number | null;
  share: number | null;
  shareBefore: number | null;
  move: ShareMove;
  measured: number;
  places: PlaceView[];
  notMeasured: Place[];
}
export interface ShareView {
  client: { id: string; name: string };
  month: string;
  kind: ShareKind;
  asOf: string;
  backfilled: boolean;
  note: string | null;
  /** The month the changes are against, when a snapshot of it exists. */
  against: { month: string; kind: ShareKind } | null;
  /** Over the markets that have a share now (and, when there is history, last month too: like for like). */
  overall: { share: number | null; before: number | null; move: ShareMove; markets: number };
  markets: MarketView[];
  notMeasured: ShareSnapshot["notMeasured"];
}

const TIER_ORDER: Record<Market["tier"], number> = { money: 0, supporting: 1, unsorted: 2 };
/** Money markets first, then the biggest demand, then by name. */
export const byMarketOrder = <T extends { tier: Market["tier"]; demand: number | null; title: string }>(a: T, b: T) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier] || (b.demand ?? 0) - (a.demand ?? 0) || a.title.localeCompare(b.title);

/** The snapshot with every change against the month before (`before` null or unavailable: nothing to compare with, every move is "first"). */
export function viewOf(now: ShareSnapshot, before: ShareSnapshot | null): ShareView {
  const prev = before && before.kind !== "unavailable" && hasReading(before) ? before : null;
  const prevMarkets = new Map((prev?.markets ?? []).map((m) => [m.id, m]));
  const markets: MarketView[] = [...now.markets].sort(byMarketOrder).map((m) => {
    const candidate = prevMarkets.get(m.id);
    // Older snapshots can be read, but a changed source/keyword/weight cohort never creates a performance move.
    const samePlaces=candidate && SHARE_PLACES.every(p=>!!candidate.cells[p]?.measured===!!m.cells[p]?.measured);
    const pm=candidate && samePlaces && (m.definition||candidate.definition ? m.definition===candidate.definition : JSON.stringify(now.settings??null)===JSON.stringify(prev?.settings??null)) ? candidate : undefined;
    return {
      id: m.id,
      title: m.title,
      tier: m.tier,
      demand: m.demand,
      share: m.share,
      shareBefore: pm?.share ?? null,
      move: moveOfShare(m.share, pm?.share),
      measured: m.measured,
      notMeasured: m.notMeasured,
      places: PLACES.map((p) => {
        const c = m.cells[p];
        const pc = pm?.cells[p];
        const had = !!pc && pc.measured && pc.value != null;
        return { ...c, place: p, before: had ? { label: pc.label, value: pc.value } : null, move: c.measured ? moveOfValue(c.value, had ? pc.value : null) : "first" };
      }),
    };
  });
  // Like for like: only markets that have a share now AND had one last month go into the overall change.
  const common = markets.filter((m) => m.share != null && m.shareBefore != null);
  const o = prev && common.length ? { now: overallShare(common.map((m) => ({ share: m.share, demand: m.demand }))), before: overallShare(common.map((m) => ({ share: m.shareBefore, demand: m.demand }))) } : null;
  const nowAll = overallShare(markets.map((m) => ({ share: m.share, demand: m.demand })));
  return {
    client: now.client,
    month: now.month,
    kind: now.kind,
    asOf: now.asOf,
    backfilled: !!now.backfilled,
    note: now.note ?? null,
    against: prev ? { month: prev.month, kind: prev.kind } : null,
    overall: o ? { share: o.now.share, before: o.before.share, move: moveOfShare(o.now.share, o.before.share), markets: o.now.markets } : { share: nowAll.share, before: null, move: "first", markets: nowAll.markets },
    markets,
    notMeasured: now.notMeasured,
  };
}

/** The month before `month` (yyyy-mm). */
export const monthBefore = (month: string): string => {
  const [y, m] = month.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
};

function definitionWithout(definition: string, places: readonly SharePlace[]): string {
  try {
    const d = JSON.parse(definition) as { places?: string[]; supporting?: unknown[] };
    if (Array.isArray(d.places)) d.places = d.places.filter((p) => !(places as readonly string[]).includes(p));
    if (Array.isArray(d.supporting)) d.supporting = d.supporting.map((x, i) => ((places as readonly string[]).includes(SHARE_PLACES[i]) ? null : x));
    return JSON.stringify(d);
  } catch {
    return `${definition}|without:${[...places].sort().join(",")}`;
  }
}
/**
 * The snapshot as if the given places had never been measured (a client whose report shows no AI data: "ai", "aiOverview"). Each market's share is the
 * average of the places that are left, and the overall share is made from those, so the score is computed WITHOUT them, never just hidden. A market left with
 * fewer than MIN_SHARE_PLACES places has no share, as everywhere else. Pure: the stored snapshot is not changed.
 */
export function withoutPlaces(s: ShareSnapshot | null | undefined, places: readonly SharePlace[]): ShareSnapshot | null {
  if (!s || s.kind === "unavailable" || !places.length) return s ?? null;
  const out = new Set<string>(places);
  const markets: ShareMarket[] = s.markets.map((m) => {
    const cells = { ...m.cells } as Record<Place, ShareCell>;
    for (const p of places) if (cells[p]) cells[p] = { ...cells[p], measured: false, state: "off", value: null, label: "not measured", leader: null, youLead: false };
    const { share, measured } = marketShareOf(cells);
    return {
      ...m,
      cells,
      share,
      measured,
      notMeasured: [...new Set([...m.notMeasured, ...places])] as Place[],
      ...(m.definition ? { definition: definitionWithout(m.definition, places) } : {}),
    };
  });
  return { ...s, overall: overallShare(markets), markets, notMeasured: s.notMeasured.filter((n) => !out.has(n.place)) };
}
