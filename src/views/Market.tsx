// ---------------------------------------------------------------------------
// Market: how much of each market the client owns, across the five places a customer finds a shop (Google results, the map pack, the
// map grid, AI answers, Google's AI Overview), who beats the client where, why, and what to do next. docs/MARKET-PLAN.md has the rules.
//
// A market is an intent in an area ("PPF in Naples"), not a keyword list. Every number comes from a check made in that market's city, and
// a place nobody is measuring says "not measured" with what it costs to switch on: never a zero. The existing screens stay as the
// drill-downs: cells open SERP Explorer, the map grid, AI Visibility and Competitors.
//
// The data is one shape (src/lib/market/types.ts) read through useMarketOverview: today the sample file, then GET /api/market/overview.
// ---------------------------------------------------------------------------

import { useLiveQuery } from "dexie-react-hooks";
import { Loader2, Target } from "lucide-react";
import { db } from "@/lib/db";
import { useAppState } from "@/store/appState";
import { FillView } from "@/components/ViewContainer";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Coverage } from "@/views/market/Coverage";
import { Scoreboard } from "@/views/market/Scoreboard";
import { Owners } from "@/views/market/Owners";
import { Causes } from "@/views/market/Causes";
import { Moves } from "@/views/market/Moves";
import { DidItWork } from "@/views/market/DidItWork";
import { fmtDay } from "@/views/market/format";
import { useMarketNav } from "@/views/market/nav";
import { useMarketOverview } from "@/views/market/useMarketOverview";

export function Market() {
  const { projectId } = useAppState();
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const nav = useMarketNav();
  const { data, error, loading, source, reload } = useMarketOverview(projectId);
  const sample = source === "fixture";
  return (
    <FillView>
      <PageHeader
        title="Market"
        subtitle="How much of each market the client owns across Google, the map pack, the map grid, AI answers and AI Overview, who is ahead, why, and what to do next."
      />
      {!projectId || !project ? (
        <EmptyState icon={Target} title="Pick a client" description="Markets are read per client, from its checks, grid scans and AI answers." />
      ) : error && !data ? (
        <Card className="space-y-3 p-6">
          <p className="text-sm text-red-700">{error}</p>
          <Button size="sm" variant="outline" onClick={reload}>
            Try again
          </Button>
        </Card>
      ) : !data ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Reading the markets…
        </p>
      ) : (
        <div className="space-y-8 pb-6">
          {sample && (
            <Card className="border-dashed bg-muted/30 p-3 text-sm text-muted-foreground">
              Sample data: {data.client.name}'s markets on {fmtDay(data.asOf)}. This page is not reading {project.name} yet, so nothing here is written to the client.
            </Card>
          )}
          <p className="text-xs text-muted-foreground">
            As of {fmtDay(data.asOf)} · checks made from {data.checkedFrom}
            {loading ? " · refreshing…" : ""}
          </p>
          <Coverage data={data} nav={nav} />
          <Scoreboard data={data} nav={nav} />
          <Owners data={data} project={project} sample={sample} nav={nav} />
          <Causes data={data} nav={nav} />
          <Moves data={data} project={project} sample={sample} nav={nav} />
          <DidItWork data={data} />
        </div>
      )}
    </FillView>
  );
}
