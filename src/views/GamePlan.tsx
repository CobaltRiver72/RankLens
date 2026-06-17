import { useLiveQuery } from "dexie-react-hooks";
import { ListChecks, Trash2, Download, ExternalLink } from "lucide-react";
import { db, type GamePlanItem, type GamePlanPriority, type GamePlanStatus } from "@/lib/db";
import { updateGamePlanItem, removeGamePlanItem, PRIORITIES, STATUSES } from "@/lib/gameplan";
import { downloadCsv } from "@/lib/export";
import { useAppState } from "@/store/appState";
import { useDetail } from "@/store/detail";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { ScrollView } from "@/components/ViewContainer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";

const PRIORITY_RANK: Record<GamePlanPriority, number> = { high: 0, medium: 1, low: 2 };
const STATUS_RANK: Record<GamePlanStatus, number> = { todo: 0, doing: 1, done: 2 };
const PRIORITY_VARIANT: Record<GamePlanPriority, "danger" | "warning" | "muted"> = {
  high: "danger",
  medium: "warning",
  low: "muted",
};

function shortValue(item: GamePlanItem): string {
  if (item.kind === "page") return item.value.replace(/^https?:\/\/[^/]+/, "") || "/";
  return item.value;
}

export function GamePlan() {
  const { projectId } = useAppState();
  const { open } = useDetail();

  const items =
    useLiveQuery(
      () => (projectId ? db.gamePlanItem.where("projectId").equals(projectId).toArray() : []),
      [projectId],
    ) ?? [];

  const sorted = [...items].sort(
    (a, b) =>
      STATUS_RANK[a.status] - STATUS_RANK[b.status] ||
      PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
      a.createdAt - b.createdAt,
  );

  const counts = {
    todo: items.filter((i) => i.status === "todo").length,
    doing: items.filter((i) => i.status === "doing").length,
    done: items.filter((i) => i.status === "done").length,
  };
  const donePct = items.length ? (counts.done / items.length) * 100 : 0;

  function exportPlan() {
    downloadCsv<GamePlanItem>(
      "ranklens-game-plan",
      [
        { key: "kind", label: "Type", value: (i) => i.kind },
        { key: "value", label: "Keyword / Page", value: (i) => i.value },
        { key: "targetPage", label: "Target page", value: (i) => i.targetPage ?? "" },
        { key: "targetPosition", label: "Target position", value: (i) => i.targetPosition ?? "" },
        { key: "priority", label: "Priority", value: (i) => i.priority },
        { key: "status", label: "Status", value: (i) => i.status },
        { key: "notes", label: "Notes", value: (i) => i.notes ?? "" },
      ],
      sorted,
    );
  }

  return (
    <ScrollView>
      <PageHeader
        title="Game Plan"
        subtitle="Your prioritized to-do list. Edit targets inline, track status, export to CSV."
        actions={
          items.length > 0 && (
            <Button variant="outline" onClick={exportPlan}>
              <Download className="h-4 w-4" /> Export CSV
            </Button>
          )
        }
      />

      {items.length === 0 ? (
        <EmptyState
          icon={ListChecks}
          title="Your game plan is empty"
          description="Open a keyword or page and click “Add to Game Plan” to build a prioritized action list here."
        />
      ) : (
        <>
          {/* Progress counter */}
          <div className="rounded-xl border bg-card p-4 shadow-soft">
            <div className="mb-2 flex items-center justify-between text-sm">
              <div className="flex gap-4">
                <span><span className="font-semibold">{counts.todo}</span> <span className="text-muted-foreground">to do</span></span>
                <span><span className="font-semibold">{counts.doing}</span> <span className="text-muted-foreground">doing</span></span>
                <span><span className="font-semibold">{counts.done}</span> <span className="text-muted-foreground">done</span></span>
              </div>
              <span className="text-muted-foreground">{Math.round(donePct)}% complete</span>
            </div>
            <Progress value={donePct} />
          </div>

          {/* Items */}
          <div className="space-y-2">
            {sorted.map((item) => (
              <div
                key={item.id}
                className={cn(
                  "rounded-xl border bg-card p-4 shadow-soft transition-opacity",
                  item.status === "done" && "opacity-60",
                )}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Badge variant="muted">{item.kind}</Badge>
                      <Badge variant={PRIORITY_VARIANT[item.priority]}>{item.priority}</Badge>
                      <button
                        className="truncate font-medium hover:underline"
                        title={item.value}
                        onClick={() => open({ kind: item.kind, value: item.value })}
                      >
                        {shortValue(item)}
                      </button>
                      <ExternalLink className="h-3 w-3 shrink-0 text-muted-foreground" />
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {/* Status segmented control */}
                    <div className="flex overflow-hidden rounded-md border">
                      {STATUSES.map((s) => (
                        <button
                          key={s}
                          onClick={() => updateGamePlanItem(item.id, { status: s })}
                          className={cn(
                            "px-2.5 py-1 text-xs font-medium capitalize transition-colors",
                            item.status === s ? "bg-primary text-primary-foreground" : "bg-card hover:bg-accent",
                          )}
                        >
                          {s}
                        </button>
                      ))}
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="text-muted-foreground hover:text-destructive"
                      onClick={() => removeGamePlanItem(item.id)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>

                {/* Editable fields */}
                <div className="mt-3 grid gap-2 sm:grid-cols-4">
                  <label className="space-y-1">
                    <span className="text-xs text-muted-foreground">Priority</span>
                    <select
                      value={item.priority}
                      onChange={(e) => updateGamePlanItem(item.id, { priority: e.target.value as GamePlanPriority })}
                      className="h-9 w-full rounded-md border border-input bg-card px-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {PRIORITIES.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-xs text-muted-foreground">Target position</span>
                    <Input
                      type="number"
                      min={1}
                      value={item.targetPosition ?? ""}
                      onChange={(e) =>
                        updateGamePlanItem(item.id, {
                          targetPosition: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </label>
                  <label className="space-y-1 sm:col-span-2">
                    <span className="text-xs text-muted-foreground">Target page</span>
                    <Input
                      value={item.targetPage ?? ""}
                      placeholder={item.kind === "page" ? item.value : "/which-page-should-rank"}
                      onChange={(e) => updateGamePlanItem(item.id, { targetPage: e.target.value || undefined })}
                    />
                  </label>
                  <label className="space-y-1 sm:col-span-4">
                    <span className="text-xs text-muted-foreground">Notes</span>
                    <Input
                      value={item.notes ?? ""}
                      placeholder="Title rewrite, internal links, content gap…"
                      onChange={(e) => updateGamePlanItem(item.id, { notes: e.target.value || undefined })}
                    />
                  </label>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </ScrollView>
  );
}
