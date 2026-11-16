// FIX 24: "report searches". RankLens tracks and checks EVERY keyword (often 100 to 200 a client); the monthly report SHOWS only a chosen list of searches per client (10 to 50).
// The list is stored with the client's report preferences (custom.ts `searches`), may be replaced per draft, and reaches the page as `custom.reportSearches`.
// When it is set, the rankings table, Your core services, Results by service and city, the wins and the Google pictures read ONLY those searches. The headline numbers (page 1 %, map
// top 3 %, visibility, the platform cards) keep reading ALL tracked searches. Without a list every section behaves exactly as before. Pure.

import { normKey } from "./selection.ts";
import { CLEAN_READING } from "./measurement.ts";
import type { KeywordRank } from "./rankings.ts";

export const MIN_REPORT_SEARCHES = 10;
export const MAX_REPORT_SEARCHES = 50;
export const DEFAULT_REPORT_SEARCHES = 15;

/** A list of searches from a form or a tool: trimmed, one entry per search (case and spacing ignored; the first spelling is kept), at most 50. An empty list clears. */
export function normaliseSearches(raw: unknown): string[] {
  if (!Array.isArray(raw)) throw new Error("searches is a list of tracked searches.");
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of raw) {
    const s = String(x ?? "").replace(/\s+/g, " ").trim();
    if (!s || seen.has(normKey(s))) continue;
    seen.add(normKey(s));
    out.push(s);
  }
  if (out.length > MAX_REPORT_SEARCHES) throw new Error(`A report shows at most ${MAX_REPORT_SEARCHES} searches (${out.length} given). Pick the ones that matter most.`);
  return out;
}

/** The report's list as a set of normalised searches, or null when the report has none (every section then picks its own, as before). */
export function listedOf(r: { custom?: { reportSearches?: readonly string[] } | null } | null | undefined): Set<string> | null {
  const l = r?.custom?.reportSearches;
  return l?.length ? new Set(l.map(normKey)) : null;
}
/** A listed search's position in the list (for ordering rows), -1 when it is not listed. */
export const listIndex = (r: { custom?: { reportSearches?: readonly string[] } | null }, keyword: string): number => (r.custom?.reportSearches ?? []).map(normKey).indexOf(normKey(keyword));

/** A search whose every check of a kind in the month was set aside reads "No clean reading"; on a listed search the page says which month. */
export const LISTED_CLEAN_READING = `${CLEAN_READING} this month`;
export const listedText = (t: string): string => (t === CLEAN_READING ? LISTED_CLEAN_READING : t);

/** "We track 120 searches for your shop. This table shows 15 of them." Only when a list is set and it shows fewer than the tracked total; otherwise "". */
export function tracksLine(tracked: number, shown: number): string {
  return shown < tracked ? `We track ${tracked} searches for your shop. This table shows ${shown} of them.` : "";
}

// --- the suggestion -------------------------------------------------------------------------------------------------------------------------------------

export interface SuggestService {
  name: string;
  /** The service's main (target) search. */
  main?: string | null;
  /** Other searches filed under the service (used when the main is not tracked). */
  queries?: readonly string[];
}
export interface SuggestedSearch {
  search: string;
  kind: "main" | "strong" | "weak" | "fill";
  /** Plain words: "main search of Window Tinting", "strong: Google #3", "weak: not in top 20", "also tracked: Google #12" (filler when there are too few strong ones). */
  why: string;
  /** The service a main search belongs to. */
  service?: string;
}
export interface SuggestInput {
  services: readonly SuggestService[];
  /** The month's rankings rows (each search once). */
  rows: readonly KeywordRank[];
  /** Every tracked search (active, tracking on). */
  tracked: readonly string[];
  size?: number;
}
export interface SuggestResult {
  size: number;
  tracked: number;
  searches: SuggestedSearch[];
  notes: string[];
}

/** 10 to 50, whole; the default is 15. */
export const clampSize = (n: number | null | undefined): number => (n == null || !Number.isFinite(n) ? DEFAULT_REPORT_SEARCHES : Math.min(MAX_REPORT_SEARCHES, Math.max(MIN_REPORT_SEARCHES, Math.round(n))));

type Read = { value: number | null; clean: boolean; depth?: number };
const googleRead = (k: KeywordRank): Read => {
  const m = k.measurements?.google;
  if (m) return m.state === "measured" ? { value: m.value ?? null, clean: true } : m.state === "checked-not-found" ? { value: null, clean: true, depth: m.depth } : { value: null, clean: false };
  return k.computerRead === false ? { value: null, clean: false } : { value: k.google.end, clean: true };
};
const mapRead = (k: KeywordRank): Read => {
  const m = k.measurements?.map;
  if (m) return m.state === "measured" ? { value: m.value ?? null, clean: true } : m.state === "checked-not-found" ? { value: null, clean: true, depth: m.depth } : { value: null, clean: false };
  return k.mapRead === false ? { value: null, clean: false } : { value: k.map.end, clean: true };
};
const found = (n: number | null): n is number => n != null && Number.isFinite(n) && n > 0;
/** "Google #3" / "map #2": the better of the two clean readings. Never a device word. */
function readingWords(g: Read, m: Read): string {
  const bits: string[] = [];
  if (found(g.value)) bits.push(`Google #${g.value}`);
  if (found(m.value)) bits.push(`map #${m.value}`);
  if (bits.length) return bits.join(", ");
  if (g.clean) return `not in top ${g.depth ?? 20}`;
  return "";
}

