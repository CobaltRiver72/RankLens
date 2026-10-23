// ---------------------------------------------------------------------------
// Backlinks → Competitors → Imports, the coverage grid: for each competitor, which of Ahrefs · Semrush · Mangools · DataForSEO has links for it.
//
// A filled round letter (the G·A·S·M·D tint) with the rows and the date of the CURRENT import; a faint dashed one when that tool has nothing yet.
// Each cell has two ways to fill it: Pull (the Get links dialog, price first; off while the tool has no API key) and Upload CSV (the Import
// backlinks dialog, set to this competitor and tool). DataForSEO has no export file, so it is Pull only. Competitors with gaps come first.
// Read-only otherwise: nothing is deleted here.
// ---------------------------------------------------------------------------

import * as React from "react";
import { TOOL_PLAIN } from "@/lib/backlinks/copy";
import type { CompetitorImportRow, PullSource } from "@/lib/market/backlinks";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Note } from "@/components/ui/note";
import { Segmented } from "@/components/ui/segmented";
import { fmtDate } from "@/lib/ui/format";
import { fmtInt } from "@/lib/utils";
import { ToolBadge } from "@/views/backlinks/badges";

/** The four tools a competitor's links come from, in the order of the columns. */
export const COVERAGE_TOOLS = ["ahrefs", "semrush", "mangools", "dataforseo"] as const;
export type CoverageTool = (typeof COVERAGE_TOOLS)[number];

export interface CoverageCell {
  rows: number;
  asOf: string | null;
  /** "refdomains" = the tool's linking-sites report: no links, one row per site. */
  report: "backlinks" | "refdomains";
}
export interface CoverageRow {
  competitor: string;
  cells: Record<CoverageTool, CoverageCell | null>;
  /** How many of the four tools have data. */
  have: number;
}

const NO_KEY = "No API key — Imports → Keys and tokens → API connections";

/** One row per competitor: the current import of each tool (its links report before its linking-sites report, then the newest). Gaps first. */
export function coverageRows(competitors: readonly string[], imports: readonly CompetitorImportRow[]): CoverageRow[] {
  const rows = competitors.map((competitor): CoverageRow => {
    const cells = {} as Record<CoverageTool, CoverageCell | null>;
    for (const tool of COVERAGE_TOOLS) {
      const mine = imports.filter((i) => i.competitor === competitor && i.tool === tool && i.current);
      mine.sort((a, b) => Number(b.report === "backlinks") - Number(a.report === "backlinks") || b.at - a.at);
      const best = mine[0];
      cells[tool] = best ? { rows: best.rows, asOf: best.asOf, report: best.report } : null;
    }
    return { competitor, cells, have: COVERAGE_TOOLS.filter((t) => cells[t]).length };
  });
  return rows.sort((a, b) => a.have - b.have || a.competitor.localeCompare(b.competitor));
}

type Filter = "all" | "missing";

export function CoverageGrid({
  competitors,
  imports,
  keys,
  wide,
  onPull,
  onUpload,
}: {
  competitors: readonly string[];
  /** Every import of every competitor (null while it loads). */
  imports: readonly CompetitorImportRow[] | null;
  /** Which tools have an API key on the server (null until read). */
  keys: Record<PullSource, boolean> | null;
  wide: boolean;
  onPull: (competitor: string, tool: CoverageTool) => void;
  onUpload: (competitor: string, tool: Exclude<CoverageTool, "dataforseo">) => void;
}) {
  const [filter, setFilter] = React.useState<Filter>("all");
  const all = React.useMemo(() => coverageRows(competitors, imports ?? []), [competitors, imports]);
  const missing = all.filter((r) => r.have < COVERAGE_TOOLS.length).length;
  const shown = filter === "missing" ? all.filter((r) => r.have < COVERAGE_TOOLS.length) : all;
  const noKey = keys ? COVERAGE_TOOLS.filter((t) => !keys[t]) : [];

  const cell = (r: CoverageRow, tool: CoverageTool) => (
    <CoverageCellView key={tool} competitor={r.competitor} tool={tool} cell={r.cells[tool]} noKey={keys ? !keys[tool] : false} compact={!wide} onPull={onPull} onUpload={onUpload} />
  );

  if (imports === null) return <p className="text-sm text-muted-foreground">Reading what each tool holds…</p>;
  if (!competitors.length) return <p className="text-sm text-muted-foreground">No competitors on this client's list yet. Choose them in SERP Tracker → a keyword's Competitors, or import a competitor's export from Work → Imports.</p>;

  return (
    <div className="space-y-3" data-testid="coverage-grid">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented<Filter>
          label="Show competitors"
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: `All · ${all.length}` },
            { value: "missing", label: `Missing a tool · ${missing}`, title: "Competitors that one or more of the four tools has no links for" },
          ]}
        />
      </div>
      {shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">Every competitor has links from all four tools.</p>
      ) : wide ? (
        <div className="rounded-xl border bg-card shadow-soft" role="table" aria-label="Which tool has each competitor's links">
          <div role="row" className="grid grid-cols-[minmax(9rem,1.1fr)_repeat(4,minmax(0,1fr))] gap-3 border-b px-4 py-2 text-xs text-muted-foreground">
            <span role="columnheader">Competitor</span>
            {COVERAGE_TOOLS.map((t) => (
              <span key={t} role="columnheader" className="flex items-center gap-1.5">
                <ToolBadge tool={t} present label={TOOL_PLAIN[t]} />
                {TOOL_PLAIN[t]}
              </span>
            ))}
          </div>
          {shown.map((r) => (
            <div key={r.competitor} role="row" data-competitor={r.competitor} className="grid grid-cols-[minmax(9rem,1.1fr)_repeat(4,minmax(0,1fr))] items-start gap-3 border-b px-4 py-3 last:border-b-0">
              <div role="cell" className="min-w-0 space-y-1">
                <div className="truncate text-sm font-medium" title={r.competitor}>
                  {r.competitor}
                </div>
                <Summary have={r.have} />
              </div>
              {COVERAGE_TOOLS.map((t) => (
                <div key={t} role="cell" className="min-w-0">
                  {cell(r, t)}
                </div>
              ))}
            </div>
          ))}
        </div>
      ) : (
        <ul className="space-y-2" aria-label="Which tool has each competitor's links">
          {shown.map((r) => (
            <li key={r.competitor} data-competitor={r.competitor} className="rounded-xl border bg-card p-3 shadow-soft">
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                <span className="font-medium [overflow-wrap:anywhere]">{r.competitor}</span>
                <Summary have={r.have} />
              </div>
              <div className="mt-3 grid grid-cols-4 gap-2">{COVERAGE_TOOLS.map((t) => cell(r, t))}</div>
            </li>
          ))}
        </ul>
      )}
      {noKey.length > 0 && (
        <Note tone="info">
          {noKey.map((t) => TOOL_PLAIN[t]).join(", ")}: {NO_KEY}. Until then, upload that tool's export instead{noKey.includes("dataforseo") ? " (DataForSEO has no export file: it comes by API only)" : ""}.
        </Note>
      )}
    </div>
  );
}

