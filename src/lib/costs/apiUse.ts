// What the three plan-based data APIs were used for, per client and month (docs/COSTS-PLAN.md, "API usage"). DataForSEO is dollars and has its own ledger
// (src/lib/spend/ledger.ts); Ahrefs, Mangools and Semrush are not dollars: they are Ahrefs API units, Mangools backlink rows and Semrush API units. They stay
// in those units everywhere: nothing here converts them to money, because the plans are paid for by the month, not by the unit.
//
// The log is server/apiUse.mjs (table `api_use` in the cost store). This file is the pure part: names, and folding the log's rows into the month's figures.

export const API_USE_SOURCES = ["ahrefs", "mangools", "semrush"] as const;
export type ApiUseSource = (typeof API_USE_SOURCES)[number];
export const isApiUseSource = (s: unknown): s is ApiUseSource => typeof s === "string" && (API_USE_SOURCES as readonly string[]).includes(s);

export const API_SOURCE_NAME: Record<ApiUseSource, string> = { ahrefs: "Ahrefs", mangools: "Mangools", semrush: "Semrush" };
/** What the number counts, for a heading and a sentence. */
export const API_UNIT_NAME: Record<ApiUseSource, { one: string; many: string; short: string }> = {
  ahrefs: { one: "unit", many: "units", short: "units" },
  mangools: { one: "backlink row", many: "backlink rows", short: "rows" },
  semrush: { one: "unit", many: "units", short: "units" },
};

/**
 * How the figure was got:
 *   read       Ahrefs' own usage counter, read before and after (limits-and-usage): the real number
 *   counted    worked out from what came back (Mangools bills one row per link returned, Semrush 40 units a line)
 *   estimated  the price list's figure, nothing read back (a Domains traffic check is 10 units a domain)
 */
export const API_BASES = ["read", "counted", "estimated"] as const;
export type ApiBasis = (typeof API_BASES)[number];
export const BASIS_NOTE: Record<ApiBasis, string> = {
  read: "Read back from the account's own usage counter",
  counted: "Counted from the rows that came back, at the API's own price per row",
  estimated: "The price list's figure: nothing was read back",
};

/** The client a use belongs to when there is none (a marketplace vendor's check, a pull for no client). */
export const API_AGENCY = "agency";

export const API_FEATURE_NAME: Record<string, string> = {
  "backlinks-pull": "Backlinks pull",
  "backlinks-monthly": "Backlinks pull (monthly)",
  "domain-traffic": "Domains traffic",
  "keyword-difficulty": "Keyword difficulty",
  "keyword-gap": "Keyword gap",
  "top-pages": "Top pages",
  authority: "Authority history",
  "authority-monthly": "Authority history (monthly)",
  "broken-backlinks": "Broken backlinks",
  other: "Other",
};
export const apiFeatureName = (f: string): string => API_FEATURE_NAME[f] ?? f;

/** Who asked, as the DataForSEO ledger says it (schedule, person, claude-mcp, linkmap-request). */
export const apiAskedText = (by: string, detail?: string | null): string => {
  const base = by === "schedule" ? "Schedule" : by === "person" ? "A person in the app" : by === "claude-mcp" ? "Claude (MCP)" : by === "linkmap-request" ? "LinkMap" : by;
  return detail ? `${base}: ${detail}` : base;
};

export const round1 = (n: number): number => Math.round(n * 10) / 10;

export type UseTotals = Record<ApiUseSource, number>;
export const emptyTotals = (): UseTotals => ({ ahrefs: 0, mangools: 0, semrush: 0 });

/** One group of the log as the store counts it: a month's uses by client, API and feature. */
export interface UseGroup {
  client: string;
  source: ApiUseSource;
  feature: string;
  /** The units (Ahrefs, Semrush) or rows (Mangools) added up. */
  units: number;
  /** How many were estimates: units whose basis is "estimated" (the list price's figure, nothing read back). */
  estimatedUnits: number;
  /** How many logged uses (a pull, a check) the units come from. */
  uses: number;
}

export interface UseFeatureLine {
  source: ApiUseSource;
  feature: string;
  name: string;
  units: number;
  estimatedUnits: number;
  uses: number;
}
export interface UseClientLine {
  client: string;
  name: string;
  /** What DataForSEO charged this client in the month, in dollars (the spend ledger's figure), shown beside the units. Zero when none. */
  dataforseoUsd: number;
  totals: UseTotals;
  /** Units that are estimates, per API (a part of `totals`). */
  estimated: UseTotals;
  features: UseFeatureLine[];
}
export interface MonthUse {
  month: string;
  /** This month across every client (and the agency's own uses). */
  total: UseTotals;
  /** What DataForSEO charged across every client this month, in dollars. */
  dataforseoUsd: number;
  estimated: UseTotals;
  /** The clients with any use, biggest Ahrefs first (then Mangools, then Semrush), the agency's own line last. */
  clients: UseClientLine[];
}

const add = (t: UseTotals, s: ApiUseSource, n: number) => void (t[s] = round1(t[s] + n));

/**
 * Fold a month's groups into per-client lines and the month's total. `nameOf` gives a client's display name; `dataforseoUsd` is what DataForSEO charged each client
 * (a client with dollars and no units still has a line: the three plan-based APIs sit beside the dollars, never converted into them).
 */
export function monthUse(month: string, groups: readonly UseGroup[], nameOf: (client: string) => string = (c) => c, dataforseoUsd: Readonly<Record<string, number>> = {}): MonthUse {
  const total = emptyTotals();
  const estimated = emptyTotals();
  const by = new Map<string, UseClientLine>();
  const line = (client: string) => {
    let c = by.get(client);
    if (!c) by.set(client, (c = { client, name: nameOf(client), dataforseoUsd: 0, totals: emptyTotals(), estimated: emptyTotals(), features: [] }));
    return c;
  };
  for (const g of groups) {
    if (!isApiUseSource(g.source) || !(g.units > 0)) continue;
    const c = line(g.client);
    add(c.totals, g.source, g.units);
    add(c.estimated, g.source, g.estimatedUnits);
    add(total, g.source, g.units);
    add(estimated, g.source, g.estimatedUnits);
    c.features.push({ source: g.source, feature: g.feature, name: apiFeatureName(g.feature), units: round1(g.units), estimatedUnits: round1(g.estimatedUnits), uses: g.uses });
  }
  let dfs = 0;
  for (const [client, usd] of Object.entries(dataforseoUsd)) {
    if (!(usd > 0)) continue;
    line(client).dataforseoUsd = Math.round(usd * 1e6) / 1e6;
    dfs += usd;
  }
  const clients = [...by.values()];
  for (const c of clients) c.features.sort((a, b) => b.units - a.units || a.name.localeCompare(b.name));
  clients.sort((a, b) => (a.client === API_AGENCY ? 1 : 0) - (b.client === API_AGENCY ? 1 : 0) || b.totals.ahrefs - a.totals.ahrefs || b.totals.mangools - a.totals.mangools || b.totals.semrush - a.totals.semrush || b.dataforseoUsd - a.dataforseoUsd || a.name.localeCompare(b.name));
  return { month, total, dataforseoUsd: Math.round(dfs * 1e6) / 1e6, estimated, clients };
}

/** "3,000 Ahrefs units", "1,500 Mangools backlink rows": the sentence form of one API's figure. */
export function useText(source: ApiUseSource, n: number): string {
  const u = API_UNIT_NAME[source];
  return `${Math.round(n).toLocaleString("en-US")} ${API_SOURCE_NAME[source]} ${Math.round(n) === 1 ? u.one : u.many}`;
}
