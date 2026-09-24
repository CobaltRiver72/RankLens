// ---------------------------------------------------------------------------
// "Sync GSC" — the same refresh the Imports page runs, available where you
// actually notice the data is stale.
//
// Scoped to the TRAILING WINDOW, not the full history, deliberately: Google
// only revises recent days, so re-pulling 16 months to see today's numbers
// would spend minutes to change nothing. Imports remains the place to widen the
// range. (syncRefreshPlan() in gsc/range.ts has the exact rule.)
//
// ensureRangeSnapshot() no-ops on a cache hit (same project + property + exact
// range already synced), so pressing this twice in a minute is free — and says
// so, rather than reporting a sync that did not happen.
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
import { ensureRangeSnapshot, findRangeSnapshot, syncRefreshPlan } from "@/lib/gsc/range";
import { isRangeId, rangeId, syncClient, useLiveGsc } from "@/lib/gsc/live";

const WINDOW_DAYS = 28;

type Phase = "idle" | "syncing" | "done" | "error";

export function SyncGscButton() {
  const { projectId, activeSnapshotId, setActiveSnapshotId, setView } = useAppState();
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const [phase, setPhase] = React.useState<Phase>("idle");
  const [msg, setMsg] = React.useState("");
  const { mode } = useLiveGsc(projectId);
  // A pull takes minutes and this button stays mounted across a client switch,
  // so the snapshot it returns is only selected if that client is still open —
  // and a range picked meanwhile is not overridden (hence the ref, not the
  // value captured at click time).
  const projectIdRef = React.useRef(projectId);
  projectIdRef.current = projectId;
  const activeRef = React.useRef(activeSnapshotId);
  activeRef.current = activeSnapshotId;
  const mounted = React.useRef(true);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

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
    const stillHere = () => mounted.current && projectIdRef.current === p.id;
    setPhase("syncing");
    setMsg("");
    try {
      if (mode === "live") {
        const stored = await syncClient(p.id, (m) => {
          if (stillHere()) setMsg(m);
        });
        if (!stillHere()) return;
        if (!isRangeId(activeRef.current)) setActiveSnapshotId(rangeId(p.id, { kind: "last", days: WINDOW_DAYS }));
        setPhase("done");
        setMsg(stored?.lastDay ? `Up to date through ${stored.lastDay}` : "Up to date");
        setTimeout(() => mounted.current && setPhase("idle"), 4000);
        return;
      }
      const companion = await checkGscCompanion();
      if (!companion.available || companion.tokenValid === false) {
        throw new Error(
          companion.sessionExpired && companion.error
            ? companion.error
            : "The Search Console connection isn't reachable — open Imports to check it.",
        );
      }
      const status = await getGscStatus();
      if (!status.connected) {
        throw new Error(
          status.needsReconnect
            ? "Google stopped accepting RankLens's Search Console connection — open Imports and press Reconnect."
            : "Search Console isn't connected — open Imports to connect it.",
        );
      }

      // Refresh the range the user is ACTUALLY LOOKING AT, falling back to the
      // trailing window when no snapshot is selected.
      //
      // A fixed 28 days was wrong: it created a short snapshot, selected it, and
      // the view jumped from a 16-month picture to a 28-day one. Same client,
      // same day, "2,809 clicks" became "100 clicks" — both correct, the change
      // unexplained, and indistinguishable from having synced the wrong site.
      // Following the active START date forward was wrong the other way: on a
      // 16-month view it re-pulled sixteen months of keyword×page every day.
      const active = activeSnapshotId ? await db.snapshot.get(activeSnapshotId) : undefined;
      const plan = syncRefreshPlan(active, WINDOW_DAYS);
      const { startDate, endDate } = plan;
      const cached = await findRangeSnapshot(p.id, p.gscProperty!, startDate, endDate);
      const snapId = cached
        ? cached.id
        : await ensureRangeSnapshot(p, p.gscProperty!, startDate, endDate, (pct, m) => {
            if (stillHere()) setMsg(m || `${pct}%`);
          });
      if (!stillHere()) return;
      if (plan.select) setActiveSnapshotId(snapId);
      setPhase("done");
      setMsg(
        !plan.select
          ? `Last ${WINDOW_DAYS} days refreshed — this ${plan.spanDays}-day view still ends ${active?.rangeEnd}`
          : cached
            ? `Already up to date — synced ${new Date(cached.importedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`
            : `${startDate} → ${endDate}`,
      );
      setTimeout(() => mounted.current && setPhase("idle"), plan.select ? 4000 : 8000);
    } catch (e) {
      if (!stillHere()) return;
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
