// The Search Console reads the app's Reports and Draft-a-plan share, with the client's URL exclusions
// applied the way the MCP does (mcp/gscSource.mjs): an excluded page is dropped, and a keyword whose every
// ranking page is excluded is hidden. So the same client gets the same report in the app and in Claude.

import type { Project } from "@/lib/db";
import { deriveBrandTerms, makeBrandMatcher } from "@/lib/engine/enrich";
import { makeExcluder } from "@/lib/exclude";
import { rulesFor } from "@/lib/rules";

async function getRows<T>(path: string, params: Record<string, string>): Promise<T[]> {
  const res = await fetch(`${path}?${new URLSearchParams(params)}`, { cache: "no-store" });
  if (!res.ok) throw new Error(res.status === 409 ? "not-connected" : `Search Console store: HTTP ${res.status}`);
  return ((await res.json()) as { rows?: T[] }).rows ?? [];
}

export interface PageRow {
  page: string;
  clicks: number;
  impressions: number;
  position: number;
}
export interface QueryRowOut {
  query: string;
  clicks: number;
  impressions: number;
  position: number;
  branded: boolean;
}

export function clientSearchData(project: Project) {
  const ex = makeExcluder(project);
  const rules = rulesFor(project);
  const isBrand = makeBrandMatcher(rules.brandTerms.length ? rules.brandTerms : deriveBrandTerms(project.name, project.client));
  const q = (start: string, end: string, extra: Record<string, string> = {}) => ({ client: project.id, start, end, ...extra });
  return {
    async summary(start: string, end: string) {
      const res = await fetch(`/api/gsc/summary?${new URLSearchParams(q(start, end))}`, { cache: "no-store" });
      if (!res.ok) throw new Error(res.status === 409 ? "not-connected" : `Search Console store: HTTP ${res.status}`);
      return ((await res.json()) as { summary: { clicks: number; impressions: number; ctr: number; position: number | null } }).summary;
    },
    async pages(start: string, end: string): Promise<PageRow[]> {
      return (await getRows<PageRow>("/api/gsc/pages", q(start, end, { limit: "500" }))).filter((r) => !ex.isExcluded(r.page));
    },
    async queries(start: string, end: string, order?: "impressions"): Promise<QueryRowOut[]> {
      const raw = await getRows<{ query: string; clicks: number; impressions: number; position: number }>("/api/gsc/queries", q(start, end, { limit: "1000", ...(order ? { order } : {}) }));
      let hidden = new Set<string>();
      if (ex.active) {
        const pairs = await getRows<{ query: string; page: string }>("/api/gsc/query-pages", q(start, end, { limit: "200000" }));
        const byQ = new Map<string, { total: number; excl: number }>();
        for (const r of pairs) {
          const e = byQ.get(r.query) ?? { total: 0, excl: 0 };
          e.total++;
          if (ex.isExcluded(r.page)) e.excl++;
          byQ.set(r.query, e);
        }
        hidden = new Set([...byQ].filter(([, c]) => c.total > 0 && c.excl === c.total).map(([k]) => k));
      }
      return raw.filter((r) => !hidden.has(r.query)).map((r) => ({ ...r, branded: isBrand(r.query) }));
    },
    /** The page that ranks for a keyword (the one with the most clicks), or undefined. */
    async pageFor(start: string, end: string, query: string): Promise<string | undefined> {
      const rows = await getRows<{ page: string; clicks: number; impressions: number }>("/api/gsc/query-pages", q(start, end, { query }));
      return [...rows].filter((r) => !ex.isExcluded(r.page)).sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)[0]?.page;
    },
  };
}
