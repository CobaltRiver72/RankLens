// ---------------------------------------------------------------------------
// Backlinks → Competitors → Imports (docs/BACKLINKS-PLAN.md §2.B): every competitor pull and upload, read-only, like the client's own list.
// On top, the coverage grid (Coverage.tsx): which of Ahrefs, Semrush, Mangools and DataForSEO has links for each competitor, with Pull and Upload CSV.
// "Counted" marks the ones the totals use; an older import of the same competitor, tool and kind of report is history, kept.
// ---------------------------------------------------------------------------

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { FileDown } from "lucide-react";
import { TOOL_PLAIN } from "@/lib/backlinks/copy";
import { competitorImports, pullSources, type CompetitorImportRow, type PullSource } from "@/lib/market/backlinks";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { Chip } from "@/components/ui/chip";
import { Section } from "@/components/ui/section";
import { PhoneCards } from "@/components/ui/phone-cards";
import { TableFrame } from "@/components/ui/table-frame";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtDate } from "@/lib/ui/format";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { fmtInt } from "@/lib/utils";
import { ToolBadge, type ChipTool } from "@/views/backlinks/badges";
import { CoverageGrid, type CoverageTool } from "./Coverage";
import { ALL, CompetitorPicker, said, type Said } from "./shared";

const toolName = (t: string) => TOOL_PLAIN[t as keyof typeof TOOL_PLAIN] ?? t;
/** A tool as its round letter and its name (the same chip the link lists use). */
const ToolCell = ({ tool }: { tool: string }) => (
  <span className="inline-flex min-w-0 items-center gap-1.5">
    {["ahrefs", "semrush", "mangools", "dataforseo"].includes(tool) ? <ToolBadge tool={tool as ChipTool} present label={toolName(tool)} /> : null}
    <span className="truncate">{toolName(tool)}</span>
  </span>
);
const kindOf = (r: CompetitorImportRow) => (r.report === "refdomains" ? "Linking sites" : "Links");
const sourceOf = (r: CompetitorImportRow) => (r.source === "api" ? "Pulled from the API" : (r.fileName ?? "A file you uploaded"));

