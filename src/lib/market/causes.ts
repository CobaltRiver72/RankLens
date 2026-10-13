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
  /** How many pages the finding is on (LinkMap's count), and examples of them: each page and, for a link finding, the page it links to. */
  count?: number;
  pages?: readonly { url: string; target: string | null }[];
}

export interface CauseInputs {
  markets: readonly Market[];
  coverage: readonly CoverageRow[];
  /** Open issues of the client (open | verified | in-progress). */
  issues: readonly IssueIn[];
  /** Keywords where two or more of the client's pages compete (the cannibalisation report). */
  cannibalisation: readonly { keyword: string; pages: string[]; marketId: string | null; evidence?: string; issueId?: string }[];
  /** The AI sources read: counted runs, how many cited one of the client's pages, and the sources AI uses that the client is not. */
  aiSources: { runs: number; clientCitedRuns: number; uncited: { domain: string; citations: number }[] } | null;
  /** Ready-made lines from the backlink gap (§14.1) and the GBP gap (§14.2): the collector reads them, this places them. */
  backlinkGap: { title: string; evidence: string; marketIds: string[] } | null;
  gbpGap: { title: string; evidence: string; marketIds: string[] } | null;
}

const OPEN = new Set(["open", "verified", "in-progress"]);
/** Sources AI cites that no business can be listed on (Google's own pages and image servers, the data provider). */
const NOT_LISTABLE = /(^|\.)(google\.com|googleusercontent\.com|gstatic\.com|googleapis\.com|dataforseo\.com)$/;
const SEVERITY_ORDER = { critical: 0, high: 1, medium: 2, low: 3 } as const;
const MAX_ISSUE_CAUSES = 14;

/** Markets whose cell for the place is not a win (a market already winning there is not hurt by the cause). */
const hurt = (markets: readonly Market[], place: Place) => markets.filter((m) => m.cells[place].state === "losing" || m.cells[place].state === "close").map((m) => m.id);

export function buildCauses(i: CauseInputs): Cause[] {
  const out: Cause[] = [];

  // 1. Issues from the register (LinkMap's findings first). A finding names the markets it hurts: its pages are matched to each market's target
  //    page, and so are the pages that link to it (a finding's `target`). A finding on no market's page is a whole-site fault: `scope: "site"`.
  const byPage = new Map<string, Market[]>();
  for (const m of i.markets) if (m.targetPage) byPage.set(pageKey(m.targetPage), [...(byPage.get(pageKey(m.targetPage)) ?? []), m]);
  const issues = i.issues
    .filter((x) => OPEN.has(x.status))
    .sort((a, b) => Number(b.sourceTool === "linkmap") - Number(a.sourceTool === "linkmap") || SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || a.title.localeCompare(b.title));
  let n = 0;
  for (const x of issues) {
    if (n >= MAX_ISSUE_CAUSES) break;
    const pages = x.pages?.length ? x.pages : x.url ? [{ url: x.url, target: null }] : [];
    const hit = new Set<string>();
    let onTargets = 0;
    for (const pg of pages) {
      const here = [...(byPage.get(pageKey(pg.url)) ?? []), ...(pg.target ? byPage.get(pageKey(pg.target)) ?? [] : [])];
      if (here.length) onTargets++;
      for (const m of here) if (m.cells.organic.state !== "win") hit.add(m.id);
    }
    const total = Math.max(x.count ?? 0, pages.length);
    n++;
    out.push({
      id: `cause-issue-${x.id}`,
      place: "organic",
      markets: [...hit],
      scope: hit.size ? "markets" : "site",
      pages: { total, onTargets },
      title: x.title,
      evidence: hit.size ? `${x.evidence ? x.evidence.slice(0, 200) : `${x.severity} ${x.category} issue`}; ${onTargets} of the pages named ${onTargets === 1 ? "is" : "are"} a market's target page or link to one` : x.evidence ? x.evidence.slice(0, 300) : `${x.severity} ${x.category} issue${x.url ? ` on ${x.url}` : ""}`,
      source: x.sourceTool === "linkmap" ? "linkmap" : "issue",
      issueId: x.id,
      severity: x.severity,
    });
  }

  // 2. Cannibalisation.
  for (const c of i.cannibalisation) {
    if (!c.marketId || !i.markets.some((m) => m.id === c.marketId)) continue;
    out.push({ id: `cause-cannibal-${c.marketId}-${c.keyword}`.replace(/\s+/g, "-"), place: "organic", markets: [c.marketId], title: `Two or more pages compete for "${c.keyword}"`, evidence: (c.evidence ?? c.pages.slice(0, 4).join(", ")).slice(0, 300) || "recorded as a cannibalisation issue", source: "cannibalisation", ...(c.issueId ? { issueId: c.issueId } : {}) });
  }

  // 3. AI sources the client isn't on.
  const s = i.aiSources;
  if (s && s.runs > 0 && s.clientCitedRuns / s.runs < 0.1) {
    // Only places a business can be listed on: not Google's own servers, not a competitor's site, not the client's.
    const rivals = new Set(i.markets.flatMap((m) => m.ahead.map((a) => a.entityId.toLowerCase())));
    const top = s.uncited
      .map((x) => x.domain.toLowerCase().replace(/^www\./, ""))
      .filter((d) => !NOT_LISTABLE.test(d) && !rivals.has(d))
      .slice(0, 5);
    // Not gated on the AI cells: a market whose AI is not measured is still a market AI never cites the client for.
    const measuredHurt = hurt(i.markets, "ai");
    const markets = measuredHurt.length ? measuredHurt : i.markets.filter((m) => m.status !== "won").map((m) => m.id);
    if (markets.length) out.push({ id: "cause-ai-sources", place: "ai", markets, title: "AI answers don't cite the client's pages", evidence: `${s.clientCitedRuns} of ${s.runs} answers cite the client's pages${top.length ? `; places AI reads that could list you: ${top.join(", ")}` : ""}`, source: "aiSources" });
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
