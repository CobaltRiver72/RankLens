import { useLiveQuery } from "dexie-react-hooks";
import { Upload, Calendar, ChevronsUpDown, Command as CommandIcon, GitCompareArrows, Menu, History } from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { db } from "@/lib/db";
import { useAppState } from "@/store/appState";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { fmtRange } from "@/lib/ui/format";
import { resolveCompareId } from "@/lib/useData";
import { DateRangePicker } from "@/components/layout/DateRangePicker";
import { HeaderClock } from "@/components/layout/HeaderClock";
import { ActivityIndicator } from "@/components/layout/ActivityIndicator";
import { TopbarLogChange } from "@/components/LogChange";
import { isRangeId, rangeId, resolveRange, previousPeriod, sameLastYear } from "@/lib/gsc/live";

function snapLabel(label: string, start?: string, end?: string) {
  if (start && end) return `${label} · ${fmtRange(start, end)}`;
  return label;
}

export function Topbar({ onOpenCommand, onOpenNav }: { onOpenCommand: () => void; onOpenNav?: () => void }) {
  const {
    projectId,
    activeSnapshotId,
    compareSnapshotId,
    setActiveSnapshotId,
    setCompareSnapshotId,
    setView,
    view,
    screenTab,
    setScreenTab,
  } = useAppState();

  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const snapshotRows =
    useLiveQuery(
      () => (projectId ? db.snapshot.where("projectId").equals(projectId).toArray() : []),
      [projectId],
    ) ?? [];
  // A copy: sorting the live query's own array in place changed it under every other reader.
  const snapshots = [...snapshotRows].sort((a, b) => b.importedAt - a.importedAt);

  const active = snapshots.find((s) => s.id === activeSnapshotId);
  const compare = snapshots.find((s) => s.id === compareSnapshotId);
  // Label the comparison the views ACTUALLY make. An explicit pick that shares
  // days with the active snapshot is refused (see resolveCompareId) and the
  // automatic one used instead — and the button still said "vs <the refused
  // one>", so every delta on screen was against something else than it named.
  const usedCompareId = resolveCompareId(snapshots, activeSnapshotId, compareSnapshotId);
  const usedCompare = snapshots.find((s) => s.id === usedCompareId);
  const compareRefused = !!compareSnapshotId && usedCompareId !== compareSnapshotId;
  const compareRefusedTitle = `${compare?.label ?? "That period"} shares days with the open one, so the automatic comparison is used instead.`;
  const compareLabel = usedCompare
    ? `vs ${usedCompare.label}${compareSnapshotId && !compareRefused ? "" : " (auto)"}`
    : "vs (nothing comparable)";

  // GSC-connected projects get a live date-range picker (any window → API query);
  // file-import projects keep the snapshot dropdown (fixed per-import ranges).
  const isGsc = !!project?.gscProperty;

  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b bg-card/60 px-3 sm:gap-3 sm:px-4">
      {/* The sidebar is a drawer below md (see App.tsx). */}
      {onOpenNav && (
        <Button variant="ghost" size="icon" className="shrink-0 md:hidden" onClick={onOpenNav} aria-label="Open navigation">
          <Menu />
        </Button>
      )}
      {/* Command / search trigger */}
      {/* A 28rem basis, not flex-1: sharing the free space equally with the
          spacer below left it ~375px wide on a 1,440px window, and the
          placeholder broke onto two lines inside a one-line control. */}
      <Button
        variant="outline"
        onClick={onOpenCommand}
        aria-label="Search keywords, pages, or jump to a view"
        title="Search keywords, pages, or jump to a view"
        className="w-9 shrink-0 px-0 font-normal text-muted-foreground xl:w-auto xl:min-w-[11rem] xl:max-w-md xl:shrink xl:grow xl:basis-[28rem] xl:justify-start xl:px-3"
      >
        <CommandIcon />
        <span className="hidden truncate xl:inline">Search or jump to…</span>
        <kbd className="ml-auto hidden shrink-0 rounded-md border bg-muted px-1.5 py-0.5 text-[11px] font-medium xl:inline">⌘K</kbd>
      </Button>

      <div className="flex-1" />

      {/* The time zone the app shows times in (Imports → Keys and tokens → Time zone): the dial always, its words from md up. */}
      {/* Not on a phone: nine controls do not fit a 375 px bar (Import was pushed off the screen). The clock, the compare picker and the Change Log keep their places from 640 px; the Log is also under Timeline. */}
      <div className="hidden sm:block">
        <HeaderClock />
      </div>

      {/* GSC projects: live date-range picker. File projects: snapshot dropdown. */}
      {isGsc && <DateRangePicker />}

      {/* Active snapshot selector (file-import projects) */}
      {!isGsc && (
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <Button variant="outline" className="min-w-0 px-3 font-normal" disabled={snapshots.length === 0} title="The report period every page shows">
            <Calendar className="text-muted-foreground" />
            {/* Room for "April 2024 · 1 Apr – 30 Apr 2024" in full; 16rem cut it mid-date. */}
            <span className="max-w-[8rem] truncate sm:max-w-[22rem]">
              {active ? snapLabel(active.label, active.rangeStart, active.rangeEnd) : "No report period"}
            </span>
            <ChevronsUpDown className="text-muted-foreground" />
          </Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="end"
            sideOffset={6}
            className="z-50 max-h-80 min-w-[18rem] overflow-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-md scrollbar-thin"
          >
            <div className="px-2 py-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Report period
            </div>
            {snapshots.length === 0 && (
              <div className="px-2 py-2 text-sm text-muted-foreground">No report periods yet.</div>
            )}
            {snapshots.map((s) => (
              <DropdownMenu.Item
                key={s.id}
                onSelect={() => setActiveSnapshotId(s.id)}
                className={cn(
                  "cursor-pointer rounded-md px-2 py-1.5 text-sm outline-none hover:bg-accent",
                  s.id === activeSnapshotId && "bg-accent",
                )}
              >
                <div className="font-medium">{s.label}</div>
                {s.rangeStart && (
                  <div className="text-xs text-muted-foreground">
                    {fmtRange(s.rangeStart, s.rangeEnd)}
                  </div>
                )}
              </DropdownMenu.Item>
            ))}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      )}

      {/* Live range: compare against another range — computed on the fly, never stored. */}
      {isRangeId(activeSnapshotId) && <LiveCompare activeId={activeSnapshotId} compareId={compareSnapshotId} onPick={setCompareSnapshotId} />}

      {/* Compare snapshot selector */}
      {!isRangeId(activeSnapshotId) && snapshots.length > 1 && (
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <Button variant="outline" className="hidden shrink-0 px-2.5 font-normal sm:inline-flex sm:px-3" aria-label={compareLabel} title={compareRefused ? compareRefusedTitle : compareLabel}>
              <GitCompareArrows className="text-muted-foreground" />
              <span className="hidden max-w-[12rem] truncate xl:inline">{compareLabel}</span>
            </Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              align="end"
              sideOffset={6}
              className="z-50 max-h-80 min-w-[16rem] overflow-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-md scrollbar-thin"
            >
              <DropdownMenu.Item
                onSelect={() => setCompareSnapshotId(null)}
                className="cursor-pointer rounded-md px-2 py-1.5 text-sm outline-none hover:bg-accent"
              >
                Auto (previous period)
              </DropdownMenu.Item>
              <DropdownMenu.Separator className="my-1 h-px bg-border" />
              {snapshots
                .filter((s) => s.id !== activeSnapshotId)
                .map((s) => (
                  <DropdownMenu.Item
                    key={s.id}
                    onSelect={() => setCompareSnapshotId(s.id)}
                    className={cn(
                      "cursor-pointer rounded-md px-2 py-1.5 text-sm outline-none hover:bg-accent",
                      s.id === compareSnapshotId && "bg-accent",
                    )}
                  >
                    {s.label}
                  </DropdownMenu.Item>
                ))}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      )}

      {/* What is running, what Claude just changed, how often each check runs (ActivityIndicator.tsx). */}
      <ActivityIndicator />

      {/* Log a change: two clicks from any screen (components/LogChange.tsx). */}
      {projectId && <TopbarLogChange />}

      {/* The change Log: everything done on this client, by you and by Claude (Timeline → Log). Icon only, in the header rather than the sidebar:
          it is something to glance at from any screen, not a place the work is done. */}
      <Button
        variant="ghost"
        size="icon"
        onClick={() => {
          if (setView("timeline")) setScreenTab("log", { quiet: true });
        }}
        aria-label="Change Log"
        title="Change Log: what was done on this client, when and by whom"
        aria-pressed={view === "timeline" && screenTab === "log"}
        className={cn("hidden shrink-0 sm:inline-flex", view === "timeline" && screenTab === "log" && "bg-accent text-foreground")}
      >
        <History />
      </Button>

      {/* Outline, not primary: a page keeps its own one primary button (docs/DESIGN-SYSTEM.md §7.1). */}
      <Button variant="outline" className="shrink-0 px-2.5 xl:px-4" onClick={() => setView("imports")} aria-label="Import" title="Import a file">
        <Upload /> <span className="hidden xl:inline">Import</span>
      </Button>
    </header>
  );
}

