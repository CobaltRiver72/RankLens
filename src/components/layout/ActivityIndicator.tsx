// ---------------------------------------------------------------------------
// The top bar's activity circle (2026-10-19: "I said Claude please set up the tracking for Precision and there's no way I can see what
// is being set up or in progress… maybe a progress bar or circle where I can see something is going on").
// - Quiet when nothing runs; a turning circle with a count while something does: Google checks being collected (N of M), a paid run
//   (Check now, a map grid scan, Claude's tools, the schedule), or Claude changing this client (the last 3 minutes).
// - A click opens what is running (with progress), what Claude changed in the last 30 minutes (→ the Change Log), and how often each
//   automatic check runs for this client (→ Market's "What is measured").
// It asks the server every 8 s while something runs or the panel is open, else every 45 s, and not at all while the tab is hidden.
// ---------------------------------------------------------------------------

import * as React from "react";
import * as Popover from "@radix-ui/react-popover";
import { useLiveQuery } from "dexie-react-hooks";
import { Activity, ArrowRight, Bot, Loader2 } from "lucide-react";
import { db } from "@/lib/db";
import { useAppState } from "@/store/appState";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";
import { fmtAgo, fmtTime } from "@/lib/ui/format";
import { useOwnerZone } from "@/lib/ui/useOwnerZone";
import { fetchActivity, isBusy, scheduleLines, WHO_LABEL, type ActivityNow, type RunningItem } from "@/lib/activity/now";

const FAST_MS = 8_000;
const SLOW_MS = 45_000;

function useActivity(projectId: string | null, open: boolean) {
  const [data, setData] = React.useState<ActivityNow | null>(null);
  const [failed, setFailed] = React.useState(false);
  const busy = isBusy(data);
  React.useEffect(() => {
    let stop = false;
    let timer: number | undefined;
    const ctl = new AbortController();
    const tick = async () => {
      if (document.visibilityState === "visible") {
        try {
          const next = await fetchActivity(projectId, ctl.signal);
          if (!stop) {
            setData(next);
            setFailed(false);
          }
        } catch {
          if (!stop && !ctl.signal.aborted) setFailed(true);
        }
      }
      if (!stop) timer = window.setTimeout(tick, open || busy ? FAST_MS : SLOW_MS);
    };
    void tick();
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        window.clearTimeout(timer);
        void tick();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stop = true;
      ctl.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // A new client starts fresh; open/busy change the pace.
  }, [projectId, open, busy]);
  // Another client's answer is never shown under this one.
  React.useEffect(() => setData(null), [projectId]);
  return { data, failed };
}

