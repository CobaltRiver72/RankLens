// The Search Console reads the app's Reports and Draft-a-plan share, with the client's URL exclusions
// applied the way the MCP does (mcp/gscSource.mjs): an excluded page is dropped, and a keyword whose every
// ranking page is excluded is hidden. So the same client gets the same report in the app and in Claude.

import type { Project } from "@/lib/db";
import { identityClassifier } from "../identity/classifier.ts";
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
  brandClass?: string;
}

/** Site totals less some pages' clicks and impressions (page rows count a search once per page shown: the closest the data allows, never below zero). */
export function withoutPages<S extends { clicks: number; impressions: number; ctr: number; position: number | null }>(summary: S, pages: PageRow[]): S {
  let clicks = 0;
  let impressions = 0;
  let posWeight = 0;
  for (const p of pages) {
    clicks += p.clicks;
    impressions += p.impressions;
    if (p.position > 0) posWeight += p.position * p.impressions;
  }
  if (clicks === 0 && impressions === 0) return summary;
  const c = Math.max(0, summary.clicks - clicks);
  const i = Math.max(0, summary.impressions - impressions);
  const rest = summary.position !== null ? summary.position * summary.impressions - posWeight : null;
  const position = rest !== null && i > 0 && rest / i >= 1 ? rest / i : summary.position;
  return { ...summary, clicks: c, impressions: i, ctr: i > 0 ? c / i : 0, position };
}

export function clientSearchData(project: Project) {
  const ex = makeExcluder(project);
  const rules = rulesFor(project);
  // rulesFor already derives brand terms when none were ever saved. An EMPTY list is a choice ("no brand searches worth
  // flagging"), and re-deriving it here brought back the very term the user had removed.
  const classify = identityClassifier({...project,brandTerms:rules.brandTerms});
  const isBrand = (q:string) => classify(q)==="brand";
  const q = (start: string, end: string, extra: Record<string, string> = {}) => ({ client: project.id, start, end, ...extra });
  return {
    async summary(start: string, end: string) {
      const res = await fetch(`/api/gsc/summary?${new URLSearchParams(q(start, end))}`, { cache: "no-store" });
      if (!res.ok) throw new Error(res.status === 409 ? "not-connected" : `Search Console store: HTTP ${res.status}`);
      const summary = ((await res.json()) as { summary: { clicks: number; impressions: number; ctr: number; position: number | null } }).summary;
      if (!ex.active) return summary;
      // The excluded pages come off the totals too, as the lists leave them out: on a hacked site with its spam pages excluded,
      // the report headline otherwise still counted the spam ("impressions +300%") with nothing behind it in the tables.
      const excluded = (await getRows<PageRow>("/api/gsc/pages", q(start, end, { limit: "500000" }))).filter((r) => ex.isExcluded(r.page));
      return withoutPages(summary, excluded);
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
      return raw.filter((r) => !hidden.has(r.query)).map((r) => ({ ...r, branded: isBrand(r.query), brandClass: classify(r.query) }));
    },
    /** The page that ranks for a keyword (the one with the most clicks), or undefined. */
    async pageFor(start: string, end: string, query: string): Promise<string | undefined> {
      const rows = await getRows<{ page: string; clicks: number; impressions: number }>("/api/gsc/query-pages", q(start, end, { query }));
      return [...rows].filter((r) => !ex.isExcluded(r.page)).sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)[0]?.page;
    },
  };
}
