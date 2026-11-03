// SERP Explorer → every Google check the server is still waiting on for this client, by keyword ("car wrap fresno · computer · Fresno · waiting 3 min").
// Shown above the tabs, so a reload while a paid check waits (2026-11-03, Tint Pros Fresno) never leaves a check nobody can see. The checks are held and
// stored by the server; this only lists them and follows them (free reads). The row goes when the answer is stored.
import * as React from "react";
import { Loader2 } from "lucide-react";
import { adoptServerJobs, collectSerpJob, inflightSerpJobs, subscribeInflightSerpJobs, type InflightSerpJob } from "@/lib/serp/serpCheck";
import { Note } from "@/components/ui/note";
import { waitingFor } from "@/components/layout/ActivityIndicator";

export function InFlightChecks({ projectId }: { projectId: string }) {
  const [jobs, setJobs] = React.useState<InflightSerpJob[]>(() => inflightSerpJobs());
  const [, tick] = React.useState(0);
  React.useEffect(() => {
    const sync = () => setJobs(inflightSerpJobs());
    sync();
    const off = subscribeInflightSerpJobs(sync);
    void adoptServerJobs(projectId);
    // The minute counter, and a look at the server's list now and then (a check started in another tab or by Claude).
    const t = window.setInterval(() => {
      tick((n) => n + 1);
      void adoptServerJobs(projectId);
    }, 20_000);
    return () => {
      off();
      window.clearInterval(t);
    };
  }, [projectId]);
  // Followed here too, so the row goes (and the history fills) when the server has the answer.
  React.useEffect(() => {
    for (const j of jobs) if (j.server && j.projectId === projectId) collectSerpJob(j).catch(() => {});
  }, [jobs, projectId]);
  const mine = jobs.filter((j) => j.server && j.projectId === projectId);
  if (!mine.length) return null;
  return (
    <Note tone="info">
      <div className="space-y-1">
        <div className="flex items-center gap-1.5 font-medium">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> {mine.length === 1 ? "A Google check is waiting for its answer" : `${mine.length} Google checks are waiting for their answers`}
        </div>
        <ul className="space-y-0.5 text-xs">
          {mine.map((j) => {
            const kws = j.keywords ?? [];
            return (
              <li key={j.jobId}>
                {kws.slice(0, 4).join(", ")}
                {kws.length > 4 ? ` +${kws.length - 4} more` : ""} · {j.device === "mobile" ? "phone" : "computer"} · {j.locationName.split(",")[0]}
                {j.depth ? ` · top ${j.depth}` : ""} · {waitingFor(j.startedAt)}
              </li>
            );
          })}
        </ul>
        <p className="text-xs text-muted-foreground">The server has them and stores each answer when Google gives it, even if this page is closed. Nothing is run again.</p>
      </div>
    </Note>
  );
}