export function ActivityIndicator() {
  const { projectId, setView, setScreenTab } = useAppState();
  const [open, setOpen] = React.useState(false);
  const { data, failed } = useActivity(projectId, open);
  const zone = useOwnerZone();
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const trackedCount = useLiveQuery(() => (projectId ? db.trackedKeyword.where("projectId").equals(projectId).filter((k) => k.status === "active").count() : 0), [projectId]) ?? 0;
  const busy = isBusy(data);
  const count = (data?.running.length ?? 0) + (data && data.claude.lastAt != null && Date.now() - data.claude.lastAt < 3 * 60_000 ? 1 : 0);
  const lines = project ? scheduleLines(project, trackedCount) : [];
  const go = (fn: () => void) => {
    setOpen(false);
    fn();
  };

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className={cn("relative shrink-0", busy && "text-primary")}
          aria-label={busy ? `${count} thing${count === 1 ? "" : "s"} running. Open what's going on.` : "Nothing running. Open what's going on."}
          title={busy ? "Something is running: click to see what" : "What's going on: running work, Claude's changes, the schedules"}
        >
          {busy ? <Loader2 className="animate-spin" /> : <Activity className="text-muted-foreground" />}
          {busy && count > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold leading-none text-primary-foreground">
              {count}
            </span>
          )}
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={8} collisionPadding={8} className="z-50 w-[22rem] max-w-[calc(100vw-1rem)] rounded-xl border bg-popover p-0 text-popover-foreground shadow-md">
          <div className="max-h-[70vh] overflow-y-auto scrollbar-thin">
            <Part title="Running now">
              {!data ? (
                <p className="text-xs text-muted-foreground">{failed ? "Couldn't read what's running. Trying again." : "Reading…"}</p>
              ) : data.running.length === 0 ? (
                <p className="text-xs text-muted-foreground">Nothing is running right now.</p>
              ) : (
                <ul className="space-y-3">
                  {data.running.map((r, i) => (
                    <RunningRow key={`${r.kind}-${r.client}-${r.startedAt}-${i}`} r={r} here={r.client === projectId} />
                  ))}
                </ul>
              )}
            </Part>

            {projectId && (
              <Part
                title="Claude, last 30 minutes"
                action={
                  <Button variant="link" size="sm" className="h-auto px-0" onClick={() => go(() => setView("timeline") && setScreenTab("log", { quiet: true }))}>
                    Change Log <ArrowRight />
                  </Button>
                }
              >
                {!data ? null : data.claude.count === 0 ? (
                  <p className="text-xs text-muted-foreground">No changes by Claude on this client in the last 30 minutes.</p>
                ) : (
                  <>
                    <p className="mb-2 flex items-center gap-1.5 text-xs">
                      <Bot className="h-3.5 w-3.5 text-primary" aria-hidden />
                      {data.claude.count} change{data.claude.count === 1 ? "" : "s"}, the last {fmtAgo(data.claude.lastAt!)}
                    </p>
                    <ul className="space-y-1">
                      {data.claude.items.map((e, i) => (
                        <li key={`${e.at}-${i}`} className="flex gap-2 text-xs">
                          <span className="w-16 shrink-0 tabular-nums text-muted-foreground">{fmtTime(e.at, { tz: zone, label: false })}</span>
                          <span className="min-w-0 flex-1 truncate" title={e.title}>
                            {e.title}
                            {e.count ? ` (${e.count})` : ""}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </Part>
            )}

            {project && (
              <Part
                title={`How often ${project.name} is checked`}
                action={
                  <Button variant="link" size="sm" className="h-auto px-0" onClick={() => go(() => setView("market"))}>
                    Market <ArrowRight />
                  </Button>
                }
              >
                <ul className="space-y-1">
                  {lines.map((l) => (
                    <li key={l.label} className="flex items-baseline justify-between gap-3 text-xs">
                      <span className="text-muted-foreground">{l.label}</span>
                      <span className={cn("text-right", !l.on && "text-muted-foreground")}>{l.value}</span>
                    </li>
                  ))}
                </ul>
              </Part>
            )}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function Part({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="border-b px-4 py-3 last:border-b-0">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

function RunningRow({ r, here }: { r: RunningItem; here: boolean }) {
  const pct = r.progress && r.progress.total > 0 ? Math.min(100, Math.round((r.progress.done / r.progress.total) * 100)) : null;
  return (
    <li className="space-y-1">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="min-w-0 truncate font-medium" title={r.label}>
          {r.label}
        </span>
        <span className="shrink-0 text-muted-foreground">{fmtAgo(r.startedAt)}</span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        {!here && r.clientName && <Chip>{r.clientName}</Chip>}
        {!here && !r.client && <Chip>All clients</Chip>}
        {r.source && <span>{WHO_LABEL[r.source] ?? r.source}</span>}
        {r.progress ? (
          <span className="tabular-nums">
            {r.progress.done} of {r.progress.total} checked
          </span>
        ) : (
          <span className="tabular-nums">
            {r.checks ?? 0} check{r.checks === 1 ? "" : "s"} so far{r.charged ? ` · $${r.charged.toFixed(2)}` : ""}
          </span>
        )}
      </div>
      {r.progress && <Progress value={pct ?? 0} label={`${r.label}: ${r.progress.done} of ${r.progress.total} checked`} />}
    </li>
  );
}