/**
 * The list RankLens suggests: each core service's main search first, then the strongest clean results (best Google or map rank, from checks not set aside), then two or three weak ones
 * (tracked, clean reading, low or not found) so the report is honest. `size` is 10 to 50 (default 15). Fewer than that comes back when there are not enough tracked searches.
 */
export function suggestReportSearches(i: SuggestInput): SuggestResult {
  const size = clampSize(i.size);
  const notes: string[] = [];
  const tracked = [...new Map(i.tracked.map((t) => [normKey(t), t] as const)).values()];
  const trackedSet = new Set(tracked.map(normKey));
  const byKey = new Map<string, KeywordRank>();
  for (const k of i.rows) {
    const key = normKey(k.keyword);
    const old = byKey.get(key);
    if (!old || (k.endAt ?? 0) > (old.endAt ?? 0)) byKey.set(key, k);
  }
  const weakWanted = size >= DEFAULT_REPORT_SEARCHES ? 3 : 2;
  const out: SuggestedSearch[] = [];
  const used = new Set<string>();
  const add = (search: string, kind: SuggestedSearch["kind"], why: string, service?: string) => {
    if (used.has(normKey(search))) return;
    used.add(normKey(search));
    out.push({ search, kind, why, ...(service ? { service } : {}) });
  };
  // 1. the main search of each core service (tracked ones only; a service whose main is not tracked uses its best tracked search)
  const mainRoom = Math.max(0, size - weakWanted);
  let mains = 0;
  for (const s of i.services) {
    if (mains >= mainRoom) { notes.push(`More core services than room for their main searches in a list of ${size}: ${s.name} and later were left out. Ask for a bigger list.`); break; }
    const pool = [s.main, ...(s.queries ?? [])].filter((q): q is string => !!q && trackedSet.has(normKey(q)));
    const pick = pool.find((q) => !used.has(normKey(q)));
    if (!pick) continue;
    const row = byKey.get(normKey(pick));
    const words = row ? readingWords(googleRead(row), mapRead(row)) : "";
    add(tracked.find((t) => normKey(t) === normKey(pick)) ?? pick, "main", `main search of ${s.name}${words ? ` (${words})` : ""}`, s.name);
    mains++;
  }
  // 2. the weak ones are reserved first so strong ones cannot crowd them out
  const clean = [...byKey.values()].filter((k) => trackedSet.has(normKey(k.keyword)) && !used.has(normKey(k.keyword)) && (googleRead(k).clean || mapRead(k).clean));
  const best = (k: KeywordRank) => {
    const g = googleRead(k), m = mapRead(k);
    return Math.min(found(g.value) ? g.value : 999, found(m.value) ? m.value : 999);
  };
  const byBest = (a: KeywordRank, b: KeywordRank) => best(a) - best(b) || (found(googleRead(a).value) ? googleRead(a).value! : 999) - (found(googleRead(b).value) ? googleRead(b).value! : 999) || normKey(a.keyword).localeCompare(normKey(b.keyword));
  const lowPage = (k: KeywordRank) => { const g = googleRead(k), m = mapRead(k); return !(found(g.value) && g.value <= 10) && !(found(m.value) && m.value <= 3); };
  const strongPool = clean.filter((k) => best(k) < 999 && !lowPage(k)).sort(byBest);
  const weakPool = clean.filter((k) => googleRead(k).clean && lowPage(k)).sort((a, b) => (a.tier ?? 2) - (b.tier ?? 2) || (found(googleRead(b).value) ? 0 : 1) - (found(googleRead(a).value) ? 0 : 1) || best(b) - best(a) || normKey(a.keyword).localeCompare(normKey(b.keyword)));
  const strongRoom = Math.max(0, size - out.length - weakWanted);
  for (const k of strongPool.slice(0, strongRoom)) add(k.keyword, "strong", `strong: ${readingWords(googleRead(k), mapRead(k))}`);
  // 3. two or three weak ones, so the report is honest
  let weak = 0;
  for (const k of weakPool) { if (weak >= weakWanted) break; if (used.has(normKey(k.keyword))) continue; add(k.keyword, "weak", `weak: ${readingWords(googleRead(k), mapRead(k)) || "low"}`); weak++; }
  // 4. anything left of the size: the next best clean searches
  for (const k of [...strongPool, ...clean.filter((x) => best(x) < 999 && lowPage(x)).sort(byBest)]) { if (out.length >= size) break; add(k.keyword, lowPage(k) ? "fill" : "strong", `${lowPage(k) ? "also tracked" : "strong"}: ${readingWords(googleRead(k), mapRead(k))}`); }
  if (out.length < size) notes.push(`Only ${out.length} tracked searches have a clean reading this month, fewer than the ${size} asked for.`);
  // order: main, strong, weak
  const rank = { main: 0, strong: 1, fill: 2, weak: 3 } as const;
  out.sort((a, b) => rank[a.kind] - rank[b.kind]);
  return { size, tracked: tracked.length, searches: out.slice(0, size), notes };
}
