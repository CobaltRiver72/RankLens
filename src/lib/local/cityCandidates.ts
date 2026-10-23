// ---------------------------------------------------------------------------
// City keyword candidates (docs/ONBOARDING-PLAN.md Part 2 #4): for each of the client's location pages, the stored Search Console queries that
// NAME that page's city, so the owner files the city's keywords from one read instead of one read per page and a hand filter.
//
// Kalraj's rules (the Precision onboarding, brief section 3, phase 6):
//   - the query names the city, and a service of the client's (automotive services only: a query with no service is dropped);
//   - 5 or more impressions over ALL the stored days (the caller passes the whole range);
//   - dropped: brand searches, competitors' names, other cities (they have their own page or none), "near me" queries with no city, and
//     residential or commercial variants (home, house, building, office...) for an automotive shop;
//   - the target page is the city's own service page when one exists, else the city page.
// Each candidate carries two flags the owner needs: ALREADY ON THE ROSTER (and in which state) and RANKING ON THE WRONG PAGE (Google shows
// another page of the site for it). Nothing is filed or tracked here: this only reads.
//
// Pure: the MCP and the tests load it. `enrich` is the Local grid's own per-query reader (enrichLocal), so a place is matched the way
// local_grid and keywords_by_city match it.
// ---------------------------------------------------------------------------

import { learnPrefixes } from "../schema/pageKinds.ts";
import { pageKey } from "../rank/trackedPositions.ts";
import { rosterKey } from "../rank/types.ts";
import type { LocalEnrichment, LocalService } from "./enrichLocal.ts";
import { deriveOurPages } from "./ourPages.ts";
import { pathSegments, splitTrailingState } from "./ourPages.ts";

export interface QueryRow {
  query: string;
  clicks: number;
  impressions: number;
  position: number;
}
export interface QueryPageRow extends QueryRow {
  page: string;
}
export interface SitePageLike {
  url: string;
  kind?: string;
}
export interface PlaceLike {
  name: string;
  region?: string;
}

/** Words that make a query residential or commercial work: not an automotive shop's. The owner can replace the list. */
export const DEFAULT_EXCLUDE_WORDS = ["residential", "commercial", "home", "house", "building", "office", "storefront", "apartment"] as const;
export const DEFAULT_MIN_IMPRESSIONS = 5;

export interface CityPage {
  url: string;
  /** The service this page is for (a city's own service page), absent for the city page itself. */
  service?: string;
}
export interface CityPages {
  place: PlaceLike;
  pages: CityPage[];
}

const placeKey = (p: PlaceLike) => `${p.name.trim().toLowerCase()}|${(p.region ?? "").toLowerCase()}`;
const normName = (s: string) => s.replace(/-/g, " ").trim().toLowerCase();

/**
 * Every location page, grouped by the city it is for. The city is the segment after the site's learned location prefix ("/service-areas/roswell/..."),
 * looked up in the client's places (its own list plus every city a location page names). A location page whose city cannot be read is `unplaced`.
 */
export function locationPagesByCity(sitePages: readonly SitePageLike[], places: readonly PlaceLike[], services: readonly LocalService[]): { cities: CityPages[]; unplaced: string[] } {
  const prefixes = learnPrefixes(sitePages.map((p) => p.url));
  const byName = new Map<string, PlaceLike>();
  for (const p of places) byName.set(p.name.trim().toLowerCase(), p);
  const serviceOfUrl = new Map(deriveOurPages(sitePages, services, places.map((p) => ({ name: p.name, region: p.region ?? "" }))).filter((o) => o.place).map((o) => [pageKey(o.url), o.service]));
  const out = new Map<string, CityPages>();
  const unplaced: string[] = [];
  for (const page of sitePages) {
    if (page.kind !== "location") continue;
    const segs = pathSegments(page.url);
    const at = prefixes.location ? segs.indexOf(prefixes.location) : -1;
    const seg = at >= 0 ? segs[at + 1] : undefined;
    const place = seg ? byName.get(normName(splitTrailingState(seg).name)) : undefined;
    if (!place) {
      unplaced.push(page.url);
      continue;
    }
    const key = placeKey(place);
    const entry = out.get(key) ?? { place, pages: [] };
    const service = serviceOfUrl.get(pageKey(page.url));
    entry.pages.push({ url: page.url, ...(service ? { service } : {}) });
    out.set(key, entry);
  }
  const cities = [...out.values()].sort((a, b) => a.place.name.localeCompare(b.place.name));
  for (const c of cities) c.pages.sort((a, b) => (a.service ? 1 : 0) - (b.service ? 1 : 0) || a.url.localeCompare(b.url));
  return { cities, unplaced: unplaced.sort() };
}

export interface RosterFact {
  /** tracking | filed | retired */
  state: string;
  targetPage?: string | null;
}

export interface Candidate {
  keyword: string;
  impressions: number;
  clicks: number;
  position: number;
  service: string;
  /** The city's own service page when there is one, else its city page. */
  targetPage: string;
  /** null = not on the roster. */
  onRoster: RosterFact | null;
  /** The page Google shows for it most (by impressions), null when no query-by-page data is stored for it. */
  rankingPage: string | null;
  /** Google shows another page of the site for it than the target page. null = no page data. */
  wrongPage: boolean | null;
  /** On the roster with a different target page than this city's page. */
  rosterTargetDiffers?: boolean;
}

