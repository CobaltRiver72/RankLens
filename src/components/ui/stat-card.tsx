import * as React from "react";
import { ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";

const TONE = {
  neutral: "",
  good: "text-good",
  warning: "text-warning",
  bad: "text-bad",
} as const;

/**
 * A number with its name (docs/DESIGN-SYSTEM.md §4.1): the label on top, the big number, ONE line of meta under it, and an optional
 * link at the foot. Put cards in `<StatGrid>`: every card in a row is as tall as the tallest, so a row never has two heights.
 *
 * For a number with a trend and a sparkline, use `KpiCard` (it is a StatCard with a delta chip).
 */
export function StatCard({
  label,
  value,
  meta,
  tone = "neutral",
  link,
  onLink,
  title,
  className,
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  /** One line under the number: what it counts, or when it was read. Not a paragraph. */
  meta?: React.ReactNode;
  /** Colours the number only when it is itself good or bad news ("3 need attention"). Most numbers are neutral. */
  tone?: keyof typeof TONE;
  /** The words of the link at the foot ("Open the queue"); with `onLink`. */
  link?: string;
  onLink?: () => void;
  title?: string;
  className?: string;
}) {
  return (
    <div title={title} className={cn("flex h-full min-h-24 min-w-0 flex-col rounded-xl border bg-card p-4 shadow-soft", className)}>
      <div className="truncate text-xs font-medium text-muted-foreground">{label}</div>
      <div className={cn("mt-1 truncate text-2xl font-semibold tabular-nums", TONE[tone])}>{value}</div>
      {meta && (
        <div className="mt-0.5 truncate text-xs text-muted-foreground" title={typeof meta === "string" ? meta : undefined}>
          {meta}
        </div>
      )}
      {link && onLink && (
        <button type="button" onClick={onLink} className="mt-auto inline-flex items-center gap-1 pt-2 text-xs font-medium text-primary hover:underline">
          {link} <ArrowRight className="h-3 w-3" aria-hidden />
        </button>
      )}
    </div>
  );
}

/** A row of stat cards: one under another on a phone, 2 from 640 px, `cols` across from 1024 px; the cards stretch to one height. */
export function StatGrid({ children, cols = 4, className }: { children: React.ReactNode; cols?: 2 | 3 | 4 | 5; className?: string }) {
  const lg = { 2: "sm:grid-cols-2", 3: "sm:grid-cols-3", 4: "sm:grid-cols-2 lg:grid-cols-4", 5: "sm:grid-cols-3 lg:grid-cols-5" }[cols];
  return <div className={cn("grid grid-cols-1 items-stretch gap-3", lg, className)}>{children}</div>;
}
