// ---------------------------------------------------------------------------
// Keeping competitors' backlinks fresh on their own (docs/COMPETITOR-PLAN.md):
// once a month the server re-pulls every competitor chosen on the client's
// active tracked keywords, from the chosen API, inside the daily spend limit.
//
// OFF until switched on per client (nothing spends on its own). The cost
// shown before saving is an upper bound: rows × the provider's price, for
// every competitor, once a month.
//
// Pure: the app, the server's scheduler and the MCP read the same rules.
// ---------------------------------------------------------------------------

import { normalizeDomain } from "../projectDomain.ts";

export type PullSourceId = "dataforseo" | "ahrefs" | "semrush" | "mangools";

export interface CompetitorPullSchedule {
  cadence: "off" | "monthly";
  source: PullSourceId;
  /** Rows per competitor per pull (1–20,000). */
  limit: number;
  /** One link per referring domain: a wider, cheaper view. */
  perDomain: boolean;
}

export const DEFAULT_PULL_SCHEDULE: CompetitorPullSchedule = { cadence: "off", source: "dataforseo", limit: 1000, perDomain: false };

/** A month, less a day of slack so a pull that ran late doesn't drift later each month. */
export const PULL_EVERY_MS = 29 * 86_400_000;

export function isPullDue(lastPulledAt: number | null | undefined, now: number): boolean {
  return !lastPulledAt || now - lastPulledAt >= PULL_EVERY_MS;
}

/** The competitors a client's monthly pull covers: those chosen on its active tracked keywords, each once. */
export function competitorsToPull(projectId: string, keywords: readonly { projectId: string; status?: string; competitors?: { domain: string }[] }[]): string[] {
  const out = new Set<string>();
  for (const k of keywords) {
    if (k.projectId !== projectId || (k.status && k.status !== "active")) continue;
    for (const c of k.competitors ?? []) {
      const d = normalizeDomain(c.domain);
      if (d) out.add(d);
    }
  }
  return [...out].sort();
}

/**
 * A client's competitors, ONE list for everything that reads them (docs/BACKLINKS-PLAN.md rule 4): the pull dialog, the monthly re-pull and its
 * cost, the Competitors → Overview and the link routes. The competitors the owner chose for the client (`project.competitorDomains`) and the
 * ones chosen on its active tracked keywords, as bare domains, each once, sorted.
 */
export function competitorsOf(project: { id: string; competitorDomains?: readonly string[] | null }, keywords: readonly { projectId: string; status?: string; competitors?: { domain: string }[] }[]): string[] {
  const out = new Set(competitorsToPull(project.id, keywords));
  for (const raw of project.competitorDomains ?? []) {
    const d = normalizeDomain(raw);
    if (d) out.add(d);
  }
  return [...out].sort();
}

/** The most a month of pulls can cost: every competitor, every row. */
export function monthlyPullCost(s: CompetitorPullSchedule, competitors: number): { label: string; dataforseoUsd?: number; ahrefsUnits?: number; semrushUnits?: number; mangoolsRows?: number } {
  const n = Math.max(1, Math.min(20000, Math.floor(s.limit)));
  if (s.cadence === "off" || !competitors) return { label: "nothing" };
  if (s.source === "dataforseo") {
    const usd = +(competitors * (Math.ceil(n / 1000) * 0.024 + n * 0.000036)).toFixed(2);
    return { label: `up to $${usd.toFixed(2)} a month on DataForSEO`, dataforseoUsd: usd };
  }
  if (s.source === "ahrefs") {
    const units = competitors * Math.max(50, n * 6);
    return { label: `up to about ${units.toLocaleString("en-US")} Ahrefs units a month`, ahrefsUnits: units };
  }
  if (s.source === "mangools") {
    // Pages of 500, the last one whole; rows from the plan's monthly Backlink rows, not dollars.
    const rows = competitors * Math.ceil(n / 500) * 500;
    return { label: `up to ${rows.toLocaleString("en-US")} Mangools backlink rows a month (no dollars)`, mangoolsRows: rows };
  }
  const units = competitors * n * 40;
  return { label: `up to ${units.toLocaleString("en-US")} Semrush units a month`, semrushUnits: units };
}

/** A schedule as typed by a person or Claude, made safe. */
export function normalizePullSchedule(s: Partial<CompetitorPullSchedule> | null | undefined): CompetitorPullSchedule {
  const cadence = s?.cadence === "monthly" ? "monthly" : s?.cadence === "off" || s?.cadence === undefined ? "off" : null;
  if (!cadence) throw new Error('cadence must be "off" or "monthly"');
  const source = (["dataforseo", "ahrefs", "semrush", "mangools"] as const).find((x) => x === (s?.source ?? "dataforseo"));
  if (!source) throw new Error('source must be "dataforseo", "ahrefs", "semrush" or "mangools"');
  const limit = Math.round(Number(s?.limit ?? 1000));
  if (!Number.isFinite(limit) || limit < 1 || limit > 20000) throw new Error("limit must be 1–20,000 rows");
  return { cadence, source, limit, perDomain: !!s?.perDomain };
}
