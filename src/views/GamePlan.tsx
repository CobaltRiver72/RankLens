import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ListChecks, Download, ExternalLink } from "lucide-react";
import { db, type GamePlanItem, type GamePlanPriority, type GamePlanStatus } from "@/lib/db";
import { updateGamePlanItem, removeGamePlanItem, PRIORITIES, STATUSES } from "@/lib/gameplan";
import { downloadCsv } from "@/lib/export";
import { useAppState } from "@/store/appState";
import { useCitationActions, useSourceGap, useSourceLibrary } from "@/lib/useSources";
import { useDraft } from "@/lib/useData";
import { buildSourcePlan, planStatusOf, type SourcePlanItem } from "@/lib/backlinks/planItems";
import { SourcePlanSection } from "@/views/work/SourcePlanSection";
import { categoryLabel } from "@/views/backlinks/SourceGapRow";
import { useDetail } from "@/store/detail";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { ScrollView } from "@/components/ViewContainer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";
import { ByFilterSwitch, ClaudeBadge, EvidenceLine, matchesBy, type ByFilter } from "@/components/Provenance";
import { FOCUS_RING, useFocusRecord } from "@/lib/recordNav";
import { shareText } from "@/lib/charts/chartMath";

/** Kebab slug from a client name, safe for a filename. */
function slugify(name: string): string {
  return name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "client";
}

const PRIORITY_RANK: Record<GamePlanPriority, number> = { high: 0, medium: 1, low: 2 };
const STATUS_RANK: Record<GamePlanStatus, number> = { todo: 0, doing: 1, done: 2 };
/** Citation wording, not game-plan wording: you submit a listing, you do not "do" it. */
const STATUS_TEXT: Record<"todo" | "doing" | "done", string> = {
  todo: "To do",
  doing: "Submitted",
  done: "Live",
};

const PRIORITY_VARIANT: Record<GamePlanPriority, "danger" | "warning" | "muted"> = {
  high: "danger",
  medium: "warning",
  low: "muted",
};

function shortValue(item: GamePlanItem): string {
  if (item.kind === "page") return item.value.replace(/^https?:\/\/[^/]+/, "") || "/";
  return item.value;
}

/**
 * An Input over one stored field, edited through a draft (see useDraft): bound
 * straight to a write per keystroke, the caret jumped to the end of the notes
 * after every character and fast typing lost letters.
 */
function DraftInput({
  stored,
  onCommit,
  ...rest
}: { stored: string; onCommit: (next: string) => void } & Omit<
  React.ComponentProps<typeof Input>,
  "value" | "onChange" | "onBlur" | "onFocus"
>) {
  const d = useDraft(stored, onCommit);
  return <Input {...rest} value={d.value} onFocus={d.onFocus} onChange={(e) => d.onChange(e.target.value)} onBlur={d.onBlur} />;
}

