// ---------------------------------------------------------------------------
// Paid links and PR placements that need a look: a link that is gone or no
// longer dofollow, pointing somewhere else, or whose anchor changed — from the
// server's weekly re-check (server/placementMonitor.mjs, GET
// /api/placement/alerts). A missing link is confirmed by a second look before
// it is raised.
//
// Like the integrity card above it, it renders NOTHING when there is nothing to
// say — and when the server's monitor is off (the route answers 503) or this is
// not the hosted app, which is also nothing to say.
// ---------------------------------------------------------------------------

import * as React from "react";
import { Link2Off } from "lucide-react";
import { useAppState } from "@/store/appState";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { safeHref } from "@/lib/safeHref";

interface PlacementAlert {
  projectId: string;
  name: string;
  placementTable: "linkPlanItem" | "syndication";
  placementId: string;
  url: string;
  kind: string;
  severity: "high" | "medium" | "low" | "good";
  title: string;
  detail: string;
  since: string;
}

const DOT: Record<PlacementAlert["severity"], string> = {
  high: "bg-rose-600",
  medium: "bg-amber-500",
  low: "bg-muted-foreground",
  good: "bg-emerald-600",
};

export function PlacementAlertsCard({ projectId }: { projectId: string }) {
  const { setView } = useAppState();
  // Tagged with the client it answers for, so switching client never paints the last one's alarms.
  const [got, setGot] = React.useState<{ projectId: string; alerts: PlacementAlert[] } | null>(null);
  React.useEffect(() => {
    let live = true;
    fetch(`/api/placement/alerts?project=${encodeURIComponent(projectId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => live && setGot({ projectId, alerts: Array.isArray(b?.alerts) ? b.alerts : [] }))
      .catch(() => live && setGot({ projectId, alerts: [] }));
    return () => {
      live = false;
    };
  }, [projectId]);

  const alerts = got?.projectId === projectId ? got.alerts : [];
  if (!alerts.length) return null;
  const problems = alerts.filter((a) => a.severity !== "good").length;
  return (
    <Card className="p-5">
      <div className="mb-3 flex items-center gap-2">
        <Link2Off className="h-4 w-4 text-rose-600" />
        <h3 className="text-sm font-semibold">Links and PR placements</h3>
        <span className="text-xs text-muted-foreground">
          {problems ? `${problems} to look at` : "good news"} · checked weekly
        </span>
        <button type="button" onClick={() => setView("linkplan")} className="ml-auto text-xs text-primary hover:underline">
          Link Plan
        </button>
      </div>
      <ul className="space-y-2">
        {alerts.map((a) => {
          const href = safeHref(a.url);
          return (
            <li key={`${a.placementId}|${a.kind}`} className="flex min-w-0 items-start gap-2 text-sm">
              <span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", DOT[a.severity])} />
              <span className="min-w-0 flex-1">
                <span className="font-medium">{a.title}</span>
                <span className="block text-xs text-muted-foreground">{a.detail}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {href ? (
                    <a href={href} target="_blank" rel="noopener noreferrer" className="hover:underline">
                      {a.url}
                    </a>
                  ) : (
                    a.url
                  )}{" "}
                  · since {a.since.slice(0, 10)}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
