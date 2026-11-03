// ---------------------------------------------------------------------------
// The keyword gap (docs/COMPETITOR-RESEARCH.md): the keywords the client's chosen competitors rank for in Google and the client does not,
// or ranks far below them. Pure: the app, the server and the MCP load it, so all three say the same.
//
// The competitors' keywords come from the research store (a paid read, stored and dated). The client's own position is read for free:
// Search Console's average position first, else the latest SERP check, else what Labs said for the client itself. A keyword is a gap when
// the client has no position, or sits at least FAR_BELOW places under the best competitor.
//
// Local intent first: a keyword that names one of the client's cities, or says "near me", sorts above the rest. Then the keywords the most
// competitors share (a site that ranks for one keyword and not the others is noise: docs/memory/ranklens-competitor-picking.md), then volume.
// ---------------------------------------------------------------------------

import { keywordServiceOf, type ServiceLite } from "../rank/keywordService.ts";

/** How many places under the best competitor still counts as "far below". */
export const FAR_BELOW = 10;

export interface GapSourceRow {
  domain: string;
  keyword: string;
  position: number | null;
  url?: string | null;
  volume?: number | null;
  traffic?: number | null;
  cpc?: number | null;
  /** What Labs said about the client itself for this keyword (domain_intersection), when it was asked. */
  clientPosition?: number | null;
  source?: string;
  at?: number;
}

export type OwnSource = "gsc" | "check" | "labs";
export interface OwnPosition {
  position: number;
  source: OwnSource;
}

export interface GapFilters {
  /** only this competitor's keywords */
  competitor?: string | null;
  /** only this service ("Other" included); the heading name as keywordServiceOf gives it */
  service?: string | null;
  /** only keywords that name a client city or say "near me" */
  localOnly?: boolean;
  minVolume?: number;
  /** places under the best competitor that still counts as far below (default FAR_BELOW) */
  farBelow?: number;
  /** include keywords the client already ranks near the competitors on (default false) */
  all?: boolean;
}

