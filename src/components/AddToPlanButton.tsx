import { useLiveQuery } from "dexie-react-hooks";
import { Check, Plus } from "lucide-react";
import { db, type GamePlanKind } from "@/lib/db";
import { addToGamePlan } from "@/lib/gameplan";
import { useAppState } from "@/store/appState";
import { cn } from "@/lib/utils";

/** Compact in-row "Add to Game Plan" toggle. Stops row-click (drawer) propagation. */
export function AddToPlanButton({
  kind,
  value,
  targetPosition,
  targetPage,
}: {
  kind: GamePlanKind;
  value: string;
  targetPosition?: number;
  targetPage?: string;
}) {
  const { projectId } = useAppState();
  const inPlan = useLiveQuery(
    async () =>
      projectId
        ? !!(await db.gamePlanItem
            .where("projectId")
            .equals(projectId)
            .filter((g) => g.kind === kind && g.value === value && !g.archivedAt)
            .first())
        : false,
    [projectId, kind, value],
  );

  return (
    <button
      onClick={(e) => {
        e.stopPropagation();
        if (projectId && !inPlan) void addToGamePlan(projectId, kind, value, { targetPosition, targetPage });
      }}
      title={inPlan ? "In Game Plan" : "Add to Game Plan"}
      className={cn(
        "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium transition-colors",
        inPlan
          ? "border-transparent bg-emerald-50 text-emerald-700"
          : "border-border bg-card text-muted-foreground hover:bg-primary hover:text-primary-foreground",
      )}
    >
      {inPlan ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
      {inPlan ? "Planned" : "Plan"}
    </button>
  );
}
