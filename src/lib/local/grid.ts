// ---------------------------------------------------------------------------
// The Local grid: every place×service cell for a client, with demand,
// position, the page Google actually shows vs. the page that should win,
// flags, and a priority score (round-5 Local rebuild, Steps 4-6).
//
// Pure — same shape as src/lib/rank/cannibalisation.ts (QueryPageInput in,
// a typed report out) — so it is shared, unmodified, by the app and the MCP's
// local_grid tool the same way findCannibalisation() already is by the app
// and cannibalisation_report.
// ---------------------------------------------------------------------------

// Relative — see matchPlace.ts's own note: this module is loaded directly by
// plain Node from the MCP, which does not resolve "@/..." aliases.
import { enrichLocal, type LocalEnrichOptions } from "./enrichLocal.ts";
import { findCannibalisation, type QueryPageInput } from "../rank/cannibalisation.ts";
import { pageKey } from "../rank/trackedPositions.ts";

export interface LocalGridInput {
  query: string;
  clicks: number;
  impressions: number;
  /** Impression-weighted average position for this query over the window. */
  position: number;
}

/** A page the client actually has for a place+service — from ServicePage/sitePage. `place` undefined = a canonical, place-less page for that service (e.g. /ceramic-coating/), which Implicit Local cells are compared against. */
export interface OurPageInfo {
  service: string;
  place?: string;
  region?: string;
  url: string;
}

export type LocalCellFlagKind = "demand-no-page" | "page-no-demand" | "wrong-page" | "cannibalised" | "close-to-page1";

export interface LocalCellFlag {
  kind: LocalCellFlagKind;
  detail: string;
}

const IMPLICIT_LOCAL_LABEL = "Implicit local";
const OTHER_SERVICE_LABEL = "Other";

export interface LocalCell {
  place: string;
  region?: string;
  service: string;
  isImplicitLocal: boolean;
  /** A real place (gazetteer-matched) that isn't on the client's own curated list yet — still a normal cell (demand, position, flags all apply), just marked as a candidate to add rather than an existing part of the service area. */
  isOutsideServiceArea: boolean;
  demand: { impressions: number; clicks: number; prevImpressions: number; prevClicks: number };
  position: { weighted: number; best: number };
  queries: { count: number; sample: string[] };
  rankingPage?: { url: string; impressions: number };
  ourPage?: { url: string; matches: boolean };
  flags: LocalCellFlag[];
  score: number;
  scoreExplain: { demand: number; positionGap: number; pageFit: number };
}

export interface LocalGridReport {
  cells: LocalCell[];
  /** A place-level rollup of the isOutsideServiceArea cells above, for a sidebar widget — every one of these places also has its own cell(s) in `cells`. */
  outsideServiceArea: { place: string; region?: string; impressions: number }[];
  /** Total impressions of queries matched to a place/Implicit Local but no service (the "Other" bucket's cells are also in `cells`, this is a convenience total). */
  unmatchedServiceOther: number;
  /** The individual queries behind unmatchedServiceOther, highest impressions first — round-6 spec point 5: when Other is too big a share of local demand, this is what to look at to decide what service is missing. */
  topOtherQueries: { query: string; impressions: number }[];
}

export interface LocalGridOptions extends LocalEnrichOptions {
  minImpressions?: number;
}

function cellKey(place: string, region: string | undefined, service: string): string {
  return `${place.toLowerCase()}|${(region ?? "").toLowerCase()}|${service.toLowerCase()}`;
}

function samePage(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  return pageKey(a) === pageKey(b);
}

/** demand (log-scaled) × distance from top 3 × how well the ranking page fits — see LocalCell.scoreExplain for the numbers behind any one cell. */
function scoreOf(impressions: number, weightedPosition: number, pageFit: number): { score: number; demand: number; positionGap: number } {
  const demand = Math.log1p(Math.max(0, impressions));
  const positionGap = Math.max(0, weightedPosition - 3) / 10;
  return { score: demand * positionGap * pageFit, demand, positionGap };
}

