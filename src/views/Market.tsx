// ---------------------------------------------------------------------------
// Market: how much of each market the client owns, across the five places a customer finds a shop (Google results, the map pack, the
// map grid, AI answers, Google's AI Overview), who beats the client where, why, and what to do next. docs/MARKET-PLAN.md has the rules.
//
// A market is an intent in an area ("PPF in Naples"), not a keyword list. Every number comes from a check made in that market's city, and
// a place nobody is measuring says "not measured" with what it costs to switch on: never a zero. The existing screens stay as the
// drill-downs: cells open SERP Explorer, the map grid, AI Visibility and Competitors.
//
// The data is one shape (src/lib/market/types.ts) read through useMarketOverview: GET /api/market/overview (a dev build can read the sample with ?sample=1).
// ---------------------------------------------------------------------------

import { useLiveQuery } from "dexie-react-hooks";
import { Target } from "lucide-react";
import { db } from "@/lib/db";
import { useAppState } from "@/store/appState";
import { ScrollView } from "@/components/ViewContainer";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { fmtDate } from "@/lib/ui/format";
import { Coverage } from "@/views/market/Coverage";
import { TrackingHealthBanner } from "@/views/market/TrackingHealth";
import { Scoreboard } from "@/views/market/Scoreboard";
import { ShareOfMarket } from "@/views/market/ShareOfMarket";
import { Owners } from "@/views/market/Owners";
import { Causes } from "@/views/market/Causes";
import { Moves } from "@/views/market/Moves";
import { DidItWork } from "@/views/market/DidItWork";
import { useMarketNav } from "@/views/market/nav";
import { useMarketOverview } from "@/views/market/useMarketOverview";

/** What the page looks like while the first read is on its way: a block per section, so nothing jumps when it arrives. */
function Reading() {
  return (
    <div className="space-y-6" role="status" aria-label="Reading the markets">
      {[0, 1, 2].map((i) => (
        <div key={i} className="space-y-3">
          <div className="h-5 w-48 animate-pulse rounded bg-muted" />
          <div className="h-40 animate-pulse rounded-xl border bg-muted/50" />
        </div>
      ))}
    </div>
  );
}

export function Market() {
  const { projectId } = useAppState();
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const nav = useMarketNav();
  const { data, error, loading, sample, reload } = useMarketOverview(projectId);
  return (
    <ScrollView>
      <PageHeader title="Market" subtitle="How much of each market the client owns, who is ahead and what to do next." />
      {!projectId || !project ? (
        <EmptyState icon={Target} title="Pick a client" description="Markets are read per client, from its checks, grid scans and AI answers." />
      ) : error && !data ? (
        <Note
          tone="bad"
          actions={
            <Button size="sm" variant="outline" onClick={reload}>
              Try again
            </Button>
          }
        >
          Couldn't read the markets for {project.name}. Try again in a minute.
        </Note>
      ) : !data ? (
        <Reading />
      ) : (
        <>
          {sample && (
            <Note tone="info">
              Sample data (a developer's aid): {data.client.name}'s markets on {fmtDate(data.asOf)}, and some of the numbers are made up. Nothing on this page is written to {project.name}.
            </Note>
          )}
          {error && (
            <Note
              tone="bad"
              actions={
                <Button size="sm" variant="outline" onClick={reload}>
                  Try again
                </Button>
              }
            >
              Couldn't refresh the markets. These numbers are from the last good read.
            </Note>
          )}
          <p className="text-xs text-muted-foreground">
            As of {fmtDate(data.asOf)} · checks made from {data.checkedFrom}
            {loading ? " · refreshing…" : ""}
          </p>
          <TrackingHealthBanner projectId={projectId} />
          <Coverage data={data} nav={nav} projectId={projectId} onSettled={reload} />
          <ShareOfMarket projectId={projectId} />
          <Scoreboard data={data} nav={nav} />
          <Owners data={data} project={project} sample={sample} nav={nav} />
          <Causes data={data} nav={nav} />
          <Moves data={data} project={project} sample={sample} nav={nav} />
          <DidItWork data={data} />
        </>
      )}
    </ScrollView>
  );
}
