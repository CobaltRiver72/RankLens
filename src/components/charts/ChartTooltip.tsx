// The one tooltip every chart, graph and bar in RankLens shows (docs/PROMPT-INTERACTIVE-CHARTS.md): a title (usually the date in words),
// then one row per series or segment with its exact value and unit, styled with the app's popover tokens so it reads the same in light
// and dark mode.
//
//   ChartTooltipBox   the box itself.
//   FloatingTooltip   the box placed over a point of a hand-drawn chart or a bar: fixed to the viewport (a portal), kept 8 px inside
//                     it, above the point or below when there is no room. Never wider than the screen, so a phone never scrolls sideways.
//   rechartsTip       the box as a recharts <Tooltip content>.

import * as React from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";

export interface TipRow {
  label: string;
  value: string;
  /** A CSS colour for the swatch, or a Tailwind class (`swatchClass`) when the series is drawn with one. */
  color?: string;
  swatchClass?: string;
  /** A line under the row: what the point is ("checked from the shop", "3 clicks · 41 impressions"). */
  note?: string;
  /** The row the pointer is on (a stacked bar's segment). */
  strong?: boolean;
}

export interface TipContent {
  title?: string;
  rows: TipRow[];
  footer?: string;
}

export function ChartTooltipBox({ title, rows, footer }: TipContent) {
  return (
    <div className="min-w-[9rem] rounded-md border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-md">
      {title && <div className="mb-1 font-medium">{title}</div>}
      {rows.length > 0 && (
        <ul className="space-y-0.5">
          {rows.map((r, i) => (
            <li key={`${r.label}-${i}`}>
              <div className="flex items-baseline gap-1.5">
                {(r.color || r.swatchClass) && <span className={cn("inline-block h-2 w-2 shrink-0 translate-y-[1px] rounded-full", r.swatchClass)} style={r.color ? { background: r.color } : undefined} aria-hidden />}
                <span className={cn("min-w-0", r.strong ? "font-medium text-foreground" : "text-muted-foreground")}>{r.label}</span>
                <span className={cn("ml-auto whitespace-nowrap pl-3 tabular-nums", r.strong ? "font-semibold" : "font-medium")}>{r.value}</span>
              </div>
              {r.note && <div className="pl-3.5 text-[11px] text-muted-foreground">{r.note}</div>}
            </li>
          ))}
        </ul>
      )}
      {footer && <div className="mt-1 text-[11px] text-muted-foreground">{footer}</div>}
    </div>
  );
}

const GAP = 8;

/** The box over a point (client coordinates), kept inside the viewport. Renders nothing without an anchor. */
export function FloatingTooltip({ anchor, children }: { anchor: { x: number; y: number } | null; children: React.ReactNode }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [pos, setPos] = React.useState<{ left: number; top: number } | null>(null);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!anchor || !el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const left = Math.round(Math.min(Math.max(anchor.x - w / 2, GAP), Math.max(GAP, vw - w - GAP)));
    let top = anchor.y - h - 10;
    if (top < GAP) top = anchor.y + 14;
    top = Math.round(Math.min(Math.max(top, GAP), Math.max(GAP, vh - h - GAP)));
    setPos((p) => (p && p.left === left && p.top === top ? p : { left, top }));
  });
  if (!anchor || typeof document === "undefined") return null;
  return createPortal(
    <div ref={ref} role="tooltip" className="pointer-events-none fixed z-[100] max-w-[min(20rem,calc(100vw-16px))]" style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? "visible" : "hidden" }}>
      {children}
    </div>,
    document.body,
  );
}

/** What recharts hands a custom tooltip (loosely: its own types allow a function as dataKey). */
export interface RechartsPayload {
  dataKey?: unknown;
  name?: unknown;
  value?: unknown;
  color?: string;
  /** The row of chart data the point is from. */
  payload?: Record<string, unknown>;
}

/** The shared box as a recharts tooltip: `build` turns the hovered label and series into the title and rows (null: no tooltip). */
export function rechartsTip(build: (label: unknown, payload: readonly RechartsPayload[]) => TipContent | null) {
  return function RechartsTipContent(props: { active?: boolean; label?: unknown; payload?: readonly RechartsPayload[] }) {
    if (!props.active || !props.payload?.length) return null;
    const c = build(props.label, props.payload);
    return c ? <ChartTooltipBox {...c} /> : null;
  };
}
