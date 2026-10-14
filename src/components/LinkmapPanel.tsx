// ---------------------------------------------------------------------------
// Link Plan → LinkMap: the per-client "Send to LinkMap" switch and the queue (docs/LINKMAP-API-CONTRACT.md §4).
//
// LinkMap runs on your Mac and pulls jobs from RankLens; it scores planned and live links and target pages and posts the
// results back. OFF for every client until you switch it on. While it is off nothing is queued. Switching on never queues
// the client's history: only records changed from then on. RankLens spends nothing on this; whatever LinkMap pays for
// (Jev, OpenAI, InfraNodus) it prices and caps itself. When the Mac is off, jobs wait.
// ---------------------------------------------------------------------------

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { useLiveQuery } from "dexie-react-hooks";
import { Loader2, Send } from "lucide-react";
import { db } from "@/lib/db";
import { JOB_LABEL, STATUS_LABEL, lmCancel, lmQueue, lmRetry, lmScanNow, type LmJob } from "@/lib/linkmap/client";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { CheckRow } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { TableFrame } from "@/components/ui/table-frame";
import { SitePlan } from "@/components/SitePlan";
import { COL_W, ICON, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtAgo } from "@/lib/ui/format";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { cn } from "@/lib/utils";

/** A job's status: a failure is the one that gets a mark of its own. */
function JobState({ j }: { j: LmJob }) {
  return j.status === "failed" ? <Chip variant="bad">{STATUS_LABEL[j.status]}</Chip> : <span className="text-xs text-muted-foreground">{STATUS_LABEL[j.status]}</span>;
}

