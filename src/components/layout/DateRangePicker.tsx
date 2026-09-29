// ---------------------------------------------------------------------------
// Top-bar GSC date-range picker.
//
// Shown for GSC-connected projects. With the server's lifetime store (the
// normal case), picking a range just selects it: the views ask the server to
// sum those days, and NOTHING is stored — no snapshot, no copy. Without the
// store (local dev, an older server) it falls back to the old behaviour of
// pulling the range from the API into a snapshot.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Calendar, ChevronsUpDown, Loader2, Check } from "lucide-react";
import { db } from "@/lib/db";
import { useAppState } from "@/store/appState";
import { RANGE_PRESETS, rangeForDays, ensureRangeSnapshot, todayIso } from "@/lib/gsc/range";
import { isRangeId, rangeId, resolveRange, syncClient, useLiveGsc } from "@/lib/gsc/live";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function DateRangePicker() {
  const { projectId, activeSnapshotId, setActiveSnapshotId } = useAppState();
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const stored = useLiveQuery(
    () => (activeSnapshotId && !isRangeId(activeSnapshotId) ? db.snapshot.get(activeSnapshotId) : undefined),
    [activeSnapshotId],
  );
  const { mode, client } = useLiveGsc(projectId);
  const live = mode === "live";
  const firstDay = client?.stored?.firstDay ?? null;
  const activeRange = isRangeId(activeSnapshotId) ? resolveRange(activeSnapshotId, firstDay) : null;
  // One shape for the label and the custom inputs, whichever kind is active.
  const active = activeRange ? { rangeStart: activeRange.start, rangeEnd: activeRange.end } : stored;
  const neverSynced = live && !client?.stored?.daysWithData;

  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState("");
  const [error, setError] = React.useState("");
  // custom range inputs (default to the active snapshot's range or last 3 months)
  const [customStart, setCustomStart] = React.useState("");
  const [customEnd, setCustomEnd] = React.useState("");

  React.useEffect(() => {
    if (active?.rangeStart && active?.rangeEnd) {
      setCustomStart(active.rangeStart);
      setCustomEnd(active.rangeEnd);
    } else if (!customStart) {
      const r = rangeForDays(90);
      setCustomStart(r.startDate);
      setCustomEnd(r.endDate);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.rangeStart, active?.rangeEnd]);

  const siteUrl = project?.gscProperty;
  // The client on screen now, readable once Search Console answers.
  const currentProject = React.useRef(projectId);
  currentProject.current = projectId;

  /** Live: select the range. Nothing is fetched until a view asks, nothing is stored. */
  function select(id: string): void {
    setActiveSnapshotId(id);
    setOpen(false);
  }

  async function syncNow(): Promise<void> {
    if (!projectId) return;
    const forProject = projectId;
    setBusy(true);
    setError("");
    setMsg("Syncing 16 months…");
    try {
      await syncClient(forProject, (m) => setMsg(m));
      // A first sync takes minutes: select its range only if that client is
      // still the one on screen.
      if (currentProject.current !== forProject) return;
      select(rangeId(forProject, { kind: "last", days: 28 }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setMsg("");
    }
  }

  async function apply(startDate: string, endDate: string): Promise<void> {
    if (live && projectId) {
      select(rangeId(projectId, { kind: "fixed", start: startDate, end: endDate }));
      return;
    }
    if (!project || !siteUrl) return;
    setBusy(true);
    setError("");
    setMsg("Loading GSC data…");
    try {
      const id = await ensureRangeSnapshot(project, siteUrl, startDate, endDate, (_p, m) => setMsg(m));
      // Switched client while the range loaded: the snapshot is saved for the
      // client it was fetched for, but must not become the one on screen now.
      if (currentProject.current !== project.id) return;
      setActiveSnapshotId(id);
      setOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setMsg("");
    }
  }

  const label =
    activeRange?.spec.kind === "all"
      ? `All history · ${activeRange.start} → ${activeRange.end}`
      : active?.rangeStart && active?.rangeEnd
        ? `${active.rangeStart} → ${active.rangeEnd}`
        : "Pick a date range";
  // Counted inclusively, as rangeForDays() builds them: a 7-day preset runs
  // from 6 days ago through today. Counting the gap instead left every preset
  // of 14 days or fewer (tolerance 0) permanently unticked.
  const activeDays = active?.rangeStart && active?.rangeEnd ? daysBetween(active.rangeStart, active.rangeEnd) + 1 : null;

  return (
    <DropdownMenu.Root open={open} onOpenChange={(v) => !busy && setOpen(v)}>
      <DropdownMenu.Trigger asChild>
        {/* Tighter on a phone, chevron dropped: at 189px it pushed the top
            bar's Import button off a 375px screen once the header gained the
            Claude activity icon. The calendar still says what this is. */}
        <button
          className="flex h-9 shrink-0 items-center gap-1.5 rounded-lg border bg-card px-2.5 text-sm shadow-sm transition-colors hover:bg-accent disabled:opacity-60 sm:gap-2 sm:px-3"
          disabled={busy}
          title="Choose the date range for Keywords & Pages (queries Google Search Console)"
        >
          {busy ? (
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" />
          ) : (
            <Calendar className="h-4 w-4 shrink-0 text-muted-foreground" />
          )}
          {/* On a phone the year goes (09-02 → 09-29) and the text is smaller:
              the "vs previous period" button beside it pushed Import 19px
              off a 375px screen again. The full range is in the menu. */}
          <span className="max-w-[5.5rem] truncate text-xs sm:hidden">{busy ? msg || "Loading…" : label.replace(/\b\d{4}-(?=\d{2}-\d{2})/g, "")}</span>
          <span className="hidden max-w-[22rem] truncate sm:inline">{busy ? msg || "Loading…" : label}</span>
          <ChevronsUpDown className="hidden h-4 w-4 text-muted-foreground sm:block" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={6}
          className="z-50 w-72 rounded-lg border bg-popover p-1 text-popover-foreground shadow-md"
        >
          <div className="px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            Date range
          </div>
          {RANGE_PRESETS.map((p) => {
            // Tolerance scales with the window: +/-2 days is right for 28d and
            // longer, but it would make 1d, 3d and 7d indistinguishable.
            const tol = p.days <= 14 ? 0 : 2;
            const isActive = activeRange
              ? activeRange.spec.kind === "last" && activeRange.spec.days === p.days
              : activeDays !== null && Math.abs(activeDays - p.days) <= tol;
            return (
              <DropdownMenu.Item
                key={p.key}
                onSelect={(e) => {
                  e.preventDefault();
                  if (live && projectId) return select(rangeId(projectId, { kind: "last", days: p.days }));
                  const r = rangeForDays(p.days);
                  void apply(r.startDate, r.endDate);
                }}
                className={cn(
                  "flex cursor-pointer items-center justify-between rounded-md px-2 py-1.5 text-sm outline-none hover:bg-accent",
                  isActive && "bg-accent",
                )}
              >
                <span className="flex min-w-0 flex-col">
                  <span>{p.label}</span>
                  {p.showDates ? (
                    <span className="text-[10px] tabular-nums text-muted-foreground">
                      {(() => {
                        const r = rangeForDays(p.days);
                        return r.startDate === r.endDate ? r.endDate : `${r.startDate} → ${r.endDate}`;
                      })()}
                    </span>
                  ) : null}
                </span>
                {isActive && <Check className="h-3.5 w-3.5 shrink-0 text-primary" />}
              </DropdownMenu.Item>
            );
          })}

          {live && projectId && (
            <DropdownMenu.Item
              onSelect={(e) => {
                e.preventDefault();
                select(rangeId(projectId, { kind: "all" }));
              }}
              className={cn(
                "flex cursor-pointer items-center justify-between rounded-md px-2 py-1.5 text-sm outline-none hover:bg-accent",
                activeRange?.spec.kind === "all" && "bg-accent",
              )}
            >
              <span className="flex min-w-0 flex-col">
                <span>All stored history</span>
                {firstDay && <span className="text-[10px] tabular-nums text-muted-foreground">since {firstDay}</span>}
              </span>
              {activeRange?.spec.kind === "all" && <Check className="h-3.5 w-3.5 shrink-0 text-primary" />}
            </DropdownMenu.Item>
          )}

          <p className="px-2 pb-1 text-[10px] leading-snug text-muted-foreground">
            Every window ends today. Google is still filling today in, so the
            newest day can rise after a later sync.
          </p>

          {neverSynced && (
            <div className="mx-2 mb-1 rounded-md border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-800">
              This client&apos;s Search Console data isn&apos;t synced yet.
              <Button size="sm" className="mt-1.5 w-full" disabled={busy} onClick={() => void syncNow()}>
                Sync 16 months
              </Button>
            </div>
          )}

          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          <div className="px-2 py-1.5">
            <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              Custom range
            </div>
            <div className="flex items-center gap-1.5">
              <Input
                type="date"
                value={customStart}
                min={live ? (firstDay ?? undefined) : undefined}
                max={customEnd || todayIso()}
                onChange={(e) => setCustomStart(e.target.value)}
                className="h-8 text-xs"
              />
              <span className="text-muted-foreground">→</span>
              <Input
                type="date"
                value={customEnd}
                max={todayIso()}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="h-8 text-xs"
              />
            </div>
            <Button
              size="sm"
              className="mt-2 w-full"
              disabled={busy || !customStart || !customEnd || customStart > customEnd}
              onClick={() => void apply(customStart, customEnd)}
            >
              Apply range
            </Button>
          </div>

          {error && <p className="px-2 py-1.5 text-xs text-destructive">{error}</p>}
          <p className="px-2 pb-1 pt-0.5 text-[11px] leading-tight text-muted-foreground">
            {live
              ? `Summed from the days stored on the server${firstDay ? ` (since ${firstDay})` : ""}. Nothing is copied or saved.`
              : "Queries Google Search Console. Ranges you've loaded before open instantly."}
          </p>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
}
