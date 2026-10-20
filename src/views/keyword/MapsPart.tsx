// Google Maps for this keyword: the client's place on Maps (1 to 100) per device with its move since the check before, the Local Finder place
// ("More businesses") when that check is on, the last map checks, and the map competitors (chosen like the organic ones, never assumed).
// Reads what is stored; a map check is bought from SERP Tracker → Tracking setup, never from here.

import { MapPin } from "lucide-react";
import type { Project, TrackedKeyword } from "@/lib/db";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { MoveMark } from "@/components/ui/move";
import { EmptyState } from "@/components/EmptyState";
import { MapCompetitorsSection } from "@/views/rank/MapCompetitors";
import { mapsIdentity, mapsPositionRead, mapsPositionText } from "@/lib/rank/mapsPosition";
import { projectDomain } from "@/lib/projectDomain";
import { fmtAgo, fmtDate, fmtDateTime } from "@/lib/ui/format";
import { useAppState } from "@/store/appState";
import { DEVICE_NAME, finderNow, mapsNow } from "./derive";
import { Part } from "./Part";
import type { KeywordReads } from "./useKeywordReads";

export function MapsPart({ project, query, tracked, reads }: { project: Project; query: string; tracked: TrackedKeyword | null; reads: KeywordReads }) {
  const { setView } = useAppState();
  const maps = mapsNow(project, query, tracked, reads.maps.data);
  const have = maps.filter((m) => m.check);
  const finder = finderNow(project, query, reads.finder.data);
  const id = mapsIdentity(project, projectDomain(project));
  // The last map checks of this keyword, newest first, each with the client's place in it.
  const history = [...(reads.mapsHistory.data ?? [])]
    .sort((a, b) => b.checkedAt - a.checkedAt)
    .slice(0, 8)
    .map((c) => ({ c, r: mapsPositionRead({ items: c.items, depth: c.depth, checkedAt: c.checkedAt }, id) }));
  return (
    <Part
      id="maps"
      title="Google Maps"
      description="Where the client stands on Google Maps for this keyword (read 100 deep)."
      what="the stored Google Maps checks"
      reads={[reads.maps, reads.mapsHistory]}
      actions={
        <Button size="sm" variant="outline" onClick={() => setView("ranktracker", { tab: "setup" })} title="Map checks are switched on and priced in SERP Tracker → Tracking setup">
          Tracking setup
        </Button>
      }
    >
      {have.length === 0 ? (
        <EmptyState compact icon={MapPin} title="No Google Maps check stored" description={tracked ? "Switch on “Google Maps rank” in SERP Tracker → Tracking setup. It shows the cost first." : "This keyword is not tracked, so no Maps check is made for it. Track it above first."} />
      ) : (
        <div className="grid gap-3 xl:grid-cols-2">
          {have.map((m) => {
            const r = m.read!;
            return (
              <Card key={m.device} className="space-y-1 p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <h3 className="text-sm font-semibold">{DEVICE_NAME[m.device]}</h3>
                  <span className="text-xs text-muted-foreground" title={fmtDateTime(r.checkedAt)}>
                    {m.check!.location} · checked {fmtAgo(r.checkedAt)}
                  </span>
                </div>
                <div className="text-2xl font-semibold tabular-nums">
                  {mapsPositionText(r)}
                  <MoveMark places={r.moved} />
                </div>
                <p className="text-xs text-muted-foreground">{r.previous === undefined ? "No map check before this one." : r.previous == null ? `Not in the top ${r.depth} in the check before.` : `#${r.previous} in the check before.`}</p>
              </Card>
            );
          })}
        </div>
      )}
      {finder && (
        <p className="text-sm">
          <span className="font-medium">Local Finder (more businesses):</span> {finder.position != null ? `#${finder.position}` : `not in the top ${finder.check.depth}`}
          <MoveMark places={finder.position != null && finder.previous != null ? finder.previous - finder.position : null} />
          <span className="text-xs text-muted-foreground"> · checked {fmtAgo(finder.check.checkedAt)}</span>
        </p>
      )}
      {history.length > 0 && (
        <div className="space-y-1">
          <h3 className="text-sm font-semibold">The last map checks</h3>
          <ul className="flex flex-wrap gap-1.5">
            {history.map(({ c, r }) => (
              <li key={c.id}>
                <Chip variant={r?.position == null ? "neutral" : r.position <= 3 ? "good" : "info"} title={`${fmtDateTime(c.checkedAt)} · ${c.location} · ${c.device === "mobile" ? "phone" : "computer"}`}>
                  {fmtDate(c.checkedAt)} · {c.device === "mobile" ? "phone" : "computer"} · {r?.position != null ? `#${r.position}` : `not in the top ${c.depth}`}
                </Chip>
              </li>
            ))}
          </ul>
        </div>
      )}
      {tracked ? (
        <div className="space-y-1">
          <h3 className="text-sm font-semibold">Map competitors</h3>
          <MapCompetitorsSection project={project} keyword={tracked} open />
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">Map competitors are chosen per tracked keyword. Track this one to choose them.</p>
      )}
    </Part>
  );
}
