// Small pieces the Costs screen shares: a figure card, a section, the measured / entered chip and the field styles.

import * as React from "react";
import { cn } from "@/lib/utils";

export const selectClass = "h-9 rounded-md border border-input bg-card px-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
export const labelClass = "text-xs font-medium text-muted-foreground";

export function Stat({ label, value, sub, title }: { label: string; value: string; sub?: string; title?: string }) {
  return (
    <div className="min-w-0 rounded-lg border bg-card px-3 py-2" title={title}>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="truncate text-lg font-semibold tabular-nums">{value}</div>
      {sub && <div className="truncate text-xs text-muted-foreground">{sub}</div>}
    </div>
  );
}

export function Section({ title, hint, children }: { title: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    // min-w-0: inside a grid a section would otherwise grow to its table's width and run past a phone's screen (the table scrolls in its box instead).
    <section className="min-w-0 space-y-2">
      <div>
        <h2 className="text-sm font-semibold">{title}</h2>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

/** Measured: RankLens counted it. Entered: typed by the owner, or by Claude from a document. */
export function SourceChip({ source }: { source: "entered" | "measured" }) {
  return (
    <span
      className={cn("inline-flex shrink-0 items-center rounded-full px-1.5 py-0.5 text-[10px] font-medium", source === "measured" ? "bg-sky-100 text-sky-900 dark:bg-sky-500/20 dark:text-sky-100" : "bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-100")}
      title={source === "measured" ? "Counted by RankLens from its own records" : "Typed in by hand, or by Claude from a document you pointed to"}
    >
      {source === "measured" ? "Measured" : "Entered"}
    </span>
  );
}

/** A table that scrolls inside its own box, so the page never scrolls sideways. */
export function TableBox({ children }: { children: React.ReactNode }) {
  return <div className="overflow-x-auto rounded-lg border bg-card">{children}</div>;
}
export const th = "whitespace-nowrap px-3 py-2 text-left text-xs font-medium text-muted-foreground";
export const thn = "whitespace-nowrap px-3 py-2 text-right text-xs font-medium text-muted-foreground";
export const td = "px-3 py-2 align-top";
export const tdn = "whitespace-nowrap px-3 py-2 text-right align-top tabular-nums";

export const monthShort = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
export const monthLong = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
