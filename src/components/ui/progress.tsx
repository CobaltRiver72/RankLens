// A progress bar. Interactive (docs/PROMPT-INTERACTIVE-CHARTS.md): hover, tap or focus shows how far along it is; a caller that knows
// the counts behind it passes them as `tip` ("12 of 40 done · 30%").

import { cn } from "@/lib/utils";
import { Tip } from "@/components/charts/BarTip";
import type { TipContent } from "@/components/charts/ChartTooltip";

export function Progress({ value, className, label, tip }: { value: number; className?: string; label?: string; tip?: TipContent }) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <Tip
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(v)}
      label={label ?? `${Math.round(v)}% done`}
      className={cn("h-2 w-full overflow-hidden rounded-full bg-secondary", className)}
      tip={tip ?? { rows: [{ label: "Done", value: `${Math.round(v)}%`, swatchClass: "bg-primary", strong: true }] }}
    >
      <div className="h-full rounded-full bg-primary transition-all duration-300" style={{ width: `${v}%` }} />
    </Tip>
  );
}
