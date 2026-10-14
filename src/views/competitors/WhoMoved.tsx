// The "Who moved when" tab: one row per competitor, one column per date, the position in each cell, our row on top.
// Organic and map pack separately; one keyword or each keyword's best position. Read from the stored checks.
// A matrix (docs/DESIGN-SYSTEM.md §3, case 2): a DataTable whose first column stays put while the dates scroll sideways inside its own box.

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { History } from "lucide-react";
import type { Project } from "@/lib/db";
import { checksSince, type StoredCheck } from "@/lib/market/client";
import { projectDomain } from "@/lib/projectDomain";
import { buildTimeline, type TimelineRow } from "@/lib/serp/timeline";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { Chip } from "@/components/ui/chip";
import { Select } from "@/components/ui/field";
import { MoveMark } from "@/components/ui/move";
import { Segmented } from "@/components/ui/segmented";
import { TableFrame } from "@/components/ui/table-frame";
import { Toolbar } from "@/components/ui/toolbar";
import { COL_W } from "@/lib/ui/sizes";
import { fmtDate } from "@/lib/ui/format";
import { cn } from "@/lib/utils";

const RANGES = [14, 30, 90] as const;

/** One date's cell: the place, tinted and marked when it moved since the day before (colour is never the only signal). */
function PlaceCell({ v, prev, first }: { v: number | null; prev: number | null | undefined; first: boolean }) {
  const moved = !first && v !== prev;
  const up = moved && v != null && (prev == null || v < prev);
  const down = moved && !up;
  // `-mx-3 h-11`: the tint fills the whole cell (the table's cell has a 12 px side padding and rows are 44 px).
  return (
    <span className={cn("-mx-3 flex h-11 items-center justify-end gap-1 px-3", up && "bg-good-soft", down && "bg-bad-soft")}>
      {v == null ? <span className="text-muted-foreground">{down ? "out" : "—"}</span> : `#${v}`}
      {moved && v != null && (prev == null ? <span className="text-[11px] text-good">in</span> : <MoveMark places={prev - v} />)}
    </span>
  );
}

function makeColumns(dates: readonly string[], kind: "organic" | "maps"): ColumnDef<TimelineRow, unknown>[] {
  return [
    {
      id: "name",
      header: `${kind === "maps" ? "Business" : "Site"} (top 10)`,
      size: COL_W.text,
      enableSorting: false,
      accessorFn: (r) => r.name,
      cell: ({ row }) => (
        <span className="flex min-w-0 items-center gap-1.5" title={row.original.name}>
          <span className={cn("truncate", row.original.own && "font-semibold")}>{row.original.own ? "You" : row.original.name}</span>
          {row.original.chosen && <Chip variant="neutral">chosen</Chip>}
        </span>
      ),
      meta: { label: "Business", sticky: true } satisfies ColumnMetaRL,
    },
    ...dates.map(
      (d, i): ColumnDef<TimelineRow, unknown> => ({
        id: d,
        header: () => <span title={fmtDate(d)}>{fmtDate(d).slice(0, -5)}</span>,
        size: COL_W.narrow,
        enableSorting: false,
        accessorFn: (r) => r.cells[i] ?? 999,
        cell: ({ row }) => <PlaceCell v={row.original.cells[i] ?? null} prev={i > 0 ? row.original.cells[i - 1] : undefined} first={i === 0} />,
        meta: { align: "right", exportValue: (r: TimelineRow) => r.cells[i] ?? undefined } satisfies ColumnMetaRL,
      }),
    ),
  ];
}

export function WhoMoved({ project }: { project: Project }) {
  const [kind, setKind] = React.useState<"organic" | "maps">("organic");
  const [days, setDays] = React.useState<number>(30);
  const [keyword, setKeyword] = React.useState("");
  const [checks, setChecks] = React.useState<StoredCheck[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const own = projectDomain(project);

  React.useEffect(() => {
    let live = true;
    setChecks(null);
    setError(null);
    checksSince(project.id, kind, days).then(
      (c) => live && setChecks(c),
      (e) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [project.id, kind, days]);

  const keywords = React.useMemo(() => [...new Set((checks ?? []).map((c) => c.keyword))].sort(), [checks]);
  React.useEffect(() => {
    if (keyword && checks && !keywords.includes(keyword)) setKeyword("");
  }, [keyword, keywords, checks]);
  const chosen = React.useMemo(() => project.competitorDomains ?? [], [project.competitorDomains]);
  const tl = React.useMemo(() => (checks ? buildTimeline(checks, { kind, ownDomain: own, ownNames: [project.name], keyword: keyword || null, chosen }) : null), [checks, kind, own, project.name, keyword, chosen]);
  const columns = React.useMemo(() => makeColumns(tl?.dates ?? [], kind), [tl, kind]);

  return (
    <div className="space-y-3">
      <Toolbar
        left={
          <>
            <Segmented<"organic" | "maps"> value={kind} onChange={setKind} options={[{ value: "organic", label: "Google" }, { value: "maps", label: "Google Maps" }]} size="default" label="Google or Google Maps" />
            <Segmented<string> value={String(days)} onChange={(v) => setDays(Number(v))} options={RANGES.map((r) => ({ value: String(r), label: `${r} days` }))} size="default" label="How far back" />
            <Select value={keyword} onChange={(e) => setKeyword(e.target.value)} aria-label="Keyword" className="max-w-[16rem]">
              <option value="">All keywords (each one's best place)</option>
              {keywords.map((k) => (
                <option key={k} value={k}>
                  {k.length > 40 ? `${k.slice(0, 40)}…` : k}
                </option>
              ))}
            </Select>
          </>
        }
      />
      <TableFrame
        rows={tl?.rows.length ?? 0}
        density="compact"
        loading={!tl && !error}
        error={error ? "The stored checks couldn't be read. Reload to try again." : undefined}
        empty={{
          icon: History,
          title: kind === "maps" ? "No Google Maps checks yet" : "No checks in this period",
          description: kind === "maps" ? "Switch on “Google Maps rank” in SERP Tracker → Tracking setup." : "Pick a longer period, or run a SERP check.",
        }}
      >
        <DataTable<TimelineRow>
          data={tl?.rows ?? []}
          columns={columns}
          getRowId={(r) => r.key}
          searchText={(r) => r.name}
          searchPlaceholder="Search businesses…"
          exportName="ranklens-who-moved"
          density="compact"
        />
      </TableFrame>
      <p className="text-xs text-muted-foreground">Green: moved up or came in that day; red: moved down or dropped out. “—” is outside the top 10. One check per day (the latest).</p>
    </div>
  );
}