function Summary({ have }: { have: number }) {
  return (
    <Chip variant={have === COVERAGE_TOOLS.length ? "good" : "neutral"} title={`${have} of the ${COVERAGE_TOOLS.length} tools have links for this competitor`}>
      {have} of {COVERAGE_TOOLS.length}
    </Chip>
  );
}

function CoverageCellView({
  competitor,
  tool,
  cell,
  noKey,
  compact,
  onPull,
  onUpload,
}: {
  competitor: string;
  tool: CoverageTool;
  cell: CoverageCell | null;
  noKey: boolean;
  /** The phone card: narrow columns, so the tool's name sits under its letter and the buttons are short. */
  compact: boolean;
  onPull: CoverageGridProps["onPull"];
  onUpload: CoverageGridProps["onUpload"];
}) {
  const name = TOOL_PLAIN[tool];
  const day = cell?.asOf ? fmtDate(cell.asOf) : null;
  const what = cell?.report === "refdomains" ? "linking sites" : "links";
  const label = cell ? `${name}: ${fmtInt(cell.rows)} ${what}${day ? `, as of ${day}` : ""}` : `${name}: nothing yet`;
  const upload = tool === "dataforseo" ? null : tool;
  return (
    <div className="min-w-0 space-y-2" data-tool={tool} data-present={cell ? "true" : "false"} aria-label={`${competitor}, ${label}`}>
      <div className={compact ? "flex flex-col items-start gap-1" : "flex min-w-0 items-center gap-2"}>
        <ToolBadge tool={tool} present={!!cell} label={cell ? `Found by ${name}${day ? ` on ${day}` : ""}` : `Not in ${name}`} />
        {compact && <span className="text-xs">{name}</span>}
        {!compact && (
          <span className="min-w-0 text-sm">
            {cell ? <span className="tabular-nums font-medium">{fmtInt(cell.rows)}</span> : <span className="text-muted-foreground">Nothing yet</span>}
            {cell && <span className="text-muted-foreground"> {what}</span>}
          </span>
        )}
      </div>
      {cell ? (
        <div className="min-w-0 text-xs text-muted-foreground">
          {compact && <div className="tabular-nums font-medium text-foreground">{fmtInt(cell.rows)}{cell.report === "refdomains" ? " sites" : ""}</div>}
          <div className="tabular-nums">{day ?? "date not known"}</div>
        </div>
      ) : compact ? (
        <div className="text-xs text-muted-foreground">Nothing yet</div>
      ) : null}
      <div className={compact ? "flex flex-col gap-1" : "flex flex-wrap gap-1"}>
        <Button
          type="button"
          size="xs"
          variant={cell ? "ghost" : "outline"}
          className={compact ? "w-full px-1" : undefined}
          disabled={noKey}
          title={noKey ? NO_KEY : `${cell ? "Refresh" : "Pull"} ${competitor}'s links from ${name}: the price shows before anything is spent`}
          aria-label={`${cell ? "Refresh" : "Pull"} ${competitor} from ${name}`}
          onClick={() => onPull(competitor, tool)}
        >
          {cell ? "Refresh" : "Pull"}
        </Button>
        {upload && (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            className={compact ? "w-full px-1" : undefined}
            title={`Upload the CSV you exported from ${name} for ${competitor}`}
            aria-label={`Upload ${name} CSV for ${competitor}`}
            onClick={() => onUpload(competitor, upload)}
          >
            {compact ? "CSV" : "Upload CSV"}
          </Button>
        )}
      </div>
    </div>
  );
}

type CoverageGridProps = React.ComponentProps<typeof CoverageGrid>;
