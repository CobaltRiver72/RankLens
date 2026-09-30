// The pre-order checks for a kit, as the person ordering reads them: hard
// blocks first (nothing overrides these), then warnings with their numbers,
// then what passed and what could not be checked. Warnings never stop an order.

import { AlertTriangle, Ban, CheckCircle2, CircleHelp } from "lucide-react";
import type { PlacementCheckResult } from "@/lib/placement/checks";
import { checksSummary } from "@/lib/placement/checks";
import { cn } from "@/lib/utils";

const LABEL: Record<string, string> = {
  "anchor-mix": "Anchor mix",
  "target-page": "Target page",
  "business-facts": "Name, phone, address",
  "fact-statement": "Facts and claims",
  footprint: "Reused copy",
  "agency-name": "Agency name",
  author: "Author",
  disavow: "Disavow",
};

export function ChecksList({ result, stale }: { result: PlacementCheckResult; stale?: boolean }) {
  return (
    <section aria-label="Pre-order checks" className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Before you order</h3>
        <span className={cn("rounded px-1.5 py-0.5 text-[11px] font-medium", result.canOrder ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200" : "bg-rose-100 text-rose-900 dark:bg-rose-950/60 dark:text-rose-200")}>
          {checksSummary(result)}
        </span>
      </div>
      {stale && <p className="text-[11px] text-muted-foreground">Shown for the text as it is now; save to store the result with the kit.</p>}
      {result.blocks.map((f, i) => (
        <div key={`b${i}`} role="alert" className="flex gap-2 rounded-md border border-rose-300 bg-rose-50 p-2 text-xs text-rose-900 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-100">
          <Ban className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <div>
            <span className="font-semibold">{LABEL[f.check] ?? f.check} — can't be ordered.</span> {f.message}
          </div>
        </div>
      ))}
      {result.warnings.map((f, i) => (
        <div key={`w${i}`} className="flex gap-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <div>
            <span className="font-semibold">{LABEL[f.check] ?? f.check}.</span> {f.message}
          </div>
        </div>
      ))}
      {result.notChecked.map((n) => (
        <div key={n.check} className="flex gap-2 rounded-md border bg-muted/40 p-2 text-xs text-muted-foreground">
          <CircleHelp className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <div>
            <span className="font-semibold">{LABEL[n.check] ?? n.check}: not checked.</span> {n.reason}.
          </div>
        </div>
      ))}
      {result.passed.length > 0 && (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
          {result.passed.map((c) => LABEL[c] ?? c).join(" · ")}
        </p>
      )}
    </section>
  );
}
