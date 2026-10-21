// ---------------------------------------------------------------------------
// Keyword difficulty (2026-10-21): how hard it is to reach Google's top 10 for a keyword, 0–100, read from DataForSEO Labs or Ahrefs.
// Shown as a Difficulty column on Search Console keywords and the Game Plan and in the Keyword page's header. PAID and never on a schedule:
// the owner presses "Get difficulty" (the price is shown first) or Claude calls the MCP tool with confirm: true.
//
//   DataForSEO  POST /v3/dataforseo_labs/google/bulk_keyword_difficulty/live, up to 1,000 keywords a request, answers `keyword_difficulty`.
//               Price (dataforseo.com/pricing, Labs): $0.012 a request + $0.00012 a keyword. The response's own `cost` is what is recorded.
//   Ahrefs      GET /v3/keywords-explorer/overview?select=keyword,difficulty. Units per request = max(50, rows × the sum of the cost of each
//               field returned): keyword 1 + difficulty 10 = 11 a keyword (docs.ahrefs.com "limits consumption"; read back from the account).
//
// A stored number is reused for 30 days: only a keyword with none, a stale one, or one asked for again ("force") is bought. Pure: the server,
// the app and the MCP load it.
// ---------------------------------------------------------------------------

import { rosterKey } from "../rank/types.ts";

export const DIFFICULTY_SOURCES = ["dataforseo", "ahrefs"] as const;
export type DifficultySource = (typeof DIFFICULTY_SOURCES)[number];
export const DEFAULT_SOURCE: DifficultySource = "dataforseo";
export const SOURCE_NAME: Record<DifficultySource, string> = { dataforseo: "DataForSEO", ahrefs: "Ahrefs" };

/** A stored difficulty is reused this long. */
export const REUSE_DAYS = 30;
const DAY = 86_400_000;

/** DataForSEO takes up to 1,000 keywords a request. */
export const DFS_PER_REQUEST = 1000;
export const DFS_TASK_USD = 0.012;
export const DFS_KEYWORD_USD = 0.00012;
/** Ahrefs takes the keywords in the address, so a request holds fewer (about 5 KB of keywords). */
export const AHREFS_PER_REQUEST = 150;
export const AHREFS_MIN_UNITS = 50;
export const AHREFS_UNITS_PER_KEYWORD = 11;
/** The most keywords one "Get difficulty" asks for. */
export const MAX_KEYWORDS_PER_PULL = 5000;

export type DifficultyWord = "easy" | "medium" | "hard";

/** 0–29 easy, 30–59 medium, 60–100 hard. */
export function difficultyWord(d: number | null | undefined): DifficultyWord | null {
  if (d == null || !Number.isFinite(d)) return null;
  return d < 30 ? "easy" : d < 60 ? "medium" : "hard";
}

/** "34 · medium", or "—" when there is none. */
export const difficultyText = (d: number | null | undefined): string => (d == null ? "—" : `${Math.round(d)} · ${difficultyWord(d)}`);

export const keyOf = (keyword: string): string => rosterKey(String(keyword ?? ""));

export interface StoredDifficulty {
  keyword: string;
  /** 0–100, or null: the source has no number for it (kept, so it is not bought again within 30 days). */
  difficulty: number | null;
  source: DifficultySource;
  /** When it was read (ms). */
  readAt: number;
}

/** Whether a stored number can still be used: read from the same source, in the last 30 days. */
export const isFresh = (s: Pick<StoredDifficulty, "source" | "readAt"> | undefined, source: DifficultySource, now: number): boolean => !!s && s.source === source && now - s.readAt < REUSE_DAYS * DAY;

/**
 * Which of the asked keywords need reading: those with no stored number, a stale one, one from another source, or all of them when `force`.
 * Keywords are deduplicated by their roster key; empty ones are dropped. `due` keeps the asked order.
 */
export function splitDue(keywords: readonly string[], stored: ReadonlyMap<string, StoredDifficulty> | readonly StoredDifficulty[], o: { source: DifficultySource; force?: boolean; now: number }): { due: string[]; reused: string[] } {
  // A list holds every source: only this source's numbers decide what is fresh (an Ahrefs read never stands in for a DataForSEO one).
  const map = stored instanceof Map ? stored : byKeyword((stored as readonly StoredDifficulty[]).filter((x) => x.source === o.source));
  const seen = new Set<string>();
  const due: string[] = [];
  const reused: string[] = [];
  for (const raw of keywords) {
    const k = keyOf(raw);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    (o.force || !isFresh(map.get(k), o.source, o.now) ? due : reused).push(k);
  }
  return { due, reused };
}

export function chunk<T>(xs: readonly T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}

export interface DifficultyEstimate {
  source: DifficultySource;
  keywords: number;
  requests: number;
  /** DataForSEO: the most it can cost. */
  dataforseoUsd?: number;
  /** Ahrefs: the most units it can use. */
  ahrefsUnits?: number;
  label: string;
}

/** The price of reading `count` keywords from one source, before anything is called. */
export function estimateDifficulty(source: DifficultySource, count: number): DifficultyEstimate {
  const n = Math.max(0, Math.floor(count));
  if (source === "dataforseo") {
    const requests = Math.ceil(n / DFS_PER_REQUEST);
    const usd = +(requests * DFS_TASK_USD + n * DFS_KEYWORD_USD).toFixed(4);
    return { source, keywords: n, requests, dataforseoUsd: usd, label: n ? `about $${usd.toFixed(3)} on DataForSEO (${requests} request${requests === 1 ? "" : "s"})` : "nothing to read" };
  }
  if (source === "ahrefs") {
    const per = Number(process.env.AHREFS_UNITS_PER_KEYWORD) || AHREFS_UNITS_PER_KEYWORD;
    const requests = Math.ceil(n / AHREFS_PER_REQUEST);
    let units = 0;
    for (let left = n; left > 0; left -= AHREFS_PER_REQUEST) units += Math.max(AHREFS_MIN_UNITS, Math.min(AHREFS_PER_REQUEST, left) * per);
    return { source, keywords: n, requests, ahrefsUnits: units, label: n ? `about ${units.toLocaleString("en-US")} Ahrefs API units (${requests} request${requests === 1 ? "" : "s"})` : "nothing to read" };
  }
  throw new Error(`source must be one of ${DIFFICULTY_SOURCES.join(", ")}`);
}

/** A source this server has the keys for (what the app and the MCP offer). */
export const sourceAvailable = (env: Record<string, string | undefined>, s: DifficultySource): boolean => (s === "dataforseo" ? !!(env.DATAFORSEO_LOGIN && env.DATAFORSEO_PASSWORD) : !!env.AHREFS_API_KEY);

/** The newest stored number of each keyword (whichever source read it last), by roster key. */
export const byKeyword = (rows: readonly StoredDifficulty[]): Map<string, StoredDifficulty> => {
  const out = new Map<string, StoredDifficulty>();
  for (const r of rows) {
    const k = keyOf(r.keyword);
    const had = out.get(k);
    if (!had || r.readAt > had.readAt) out.set(k, r);
  }
  return out;
};

/** Each source kept apart (DataForSEO and Ahrefs measure differently, so both are shown side by side): the newest number per keyword. */
export const bySource = (rows: readonly StoredDifficulty[]): Record<DifficultySource, Map<string, StoredDifficulty>> =>
  Object.fromEntries(DIFFICULTY_SOURCES.map((src) => [src, byKeyword(rows.filter((r) => r.source === src))])) as Record<DifficultySource, Map<string, StoredDifficulty>>;
