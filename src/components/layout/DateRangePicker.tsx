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
import { Field } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { cn } from "@/lib/utils";
import { fmtDate, fmtRange } from "@/lib/ui/format";

/** "1 Sep – 28 Sep 2026"; one day alone reads "28 Sep 2026". */
function rangeWords(start: string, end: string): string {
  return start === end ? fmtDate(end) : fmtRange(start, end);
}

/** The phone's short form: no year ("2 Sep – 29 Sep"). The full range is in the menu. */
function shortRange(start: string, end: string): string {
  const day = (d: string) => fmtDate(d).slice(0, -5);
  return start === end ? day(end) : `${day(start)} – ${day(end)}`;
}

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
      console.error("[ranklens] Search Console sync failed:", e);
      setError("The sync did not finish. Try again in a minute.");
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
    setMsg("Loading Search Console data…");
    try {
      const id = await ensureRangeSnapshot(project, siteUrl, startDate, endDate, (_p, m) => setMsg(m));
      // Switched client while the range loaded: the snapshot is saved for the
      // client it was fetched for, but must not become the one on screen now.
      if (currentProject.current !== project.id) return;
      setActiveSnapshotId(id);
      setOpen(false);
    } catch (e) {
      console.error("[ranklens] Search Console range failed:", e);
      setError("Could not load that range. Try again in a minute.");
    } finally {
      setBusy(false);
      setMsg("");
    }
  }

  const label =
    activeRange?.spec.kind === "all"
      ? `All history · ${rangeWords(activeRange.start, activeRange.end)}`
      : active?.rangeStart && active?.rangeEnd
        ? rangeWords(active.rangeStart, active.rangeEnd)
        : "Pick a date range";
  // The phone's label: no year, and "All history" alone.
  const shortLabel =
    activeRange?.spec.kind === "all"
      ? "All history"
      : active?.rangeStart && active?.rangeEnd
        ? shortRange(active.rangeStart, active.rangeEnd)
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
        <Button
          variant="outline"
          className="shrink-0 gap-1.5 px-2.5 font-normal sm:gap-2 sm:px-3"
          disabled={busy}
          title="Choose the date range for Search Console keywords and Pages"
          aria-label={`Date range: ${label}`}
        >
          {busy ? <Loader2 className="animate-spin text-primary" /> : <Calendar className="text-muted-foreground" />}
          {/* On a phone the year goes ("2 Sep – 29 Sep") and the text is smaller:
              the "vs previous period" button beside it pushed Import 19px
              off a 375px screen again. The full range is in the menu. */}
          <span className="max-w-[5.5rem] truncate text-xs sm:hidden">{busy ? msg || "Loading…" : shortLabel}</span>
          <span className="hidden max-w-[22rem] truncate sm:inline">{busy ? msg || "Loading…" : label}</span>
          <ChevronsUpDown className="hidden text-muted-foreground sm:block" />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={6}
          className="z-50 w-72 rounded-lg border bg-popover p-1 text-popover-foreground shadow-md"
        >
          <div className="px-2 py-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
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
                    <span className="text-[11px] tabular-nums text-muted-foreground">
                      {(() => {
                        const r = rangeForDays(p.days);
                        return rangeWords(r.startDate, r.endDate);
                      })()}
                    </span>
                  ) : null}
                </span>
                {isActive && <Check className="h-4 w-4 shrink-0 text-primary" />}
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
                {firstDay && <span className="text-[11px] tabular-nums text-muted-foreground">since {fmtDate(firstDay)}</span>}
              </span>
              {activeRange?.spec.kind === "all" && <Check className="h-4 w-4 shrink-0 text-primary" />}
            </DropdownMenu.Item>
          )}

          <p className="px-2 pb-1 text-xs leading-snug text-muted-foreground">
            Every window ends today. Google is still filling today in, so the
            newest day can rise after a later sync.
          </p>

          {neverSynced && (
            <Note
              tone="warning"
              className="mx-2 mb-1"
              actions={
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void syncNow()}>
                  Sync 16 months
                </Button>
              }
            >
              This client&apos;s Search Console data isn&apos;t synced yet.
            </Note>
          )}

          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          <div className="px-2 py-1.5">
            <div className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Custom range
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Field label="From">
                <Input
                  type="date"
                  value={customStart}
                  min={live ? (firstDay ?? undefined) : undefined}
                  max={customEnd || todayIso()}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="px-2"
                />
              </Field>
              <Field label="To">
                <Input
                  type="date"
                  value={customEnd}
                  max={todayIso()}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="px-2"
                />
              </Field>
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

          {error && (
            <Note tone="bad" className="mx-2 my-1">
              {error}
            </Note>
          )}
          <p className="px-2 pb-1 pt-0.5 text-xs leading-tight text-muted-foreground">
            {live
              ? `Summed from the days stored on the server${firstDay ? ` (since ${fmtDate(firstDay)})` : ""}. Nothing is copied or saved.`
              : "Asks Search Console for the range. Ranges you've loaded before open instantly."}
          </p>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
}
