// ---------------------------------------------------------------------------
// The ONE note layer for every chart (docs/PROMPT-TIMELINE-NOTES.md). A note is an annotation: a thing done on a day ("we built links", "we
// fixed X"), added by the owner or by Claude. Every chart that has days on its axis draws the notes that concern it (the client's, its page's,
// its keyword's) the same way: a thin dashed line and a dot per note day. Hover (or focus) shows the label and note; a click opens "What changed
// after" for it. Click a day on the chart and "Log what we did on 14 Oct" opens the Log a change dialog with that day and the chart's page or
// keyword filled in.
//
//   useChartNotes(projectId, scope)   the notes in scope, the day picked, and the dialogs; `ui` goes once inside the card, `bar` under the chart.
//   noteMarkerElements({...})         the recharts children (a line and a dot per note day). A function, not a component: recharts only
//                                     reads its own elements as direct children.
//
// Nothing here fetches or writes by itself: the notes come from the browser's own annotation table, the table from the server's read.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ReferenceDot, ReferenceLine } from "recharts";
import { Flag } from "lucide-react";
import { db } from "@/lib/db";
import { notesInScope, type ChartNote } from "@/lib/timeline/notes";
import type { Scope } from "@/lib/timeline/events";
import { changeKindLabel } from "@/lib/timeline/changeKinds";
import { dateWords } from "@/lib/charts/chartMath";
import { fmtDate } from "@/lib/ui/format";
import { Button } from "@/components/ui/button";
import { ChartTooltipBox, FloatingTooltip } from "@/components/charts/ChartTooltip";
import { LogChangeDialog, type LogChangeContext } from "@/components/LogChange";
import { WhatChangedAfterSheet } from "@/views/timeline/WhatChangedAfter";

const MUTED = "hsl(var(--muted-foreground))";
const NOTE = "hsl(var(--primary))";

/** One dot: hover or focus for the words, click, tap or Enter to open "What changed after". */
export function NoteDot({ cx, cy, notes, day, onOpen }: { cx?: number; cy?: number; notes: ChartNote[]; day: string; onOpen: () => void }) {
  const [anchor, setAnchor] = React.useState<{ x: number; y: number } | null>(null);
  if (cx == null || cy == null) return null;
  const label = `${notes.length} note${notes.length === 1 ? "" : "s"} on ${fmtDate(day)}: ${notes.map((n) => n.label).join("; ")}. Press Enter for what changed after.`;
  return (
    <g
      tabIndex={0}
      role="button"
      aria-label={label}
      className="cursor-pointer outline-none"
      onMouseEnter={(e) => setAnchor({ x: e.clientX, y: e.clientY })}
      onMouseMove={(e) => setAnchor({ x: e.clientX, y: e.clientY })}
      onMouseLeave={() => setAnchor(null)}
      onFocus={(e) => {
        const r = (e.currentTarget as SVGGElement).getBoundingClientRect();
        setAnchor({ x: r.left + r.width / 2, y: r.top });
      }}
      onBlur={() => setAnchor(null)}
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen();
        }
      }}
    >
      {/* A wide invisible target: the dot alone is small to hit with a finger. */}
      <circle cx={cx} cy={cy} r={12} fill="transparent" />
      <circle cx={cx} cy={cy} r={5.5} fill={NOTE} stroke="hsl(var(--card))" strokeWidth={1.5} />
      {notes.length > 1 && (
        <text x={cx} y={cy - 9} textAnchor="middle" fontSize={11} fill={MUTED} aria-hidden>
          {notes.length}
        </text>
      )}
      <FloatingTooltip anchor={anchor}>
        <ChartTooltipBox
          title={dateWords(day)}
          rows={notes.slice(0, 4).map((n) => ({ label: n.label, value: "", color: NOTE, note: n.note }))}
          footer={`${notes.length > 4 ? `${notes.length - 4} more. ` : ""}Click for what changed after.`}
        />
      </FloatingTooltip>
    </g>
  );
}

/**
 * The recharts children for a set of notes: a dashed line on each note day, and a dot on the chart's own line (`y` says where that is; no dot
 * where the line has no value that day). `x` turns a yyyy-mm-dd into the chart's x value (a timestamp, or the category the axis uses); a note
 * outside the axis is left out by the chart itself.
 */