export function buildLocalGrid(
  currentWindow: readonly LocalGridInput[],
  previousWindow: readonly LocalGridInput[],
  queryPageRows: readonly QueryPageInput[],
  ourPages: readonly OurPageInfo[],
  opts: LocalGridOptions,
): LocalGridReport {
  const minImpressions = opts.minImpressions ?? 15;
  const prevByQuery = new Map(previousWindow.map((r) => [r.query, r]));

  // Cannibalisation is decided once for the whole window's query×page rows —
  // far cheaper than re-running it per cell — then looked up per query below.
  const cannibal = findCannibalisation(queryPageRows);
  const cannibalByQuery = new Map(cannibal.keywords.map((k) => [k.query, k]));

  const qpByQuery = new Map<string, QueryPageInput[]>();
  for (const r of queryPageRows) {
    const list = qpByQuery.get(r.query);
    if (list) list.push(r);
    else qpByQuery.set(r.query, [r]);
  }

  interface Bucket {
    place: string;
    region?: string;
    service: string;
    isImplicitLocal: boolean;
    isOutsideServiceArea: boolean;
    impressions: number;
    clicks: number;
    prevImpressions: number;
    prevClicks: number;
    posWeightSum: number; // sum(position * impressions), for the weighted average
    bestPosition: number;
    queries: Set<string>;
  }
  const buckets = new Map<string, Bucket>();
  const outsideByPlace = new Map<string, { place: string; region?: string; impressions: number }>();
  let unmatchedServiceOther = 0;
  const otherQueryImpressions = new Map<string, number>();

  for (const row of currentWindow) {
    const e = enrichLocal(row.query, opts);
    if (e.competitor || e.branded) continue; // never counted as demand — acceptance criterion 5/7
    if (!e.place && !e.implicitLocal) continue; // no geo signal at all: not a Local row

    // A real (gazetteer-matched) place not yet on the curated list still gets
    // a normal cell below — isOutsideServiceArea marks it as a candidate to
    // add, it does not remove it from the grid — plus a place-level rollup
    // here for a sidebar widget.
    if (e.place && e.outsideServiceArea) {
      const k = `${e.place.name.toLowerCase()}|${(e.place.region ?? "").toLowerCase()}`;
      const cur = outsideByPlace.get(k) ?? { place: e.place.name, region: e.place.region, impressions: 0 };
      cur.impressions += row.impressions;
      outsideByPlace.set(k, cur);
    }

    const place = e.place ? e.place.name : IMPLICIT_LOCAL_LABEL;
    const region = e.place?.region;
    const service = e.service ?? OTHER_SERVICE_LABEL;
    if (service === OTHER_SERVICE_LABEL) {
      unmatchedServiceOther += row.impressions;
      otherQueryImpressions.set(row.query, (otherQueryImpressions.get(row.query) ?? 0) + row.impressions);
    }

    const key = cellKey(place, region, service);
    const b = buckets.get(key) ?? {
      place,
      region,
      service,
      isImplicitLocal: !e.place,
      isOutsideServiceArea: !!e.outsideServiceArea,
      impressions: 0,
      clicks: 0,
      prevImpressions: 0,
      prevClicks: 0,
      posWeightSum: 0,
      bestPosition: Infinity,
      queries: new Set<string>(),
    };
    b.impressions += row.impressions;
    b.clicks += row.clicks;
    const prev = prevByQuery.get(row.query);
    if (prev) {
      b.prevImpressions += prev.impressions;
      b.prevClicks += prev.clicks;
    }
    if (row.position > 0) {
      b.posWeightSum += row.position * row.impressions;
      b.bestPosition = Math.min(b.bestPosition, row.position);
    }
    b.queries.add(row.query);
    buckets.set(key, b);
  }

  // A page the client already has for a place+service, but with NO search
  // demand at all, still needs a cell — "page, no demand" and criterion 6's
  // "visible which have real demand" both require zero to be a visible
  // answer, not an absent row.
  for (const p of ourPages) {
    const place = p.place ?? IMPLICIT_LOCAL_LABEL;
    const key = cellKey(place, p.region, p.service);
    if (buckets.has(key)) continue;
    buckets.set(key, {
      place,
      region: p.region,
      service: p.service,
      isImplicitLocal: !p.place,
      isOutsideServiceArea: false,
      impressions: 0,
      clicks: 0,
      prevImpressions: 0,
      prevClicks: 0,
      posWeightSum: 0,
      bestPosition: Infinity,
      queries: new Set<string>(),
    });
  }

  const cells: LocalCell[] = [];
  for (const b of buckets.values()) {
    const weighted = b.impressions > 0 ? b.posWeightSum / b.impressions : 0;

    // Ranking page: sum this cell's query×page impressions per page, take the top one.
    const pageImpr = new Map<string, number>();
    for (const q of b.queries) {
      for (const qp of qpByQuery.get(q) ?? []) pageImpr.set(qp.page, (pageImpr.get(qp.page) ?? 0) + qp.impressions);
    }
    let rankingPage: { url: string; impressions: number } | undefined;
    for (const [url, impressions] of pageImpr) {
      if (!rankingPage || impressions > rankingPage.impressions) rankingPage = { url, impressions };
    }

    // Our page: a service-only match (no place) is the canonical page for
    // Implicit Local; otherwise match this exact place+service.
    const our = ourPages.find((p) =>
      p.service.toLowerCase() === b.service.toLowerCase() &&
      (b.isImplicitLocal ? !p.place : p.place?.toLowerCase() === b.place.toLowerCase() && (p.region ?? "").toLowerCase() === (b.region ?? "").toLowerCase()),
    );
    // No competing page seen yet (no ranking data for this cell at all) is
    // not the same failure as a DIFFERENT page ranking — that's just "no
    // evidence either way", so it counts as a match, not a wrong-page flag.
    const ourPage = our ? { url: our.url, matches: !rankingPage || samePage(our.url, rankingPage.url) } : undefined;

    const flags: LocalCellFlag[] = [];
    if (!ourPage && b.impressions >= minImpressions) {
      flags.push({ kind: "demand-no-page", detail: `${b.impressions.toLocaleString()} impressions, no page for ${b.place} × ${b.service}` });
    }
    if (ourPage && b.impressions < minImpressions) {
      flags.push({ kind: "page-no-demand", detail: `${our!.url} exists but this cell has ${b.impressions} impressions` });
    }
    if (ourPage && !ourPage.matches) {
      flags.push({ kind: "wrong-page", detail: `Google shows ${rankingPage!.url}, not ${ourPage.url}` });
    }
    for (const q of b.queries) {
      const c = cannibalByQuery.get(q);
      if (c && c.pages.length >= 2) {
        flags.push({ kind: "cannibalised", detail: `"${q}" splits across ${c.pages.length} pages (${c.pages.map((p) => p.page).join(", ")})` });
        break; // one flag per cell is enough to act on; the drawer can list every query
      }
    }
    if (weighted >= 11 && weighted <= 20 && b.impressions >= minImpressions) {
      flags.push({ kind: "close-to-page1", detail: `weighted position ${weighted.toFixed(1)}, real demand` });
    }

    const pageFit = !ourPage ? 0.4 : ourPage.matches ? 1 : 0.6;
    const { score, demand, positionGap } = scoreOf(b.impressions, weighted, pageFit);

    cells.push({
      place: b.place,
      region: b.region,
      service: b.service,
      isImplicitLocal: b.isImplicitLocal,
      isOutsideServiceArea: b.isOutsideServiceArea,
      demand: { impressions: b.impressions, clicks: b.clicks, prevImpressions: b.prevImpressions, prevClicks: b.prevClicks },
      position: { weighted, best: Number.isFinite(b.bestPosition) ? b.bestPosition : 0 },
      queries: { count: b.queries.size, sample: [...b.queries].slice(0, 20) },
      rankingPage,
      ourPage,
      flags,
      score,
      scoreExplain: { demand, positionGap, pageFit },
    });
  }

  cells.sort((a, b) => b.score - a.score);
  const outsideServiceArea = [...outsideByPlace.values()].sort((a, b) => b.impressions - a.impressions);
  const topOtherQueries = [...otherQueryImpressions.entries()]
    .map(([query, impressions]) => ({ query, impressions }))
    .sort((a, b) => b.impressions - a.impressions)
    .slice(0, 10);

  return { cells, outsideServiceArea, unmatchedServiceOther, topOtherQueries };
}

/** The dedupe key "Record as an issue" should use for a flagged cell — same convention cannibalIssueKey() sets for Cannibalisation, so the app and the MCP never double-record the same finding. */
export function localCellIssueKey(place: string, service: string, flagKind: LocalCellFlagKind): string {
  return `local:${place.toLowerCase()}|${service.toLowerCase()}|${flagKind}`;
}
