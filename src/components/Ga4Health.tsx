// The tracking health check for one connected client, in the Analytics card (Imports): is the tag still on the site, are key events set, are
// lead events firing, are visits from other hosts or from the site itself muddying the numbers, is the Business Profile link tagged. Each
// check says OK, or what to do in plain words (docs/GA4-PLAN.md F20).
//
// One request for the whole card (the fleet summary, shared by every client's row); a client's full list is read when "Show the checks" is pressed.
// Nothing here changes anything: the fixes are for the shop's team (Google Analytics settings, the Business Profile's website link).

import * as React from "react";
import { CheckCircle2, ChevronDown, ChevronRight, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { ga4Channels, type Ga4HealthAnswer, type Ga4HealthFleet } from "@/lib/ga4/channelsClient";
import { cn } from "@/lib/utils";

let fleet: { at: number; promise: Promise<Ga4HealthFleet> } | null = null;
const FLEET_TTL_MS = 60_000;
const fleetOnce = () => {
  if (!fleet || Date.now() - fleet.at > FLEET_TTL_MS) fleet = { at: Date.now(), promise: ga4Channels.healthFleet() };
  fleet.promise.catch(() => {
    fleet = null;
  });
  return fleet.promise;
};

export function Ga4Health({ projectId }: { projectId: string }) {
  const [row, setRow] = React.useState<{ id: string; value: Ga4HealthFleet["rows"][number] | null; error: string | null } | null>(null);
  const [full, setFull] = React.useState<{ id: string; value: Ga4HealthAnswer | null; error: string | null } | null>(null);
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => {
    let live = true;
    setOpen(false);
    fleetOnce().then(
      (f) => live && setRow({ id: projectId, value: f.rows.find((r) => r.client === projectId) ?? null, error: null }),
      (e) => live && setRow({ id: projectId, value: null, error: String(e?.message || e) }),
    );
    return () => {
      live = false;
    };
  }, [projectId]);
  React.useEffect(() => {
    if (!open) return;
    let live = true;
    ga4Channels.health(projectId).then(
      (r) => live && setFull({ id: projectId, value: r.connected ? (r as Ga4HealthAnswer) : null, error: null }),
      (e) => live && setFull({ id: projectId, value: null, error: String(e?.message || e) }),
    );
    return () => {
      live = false;
    };
  }, [open, projectId]);

  const mine = row && row.id === projectId ? row : null;
  if (!mine) return <p className="text-xs text-muted-foreground">Checking the tracking…</p>;
  if (mine.error) return <p className="text-xs text-muted-foreground">The tracking check could not be read. {mine.error}</p>;
  if (!mine.value) return null;
  const fixes = mine.value.fixes;
  const detail = full && full.id === projectId ? full : null;
  return (
    <div className="space-y-2 border-t pt-2" aria-label="Tracking health">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {fixes.length === 0 ? (
          <span className="inline-flex items-center gap-1 text-good">
            <CheckCircle2 className="h-4 w-4" aria-hidden /> Tracking looks healthy ({mine.value.ok} of {mine.value.ok} checks OK)
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-warning">
            <TriangleAlert className="h-4 w-4" aria-hidden /> {fixes.length} thing{fixes.length === 1 ? "" : "s"} to check: {fixes.map((f) => f.title).join(", ")}
          </span>
        )}
        <Button size="xs" variant="ghost" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          {open ? <ChevronDown className="h-3.5 w-3.5" aria-hidden /> : <ChevronRight className="h-3.5 w-3.5" aria-hidden />} {open ? "Hide the checks" : "Show the checks"}
        </Button>
      </div>
      {open &&
        (detail?.error ? (
          <Note tone="warning">The checks could not be read. {detail.error}</Note>
        ) : !detail?.value ? (
          <p className="text-xs text-muted-foreground">Reading the checks…</p>
        ) : (
          <ul className="space-y-2 text-xs">
            {detail.value.checks.map((c) => (
              <li key={c.id} className="flex gap-2">
                {c.status === "ok" ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-good" aria-label="OK" /> : <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-label="To check" />}
                <div className="min-w-0 [overflow-wrap:anywhere]">
                  <div className={cn("font-medium", c.status === "fix" && "text-foreground")}>{c.title}</div>
                  <div className="text-muted-foreground">{c.detail}</div>
                  {c.todo && <div className="mt-0.5">What to do: {c.todo}</div>}
                </div>
              </li>
            ))}
            {detail.value.window && <li className="text-muted-foreground">Checked over {detail.value.window.start} to {detail.value.window.end}.</li>}
          </ul>
        ))}
    </div>
  );
}
