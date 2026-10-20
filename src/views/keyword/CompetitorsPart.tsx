// Competitors for this keyword: the chosen competitors' positions in the latest checks (per device) and check by check, the picker (the SERP
// Tracker sheet's own), "What it takes" and the backlink gap. All of it reads what is stored; ticking a competitor writes only the keyword's list.

import { Swords } from "lucide-react";
import type { Project, TrackedKeyword } from "@/lib/db";
import { EmptyState } from "@/components/EmptyState";
import { Chip } from "@/components/ui/chip";
import { positionOf } from "@/lib/rank/competitors";
import { projectDomain } from "@/lib/projectDomain";
import { checkFor } from "@/lib/market/client";
import { BacklinkGapPanel } from "@/views/rank/BacklinkGap";
import { WhatItTakesPanel } from "@/views/rank/WhatItTakes";
import { CompetitorPicker } from "./CompetitorPicker";
import { DEVICE_NAME, googleNow } from "./derive";
import { Part } from "./Part";
import { PositionsTable } from "./PositionsTable";
import type { KeywordReads } from "./useKeywordReads";

export function CompetitorsPart({ project, query, tracked, reads }: { project: Project; query: string; tracked: TrackedKeyword | null; reads: KeywordReads }) {
  const own = projectDomain(project) ?? null;
  if (!tracked) {
    return (
      <Part id="competitors" title="Competitors" what="the competitors">
        <EmptyState compact icon={Swords} title="Competitors are chosen for tracked keywords" description="Track this keyword and its latest Google results suggest who to compare with. What it takes and the backlink gap then show here." />
      </Part>
    );
  }
  const chosen = tracked.competitors ?? [];
  const devs = googleNow(project, query, tracked, reads.checks.data).filter((g) => g.check);
  const check = reads.checks.data ? checkFor(reads.checks.data, tracked, project.rankSchedule?.device) : null;
  return (
    <Part id="competitors" title="Competitors" description="The ones chosen for this keyword, and what it takes to pass them." what="the competitors" reads={[reads.checks, reads.points]}>
      {chosen.length > 0 && devs.length > 0 && (
        <div className="space-y-1">
          <h3 className="text-sm font-semibold">In the latest checks</h3>
          <ul className="divide-y rounded-lg border text-sm">
            {[{ domain: own ?? "You", me: true }, ...chosen.map((c) => ({ domain: c.domain, me: false }))].map((c) => (
              <li key={c.domain} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2">
                <span className="min-w-0 flex-1 truncate font-medium" title={c.domain}>
                  {c.me ? "You" : c.domain}
                </span>
                {devs.map((g) => {
                  const p = c.me ? g.position : positionOf(g.check!.items, c.domain);
                  return (
                    <span key={g.device} className="shrink-0 text-xs tabular-nums text-muted-foreground">
                      {DEVICE_NAME[g.device]} <Chip variant={p == null ? "neutral" : p <= 3 ? "good" : "info"}>{p != null ? `#${p}` : `>${g.check!.depth}`}</Chip>
                    </span>
                  );
                })}
              </li>
            ))}
          </ul>
        </div>
      )}
      {chosen.length > 0 && (reads.points.data?.length ?? 0) > 0 && (
        <div className="space-y-1">
          <h3 className="text-sm font-semibold">You against them, check by check</h3>
          <PositionsTable own={own} domains={[own, ...chosen.map((c) => c.domain)].filter(Boolean) as string[]} points={reads.points.data!} />
        </div>
      )}
      <div className="space-y-1">
        <h3 className="text-sm font-semibold">Choose competitors</h3>
        <CompetitorPicker project={project} keyword={tracked} check={check} />
      </div>
      <div className="space-y-1">
        <h3 className="text-sm font-semibold">What it takes</h3>
        <WhatItTakesPanel project={project} keyword={tracked} check={check} />
      </div>
      <div className="space-y-1">
        <h3 className="text-sm font-semibold">Backlink gap</h3>
        <BacklinkGapPanel project={project} keyword={tracked} check={check} />
      </div>
    </Part>
  );
}
