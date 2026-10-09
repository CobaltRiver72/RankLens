import { useLiveQuery } from "dexie-react-hooks";
import { Upload, Calendar, ChevronsUpDown, Command as CommandIcon, GitCompareArrows, Menu, Bot } from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { db } from "@/lib/db";
import { useAppState } from "@/store/appState";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { resolveCompareId } from "@/lib/useData";
import { DateRangePicker } from "@/components/layout/DateRangePicker";
import { TopbarLogChange } from "@/components/LogChange";
import { isRangeId, rangeId, resolveRange, previousPeriod, sameLastYear } from "@/lib/gsc/live";

function snapLabel(label: string, start?: string, end?: string) {
  if (start && end) return `${label} · ${start} → ${end}`;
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
  } = useAppState();

  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const snapshots =
    useLiveQuery(
      () => (projectId ? db.snapshot.where("projectId").equals(projectId).toArray() : []),
      [projectId],
    ) ?? [];
  snapshots.sort((a, b) => b.importedAt - a.importedAt);

  const active = snapshots.find((s) => s.id === activeSnapshotId);
  const compare = snapshots.find((s) => s.id === compareSnapshotId);
  // Label the comparison the views ACTUALLY make. An explicit pick that shares
  // days with the active snapshot is refused (see resolveCompareId) and the
  // automatic one used instead — and the button still said "vs <the refused
  // one>", so every delta on screen was against something else than it named.
  const usedCompareId = resolveCompareId(snapshots, activeSnapshotId, compareSnapshotId);
  const usedCompare = snapshots.find((s) => s.id === usedCompareId);
  const compareRefused = !!compareSnapshotId && usedCompareId !== compareSnapshotId;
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
          <Menu className="h-5 w-5" />
        </Button>
      )}
      {/* Command / search trigger */}
      {/* A 28rem basis, not flex-1: sharing the free space equally with the
          spacer below left it ~375px wide on a 1,440px window, and the
          placeholder broke onto two lines inside a one-line control. */}
      <button
        onClick={onOpenCommand}
        aria-label="Search keywords, pages, or jump to a view"
        className="flex h-9 w-9 shrink-0 items-center justify-center gap-2 rounded-lg border bg-background text-sm text-muted-foreground shadow-sm transition-colors hover:bg-accent sm:w-auto sm:min-w-0 sm:max-w-md sm:shrink sm:grow sm:basis-[28rem] sm:justify-start sm:px-3"
      >
        <CommandIcon className="h-4 w-4 shrink-0" />
        <span className="hidden truncate sm:inline">Search keywords, pages, or jump to a view…</span>
        <kbd className="ml-auto hidden shrink-0 rounded border bg-muted px-1.5 py-0.5 text-[10px] font-medium sm:inline">⌘K</kbd>
      </button>

      <div className="flex-1" />

      {/* GSC projects: live date-range picker. File projects: snapshot dropdown. */}
      {isGsc && <DateRangePicker />}

      {/* Active snapshot selector (file-import projects) */}
      {!isGsc && (
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <button
            className="flex h-9 min-w-0 items-center gap-2 rounded-lg border bg-card px-3 text-sm shadow-sm transition-colors hover:bg-accent"
            disabled={snapshots.length === 0}
          >
            <Calendar className="h-4 w-4 text-muted-foreground" />
            {/* Room for "April 2024 · 2024-04-01 → 2024-04-30" in full; 16rem cut it mid-date. */}
            <span className="max-w-[8rem] truncate sm:max-w-[22rem]">
              {active ? snapLabel(active.label, active.rangeStart, active.rangeEnd) : "No snapshot"}
            </span>
            <ChevronsUpDown className="h-4 w-4 text-muted-foreground" />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="end"
            sideOffset={6}
            className="z-50 max-h-80 min-w-[18rem] overflow-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-md scrollbar-thin"
          >
            <div className="px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              Active snapshot
            </div>
            {snapshots.length === 0 && (
              <div className="px-2 py-2 text-sm text-muted-foreground">No snapshots yet.</div>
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
                    {s.rangeStart} → {s.rangeEnd}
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
            <button className="flex h-9 shrink-0 items-center gap-2 rounded-lg border bg-card px-2.5 text-sm shadow-sm transition-colors hover:bg-accent sm:px-3">
              <GitCompareArrows className="h-4 w-4 text-muted-foreground" />
              <span
                className="hidden max-w-[12rem] truncate sm:inline"
                title={
                  compareRefused
                    ? `${compare?.label ?? "That snapshot"} shares days with the active one, so the automatic comparison is used instead.`
                    : undefined
                }
              >
                {compareLabel}
              </span>
            </button>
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
                Auto (previous snapshot)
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

      {/* Log a change: two clicks from any screen (components/LogChange.tsx). */}
      {projectId && <TopbarLogChange />}

      {/* Claude activity: what Claude wrote through the MCP, and where it landed.
          Icon only, in the header rather than the sidebar: it is something to
          glance at from any screen, not a place the work is done. */}
      <Button
        variant="ghost"
        size="icon"
        onClick={() => setView(projectId ? "activity" : "fleetactivity")}
        aria-label="Claude activity"
        title="Claude activity: what Claude created or changed"
        aria-pressed={view === "activity" || view === "fleetactivity"}
        className={cn("h-8 w-8 shrink-0", (view === "activity" || view === "fleetactivity") && "bg-accent text-foreground")}
      >
        <Bot className="h-4 w-4" />
      </Button>

      <Button size="sm" className="shrink-0" onClick={() => setView("imports")} aria-label="Import">
        <Upload className="h-4 w-4" /> <span className="hidden sm:inline">Import</span>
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
    { id: null, label: "Previous period", dates: `${prev.start} → ${prev.end}`, on: !isYear },
    { id: yearId, label: "Same period last year", dates: `${year.start} → ${year.end}`, on: isYear },
  ];
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button className="flex h-9 shrink-0 items-center gap-2 rounded-lg border bg-card px-2.5 text-sm shadow-sm transition-colors hover:bg-accent sm:px-3">
          <GitCompareArrows className="h-4 w-4 text-muted-foreground" />
          <span className="hidden max-w-[12rem] truncate sm:inline">{isYear ? "vs last year" : "vs previous period"}</span>
        </button>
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