export function ImportsTab({
  projectId,
  competitor,
  onCompetitor,
  competitors,
  reload,
  onPull,
  onUpload,
}: {
  projectId: string;
  competitor: string;
  onCompetitor: (c: string) => void;
  competitors: string[];
  reload: number;
  onPull: (competitor: string, tool: CoverageTool) => void;
  onUpload: (competitor: string, tool: Exclude<CoverageTool, "dataforseo">) => void;
}) {
  const wide = useMediaQuery(TABLE_MEDIA);
  // Every import once: the grid reads all of them, the history below is the picked competitor's.
  const [everything, setEverything] = React.useState<CompetitorImportRow[] | null>(null);
  const [keys, setKeys] = React.useState<Record<PullSource, boolean> | null>(null);
  const [error, setError] = React.useState<Said | null>(null);
  React.useEffect(() => {
    let live = true;
    competitorImports(projectId).then(
      (r) => live && (setError(null), setEverything(r)),
      (e) => live && (setError(said("The imports couldn't be read. Reload to try again.", e)), setEverything([])),
    );
    return () => {
      live = false;
    };
  }, [projectId, reload]);
  React.useEffect(() => {
    let live = true;
    pullSources().then(
      (v) => live && setKeys(v),
      () => live && setKeys(null),
    );
    return () => {
      live = false;
    };
  }, [reload]);
  const rows = React.useMemo(() => (everything === null ? null : competitor === ALL ? everything : everything.filter((r) => r.competitor === competitor)), [everything, competitor]);

  const columns = React.useMemo<ColumnDef<CompetitorImportRow, unknown>[]>(
    () => [
      {
        id: "competitor",
        header: "Competitor",
        accessorFn: (r) => r.competitor,
        size: COL_W.text,
        enableSorting: false,
        cell: ({ row }) => (
          <span className="block truncate font-medium" title={row.original.competitor}>
            {row.original.competitor}
          </span>
        ),
        meta: { label: "Competitor", sticky: true } satisfies ColumnMetaRL,
      },
      { id: "tool", header: "Tool", accessorFn: (r) => toolName(r.tool), size: COL_W.number, enableSorting: false, cell: ({ row }) => <ToolCell tool={row.original.tool} />, meta: { label: "Tool" } satisfies ColumnMetaRL },
      { id: "kind", header: "What", accessorFn: kindOf, size: COL_W.number, enableSorting: false, cell: ({ row }) => kindOf(row.original), meta: { label: "What" } satisfies ColumnMetaRL },
      { id: "rows", header: "Rows", accessorFn: (r) => r.rows, size: COL_W.narrow, enableSorting: false, cell: ({ getValue }) => <span className="tabular-nums">{fmtInt(getValue() as number)}</span>, meta: { label: "Rows", align: "right" } satisfies ColumnMetaRL },
      { id: "asOf", header: "Data as of", accessorFn: (r) => r.asOf ?? "", size: COL_W.number, enableSorting: false, cell: ({ row }) => <span className="tabular-nums">{row.original.asOf ? fmtDate(row.original.asOf) : "—"}</span>, meta: { label: "Data as of", align: "right", exportValue: (r: CompetitorImportRow) => r.asOf ?? "" } satisfies ColumnMetaRL },
      { id: "at", header: "Added", accessorFn: (r) => r.at, size: COL_W.number, enableSorting: false, cell: ({ row }) => <span className="tabular-nums">{fmtDate(row.original.at)}</span>, meta: { label: "Added", align: "right", defaultHidden: true, exportAlways: true, exportValue: (r: CompetitorImportRow) => new Date(r.at).toISOString().slice(0, 10) } satisfies ColumnMetaRL },
      {
        id: "source",
        header: "From",
        accessorFn: sourceOf,
        size: COL_W.status,
        enableSorting: false,
        cell: ({ row }) => (
          <span className="block truncate" title={sourceOf(row.original)}>
            {sourceOf(row.original)}
          </span>
        ),
        meta: { label: "From" } satisfies ColumnMetaRL,
      },
      {
        id: "current",
        header: "Counted",
        accessorFn: (r) => (r.current ? "Counted" : "Older"),
        size: COL_W.status,
        enableSorting: false,
        cell: ({ row }) => (row.original.current ? <Chip variant="good">Counted</Chip> : <Chip variant="neutral" title="A newer import of the same competitor, tool and report is the one the totals use">Older</Chip>),
        meta: { label: "Counted" } satisfies ColumnMetaRL,
      },
    ],
    [],
  );

  const empty = { icon: FileDown, title: "No competitor imports yet", description: "Get links pulls a competitor's backlinks from an API; Import backlinks takes an Ahrefs, Semrush or Mangools export. Each one is listed here." };

  return (
    <div className="space-y-6">
      <Section title="Coverage" description="Which tool has each competitor's links. Fill a gap by pulling from the tool's API (the price shows first) or by uploading the CSV you export from it.">
        <CoverageGrid competitors={competitors} imports={error ? [] : everything} keys={keys} wide={wide} onPull={onPull} onUpload={onUpload} />
      </Section>
      <Section title="Import history" description="Every pull and upload of competitor links, newest first. Read-only: an older import is kept as history.">
      <div className="flex flex-wrap items-end gap-3">
        <CompetitorPicker value={competitor} onChange={onCompetitor} competitors={competitors} />
      </div>
      {error ? (
        <TableFrame rows={0} error={<span title={error.detail}>{error.text}</span>}>
          {null}
        </TableFrame>
      ) : wide ? (
        <TableFrame rows={rows?.length ?? 0} density="compact" loading={rows === null} empty={empty}>
          <DataTable<CompetitorImportRow>
            data={rows ?? []}
            columns={columns}
            getRowId={(r) => r.id}
            searchText={(r) => `${r.competitor} ${toolName(r.tool)} ${kindOf(r)} ${sourceOf(r)}`}
            searchPlaceholder="Search imports…"
            exportName="ranklens-competitor-imports"
            density="compact"
          />
        </TableFrame>
      ) : rows === null ? (
        <TableFrame rows={0} loading>
          {null}
        </TableFrame>
      ) : rows.length === 0 ? (
        <TableFrame rows={0} empty={empty}>
          {null}
        </TableFrame>
      ) : (
        <PhoneCards
          rows={rows}
          getId={(r) => r.id}
          title={(r) => (
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <span className="font-medium [overflow-wrap:anywhere]">{r.competitor}</span>
              {r.current ? <Chip variant="good">Counted</Chip> : <Chip variant="neutral">Older</Chip>}
            </div>
          )}
          stats={(r) => [
            { label: "Tool", value: <ToolCell tool={r.tool} /> },
            { label: "What", value: kindOf(r) },
            { label: "Rows", value: <span className="tabular-nums">{fmtInt(r.rows)}</span> },
            { label: "Data as of", value: <span className="tabular-nums">{r.asOf ? fmtDate(r.asOf) : "—"}</span> },
            { label: "Added", value: <span className="tabular-nums">{fmtDate(r.at)}</span> },
            { label: "From", value: <span className="block truncate" title={sourceOf(r)}>{sourceOf(r)}</span> },
          ]}
        />
      )}
      </Section>
    </div>
  );
}
