// ---------------------------------------------------------------------------
// Why you're losing (docs/MARKET-PLAN.md, "Why you're losing"): causes grouped by the place they hurt, each with its evidence and source.
// RankLens already holds the biggest ones: LinkMap's findings (redirect chains, broken internal links, missing content) in the issue register,
// the cannibalisation report, the AI sources the client isn't on, the backlink gap (§14.1) and the GBP gap (§14.2). This only puts them in front
// of the right market. Never a disavow: a cause about links is a gap to close, not a link to remove.
//
// Pure: the server, the route and the MCP load it.
// ---------------------------------------------------------------------------

import { pageKey } from "../rank/trackedPositions.ts";
import type { Cause, CoverageRow, Market, Place } from "./types.ts";
import { PLACE_LABEL } from "./types.ts";

export interface IssueIn {
  id: string;
  title: string;
  category: string;
  severity: "critical" | "high" | "medium" | "low";
  status: string;
  url?: string;
  subject?: string;
  sourceTool: string;
  evidence?: string;
}

export interface CauseInputs {
  markets: readonly Market[];
  coverage: readonly CoverageRow[];
  /** Open issues of the client (open | verified | in-progress). */
  issues: readonly IssueIn[];
  /** Keywords where two or more of the client's pages compete (the cannibalisation report). */
  cannibalisation: readonly { keyword: string; pages: string[]; marketId: string | null; evidence?: string }[];
  /** The AI sources read: counted runs, how many cited one of the client's pages, and the sources AI uses that the client is not. */
  aiSources: { runs: number; clientCitedRuns: number; uncited: { domain: string; citations: number }[] } | null;
  /** Ready-made lines from the backlink gap (§14.1) and the GBP gap (§14.2): the collector reads them, this places them. */
  backlinkGap: { title: string; evidence: string; marketIds: string[] } | null;
  gbpGap: { title: string; evidence: string; marketIds: string[] } | null;
}

const OPEN = new Set(["open", "verified", "in-progress"]);
const SEVERITY_ORDER = { critical: 0, high: 1, medium: 2, low: 3 } as const;
const MAX_ISSUE_CAUSES = 8;

/** Markets whose cell for the place is not a win (a market already winning there is not hurt by the cause). */
const hurt = (markets: readonly Market[], place: Place) => markets.filter((m) => m.cells[place].state === "losing" || m.cells[place].state === "close").map((m) => m.id);

export function buildCauses(i: CauseInputs): Cause[] {
  const out: Cause[] = [];

  // 1. Issues from the register (LinkMap's findings first): tied to the market whose target page they are on; sitewide ones to every market
  //    that is not winning on Google.
  const byPage = new Map<string, Market[]>();
  for (const m of i.markets) if (m.targetPage) byPage.set(pageKey(m.targetPage), [...(byPage.get(pageKey(m.targetPage)) ?? []), m]);
  const orgHurt = hurt(i.markets, "organic");
  const issues = i.issues
    .filter((x) => OPEN.has(x.status))
    .sort((a, b) => Number(b.sourceTool === "linkmap") - Number(a.sourceTool === "linkmap") || SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || a.title.localeCompare(b.title));
  let n = 0;
  for (const x of issues) {
    if (n >= MAX_ISSUE_CAUSES) break;
    const onPage = x.url ? byPage.get(pageKey(x.url)) : undefined;
    const sitewide = !x.url || /sitewide|whole site/i.test(x.subject ?? "");
    const markets = onPage ? onPage.filter((m) => m.cells.organic.state !== "win").map((m) => m.id) : sitewide ? orgHurt : [];
    if (!markets.length) continue;
    n++;
    out.push({ id: `cause-issue-${x.id}`, place: "organic", markets, title: x.title, evidence: x.evidence ? x.evidence.slice(0, 300) : `${x.severity} ${x.category} issue${x.url ? ` on ${x.url}` : ""}`, source: x.sourceTool === "linkmap" ? "linkmap" : "issue", issueId: x.id });
  }

  // 2. Cannibalisation.
  for (const c of i.cannibalisation) {
    if (!c.marketId || !i.markets.some((m) => m.id === c.marketId)) continue;
    out.push({ id: `cause-cannibal-${c.marketId}-${c.keyword}`.replace(/\s+/g, "-"), place: "organic", markets: [c.marketId], title: `Two or more pages compete for "${c.keyword}"`, evidence: (c.evidence ?? c.pages.slice(0, 4).join(", ")).slice(0, 300) || "recorded as a cannibalisation issue", source: "cannibalisation" });
  }

  // 3. AI sources the client isn't on.
  const s = i.aiSources;
  if (s && s.runs > 0 && s.clientCitedRuns / s.runs < 0.1) {
    const top = s.uncited.slice(0, 4).map((x) => x.domain);
    const markets = hurt(i.markets, "ai");
    if (markets.length) out.push({ id: "cause-ai-sources", place: "ai", markets, title: "AI answers don't cite the client's pages", evidence: `${s.clientCitedRuns} of ${s.runs} answers cite the client's pages${top.length ? `; the sources AI uses: ${top.join(", ")}` : ""}`, source: "aiSources" });
  }

  // 4. The backlink gap and the GBP gap.
  if (i.backlinkGap?.marketIds.length) out.push({ id: "cause-backlink-gap", place: "organic", markets: i.backlinkGap.marketIds, title: i.backlinkGap.title, evidence: i.backlinkGap.evidence, source: "backlinkGap" });
  if (i.gbpGap?.marketIds.length) out.push({ id: "cause-gbp-gap", place: "mapPack", markets: i.gbpGap.marketIds, title: i.gbpGap.title, evidence: i.gbpGap.evidence, source: "gbpGap" });

  // 5. The grid: a market whose map grid is measured and losing (the pin may be off, or the shop is simply not where the searchers are).
  const gridLosing = i.markets.filter((m) => m.cells.grid.state === "losing").map((m) => m.id);
  if (gridLosing.length) out.push({ id: "cause-grid-losing", place: "grid", markets: gridLosing, title: "The shop is rarely in the map pack's top 3 across the area", evidence: `the map grid reads under a fifth of points in the top 3 for ${gridLosing.length} market${gridLosing.length === 1 ? "" : "s"}`, source: "grid" });

  // 6. A place that is not measured is a cause in its own right: the page cannot tell where the client stands.
  for (const row of i.coverage) {
    if (row.place === "demand" || row.state !== "off") continue;
    out.push({ id: `cause-blind-${row.place}`, place: row.place, markets: i.markets.map((m) => m.id), title: `${PLACE_LABEL[row.place]} isn't measured`, evidence: row.switch && row.costPerMonthUsd != null ? `switching it on costs about $${row.costPerMonthUsd.toFixed(2)} a month` : "no reading is stored", source: "coverage" });
  }
  return out;
}
