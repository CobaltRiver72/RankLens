// ---------------------------------------------------------------------------
// What the four research reads cost (docs/COMPETITOR-RESEARCH.md): keyword gap, competitors' top pages, Domain Rating and traffic over
// time, broken backlinks. The ONE place the app, the server and the MCP price them from. Every figure is an ESTIMATE shown before a
// read; what is recorded afterwards is the real charge (DataForSEO's own `cost` on each answer, Ahrefs' units read back from
// `subscription-info/limits-and-usage`).
//
// DataForSEO list prices, read on dataforseo.com on 2026-10-21:
//   Labs (ranked_keywords, domain_intersection, relevant_pages)   $0.012 a request + $0.00012 a returned row
//   Labs historical_rank_overview                                 $0.12 a request + $0.0012 a returned row (a row is a month)
//   Backlinks (backlinks, history)                                $0.024 a request + $0.000036 a returned row
// Ahrefs API v3 bills units from the account's monthly pool: at least 50 units a request, and per row the sum of the selected
// columns' units (organic-keywords / top-pages: volume 10, sum_traffic 10 and so on; a plain column is 1). Per-row figures can be set
// from the environment when an account's real readings differ (like AHREFS_UNITS_PER_ROW for backlinks).
//
// Pure: the server, the MCP and the app load it.
// ---------------------------------------------------------------------------

export type ResearchSource = "dataforseo" | "ahrefs";
export type ResearchFeature = "gap" | "pages" | "authority" | "broken";
export const RESEARCH_SOURCES: ResearchSource[] = ["dataforseo", "ahrefs"];
export const RESEARCH_FEATURES: ResearchFeature[] = ["gap", "pages", "authority", "broken"];

export const DFS = {
  labsRequest: 0.012,
  labsRow: 0.00012,
  historicalRequest: 0.12,
  historicalRow: 0.0012,
  backlinksRequest: 0.024,
  backlinksRow: 0.000036,
} as const;

/** Ahrefs: no request is charged less than this. */
export const AHREFS_MIN_UNITS = 50;

type Env = Record<string, string | undefined>;
const envNum = (env: Env | undefined, name: string, dflt: number) => {
  const n = Number(env?.[name]);
  return Number.isFinite(n) && n > 0 ? n : dflt;
};

/** Units a row costs, by endpoint (selected columns). Overridable per endpoint from the environment. */
export const ahrefsRowUnits = (kind: "organic-keywords" | "top-pages" | "broken-backlinks" | "history", env?: Env): number => {
  if (kind === "organic-keywords") return envNum(env, "AHREFS_UNITS_PER_KEYWORD_ROW", 21); // base 1 + volume 10 + sum_traffic 10
  if (kind === "top-pages") return envNum(env, "AHREFS_UNITS_PER_PAGE_ROW", 21); // base 1 + sum_traffic 10 + top_keyword_volume 10
  if (kind === "broken-backlinks") return envNum(env, "AHREFS_UNITS_PER_ROW", 6);
  return 1;
};

const usd = (n: number) => +n.toFixed(4);
const clampRows = (n: unknown, dflt: number, max: number) => Math.max(1, Math.min(max, Math.floor(Number(n) || dflt)));
export const GAP_DEFAULT_ROWS = 200;
export const PAGES_DEFAULT_ROWS = 50;
export const BROKEN_DEFAULT_ROWS = 200;
/** Months a first authority read goes back; later reads go back to the last month stored. */
export const AUTHORITY_BACKFILL_MONTHS = 24;
export const LABS_MAX_ROWS = 1000;

export interface Estimate {
  /** requests made */
  requests: number;
  rows: number;
  dataforseoUsd?: number;
  ahrefsUnits?: number;
  label: string;
}

const money = (n: number) => `$${n.toFixed(n < 0.1 ? 3 : 2)}`;
const units = (n: number) => `${Math.round(n).toLocaleString("en-US")} Ahrefs units`;

/** One DataForSEO Labs request of `rows` rows (a request is at most 1,000 rows). */
export const labsCost = (rows: number, requests = 1) => usd(requests * DFS.labsRequest + rows * DFS.labsRow);