export function GamePlan() {
  const { projectId } = useAppState();
  const { open } = useDetail();

  const allItems =
    useLiveQuery(
      () => (projectId ? db.gamePlanItem.where("projectId").equals(projectId).filter((g) => !g.archivedAt).toArray() : []),
      [projectId],
    ) ?? [];
  const [by, setBy] = React.useState<ByFilter>("all");
  const items = allItems.filter((i) => matchesBy(i, by));
  const { isFocus, focusRef } = useFocusRecord();

  /**
   * Link building, pulled in from the Sources tab.
   *
   * Kept as its own list rather than folded into gamePlanItem rows: these are
   * citation actions, not game-plan rows, and the card below edits by
   * gamePlanItem id. Mixing them would send updateGamePlanItem an id that does
   * not exist and lose the edit silently.
   */
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const citations = useCitationActions(projectId);
  const library = useSourceLibrary();
  const gapRows = useSourceGap(projectId);
  const sourcePlan = React.useMemo(
    () => buildSourcePlan(citations, library, gapRows),
    [citations, library, gapRows],
  );

  const sorted = [...items].sort(
    (a, b) =>
      STATUS_RANK[a.status] - STATUS_RANK[b.status] ||
      PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
      a.createdAt - b.createdAt,
  );

  // Counted together: a plan that says "40% complete" while ignoring half the
  // work you queued is worse than no number at all.
  const planStatuses = sourcePlan.map(planStatusOf);
  const counts = {
    todo: items.filter((i) => i.status === "todo").length + planStatuses.filter((s) => s === "todo").length,
    doing: items.filter((i) => i.status === "doing").length + planStatuses.filter((s) => s === "doing").length,
    done: items.filter((i) => i.status === "done").length + planStatuses.filter((s) => s === "done").length,
  };
  const totalCount = items.length + sourcePlan.length;
  const donePct = totalCount ? (counts.done / totalCount) * 100 : 0;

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

  function exportSources() {
    downloadCsv<SourcePlanItem>(
      // Client-named, like the plan export in the Sources tab: at 34 clients,
      // identically named files in one Downloads folder are unusable.
      `${slugify(project?.name ?? "client")}-link-building`,
      [
        { key: "source", label: "Source", value: (i) => i.name },
        { key: "domain", label: "Domain", value: (i) => i.domainKey },
        // Through the label map, like every other view that shows a category —
        // otherwise the VA reads "data-aggregator" here and "Data aggregator"
        // in the file exported from Sources, for the same source.
        { key: "category", label: "Category", value: (i) => categoryLabel(i.category) },
        { key: "status", label: "Status", value: (i) => STATUS_TEXT[planStatusOf(i)] },
        // Separate from Status on purpose: a tool seeing a link is evidence, not
        // a decision. An unclaimed listing reads "yes" here and "To do" above.
        { key: "seen", label: "Tool sees a link", value: (i) => (i.present ? "yes" : "") },
        { key: "url", label: "Go here", value: (i) => i.url },
        { key: "notes", label: "Notes", value: (i) => i.notes ?? "" },
      ],
      sourcePlan,
    );
  }

  return (
    <ScrollView>
      <PageHeader
        title="Game Plan"
        subtitle="Your prioritized to-do list. Edit targets inline, track status, export to CSV."
        actions={
          // Gated on the keyword/page rows it actually exports, NOT on the
          // combined count: widening this to totalCount put the button on screen
          // for a client whose plan is entirely link building, where it wrote a
          // CSV containing a header row and nothing else. Link building has its
          // own export inside its own section.
          <>
            {allItems.length > 0 && (
              <ByFilterSwitch value={by} onChange={setBy} counts={{ claude: allItems.filter((i) => i.createdBy === "claude").length, total: allItems.length }} />
            )}
            {items.length > 0 && (
              <Button variant="outline" onClick={exportPlan}>
                <Download className="h-4 w-4" /> Export CSV
              </Button>
            )}
          </>
        }
      />

      {totalCount === 0 ? (
        <EmptyState
          icon={ListChecks}
          title="Your game plan is empty"
          description="Open a keyword or page and click “Add to Game Plan”, or add sources to your plan in Backlinks → Sources — both land here."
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
            <Progress
              value={donePct}
              label={`${counts.done} of ${totalCount} done`}
              tip={{
                title: "Game plan",
                rows: [
                  { label: "Done", value: shareText(counts.done, totalCount, "item"), swatchClass: "bg-primary", strong: true },
                  { label: "Doing", value: String(counts.doing) },
                  { label: "To do", value: String(counts.todo) },
                ],
              }}
            />
          </div>

          <SourcePlanSection
            items={sourcePlan}
            projectId={projectId}
            action={
              <Button variant="ghost" size="sm" onClick={exportSources}>
                <Download className="h-4 w-4" /> Export for VA
              </Button>
            }
          />

          {/* Items */}
          <div className="space-y-2">
            {sorted.map((item) => (
              <div
                key={item.id}
                ref={focusRef(item.id)}
                className={cn(
                  "rounded-xl border bg-card p-4 shadow-soft transition-opacity",
                  item.status === "done" && "opacity-60",
                  isFocus(item.id) && FOCUS_RING,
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
                      <ClaudeBadge row={item} />
                    </div>
                    <EvidenceLine evidence={item.evidence} className="mt-1" />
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
                      size="sm"
                      className="text-muted-foreground"
                      title="Remove from the plan (archived, not deleted)"
                      onClick={() => removeGamePlanItem(item.id)}
                    >
                      Remove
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
                    <DraftInput
                      type="number"
                      min={1}
                      stored={item.targetPosition == null ? "" : String(item.targetPosition)}
                      onCommit={(v) =>
                        updateGamePlanItem(item.id, {
                          targetPosition: v && Number.isFinite(Number(v)) ? Number(v) : undefined,
                        })
                      }
                    />
                  </label>
                  <label className="space-y-1 sm:col-span-2">
                    <span className="text-xs text-muted-foreground">Target page</span>
                    <DraftInput
                      stored={item.targetPage ?? ""}
                      placeholder={item.kind === "page" ? item.value : "/which-page-should-rank"}
                      onCommit={(v) => updateGamePlanItem(item.id, { targetPage: v || undefined })}
                    />
                  </label>
                  <label className="space-y-1 sm:col-span-4">
                    <span className="text-xs text-muted-foreground">Notes</span>
                    <DraftInput
                      stored={item.notes ?? ""}
                      placeholder="Title rewrite, internal links, content gap…"
                      onCommit={(v) => updateGamePlanItem(item.id, { notes: v || undefined })}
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
