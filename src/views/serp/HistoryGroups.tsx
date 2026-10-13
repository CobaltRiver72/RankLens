// ---------------------------------------------------------------------------
// SERP Explorer → History: the stored checks grouped by search (keyword + place + device), one line each with the newest position, the
// map pack position, how it moved, a trend line, when it was last checked, how many checks there are and what they cost together.
// A line opens to every check of that search; one check opens the snapshot (the detail sheet). "Check again" is the existing paid
// CheckAgain (estimate first, second click to spend); nothing here spends anything by itself.
// ---------------------------------------------------------------------------

import * as React from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { CheckAgain } from "@/views/serp/CheckAgain";
import { MiniSpark } from "@/views/rank/columns";
import { checkCost, fmtUsd } from "@/lib/serp/balance";
import { groupChecks, type GroupableCheck, type SerpGroup } from "@/lib/serp/groups";
import { localPackLabel, organicLabel, type SerpRunOutcome } from "@/lib/serp/serpCheck";
import { cn } from "@/lib/utils";

const fmtWhen = (ms: number) => new Date(ms).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const deviceWord = (d: string) => (d === "mobile" ? "Phone" : "Computer");

/** ▲ / ▼ against the check before; nothing when it did not move or there is nothing to compare. */
export function Moved({ by }: { by: number | null }) {
  if (!by) return null;
  return (
    <span className={cn("ml-1 text-xs font-medium tabular-nums", by > 0 ? "text-emerald-600" : "text-red-600")} title="Against the check before">
      {by > 0 ? "▲" : "▼"}
      {Math.abs(by)}
    </span>
  );
}

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <div className="text-sm">{children}</div>
    </div>
  );
}

function googleText(g: SerpGroup): React.ReactNode {
  if (!g.latestGood) return <span className="text-amber-700">Check failed</span>;
  if (g.position == null) return <span className="text-amber-700">{organicLabel(g.latestGood.items, undefined)}</span>;
  if (g.position === 0) return <span className="font-medium text-emerald-700">Snippet</span>;
  return <span className="font-medium tabular-nums text-emerald-700">#{g.position}</span>;
}

function mapText(g: SerpGroup): React.ReactNode {
  if (!g.latestGood) return <span className="text-muted-foreground">—</span>;
  if (g.mapPosition != null) return <span className="font-medium tabular-nums text-emerald-700">#{g.mapPosition}</span>;
  return <span className={g.packShown ? "text-amber-700" : "text-muted-foreground"}>{localPackLabel(g.latestGood.items, undefined)}</span>;
}

function GroupCard({ g, open, onToggle, onOpenCheck, onRan }: { g: SerpGroup; open: boolean; onToggle: () => void; onOpenCheck: (c: GroupableCheck) => void; onRan: (o: SerpRunOutcome & { spentUsd?: number | null }) => void }) {
  return (
    <li className="rounded-xl border bg-card shadow-soft">
      <div className="flex min-w-0 flex-wrap items-start gap-x-4 gap-y-2 p-3">
        <button type="button" onClick={onToggle} aria-expanded={open} className="flex min-w-[12rem] flex-1 items-start gap-2 text-left" title={open ? "Hide every check of this search" : "Show every check of this search"}>
          {open ? <ChevronDown className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> : <ChevronRight className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />}
          <span className="min-w-0">
            <span className="block truncate font-medium" title={g.keyword}>
              {g.keyword}
            </span>
            <span className="block truncate text-xs text-muted-foreground" title={g.locationName}>
              {g.locationName} · {deviceWord(g.device)}
            </span>
          </span>
        </button>
        <div className="flex min-w-0 flex-wrap items-start gap-x-5 gap-y-2">
          <Stat label="Google">
            {googleText(g)}
            <Moved by={g.moved} />
          </Stat>
          <Stat label="Map pack">{mapText(g)}</Stat>
          <Stat label="Trend">
            <MiniSpark values={g.trend} />
          </Stat>
          <Stat label="Last checked">
            <span className="text-muted-foreground">{fmtWhen(g.newest.checkedAt)}</span>
          </Stat>
          <Stat label="Checks · cost">
            <span className="tabular-nums text-muted-foreground" title={g.estimated ? "Includes list prices (~) for checks made before DataForSEO's own price was kept" : "What DataForSEO charged"}>
              {g.count}
              {g.failed ? ` (${g.failed} failed)` : ""} · {g.estimated ? "~" : ""}
              {fmtUsd(g.usd)}
            </span>
          </Stat>
        </div>
        <div className="min-w-0">
          <CheckAgain checks={g.checks.filter((c) => !c.error)} onDone={onRan} />
        </div>
      </div>
      {open && (
        <ul className="divide-y border-t text-sm">
          {g.checks.map((c) => {
            const cost = checkCost(c);
            return (
              <li key={c.id}>
                <button type="button" onClick={() => onOpenCheck(c)} className="flex w-full min-w-0 flex-wrap items-center gap-x-4 gap-y-0.5 px-3 py-2 text-left hover:bg-accent/40" title="Open this check's snapshot">
                  <span className="w-36 shrink-0 text-muted-foreground">{fmtWhen(c.checkedAt)}</span>
                  {c.error ? (
                    <span className="text-amber-700" title={c.error}>
                      Check failed
                    </span>
                  ) : (
                    <>
                      <span className="tabular-nums">Google: {c.domainMatch.featuredSnippet ? "Snippet" : organicLabel(c.items, c.domainMatch.organicPosition)}</span>
                      <span className="tabular-nums">Map pack: {localPackLabel(c.items, c.domainMatch.localPackPosition)}</span>
                    </>
                  )}
                  <span className="text-xs text-muted-foreground">top {c.depth ?? 10}</span>
                  <span className="ml-auto tabular-nums text-muted-foreground" title={cost.exact ? "What DataForSEO charged for this check" : "Estimate: the list price for this depth"}>
                    {cost.exact ? "" : "~"}
                    {fmtUsd(cost.usd)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}

export function HistoryGroups({ rows, search, onOpenCheck, onRan, onVisible }: { rows: readonly GroupableCheck[]; search: string; onOpenCheck: (c: GroupableCheck) => void; onRan: (o: SerpRunOutcome & { spentUsd?: number | null }) => void; /** The checks of the lines shown (after the search): "Check these again" re-runs those searches. */ onVisible?: (rows: GroupableCheck[]) => void }) {
  const groups = React.useMemo(() => groupChecks(rows), [rows]);
  const shown = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? groups.filter((g) => `${g.keyword} ${g.locationName}`.toLowerCase().includes(q)) : groups;
  }, [groups, search]);
  const [openKeys, setOpenKeys] = React.useState<ReadonlySet<string>>(() => new Set());
  const toggle = (k: string) =>
    setOpenKeys((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  React.useEffect(() => {
    onVisible?.(shown.flatMap((g) => g.checks));
  }, [shown, onVisible]);
  if (!shown.length) return <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground shadow-soft">No search matches “{search}”.</p>;
  return (
    <ul className="space-y-2">
      {shown.map((g) => (
        <GroupCard key={g.key} g={g} open={openKeys.has(g.key)} onToggle={() => toggle(g.key)} onOpenCheck={onOpenCheck} onRan={onRan} />
      ))}
    </ul>
  );
}