export interface GapCompetitor {
  domain: string;
  position: number | null;
  url: string | null;
  source: string | null;
  at: number | null;
}
export interface GapRow {
  keyword: string;
  volume: number | null;
  cpc: number | null;
  service: string;
  /** "city": names a client city (`place`); "near me": says so; null: not local */
  local: "city" | "near me" | null;
  place: string | null;
  competitors: GapCompetitor[];
  /** the best (lowest) competitor position */
  best: number | null;
  own: OwnPosition | null;
  kind: "missing" | "far-below" | "ranked";
  /** places the client is under the best competitor (null when it has no position) */
  behind: number | null;
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
const NEAR_ME = /\b(near me|nearby|near by|close to me|around me)\b/;
const hostOf = (d: string) => d.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");

/** The place a keyword names, from the client's cities (whole-word match, longest city first so "fort myers" beats "myers"). */
export function placeIn(keyword: string, cities: readonly string[]): string | null {
  const k = ` ${norm(keyword).replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ")} `;
  const list = [...new Set(cities.map((c) => norm(c).replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim()).filter((c) => c.length >= 3))].sort((a, b) => b.length - a.length);
  for (const c of list) if (k.includes(` ${c} `)) return c;
  return null;
}

export function localOf(keyword: string, cities: readonly string[]): { local: "city" | "near me" | null; place: string | null } {
  const place = placeIn(keyword, cities);
  if (place) return { local: "city", place };
  if (NEAR_ME.test(norm(keyword))) return { local: "near me", place: null };
  return { local: null, place: null };
}

/**
 * The client's own free positions by keyword: Search Console rows ({query, position, impressions}) win, then the latest SERP checks (position by keyword).
 * A keyword is checked once per place and device, so it can have several checks: the DESKTOP one is used (the same one every time), else the best
 * (lowest) position, never whichever happened to come last. A check without a device counts as desktop.
 */
export function ownPositions(o: { gsc?: readonly { query: string; position: number; impressions?: number }[]; checks?: readonly { keyword: string; position: number | null; device?: string | null; location?: string | null }[] }): Map<string, OwnPosition> {
  const out = new Map<string, OwnPosition>();
  const best = new Map<string, { position: number; desktop: boolean; place: string }>();
  for (const c of o.checks ?? []) {
    if (c.position == null || !(c.position > 0)) continue;
    const key = norm(c.keyword);
    const mine = { position: c.position, desktop: !c.device || c.device === "desktop", place: String(c.location ?? "") };
    const had = best.get(key);
    const better = !had || (mine.desktop !== had.desktop ? mine.desktop : mine.position !== had.position ? mine.position < had.position : mine.place < had.place);
    if (better) best.set(key, mine);
  }
  for (const [key, b] of best) out.set(key, { position: b.position, source: "check" });
  for (const g of o.gsc ?? []) if (g.position > 0 && (g.impressions ?? 1) > 0) out.set(norm(g.query), { position: Math.round(g.position * 10) / 10, source: "gsc" });
  return out;
}

export function computeKeywordGap(i: { rows: readonly GapSourceRow[]; own: ReadonlyMap<string, OwnPosition>; services: readonly ServiceLite[]; cities: readonly string[]; filters?: GapFilters }): { rows: GapRow[]; competitors: string[]; total: number } {
  const f = i.filters ?? {};
  const far = f.farBelow ?? FAR_BELOW;
  const wantComp = f.competitor ? hostOf(f.competitor) : null;
  const by = new Map<string, { row: GapRow; labs: number | null }>();
  for (const r of i.rows) {
    const kw = norm(r.keyword);
    if (!kw) continue;
    const dom = hostOf(r.domain);
    if (wantComp && dom !== wantComp) continue;
    let e = by.get(kw);
    if (!e) {
      const { local, place } = localOf(kw, i.cities);
      e = { row: { keyword: kw, volume: r.volume ?? null, cpc: r.cpc ?? null, service: keywordServiceOf({ query: kw }, i.services).service, local, place, competitors: [], best: null, own: null, kind: "missing", behind: null }, labs: null };
      by.set(kw, e);
    }
    if (r.volume != null && (e.row.volume == null || r.volume > e.row.volume)) e.row.volume = r.volume;
    if (r.cpc != null && e.row.cpc == null) e.row.cpc = r.cpc;
    if (r.clientPosition != null) e.labs = r.clientPosition;
    const seen = e.row.competitors.find((c) => c.domain === dom);
    if (seen) {
      // a second source for the same competitor: keep the better position
      if (r.position != null && (seen.position == null || r.position < seen.position)) Object.assign(seen, { position: r.position, url: r.url ?? seen.url, source: r.source ?? seen.source, at: r.at ?? seen.at });
    } else e.row.competitors.push({ domain: dom, position: r.position ?? null, url: r.url ?? null, source: r.source ?? null, at: r.at ?? null });
  }
  const out: GapRow[] = [];
  for (const { row, labs } of by.values()) {
    row.competitors.sort((a, b) => (a.position ?? 999) - (b.position ?? 999) || a.domain.localeCompare(b.domain));
    row.best = row.competitors.reduce<number | null>((m, c) => (c.position != null && (m == null || c.position < m) ? c.position : m), null);
    const own = i.own.get(row.keyword) ?? (labs != null ? ({ position: labs, source: "labs" } as OwnPosition) : null);
    row.own = own;
    if (!own) row.kind = "missing";
    else if (row.best != null && own.position - row.best >= far) {
      row.kind = "far-below";
      row.behind = Math.round(own.position - row.best);
    } else {
      row.kind = "ranked";
      row.behind = row.best != null ? Math.max(0, Math.round(own.position - row.best)) : null;
    }
    out.push(row);
  }
  const total = out.length;
  const kept = out.filter((r) => (f.all || r.kind !== "ranked") && (!f.service || r.service === f.service) && (!f.localOnly || r.local) && (f.minVolume == null || (r.volume ?? 0) >= f.minVolume));
  // Local intent first, then how many competitors share the keyword, then volume, then the keyword itself (so the order never flickers).
  kept.sort((a, b) => Number(!!b.local) - Number(!!a.local) || b.competitors.length - a.competitors.length || (b.volume ?? -1) - (a.volume ?? -1) || a.keyword.localeCompare(b.keyword));
  return { rows: kept, competitors: [...new Set(i.rows.map((r) => hostOf(r.domain)))].sort(), total };
}
