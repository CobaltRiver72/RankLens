import * as React from "react";
import { Info } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * A hover (and focus, and tap) explanation behind a small "i": for the long sentences a settings list should not carry as paragraphs
 * (baselines, what a choice costs). The short help a person needs every time stays in the row's own help line.
 */
export function InfoTip({ children, label = "More about this" }: { children: React.ReactNode; label?: string }) {
  const [open, setOpen] = React.useState(false);
  return (
    <span className="group relative inline-flex align-middle" onMouseLeave={() => setOpen(false)}>
      <button type="button" aria-label={label} aria-expanded={open} onClick={() => setOpen((v) => !v)} onBlur={() => setOpen(false)} className="inline-flex h-5 w-5 items-center justify-center rounded-full text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
        <Info className="h-3.5 w-3.5" aria-hidden />
      </button>
      <span role="tooltip" className={cn("absolute left-0 top-6 z-30 w-64 max-w-[70vw] rounded-md border bg-card p-2.5 text-xs font-normal leading-snug text-foreground shadow-soft group-hover:block group-focus-within:block", open ? "block" : "hidden")}>
        {children}
      </span>
    </span>
  );
}

/**
 * One setting in a list (docs/DESIGN-SYSTEM.md §6, settings lists): the label on the left, the control on the right, a short help line in grey
 * under the control, and a long explanation behind an info hover. On a phone the label sits above the control. A forms' `Field` keeps its label
 * above; this is for a list of settings that are read down the left edge.
 */
export function SettingRow({ label, info, help, children, className }: { label: React.ReactNode; info?: React.ReactNode; help?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("grid min-w-0 gap-x-4 gap-y-1.5 border-t py-3 first:border-t-0 first:pt-0 sm:grid-cols-[8.5rem_minmax(0,1fr)]", className)}>
      <div className="flex items-start gap-1 pt-1.5 text-sm font-medium">
        <span className="min-w-0">{label}</span>
        {info && <InfoTip>{info}</InfoTip>}
      </div>
      <div className="min-w-0 space-y-1.5">
        {children}
        {help && <div className="text-xs text-muted-foreground">{help}</div>}
      </div>
    </div>
  );
}