export function noteMarkerElements(o: { notes: readonly ChartNote[]; x: (day: string) => string | number | null; y: (day: string) => number | null; onOpen: (notes: ChartNote[]) => void }): React.ReactElement[] {
  const byDay = new Map<string, ChartNote[]>();
  for (const n of o.notes) byDay.set(n.day, [...(byDay.get(n.day) ?? []), n]);
  const out: React.ReactElement[] = [];
  for (const [day, notes] of byDay) {
    const x = o.x(day);
    if (x == null) continue;
    out.push(<ReferenceLine key={`nl-${day}`} x={x} stroke={MUTED} strokeDasharray="4 3" strokeOpacity={0.7} ifOverflow="hidden" />);
    const y = o.y(day);
    if (y == null) continue;
    out.push(<ReferenceDot key={`nd-${day}`} x={x} y={y} r={5} ifOverflow="hidden" shape={(p: { cx?: number; cy?: number }) => <NoteDot cx={p.cx} cy={p.cy} notes={notes} day={day} onOpen={() => o.onOpen(notes)} />} />);
  }
  return out;
}

/** The value a daily line has on or just before a day, else the first one after: where a note's dot sits on it. */
export function valueOnLine(points: readonly { day: string; value: number | null }[], day: string): number | null {
  let last: number | null = null;
  for (const p of points) {
    if (p.value == null) continue;
    if (p.day <= day) last = p.value;
    else return last ?? p.value;
  }
  return last;
}

export interface ChartNotes {
  notes: ChartNote[];
  /** The day last clicked on the chart (for the strip under it), if any. */
  picked: string | null;
  pickDay: (day: string | null) => void;
  /** Open "What changed after" for a day's notes. */
  open: (notes: ChartNote[]) => void;
  /** Open the Log a change dialog (on a day, or on the picked day, or today). */
  log: (day?: string) => void;
  /** The strip under the chart: the picked day and its "Log what we did on …" button. Null until a day is picked. */
  bar: React.ReactNode;
  /** The sheet and the dialog: put once inside the card. */
  ui: React.ReactNode;
}

/** The notes of one chart and what to do with them. `scope` is what the chart is about; `logContext` extra for the dialog. */
export function useChartNotes(projectId: string | null, scope: Scope, logContext?: LogChangeContext): ChartNotes {
  const annotations = useLiveQuery(() => (projectId ? db.annotation.where("projectId").equals(projectId).toArray() : []), [projectId]) ?? [];
  const tracked = useLiveQuery(() => (projectId ? db.trackedKeyword.where("projectId").equals(projectId).toArray() : []), [projectId]) ?? [];
  const scopeKey = scope.kind === "site" ? "site" : `${scope.kind}:${scope.value}`;
  const notes = React.useMemo(() => (projectId ? notesInScope(projectId, annotations, tracked, scope) : []), [projectId, annotations, tracked, scopeKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const [picked, pickDay] = React.useState<string | null>(null);
  const [opened, setOpened] = React.useState<ChartNote[] | null>(null);
  const [logOpen, setLogOpen] = React.useState(false);
  const [logDay, setLogDay] = React.useState<string | null>(null);
  // A new view (another page or keyword in the drawer) starts with nothing picked.
  React.useEffect(() => pickDay(null), [projectId, scopeKey]);
  const ctx: LogChangeContext = { ...(scope.kind === "page" ? { url: scope.value } : scope.kind === "keyword" ? { keywords: [scope.value] } : {}), ...logContext, ...(logDay ? { date: logDay } : {}) };
  const bar = picked ? (
    <div className="flex flex-wrap items-center gap-2 border-t pt-2 text-xs text-muted-foreground" role="status">
      <Flag className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span>{dateWords(picked)}</span>
      <Button size="sm" variant="outline" onClick={() => (setLogDay(picked), setLogOpen(true))}>
        Log what we did on {fmtDate(picked).replace(/,? \d{4}$/, "")}
      </Button>
      <Button size="sm" variant="ghost" onClick={() => pickDay(null)}>
        Clear
      </Button>
    </div>
  ) : null;
  const ui = projectId ? (
    <>
      <WhatChangedAfterSheet
        projectId={projectId}
        open={!!opened}
        onOpenChange={(o) => !o && setOpened(null)}
        choices={(opened ?? []).map((n) => ({ event: n.eventId, label: n.label, day: n.day, kind: changeKindLabel(n.kind) }))}
      />
      <LogChangeDialog open={logOpen} onOpenChange={setLogOpen} projectId={projectId} context={ctx} />
    </>
  ) : null;
  return { notes, picked, pickDay, open: setOpened, log: (day) => (setLogDay(day ?? null), setLogOpen(true)), bar, ui };
}
