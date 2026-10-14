// Bars and meters drawn with divs, made interactive (docs/PROMPT-INTERACTIVE-CHARTS.md): hover, tap or focus shows the number and what
// it is a share of ("38 of 120 links · 32%").
//
//   Tip         the bar's own element (its track, or a bar in a list) with the tooltip: it renders as the element it replaces, with
//               the same classes and style, so nothing moves.
//   StackedBar  a bar made of segments: the segment under the pointer is highlighted (the others fade) and its row is bold in the
//               tooltip, which lists every segment; the arrow keys move from segment to segment.

import * as React from "react";
import { ChartTooltipBox, FloatingTooltip, type TipContent } from "@/components/charts/ChartTooltip";
import { useChartPointer } from "@/components/charts/useChartPointer";
import { segmentAt, shareText } from "@/lib/charts/chartMath";
import { cn } from "@/lib/utils";

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1";

export function Tip({
  as = "div",
  tip,
  label,
  className,
  style,
  children,
  onActivate,
  role = "img",
  ...rest
}: {
  as?: "div" | "span" | "li";
  tip: TipContent | (() => TipContent);
  /** What a screen reader hears: the same numbers in one sentence. */
  label: string;
  className?: string;
  style?: React.CSSProperties;
  children?: React.ReactNode;
  /** Click-through, when the bar is about something that can be opened. */
  onActivate?: () => void;
  role?: string;
} & Omit<React.HTMLAttributes<HTMLElement>, "className" | "style" | "children" | "role">) {
  const p = useChartPointer<HTMLElement>({ count: 1, pick: () => 0, onActivate: onActivate ? () => onActivate() : undefined, focusAt: "first" });
  const anchor = (() => {
    if (p.active == null || !p.ref.current) return null;
    const r = p.ref.current.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top };
  })();
  return React.createElement(
    as,
    {
      ...rest,
      ref: p.ref,
      tabIndex: 0,
      role,
      "aria-label": label,
      className: cn(className, FOCUS, onActivate && "cursor-pointer"),
      style,
      ...p.handlers,
    },
    children,
    p.active != null && (
      <FloatingTooltip anchor={anchor}>
        <ChartTooltipBox {...(typeof tip === "function" ? tip() : tip)} />
      </FloatingTooltip>
    ),
  );
}

export interface BarSegment {
  key: string;
  label: string;
  value: number;
  /** The segment's colour, as the bar drew it before. */
  className: string;
  /** The tooltip swatch's colour class, when `className` carries more than a background. */
  swatchClass?: string;
  /** Extra words under the segment's row ("12 dofollow"). */
  note?: string;
}

export function StackedBar({
  segments,
  unit,
  title,
  className,
  segmentClassName,
  onPick,
  total: totalIn,
}: {
  segments: readonly BarSegment[];
  /** What is counted: "link", "domain", "item". */
  unit: string;
  /** The tooltip's heading ("Anchors to this page"). */
  title?: string;
  /** The track's classes, as the bar had them. */
  className: string;
  segmentClassName?: string;
  /** Click-through on a segment, when it opens something. */
  onPick?: (key: string) => void;
  /** The whole the shares are of (default: the sum of the segments). */
  total?: number;
}) {
  const shown = segments.filter((s) => s.value > 0);
  const total = totalIn ?? shown.reduce((n, s) => n + s.value, 0);
  const p = useChartPointer<HTMLDivElement>({
    count: shown.length,
    pick: (clientX, _y, el) => {
      const r = el.getBoundingClientRect();
      return segmentAt(
        shown.map((s) => s.value),
        r.width ? (clientX - r.left) / r.width : 0,
      );
    },
    onActivate: onPick ? (i) => onPick(shown[i].key) : undefined,
    focusAt: "first",
  });
  const anchor = (() => {
    if (p.active == null || !p.ref.current) return null;
    const r = p.ref.current.getBoundingClientRect();
    const before = shown.slice(0, p.active).reduce((n, s) => n + s.value, 0);
    const mid = total ? (before + shown[p.active].value / 2) / total : 0.5;
    return { x: r.left + r.width * Math.min(1, mid), y: r.top };
  })();
  const sentence = shown.map((s) => `${s.label} ${shareText(s.value, total, unit)}`).join(", ");
  return (
    <div ref={p.ref} tabIndex={0} role="img" aria-label={`${title ? `${title}: ` : ""}${sentence || "nothing yet"}`} className={cn(className, FOCUS, onPick && "cursor-pointer")} {...p.handlers}>
      {shown.map((s, i) => (
        <div key={s.key} className={cn(s.className, segmentClassName, "transition-opacity", p.active != null && p.active !== i && "opacity-40")} style={{ width: `${total ? (s.value / total) * 100 : 0}%` }} />
      ))}
      {p.active != null && (
        <FloatingTooltip anchor={anchor}>
          <ChartTooltipBox title={title} rows={shown.map((s, i) => ({ label: s.label, value: shareText(s.value, total, unit), swatchClass: s.swatchClass ?? s.className, strong: i === p.active, note: i === p.active ? s.note : undefined }))} />
        </FloatingTooltip>
      )}
    </div>
  );
}
