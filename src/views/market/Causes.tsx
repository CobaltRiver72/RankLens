// 4. Why you're losing: the causes RankLens already holds (LinkMap's findings, cannibalisation, the sources AI uses, the backlink gap, the
// Business Profile gap), grouped by the place they hurt, each with its evidence and where it came from. Never a disavow.

import { SearchCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/EmptyState";
import { Section } from "@/components/ui/section";
import { PLACES, type Cause, type MarketOverview } from "@/lib/market/types";
import { PLACE_LABEL, marketById, marketTitle } from "./format";
import type { MarketNav } from "./nav";

const SOURCE_LABEL: Record<string, string> = {
  linkmap: "LinkMap's scan",
  cannibalisation: "Pages competing with each other",
  aiSources: "AI sources",
  backlinkGap: "Backlink gap",
  gbpGap: "Business Profile gap",
  grid: "Map grid",
  coverage: "Coverage",
  issue: "Issues",
};

/** One cause: what it is, the evidence, then ONE line saying where it hurts and where it came from. The group heading names the place. */
function CauseRow({ cause, data, nav }: { cause: Cause; data: MarketOverview; nav: MarketNav }) {
  const names = cause.markets.map((id) => {
    const m = marketById(data, id);
    return m ? marketTitle(m) : id;
  });
  const pages = cause.pages;
  const where = names.length === 0 ? "The whole site, not one market's page" : names.join(", ");
  const pageText = pages ? `on ${pages.total} page${pages.total === 1 ? "" : "s"}, ${pages.onTargets} of them market pages or linking to one` : "";
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 border-b p-4 last:border-b-0">
      <div className="min-w-0 flex-1 space-y-1">
        <h4 className="text-sm font-medium">{cause.title}</h4>
        <p className="text-xs text-muted-foreground">{cause.evidence}</p>
        <p className="text-xs text-muted-foreground">
          Hurts {where}
          {pageText ? `, ${pageText}` : ""} · From {SOURCE_LABEL[cause.source] ?? cause.source}
        </p>
      </div>
      {cause.issueId && (
        <Button type="button" variant="outline" size="xs" onClick={() => nav.toIssues()}>
          Open in Issues
        </Button>
      )}
    </li>
  );
}

export function Causes({ data, nav }: { data: MarketOverview; nav: MarketNav }) {
  const groups = [...PLACES, "all" as const]
    .map((place) => ({ place, causes: data.causes.filter((c) => c.place === place) }))
    .filter((g) => g.causes.length > 0);
  return (
    <Section title="Why you're losing" description="Grouped by the place each cause hurts. Each one says where the evidence came from.">
      {groups.length === 0 ? (
        <EmptyState icon={SearchCheck} compact title="No causes found yet" description="They appear when LinkMap, the issue list or the gap reads have something." />
      ) : (
        <div className="space-y-3">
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
    </Section>
  );
}