export interface GapEstimateOpts {
  source: ResearchSource;
  competitors: number;
  rows?: number;
  /** DataForSEO only: "ranked" (ranked_keywords, one call) or "intersection" (domain_intersection twice: they-rank-you-don't, and both-rank). */
  method?: "ranked" | "intersection";
  env?: Env;
}
export function estimateGap(o: GapEstimateOpts): Estimate {
  const n = clampRows(o.rows, GAP_DEFAULT_ROWS, LABS_MAX_ROWS);
  const c = Math.max(0, Math.floor(o.competitors));
  if (o.source === "dataforseo") {
    const perCompetitor = o.method === "intersection" ? 2 : 1;
    const requests = c * perCompetitor;
    const cost = labsCost(n * requests, requests);
    return { requests, rows: n * requests, dataforseoUsd: cost, label: `up to ${money(cost)} on DataForSEO (${requests} Labs request${requests === 1 ? "" : "s"}, up to ${n} rows each)` };
  }
  const per = Math.max(AHREFS_MIN_UNITS, n * ahrefsRowUnits("organic-keywords", o.env));
  const total = c * per;
  return { requests: c, rows: n * c, ahrefsUnits: total, label: `up to about ${units(total)} (${c} request${c === 1 ? "" : "s"}, up to ${n} rows each; the real figure is read back from your account)` };
}

export function estimatePages(o: { source: ResearchSource; competitors: number; rows?: number; env?: Env }): Estimate {
  const n = clampRows(o.rows, PAGES_DEFAULT_ROWS, LABS_MAX_ROWS);
  const c = Math.max(0, Math.floor(o.competitors));
  if (o.source === "dataforseo") {
    const cost = labsCost(n * c, c);
    return { requests: c, rows: n * c, dataforseoUsd: cost, label: `up to ${money(cost)} on DataForSEO (${c} Labs request${c === 1 ? "" : "s"}, up to ${n} pages each)` };
  }
  const per = Math.max(AHREFS_MIN_UNITS, n * ahrefsRowUnits("top-pages", o.env));
  return { requests: c, rows: n * c, ahrefsUnits: c * per, label: `up to about ${units(c * per)} (${c} request${c === 1 ? "" : "s"}, up to ${n} pages each; the real figure is read back from your account)` };
}

/** One domain's authority read: months of history, per source. */
export function estimateAuthority(o: { source: ResearchSource; domains: number; months?: number; env?: Env }): Estimate {
  const m = Math.max(1, Math.floor(o.months ?? AUTHORITY_BACKFILL_MONTHS));
  const d = Math.max(0, Math.floor(o.domains));
  if (o.source === "dataforseo") {
    // historical_rank_overview (a row a month) + backlinks history (a row a month, rank on 0-100)
    const each = DFS.historicalRequest + m * DFS.historicalRow + DFS.backlinksRequest + m * DFS.backlinksRow;
    const cost = usd(each * d);
    return { requests: d * 2, rows: d * m * 2, dataforseoUsd: cost, label: `up to ${money(cost)} on DataForSEO (${d * 2} request${d * 2 === 1 ? "" : "s"}: ${m} months of traffic and of links for ${d} site${d === 1 ? "" : "s"})` };
  }
  // domain-rating-history + metrics-history + refdomains-history: three requests a domain
  const per = Math.max(AHREFS_MIN_UNITS, m * ahrefsRowUnits("history", o.env));
  const total = d * 3 * per;
  return { requests: d * 3, rows: d * 3 * m, ahrefsUnits: total, label: `about ${units(total)} (${d * 3} request${d * 3 === 1 ? "" : "s"}: Domain Rating, traffic and referring domains for ${d} site${d === 1 ? "" : "s"}; the real figure is read back from your account)` };
}

/** The standing monthly read: later months only need the last month or two, so each request is near its minimum. */
export const estimateAuthorityMonthly = (o: { source: ResearchSource; domains: number; env?: Env }): Estimate => estimateAuthority({ ...o, months: 2 });

export function estimateBroken(o: { source: ResearchSource; rows?: number; env?: Env }): Estimate {
  const n = clampRows(o.rows, BROKEN_DEFAULT_ROWS, 20000);
  if (o.source === "dataforseo") {
    const requests = Math.ceil(n / 1000);
    const cost = usd(requests * DFS.backlinksRequest + n * DFS.backlinksRow);
    return { requests, rows: n, dataforseoUsd: cost, label: `up to ${money(cost)} on DataForSEO (${requests} Backlinks request${requests === 1 ? "" : "s"}, up to ${n} rows)` };
  }
  const per = Math.max(AHREFS_MIN_UNITS, n * ahrefsRowUnits("broken-backlinks", o.env));
  return { requests: 1, rows: n, ahrefsUnits: per, label: `up to about ${units(per)} (up to ${n} rows; the real figure is read back from your account)` };
}
