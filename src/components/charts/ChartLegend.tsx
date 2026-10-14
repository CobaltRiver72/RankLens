// A legend whose items show or hide their series on a click (docs/PROMPT-INTERACTIVE-CHARTS.md). Each item keeps its existing swatch and
// text; a hidden one is struck through and faded. The last series shown can't be hidden (lib/charts toggleSeries).

import * as React from "react";
import { cn } from "@/lib/utils";

export interface LegendItem {
  key: string;
  label: React.ReactNode;
  swatch: React.ReactNode;
  hidden?: boolean;
}

export function ChartLegend({ items, onToggle, children, className }: { items: readonly LegendItem[]; onToggle: (key: string) => void; children?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground", className)}>
      {items.map((it) => (
        <button
          key={it.key}
          type="button"
          aria-pressed={!it.hidden}
          title={it.hidden ? "Show this line" : "Hide this line"}
          onClick={() => onToggle(it.key)}
          className={cn("inline-flex items-center gap-1.5 rounded-md px-0.5 text-left outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring", it.hidden && "opacity-50 line-through")}
        >
          {it.swatch}
          {it.label}
        </button>
      ))}
      {children}
    </div>
  );
}