export interface CityResult {
  city: string;
  region: string | null;
  pages: CityPage[];
  candidates: Candidate[];
}

export interface CityCandidateOptions {
  queries: readonly QueryRow[];
  queryPages: readonly QueryPageRow[];
  sitePages: readonly SitePageLike[];
  places: readonly PlaceLike[];
  services: readonly LocalService[];
  /** The Local grid's per-query reader: which city, which service, brand, competitor, "near me". */
  enrich: (query: string) => LocalEnrichment;
  roster: ReadonlyMap<string, RosterFact>;
  minImpressions?: number;
  excludeWords?: readonly string[];
  /** How many dropped queries to show per reason, so the owner sees what the rules removed. */
  sampleDropped?: number;
}

export type DropReason = "brand" | "competitor" | "residentialOrCommercial" | "noService" | "belowMinImpressions" | "cityHasNoPage";

export function cityCandidates(o: CityCandidateOptions) {
  const min = o.minImpressions ?? DEFAULT_MIN_IMPRESSIONS;
  const exclude = new Set((o.excludeWords ?? DEFAULT_EXCLUDE_WORDS).map((w) => w.toLowerCase()));
  const { cities, unplaced } = locationPagesByCity(o.sitePages, o.places, o.services);
  const cityOf = new Map<string, CityPages>();
  for (const c of cities) cityOf.set(c.place.name.trim().toLowerCase(), c);

  // The page Google shows most for each query.
  const topPage = new Map<string, { page: string; impressions: number }>();
  for (const r of o.queryPages) {
    const k = r.query.trim().toLowerCase();
    const cur = topPage.get(k);
    if (!cur || r.impressions > cur.impressions) topPage.set(k, { page: r.page, impressions: r.impressions });
  }

  const dropped: Record<DropReason, number> = { brand: 0, competitor: 0, residentialOrCommercial: 0, noService: 0, belowMinImpressions: 0, cityHasNoPage: 0 };
  const samples: Record<string, string[]> = {};
  const drop = (reason: DropReason, query: string) => {
    dropped[reason]++;
    const list = (samples[reason] ??= []);
    if (list.length < (o.sampleDropped ?? 5) && reason !== "belowMinImpressions") list.push(query);
  };

  const byCity = new Map<string, CityResult>();
  for (const c of cities) byCity.set(placeKey(c.place), { city: c.place.name, region: c.place.region ?? null, pages: c.pages, candidates: [] });

  for (const row of o.queries) {
    const query = row.query.trim();
    if (!query) continue;
    const e = o.enrich(query);
    if (!e.place) continue; // names no city: not a city keyword (a near-me query a city page happens to rank for is the wrong-page problem, fixed on the page)
    const city = cityOf.get(e.place.name.trim().toLowerCase());
    if (!city) {
      drop("cityHasNoPage", query); // another city: it belongs on that city's page, and this client has none
      continue;
    }
    if (e.branded) {
      drop("brand", query);
      continue;
    }
    if (e.competitor) {
      drop("competitor", query);
      continue;
    }
    if (query.toLowerCase().split(/[^a-z0-9]+/).some((w) => exclude.has(w))) {
      drop("residentialOrCommercial", query);
      continue;
    }
    if (!e.service) {
      drop("noService", query);
      continue;
    }
    if (row.impressions < min) {
      drop("belowMinImpressions", query);
      continue;
    }
    const own = city.pages.find((p) => p.service === e.service);
    const target = (own ?? city.pages.find((p) => !p.service) ?? city.pages[0]).url;
    const fact = o.roster.get(rosterKey(query)) ?? null;
    const top = topPage.get(query.toLowerCase());
    byCity.get(placeKey(city.place))!.candidates.push({
      keyword: query,
      impressions: row.impressions,
      clicks: row.clicks,
      position: +row.position.toFixed(1),
      service: e.service,
      targetPage: target,
      onRoster: fact,
      rankingPage: top?.page ?? null,
      wrongPage: top ? pageKey(top.page) !== pageKey(target) : null,
      ...(fact?.targetPage && pageKey(fact.targetPage) !== pageKey(target) ? { rosterTargetDiffers: true } : {}),
    });
  }

  const result = [...byCity.values()];
  for (const c of result) c.candidates.sort((a, b) => b.impressions - a.impressions || a.keyword.localeCompare(b.keyword));
  const all = result.flatMap((c) => c.candidates);
  return {
    cities: result,
    unplaced,
    totals: {
      cities: result.length,
      citiesWithCandidates: result.filter((c) => c.candidates.length).length,
      candidates: all.length,
      onRoster: all.filter((c) => c.onRoster).length,
      notOnRoster: all.filter((c) => !c.onRoster).length,
      wrongPage: all.filter((c) => c.wrongPage).length,
    },
    dropped,
    droppedSamples: samples,
    rules: { minImpressions: min, excludeWords: [...exclude] },
  };
}
