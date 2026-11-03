import * as React from "react";
import { cn } from "@/lib/utils";

const TONE = {
  info: "border-info/20 bg-info-soft text-info",
  good: "border-good/20 bg-good-soft text-good",
  warning: "border-warning/30 bg-warning-soft text-warning",
  bad: "border-bad/20 bg-bad-soft text-bad",
  neutral: "border bg-muted/50 text-muted-foreground",
} as const;

/**
 * An inline note (docs/DESIGN-SYSTEM.md §9): the result of an action, or a heads-up, in the place it belongs. The app has no toasts.
 * One or two sentences; a failure says what to do. `bad` and `warning` are announced to assistive technology at once (role="alert"); the rest are role="status".
 */
export function Note({
  tone = "info",
  children,
  actions,
  className,
}: {
  tone?: keyof typeof TONE;
  children: React.ReactNode;
  /** Buttons at the right (or under, on a phone): "Review keyword". */
  actions?: React.ReactNode;
  className?: string;
}) {
  const urgent = tone === "bad" || tone === "warning";
  return (
    <div role={urgent ? "alert" : "status"} className={cn("flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-3 py-2 text-sm", TONE[tone], className)}>
      {/* basis 18rem: when the buttons leave the text less than that, they drop under it instead of squeezing it into a narrow column. */}
      <div className="min-w-0 flex-[1_1_18rem] [overflow-wrap:anywhere]">{children}</div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
