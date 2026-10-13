// 4. Why you're losing: the causes RankLens already holds (LinkMap's findings, cannibalisation, the sources AI uses, the backlink gap, the
// Business Profile gap), grouped by the place they hurt, each with its evidence and where it came from. Never a disavow.

import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { PLACES, type Cause, type MarketOverview } from "@/lib/market/types";
import { PLACE_LABEL, marketById, marketTitle } from "./format";
import type { MarketNav } from "./nav";

const SOURCE_LABEL: Record<string, string> = {
  linkmap: "LinkMap's scan",
  cannibalisation: "Cannibalisation",
  aiSources: "AI sources",
  backlinkGap: "Backlink gap",
  gbpGap: "Business Profile gap",
  grid: "Map grid",
  coverage: "Coverage",
  issue: "Issues",
};

function CauseRow({ cause, data, nav }: { cause: Cause; data: MarketOverview; nav: MarketNav }) {
  const names = cause.markets.map((id) => {
    const m = marketById(data, id);
    return m ? marketTitle(m) : id;
  });
  const pages = (cause as Cause & { pages?: { total: number; onTargets: number } }).pages;
  return (
    <li className="space-y-1.5 border-b p-4 last:border-b-0">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <h4 className="text-sm font-medium">{cause.title}</h4>
        <Badge variant="muted">{SOURCE_LABEL[cause.source] ?? cause.source}</Badge>
      </div>
      <p className="text-xs text-muted-foreground">{cause.evidence}</p>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] text-muted-foreground">Hurts</span>
        {names.length === 0 && (
          <Badge variant="outline" className="text-[11px] font-normal">
            Whole site, no market's own page
          </Badge>
        )}
        {pages && (
          <span className="text-[11px] text-muted-foreground">
            on {pages.total} page{pages.total === 1 ? "" : "s"}, {pages.onTargets} of them market pages or linking to one
          </span>
        )}
        {names.map((n) => (
          <Badge key={n} variant="outline" className="text-[11px] font-normal">
            {n}
          </Badge>
        ))}
        {cause.issueId && (
          <button type="button" className="ml-auto text-xs text-primary hover:underline" onClick={() => nav.toIssues()}>
            Open in Issues
          </button>
        )}
      </div>
    </li>
  );
}

export function Causes({ data, nav }: { data: MarketOverview; nav: MarketNav }) {
  const groups = [...PLACES, "all" as const]
    .map((place) => ({ place, causes: data.causes.filter((c) => c.place === place) }))
    .filter((g) => g.causes.length > 0);
  return (
    <section aria-labelledby="mk-causes" className="space-y-3">
      <div>
        <h2 id="mk-causes" className="text-base font-semibold">Why you're losing</h2>
        <p className="text-sm text-muted-foreground">Grouped by the place each cause hurts. Each one says where the evidence came from.</p>
      </div>
      {groups.length === 0 ? (
        <Card className="p-6 text-sm text-muted-foreground">No causes found yet. They appear when LinkMap, the issue register or the gap reads have something.</Card>
      ) : (
        <div className="space-y-4">
          {groups.map((g) => (
            <Card key={g.place} className="overflow-hidden">
              <h3 className="border-b bg-muted/40 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{g.place === "all" ? "Every place" : PLACE_LABEL[g.place]}</h3>
              <ul>
                {g.causes.map((c) => (
                  <CauseRow key={c.id} cause={c} data={data} nav={nav} />
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}
    </section>
  );
}
