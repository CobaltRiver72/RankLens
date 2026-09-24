// ---------------------------------------------------------------------------
// "Sync GSC" — the same refresh the Imports page runs, available where you
// actually notice the data is stale.
//
// Scoped to the TRAILING WINDOW, not the full history, deliberately: Google
// only revises recent days, so re-pulling 16 months to see today's numbers
// would spend minutes to change nothing. Imports remains the place to widen the
// range.
//
// ensureRangeSnapshot() no-ops on a cache hit (same project + property + exact
// range already synced), so pressing this twice in a minute is free.
//
// With the server's lifetime store this creates nothing at all: it asks the
// server to fetch the days it is missing and re-fetch the few Google is still
// revising, which REPLACES those days in place. The range on screen stays.
// ---------------------------------------------------------------------------

import * as React from "react";
import { RefreshCw, CheckCircle2, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAppState } from "@/store/appState";
import { db, type Project } from "@/lib/db";
import { useLiveQuery } from "dexie-react-hooks";
import { checkGscCompanion, getGscStatus } from "@/lib/gsc/auth";
import { ensureRangeSnapshot, rangeForDays } from "@/lib/gsc/range";
import { isRangeId, rangeId, syncClient, useLiveGsc } from "@/lib/gsc/live";

const WINDOW_DAYS = 28;

type Phase = "idle" | "syncing" | "done" | "error";

export function SyncGscButton() {
  const { projectId, activeSnapshotId, setActiveSnapshotId, setView } = useAppState();
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const [phase, setPhase] = React.useState<Phase>("idle");
  const [msg, setMsg] = React.useState("");
  const { mode } = useLiveGsc(projectId);

  // A client with no property cannot sync, and offering a button that always
  // fails is worse than sending them where the fix is. This mirrors the red dot
  // in the project switcher.
  if (project && !project.gscProperty) {
    return (
      <Button variant="outline" size="sm" onClick={() => setView("imports")} title="This client has no Search Console property selected yet">
        <AlertCircle className="h-4 w-4 text-red-500" /> Connect GSC
      </Button>
    );
  }

  async function run(p: Project) {
    setPhase("syncing");
    setMsg("");
    try {
      if (mode === "live") {
        const stored = await syncClient(p.id, (m) => setMsg(m));
        if (!isRangeId(activeSnapshotId)) setActiveSnapshotId(rangeId(p.id, { kind: "last", days: WINDOW_DAYS }));
        setPhase("done");
        setMsg(stored?.lastDay ? `Up to date through ${stored.lastDay}` : "Up to date");
        setTimeout(() => setPhase("idle"), 4000);
        return;
      }
      const companion = await checkGscCompanion();
      if (!companion.available || companion.tokenValid === false) {
        throw new Error("The Search Console connection isn't reachable — open Imports to check it.");
      }
      const status = await getGscStatus();
      if (!status.connected) throw new Error("Search Console isn't connected — open Imports to connect it.");

      // Refresh the range the user is ACTUALLY LOOKING AT, falling back to the
      // trailing window when no snapshot is selected.
      //
      // A fixed 28 days was wrong: it created a short snapshot, selected it, and
      // the view jumped from a 16-month picture to a 28-day one. Same client,
      // same day, "2,809 clicks" became "100 clicks" — both correct, the change
      // unexplained, and indistinguishable from having synced the wrong site.
      const active = activeSnapshotId ? await db.snapshot.get(activeSnapshotId) : undefined;
      const startDate = active?.rangeStart ?? rangeForDays(WINDOW_DAYS).startDate;
      const endDate = rangeForDays(WINDOW_DAYS).endDate; // always pull up to the freshest day Google has
      const snapId = await ensureRangeSnapshot(p, p.gscProperty!, startDate, endDate, (pct, m) => {
        setMsg(m || `${pct}%`);
      });
      setActiveSnapshotId(snapId);
      setPhase("done");
      setMsg(`${startDate} → ${endDate}`);
      setTimeout(() => setPhase("idle"), 4000);
    } catch (e) {
      setPhase("error");
      setMsg(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div className="flex items-center gap-2">
      {phase === "error" && <span className="max-w-[22rem] truncate text-xs text-destructive" title={msg}>{msg}</span>}
      {phase === "done" && (
        <span className="flex items-center gap-1 text-xs text-emerald-700">
          <CheckCircle2 className="h-3.5 w-3.5" /> {msg}
        </span>
      )}
      {phase === "syncing" && msg && <span className="max-w-[16rem] truncate text-xs text-muted-foreground">{msg}</span>}
      <Button
        variant="outline"
        size="sm"
        disabled={!project || phase === "syncing"}
        onClick={() => project && void run(project)}
        title={
          mode === "live"
            ? "Fetch any new days from Search Console. Days already stored are updated in place, never copied."
            : `Pull the last ${WINDOW_DAYS} days from Search Console for this client`
        }
      >
        <RefreshCw className={`h-4 w-4${phase === "syncing" ? " animate-spin" : ""}`} />
        {phase === "syncing" ? "Syncing…" : "Sync GSC"}
      </Button>
    </div>
  );
}
