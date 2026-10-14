import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Check, Plus } from "lucide-react";
import { db, type GamePlanKind } from "@/lib/db";
import { addToGamePlan } from "@/lib/gameplan";
import { useAppState } from "@/store/appState";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Compact in-row "Add to Game Plan" button. Stops row-click (drawer) propagation. Once it is planned it shows as done (aria-disabled, not disabled, so a click on it never falls through to the row). */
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
  const [failed, setFailed] = React.useState(false);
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
    <Button
      size="xs"
      variant="outline"
      aria-disabled={!!inPlan}
      onClick={(e) => {
        e.stopPropagation();
        if (!projectId || inPlan) return;
        setFailed(false);
        addToGamePlan(projectId, kind, value, { targetPosition, targetPage }).catch(() => setFailed(true));
      }}
      title={inPlan ? "In Game Plan" : failed ? "Couldn't add it. Try again." : "Add to Game Plan"}
      className={cn(inPlan && "cursor-default border-transparent bg-good-soft text-good hover:bg-good-soft hover:text-good", failed && !inPlan && "border-bad/40 text-bad")}
    >
      {inPlan ? <Check /> : <Plus />}
      {inPlan ? "Planned" : failed ? "Try again" : "Plan"}
    </Button>
  );
}
