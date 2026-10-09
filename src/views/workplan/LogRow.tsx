// The Log tab's row: a finished item with the date it was done (editable), what changed after it, the client's report line, and
// "Did it work?".

import { DidItWork } from "@/views/work/DidItWork";
import { Button } from "@/components/ui/button";
import { ClaudeBadge, EvidenceLine } from "@/components/Provenance";
import { FOCUS_RING } from "@/lib/recordNav";
import { cn } from "@/lib/utils";
import { todayIso } from "@/lib/work/store";
import { AREA_LABEL, kindLabel, type WorkItem } from "@/lib/work/types";
import { AREA_ACCENT } from "@/views/workplan/parts";
import { ClientLineEditor, ObservedEditor, type UpdateWork } from "@/views/workplan/WorkDetail";
import { proofText } from "@/lib/report/evidence";

export function LogRow({ item, onUpdate, focus, focusRef }: { item: WorkItem; onUpdate: UpdateWork; focus?: boolean; focusRef?: ((el: HTMLElement | null) => void) | undefined }) {
  return (
    <div ref={focusRef} className={cn("rounded-lg border border-l-2 bg-card p-3", AREA_ACCENT[item.area], focus && FOCUS_RING)}>
      <div className="flex flex-wrap items-baseline gap-2">
        <input
          type="date"
          value={item.doneOn ?? ""}
          max={todayIso()}
          onChange={(e) => e.target.value && void onUpdate(item.id, { doneOn: e.target.value })}
          aria-label={`Date ${item.title} was completed`}
          title="Correct the date this was done"
          className="h-6 rounded border bg-background px-1 font-mono text-xs tabular-nums"
        />
        <span className="text-sm font-medium">{item.title}</span>
        <span className="text-[11px] text-muted-foreground">
          {AREA_LABEL[item.area]}
          {item.title !== kindLabel(item.kind) && ` · ${kindLabel(item.kind)}`}
        </span>
        {item.subjectValue && <span className="truncate text-xs text-muted-foreground">{item.subjectValue}</span>}
        <ClaudeBadge row={item} />
      </div>
      {item.proof && (
        <p className="mt-1 text-[11px] text-emerald-700 dark:text-emerald-300">
          <span className="font-medium">Done by evidence:</span> {proofText(item.proof)}
          {item.proof.before || item.proof.after ? ` (${item.proof.before ? `${item.proof.before} → ` : ""}${item.proof.after ?? ""})` : ""}
        </p>
      )}
      <EvidenceLine evidence={item.evidence} className="mt-0.5" />
      <div className="mt-2 space-y-2">
        <ClientLineEditor item={item} onUpdate={onUpdate} />
        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <ObservedEditor item={item} onUpdate={onUpdate} />
          </div>
          <Button size="sm" variant="outline" onClick={() => void onUpdate(item.id, { status: "doing" })}>
            Reopen
          </Button>
        </div>
      </div>
      <DidItWork item={item} />
    </div>
  );
}