function LiveCompare({
  activeId,
  compareId,
  onPick,
}: {
  activeId: string;
  compareId: string | null;
  onPick: (id: string | null) => void;
}) {
  const r = resolveRange(activeId);
  if (!r || r.spec.kind === "all") return null;
  const prev = previousPeriod(r);
  const year = sameLastYear(r);
  const yearId = rangeId(r.projectId, { kind: "fixed", start: year.start, end: year.end });
  const isYear = compareId === yearId;
  const options = [
    { id: null, label: "Previous period", dates: fmtRange(prev.start, prev.end), on: !isYear },
    { id: yearId, label: "Same period last year", dates: fmtRange(year.start, year.end), on: isYear },
  ];
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button variant="outline" className="hidden shrink-0 px-2.5 font-normal sm:inline-flex sm:px-3" aria-label={isYear ? "Compare: vs last year" : "Compare: vs previous period"} title="Compare this period with another">
          <GitCompareArrows className="text-muted-foreground" />
          <span className="hidden max-w-[12rem] truncate xl:inline">{isYear ? "vs last year" : "vs previous period"}</span>
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={6}
          className="z-50 min-w-[16rem] rounded-lg border bg-popover p-1 text-popover-foreground shadow-md"
        >
          {options.map((o) => (
            <DropdownMenu.Item
              key={o.label}
              onSelect={() => onPick(o.id)}
              className={cn("cursor-pointer rounded-md px-2 py-1.5 text-sm outline-none hover:bg-accent", o.on && "bg-accent")}
            >
              <div>{o.label}</div>
              <div className="text-xs tabular-nums text-muted-foreground">{o.dates}</div>
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
