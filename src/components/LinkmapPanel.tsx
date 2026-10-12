// ---------------------------------------------------------------------------
// Link Plan → LinkMap: the per-client "Send to LinkMap" switch and the queue (docs/LINKMAP-API-CONTRACT.md §4).
//
// LinkMap runs on your Mac and pulls jobs from RankLens; it scores planned and live links and target pages and posts the
// results back. OFF for every client until you switch it on. While it is off nothing is queued. Switching on never queues
// the client's history: only records changed from then on. RankLens spends nothing on this; whatever LinkMap pays for
// (Jev, OpenAI, InfraNodus) it prices and caps itself. When the Mac is off, jobs wait.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Loader2, Send } from "lucide-react";
import { db } from "@/lib/db";
import { JOB_LABEL, STATUS_LABEL, lmCancel, lmQueue, lmRetry, lmScanNow, type LmJob } from "@/lib/linkmap/client";
import { Button } from "@/components/ui/button";
import { SitePlan } from "@/components/SitePlan";
import { cn } from "@/lib/utils";

const ago = (ms: number) => {
  const m = Math.round((Date.now() - ms) / 60_000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};
const TONE: Record<LmJob["status"], string> = {
  queued: "bg-muted text-muted-foreground",
  claimed: "bg-sky-100 text-sky-900 dark:bg-sky-500/20 dark:text-sky-100",
  done: "bg-emerald-100 text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-100",
  failed: "bg-rose-100 text-rose-900 dark:bg-rose-500/20 dark:text-rose-100",
  cancelled: "bg-muted text-muted-foreground",
};

export function LinkmapPanel({ projectId }: { projectId: string }) {
  const project = useLiveQuery(() => db.project.get(projectId), [projectId]);
  const items = useLiveQuery(() => db.linkPlanItem.where("projectId").equals(projectId).toArray(), [projectId]);
  const [queue, setQueue] = React.useState<Awaited<ReturnType<typeof lmQueue>> | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [confirm, setConfirm] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [open, setOpen] = React.useState(false);
  const [note, setNote] = React.useState<string | null>(null);
  const on = !!project?.linkmapSync?.on;

  const refresh = React.useCallback(async () => {
    try {
      setQueue(await lmQueue(projectId));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [projectId]);
  React.useEffect(() => {
    setQueue(null);
    setConfirm(false);
    setNote(null);
    void refresh();
    // The queue moves while LinkMap works: look again every 20 seconds while this is on screen.
    const t = setInterval(() => void refresh(), 20_000);
    return () => clearInterval(t);
  }, [projectId, refresh, on]);

  async function setSwitch(next: boolean) {
    if (next && !confirm) {
      setConfirm(true);
      return;
    }
    setConfirm(false);
    await db.project.update(projectId, { linkmapSync: { on: next, since: next ? Date.now() : (project?.linkmapSync?.since ?? Date.now()) }, updatedAt: Date.now() });
  }
  async function act(kind: "cancel" | "retry" | "scan", id?: string) {
    setBusy(id ?? kind);
    setError(null);
    setNote(null);
    try {
      if (kind === "cancel") await lmCancel(projectId, id!);
      else if (kind === "retry") await lmRetry(projectId, id!);
      else {
        const r = await lmScanNow(projectId);
        setNote(r.queued ? `Queued ${r.queued} job${r.queued === 1 ? "" : "s"} for what changed.` : "Nothing new to queue.");
      }
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }
  const label = (j: LmJob) => {
    if (j.kind === "score_page") return j.subject.pageUrl ?? "";
    if (j.kind === "gbp_decide") return `Keyword: ${j.subject.keyword ?? ""}`;
    const it = items?.find((i) => i.id === j.subject.itemId);
    return it ? `${it.anchorText || "(no anchor)"} → ${it.targetPage}${j.subject.stage ? ` (${j.subject.stage})` : ""}` : (j.subject.itemId ?? "");
  };
  const counts = queue?.counts;
  const jobs = queue?.jobs ?? [];

  return (
    <section className="space-y-2 rounded-xl border bg-card p-4 shadow-soft" aria-label="LinkMap">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Send className="h-4 w-4 text-muted-foreground" aria-hidden />
        <h3 className="text-sm font-semibold">LinkMap</h3>
        <label className="flex items-center gap-1.5 text-xs">
          <input type="checkbox" className="h-4 w-4" checked={on || confirm} disabled={!project} onChange={(e) => void setSwitch(e.target.checked)} aria-label="Send to LinkMap" />
          <span className="font-medium">Send to LinkMap</span>
        </label>
        {confirm && (
          <>
            <Button size="sm" onClick={() => void setSwitch(true)}>
              Yes, turn it on
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirm(false)}>
              Cancel
            </Button>
          </>
        )}
        {counts && (
          <span className="ml-auto flex flex-wrap gap-1.5 text-[11px]">
            {(["queued", "claimed", "done", "failed"] as const).map((s) => (
              <span key={s} className={cn("rounded-full px-2 py-0.5 font-medium", TONE[s])}>
                {counts[s]} {STATUS_LABEL[s].toLowerCase()}
              </span>
            ))}
          </span>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        {on
          ? "On: when a kit's article or anchor is saved, a link goes live or changes, or a target page is set, RankLens queues a job. LinkMap, on your Mac, picks it up, scores it and posts the result here. Jobs wait while the Mac is off. RankLens spends nothing on this."
          : "Off: nothing is queued for this client. Turn it on to have LinkMap score its planned links, live links and target pages. It starts from what changes after you turn it on, not the client's history."}
      </p>
      {error && <p className="text-xs text-rose-600">{error}</p>}
      {note && <p className="text-xs text-emerald-700 dark:text-emerald-300">{note}</p>}
      {on && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => void act("scan")} disabled={busy === "scan"}>
            {busy === "scan" && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Check for changes now
          </Button>
          {jobs.length > 0 && (
            <button type="button" className="text-xs underline-offset-2 hover:underline" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
              {open ? "Hide the queue" : `Show the queue (${jobs.length})`}
            </button>
          )}
        </div>
      )}
      {(open || (!on && jobs.length > 0)) && jobs.length > 0 && (
        <ul className="space-y-1.5">
          {jobs.slice(0, 20).map((j) => (
            <li key={j.id} className="rounded-md border p-2 text-xs">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium", TONE[j.status])}>{STATUS_LABEL[j.status]}</span>
                <span className="min-w-0 flex-1 font-medium">{JOB_LABEL[j.kind]}</span>
                <span className="shrink-0 text-muted-foreground">{ago(j.finishedAt ?? j.createdAt)}</span>
                {(j.status === "queued" || j.status === "claimed") && (
                  <Button size="sm" variant="outline" disabled={busy === j.id} onClick={() => void act("cancel", j.id)}>
                    Cancel
                  </Button>
                )}
                {(j.status === "failed" || j.status === "cancelled") && (
                  <Button size="sm" variant="outline" disabled={busy === j.id} onClick={() => void act("retry", j.id)}>
                    Retry
                  </Button>
                )}
              </div>
              <p className="mt-1 text-muted-foreground [overflow-wrap:anywhere]">{label(j)}</p>
              {j.error && j.status !== "done" && <p className="mt-1 text-rose-700 [overflow-wrap:anywhere] dark:text-rose-300">{j.error}</p>}
              {j.status === "queued" && j.notBefore && j.notBefore > Date.now() && <p className="mt-1 text-muted-foreground">Retrying after {new Date(j.notBefore).toLocaleTimeString()} (attempt {j.attempts} failed).</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The panel and, beneath it, the site plan's cards. */
export function LinkmapWithSitePlan({ projectId }: { projectId: string }) {
  const project = useLiveQuery(() => db.project.get(projectId), [projectId]);
  return (
    <div className="space-y-3">
      <LinkmapPanel projectId={projectId} />
      <SitePlan projectId={projectId} on={!!project?.linkmapSync?.on} />
    </div>
  );
}
