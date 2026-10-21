// ---------------------------------------------------------------------------
// Domain Rating and traffic over time (docs/COMPETITOR-RESEARCH.md): the client against its chosen competitors, month by month. Pure.
// A site has one series per source: Ahrefs gives Domain Rating (0-100), DataForSEO gives its own rank (also shown 0-100) and monthly
// traffic. They are never mixed in one line: the chart draws the source with data, Ahrefs first.
// ---------------------------------------------------------------------------

export interface AuthorityRow {
  domain: string;
  source: string;
  month: string;
  dr?: number | null;
  rank?: number | null;
  orgTraffic?: number | null;
  orgKeywords?: number | null;
  paidTraffic?: number | null;
  refdomains?: number | null;
  backlinks?: number | null;
  at?: number;
}

export type AuthorityMetric = "authority" | "traffic" | "refdomains" | "keywords";
export const METRIC_LABEL: Record<AuthorityMetric, string> = { authority: "Domain Rating", traffic: "Organic traffic a month", refdomains: "Referring domains", keywords: "Keywords in Google" };

export interface AuthoritySeries {
  domain: string;
  role: "client" | "competitor";
  source: string | null;
  /** "Domain Rating" (Ahrefs) or "DataForSEO rank" */
  authorityLabel: string;
  points: AuthorityRow[];
  last: AuthorityRow | null;
}

const valueOf = (r: AuthorityRow, m: AuthorityMetric): number | null => {
  const v = m === "authority" ? (r.dr ?? r.rank) : m === "traffic" ? r.orgTraffic : m === "refdomains" ? r.refdomains : r.orgKeywords;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
};
export const metricValue = valueOf;

/** One series per site: the source that has data (the preferred one first, else Ahrefs, else DataForSEO). */
export function buildSeries(o: { client: string; competitors: readonly string[]; rows: readonly AuthorityRow[]; prefer?: string | null }): AuthoritySeries[] {
  const pick = (domain: string, role: "client" | "competitor"): AuthoritySeries => {
    const mine = o.rows.filter((r) => r.domain === domain);
    const sources = [...new Set(mine.map((r) => r.source))];
    const order = [o.prefer, "ahrefs", "dataforseo"].filter(Boolean) as string[];
    const source = order.find((s) => sources.includes(s)) ?? sources[0] ?? null;
    const points = mine.filter((r) => r.source === source).sort((a, b) => a.month.localeCompare(b.month));
    return { domain, role, source, authorityLabel: source === "ahrefs" ? "Domain Rating" : "DataForSEO rank", points, last: points.length ? points[points.length - 1] : null };
  };
  const seen = new Set<string>();
  const out: AuthoritySeries[] = [];
  for (const [d, role] of [[o.client, "client"] as const, ...o.competitors.map((c) => [c, "competitor"] as const)]) {
    if (!d || seen.has(d)) continue;
    seen.add(d);
    out.push(pick(d, role));
  }
  return out;
}

/** The months any series has, oldest first, with a point per series (null where a month is missing). */
export function chartRows(series: readonly AuthoritySeries[], metric: AuthorityMetric): { month: string; [domain: string]: number | string | null }[] {
  const months = [...new Set(series.flatMap((s) => s.points.map((p) => p.month)))].sort();
  return months.map((month) => {
    const row: { month: string; [domain: string]: number | string | null } = { month };
    for (const s of series) {
      const p = s.points.find((x) => x.month === month);
      row[s.domain] = p ? valueOf(p, metric) : null;
    }
    return row;
  });
}

/** How a site moved over the last `months` months of its series: latest, the value that long ago (or its first), and the change. */
export function change(s: AuthoritySeries, metric: AuthorityMetric, months = 12): { now: number | null; before: number | null; delta: number | null; since: string | null } {
  const pts = s.points.filter((p) => valueOf(p, metric) != null);
  if (!pts.length) return { now: null, before: null, delta: null, since: null };
  const last = pts[pts.length - 1];
  const cut = (() => {
    const [y, m] = last.month.split("-").map(Number);
    const d = new Date(Date.UTC(y, m - 1 - months, 1));
    return d.toISOString().slice(0, 7);
  })();
  const ref = pts.find((p) => p.month >= cut) ?? pts[0];
  const now = valueOf(last, metric);
  const before = valueOf(ref, metric);
  return { now, before, delta: now != null && before != null ? Math.round((now - before) * 10) / 10 : null, since: ref.month };
}

/** The first of the month a read goes back to: the last month stored (it may have been partial), else `backfill` months ago. */
export function readFrom(stored: readonly string[], today: string, backfill: number): string {
  if (stored.length) return `${[...stored].sort().pop()}-01`;
  const [y, m] = today.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 - backfill, 1)).toISOString().slice(0, 10);
}
export const monthsBetween = (fromIso: string, today: string) => {
  const [fy, fm] = fromIso.split("-").map(Number);
  const [ty, tm] = today.split("-").map(Number);
  return Math.max(1, (ty - fy) * 12 + (tm - fm) + 1);
};