export function LinkmapPanel({ projectId }: { projectId: string }) {
  const project = useLiveQuery(() => db.project.get(projectId), [projectId]);
  const items = useLiveQuery(() => db.linkPlanItem.where("projectId").equals(projectId).toArray(), [projectId]);
  const wide = useMediaQuery(TABLE_MEDIA);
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
  const label = React.useCallback(
    (j: LmJob) => {
      if (j.kind === "score_page") return j.subject.pageUrl ?? "";
      if (j.kind === "gbp_decide") return `Keyword: ${j.subject.keyword ?? ""}`;
      const it = items?.find((i) => i.id === j.subject.itemId);
      return it ? `${it.anchorText || "(no anchor)"} → ${it.targetPage}${j.subject.stage ? ` (${j.subject.stage})` : ""}` : (j.subject.itemId ?? "");
    },
    [items],
  );
  /** The line under a job's name: why it failed, when it will be tried again, or what it is about. */
  const detail = React.useCallback(
    (j: LmJob) => {
      if (j.error && j.status === "failed") return "LinkMap couldn't finish this. Retry it, or look at LinkMap on the Mac.";
      if (j.status === "queued" && j.notBefore && j.notBefore > Date.now()) return `Trying again in ${Math.max(1, Math.round((j.notBefore - Date.now()) / 60_000))} min (attempt ${j.attempts} failed).`;
      return label(j);
    },
    [label],
  );
  const counts = queue?.counts;
  const jobs = queue?.jobs ?? [];
  const shownJobs = jobs.slice(0, 20);
  const showQueue = (open || (!on && jobs.length > 0)) && jobs.length > 0;
  // "3 done, 1 waiting"; only a failure gets a mark of its own.
  const summary = counts ? (["queued", "claimed", "done"] as const).filter((s) => counts[s] > 0).map((s) => `${counts[s]} ${STATUS_LABEL[s].toLowerCase()}`).join(", ") : "";

  const actionOf = (j: LmJob) =>
    j.status === "queued" || j.status === "claimed" ? (
      <Button size="xs" variant="outline" disabled={busy === j.id} onClick={() => void act("cancel", j.id)}>
        Cancel
      </Button>
    ) : j.status === "failed" || j.status === "cancelled" ? (
      <Button size="xs" variant="outline" disabled={busy === j.id} onClick={() => void act("retry", j.id)}>
        Retry
      </Button>
    ) : null;

  const columns = React.useMemo<ColumnDef<LmJob, unknown>[]>(
    () => [
      {
        id: "job",
        header: "Job",
        size: COL_W.primary,
        accessorFn: (j) => JOB_LABEL[j.kind],
        cell: ({ row }) => (
          <div className="min-w-0">
            <div className="truncate font-medium">{JOB_LABEL[row.original.kind]}</div>
            <div className="truncate text-[11px] text-muted-foreground" title={label(row.original)}>
              {detail(row.original)}
            </div>
          </div>
        ),
        meta: { label: "Job" } satisfies ColumnMetaRL,
      },
      {
        id: "status",
        header: "Status",
        size: COL_W.status,
        accessorFn: (j) => STATUS_LABEL[j.status],
        cell: ({ row }) => <JobState j={row.original} />,
        meta: { label: "Status" } satisfies ColumnMetaRL,
      },
      {
        id: "when",
        header: "When",
        size: COL_W.number,
        accessorFn: (j) => j.finishedAt ?? j.createdAt,
        cell: ({ row }) => <span className="text-xs text-muted-foreground">{fmtAgo(row.original.finishedAt ?? row.original.createdAt)}</span>,
        meta: { label: "When", align: "right" } satisfies ColumnMetaRL,
      },
      {
        id: "action",
        header: "",
        size: COL_W.status,
        enableSorting: false,
        accessorFn: (j) => j.id,
        cell: ({ row }) => actionOf(row.original) ?? <span className="text-muted-foreground">—</span>,
        meta: { label: "Action", exportSkip: true } satisfies ColumnMetaRL,
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [label, detail, busy, projectId],
  );

  return (
    <>
      <Card className="space-y-3 p-4" role="region" aria-label="LinkMap">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Send className={cn(ICON.card, "text-muted-foreground")} aria-hidden />
          <h3 className="text-sm font-semibold">LinkMap</h3>
          <CheckRow checked={on || confirm} disabled={!project} onChange={(v) => void setSwitch(v)} label="Send to LinkMap" />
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
            <span className="ml-auto flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {summary || (counts.failed > 0 ? "" : "No jobs yet")}
              {counts.failed > 0 && <Chip variant="bad">{counts.failed} failed</Chip>}
            </span>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          {on
            ? "On. LinkMap does this on the Mac: it scores what changes and posts the result here. Jobs wait while the Mac is off. RankLens spends nothing."
            : "Off: nothing is queued for this client. Turn it on and LinkMap scores its planned links, live links and target pages, starting from what changes after that."}
        </p>
        {error && (
          <Note tone="bad">
            <span title={error}>LinkMap didn't answer. Try again in a minute.</span>
          </Note>
        )}
        {note && <Note tone="good">{note}</Note>}
        {on && (
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => void act("scan")} disabled={busy === "scan"}>
              {busy === "scan" && <Loader2 className="animate-spin" aria-hidden />}Check for changes now
            </Button>
            {jobs.length > 0 && (
              <Button type="button" size="sm" variant="link" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
                {open ? "Hide the queue" : `Show the queue (${jobs.length})`}
              </Button>
            )}
          </div>
        )}
      </Card>
      {showQueue &&
        (wide ? (
          <TableFrame rows={shownJobs.length} density="twoLine">
            <DataTable<LmJob> data={shownJobs} columns={columns} getRowId={(j) => j.id} searchText={(j) => `${JOB_LABEL[j.kind]} ${STATUS_LABEL[j.status]} ${label(j)}`} searchPlaceholder="Search the queue…" density="twoLine" />
          </TableFrame>
        ) : (
          <PhoneCards
            rows={shownJobs}
            getId={(j) => j.id}
            title={(j) => (
              <div className="min-w-0">
                <div className="font-medium">{JOB_LABEL[j.kind]}</div>
                <div className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{detail(j)}</div>
              </div>
            )}
            stats={(j) => [
              { label: "Status", value: <JobState j={j} /> },
              { label: "When", value: fmtAgo(j.finishedAt ?? j.createdAt) },
              { label: "Action", value: actionOf(j) },
            ]}
          />
        ))}
    </>
  );
}

/** The panel and, beneath it, the site plan's cards. */
export function LinkmapWithSitePlan({ projectId }: { projectId: string }) {
  const project = useLiveQuery(() => db.project.get(projectId), [projectId]);
  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <LinkmapPanel projectId={projectId} />
      </div>
      <SitePlan projectId={projectId} on={!!project?.linkmapSync?.on} />
    </div>
  );
}
