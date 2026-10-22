import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { useLiveQuery } from "dexie-react-hooks";
import { itemNoteOf, saveItemNote } from "@/lib/notes/itemNote";
import { ListChecks, Download } from "lucide-react";
import { db, type GamePlanItem, type GamePlanPriority, type GamePlanStatus } from "@/lib/db";
import { updateGamePlanItem, removeGamePlanItem, PRIORITIES, STATUSES } from "@/lib/gameplan";
import { downloadCsv } from "@/lib/export";
import { useAppState } from "@/store/appState";
import { placeFor } from "@/lib/backlinks/nav";
import { useCitationActions, useSourceGap, useSourceLibrary } from "@/lib/useSources";
import { useDraft } from "@/lib/useData";
import { buildSourcePlan, planStatusOf, type SourcePlanItem } from "@/lib/backlinks/planItems";
import { SourcePlanSection } from "@/views/work/SourcePlanSection";
import { categoryLabel } from "@/views/backlinks/SourceGapRow";
import { useDetail } from "@/store/detail";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { DifficultyBoth, DifficultyControl, difficultyColumns } from "@/components/DifficultyControl";
import { useDifficulty } from "@/lib/difficulty/client";
import { ScrollView } from "@/components/ViewContainer";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Progress } from "@/components/ui/progress";
import { Section } from "@/components/ui/section";
import { Segmented } from "@/components/ui/segmented";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { TableFrame } from "@/components/ui/table-frame";
import { fmtInt } from "@/lib/utils";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { ByFilterSwitch, ClaudeBadge, EvidenceLine, matchesBy, type ByFilter } from "@/components/Provenance";
import { useFocusRecord } from "@/lib/recordNav";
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
/** The plan's own words for an item's status (the counts above the table say the same). */
const ITEM_STATUS_TEXT: Record<GamePlanStatus, string> = { todo: "To do", doing: "Doing", done: "Done" };
const PRIORITY_TEXT: Record<GamePlanPriority, string> = { high: "High", medium: "Medium", low: "Low" };
const STATUS_OPTIONS = STATUSES.map((s) => ({ value: s, label: ITEM_STATUS_TEXT[s] }));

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

/** What the plan row is about, and under it whether it is a keyword or a page. Done rows are dimmed. */
function ItemCell({ item, note }: { item: GamePlanItem; note?: string }) {
  return (
    <div className="min-w-0 leading-tight">
      <div className="flex min-w-0 items-center gap-1.5">
        <span className={item.status === "done" ? "truncate font-medium text-muted-foreground" : "truncate font-medium"} title={item.value}>
          {shortValue(item)}
        </span>
        <ClaudeBadge row={item} />
      </div>
      <div className="truncate text-[11px] text-muted-foreground" title={note || undefined}>
        {item.kind === "page" ? "Page" : "Keyword"}
        {note ? ` · ${note}` : ""}
      </div>
    </div>
  );
}

/** The goal: the position wanted and the page that should rank. Opened in the drawer to change. */
function TargetCell({ item }: { item: GamePlanItem }) {
  const page = item.targetPage ? item.targetPage.replace(/^https?:\/\/[^/]+/, "") || "/" : null;
  if (item.targetPosition == null && !page) return <span className="text-muted-foreground">—</span>;
  return (
    <div className="min-w-0 leading-tight">
      <div className="truncate">{item.targetPosition != null ? `Position ${item.targetPosition}` : "No position set"}</div>
      <div className="truncate text-[11px] text-muted-foreground" title={item.targetPage}>
        {page ?? "No page set"}
      </div>
    </div>
  );
}

/** A menu or switch inside a clickable table row: its click must not open the row. */
const stop = (e: React.SyntheticEvent) => e.stopPropagation();

function PriorityMenu({ item }: { item: GamePlanItem }) {
  return (
    <span className="inline-flex max-w-full" onClick={stop}>
      <Select size="sm" value={item.priority} onChange={(e) => void updateGamePlanItem(item.id, { priority: e.target.value as GamePlanPriority })} aria-label={`Priority of ${shortValue(item)}`}>
        {PRIORITIES.map((p) => (
          <option key={p} value={p}>
            {PRIORITY_TEXT[p]}
          </option>
        ))}
      </Select>
    </span>
  );
}

function StatusSwitch({ item }: { item: GamePlanItem }) {
  return (
    <span className="inline-flex max-w-full" onClick={stop}>
      <Segmented size="sm" label={`Status of ${shortValue(item)}`} options={STATUS_OPTIONS} value={item.status} onChange={(status) => void updateGamePlanItem(item.id, { status })} />
    </span>
  );
}

export function GamePlan() {
  const { projectId, setView, setScreenTab } = useAppState();
  const { open } = useDetail();
  const wide = useMediaQuery(TABLE_MEDIA);

  const allQuery = useLiveQuery(
    () => (projectId ? db.gamePlanItem.where("projectId").equals(projectId).filter((g) => !g.archivedAt).toArray() : []),
    [projectId],
  );
  // Still reading: not the same as an empty plan.
  const loading = allQuery === undefined;
  const allItems = React.useMemo(() => allQuery ?? [], [allQuery]);
  const [by, setBy] = React.useState<ByFilter>("all");
  const items = React.useMemo(() => allItems.filter((i) => matchesBy(i, by)), [allItems, by]);
  const { focusId } = useFocusRecord();
  const [editId, setEditId] = React.useState<string | null>(null);

  // "Saved" next to the fields that save as you type: shown for a moment after each write.
  const [saved, setSaved] = React.useState(false);
  const savedTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const flashSaved = React.useCallback(() => {
    setSaved(true);
    clearTimeout(savedTimer.current);
    savedTimer.current = setTimeout(() => setSaved(false), 2500);
  }, []);
  React.useEffect(() => () => clearTimeout(savedTimer.current), []);

  /**
   * Link building, pulled in from the Sources tab.
   *
   * Kept as its own list rather than folded into gamePlanItem rows: these are
   * citation actions, not game-plan rows, and the table below edits by
   * gamePlanItem id. Mixing them would send updateGamePlanItem an id that does
   * not exist and lose the edit silently.
   */
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  // Each item's note is the keyword's ONE note (src/lib/notes/itemNote.ts): the one the Search Console drawer and the SERP Tracker sheet show.
  const tagNotes = useLiveQuery(async () => (projectId ? new Map((await db.tag.where("projectId").equals(projectId).toArray()).map((t) => [`${t.kind}|${t.value}`, t] as const)) : new Map()), [projectId]);
  const noteOf = React.useCallback((i: GamePlanItem) => itemNoteOf(tagNotes?.get(`${i.kind}|${i.value}`), [i]), [tagNotes]);
  const citations = useCitationActions(projectId);
  const library = useSourceLibrary();
  const gapRows = useSourceGap(projectId);
  const sourcePlan = React.useMemo(
    () => buildSourcePlan(citations, library, gapRows),
    [citations, library, gapRows],
  );

  const sorted = React.useMemo(
    () =>
      [...items].sort(
        (a, b) =>
          STATUS_RANK[a.status] - STATUS_RANK[b.status] ||
          PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
          a.createdAt - b.createdAt,
      ),
    [items],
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
        { key: "notes", label: "Notes", value: (i) => noteOf(i) },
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

  const difficulty = useDifficulty(projectId);
  const keywordItems = React.useMemo(() => allItems.filter((i) => i.kind === "keyword").map((i) => i.value), [allItems]);
  const columns = React.useMemo<ColumnDef<GamePlanItem, unknown>[]>(
    () => [
      {
        id: "item",
        header: "Keyword or page",
        size: COL_W.primary,
        accessorFn: (i) => i.value,
        cell: ({ row }) => <ItemCell item={row.original} note={noteOf(row.original)} />,
        meta: { label: "Keyword or page" } satisfies ColumnMetaRL,
      },
      {
        id: "priority",
        header: "Priority",
        size: COL_W.number,
        accessorFn: (i) => PRIORITY_RANK[i.priority],
        cell: ({ row }) => <PriorityMenu item={row.original} />,
        meta: { label: "Priority", exportValue: (i: GamePlanItem) => PRIORITY_TEXT[i.priority] } satisfies ColumnMetaRL,
      },
      {
        id: "status",
        header: "Status",
        size: COL_W.text,
        accessorFn: (i) => STATUS_RANK[i.status],
        cell: ({ row }) => <StatusSwitch item={row.original} />,
        meta: { label: "Status", exportValue: (i: GamePlanItem) => ITEM_STATUS_TEXT[i.status] } satisfies ColumnMetaRL,
      },
      {
        id: "target",
        header: "Target",
        size: COL_W.text,
        accessorFn: (i) => `${i.targetPosition ?? ""} ${i.targetPage ?? ""}`.trim(),
        cell: ({ row }) => <TargetCell item={row.original} />,
        meta: { label: "Target (position and page)" } satisfies ColumnMetaRL,
      },
      ...difficultyColumns<GamePlanItem>((i) => (i.kind === "keyword" ? i.value : ""), difficulty.bySource),
    ],
    [noteOf, difficulty.bySource],
  );

  const editing = editId ? allItems.find((i) => i.id === editId) ?? null : null;
  const kindWord = (i: GamePlanItem) => (i.kind === "page" ? "page" : "keyword");

  return (
    <ScrollView>
      <PageHeader
        title="Game Plan"
        subtitle="Your prioritized to-do list: targets, status and notes for each keyword and page."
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
                <Download /> Export CSV
              </Button>
            )}
          </>
        }
      />

      {loading ? (
        <TableFrame rows={0} loading>
          {null}
        </TableFrame>
      ) : totalCount === 0 && allItems.length === 0 ? (
        <EmptyState
          icon={ListChecks}
          title="Your game plan is empty"
          description="Open a keyword or page and click “Add to Game Plan”, or add sources to your plan in Backlinks → Work → Citations. Both land here."
          action={
            <Button onClick={() => setView("backlinks") && setScreenTab(placeFor("work", "citations"))}>Open Backlinks → Citations</Button>
          }
        />
      ) : (
        <>
          <section aria-label="Progress" className="space-y-3">
            <StatGrid cols={4}>
              <StatCard label="To do" value={fmtInt(counts.todo)} />
              <StatCard label="Doing" value={fmtInt(counts.doing)} />
              <StatCard label="Done" value={fmtInt(counts.done)} />
              <StatCard label="Complete" value={`${Math.round(donePct)}%`} meta={`${fmtInt(counts.done)} of ${fmtInt(totalCount)}`} />
            </StatGrid>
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
          </section>

          <SourcePlanSection
            items={sourcePlan}
            projectId={projectId}
            action={
              <Button variant="ghost" size="sm" onClick={exportSources}>
                <Download /> Export link building
              </Button>
            }
          />

          {allItems.length > 0 && (
            <Section title="Keywords and pages">
              {keywordItems.length > 0 && <DifficultyControl projectId={projectId} keywords={keywordItems} available={difficulty.available} onDone={difficulty.reload} />}
              {wide ? (
                <div className="space-y-2">
                  <TableFrame rows={sorted.length} density="twoLine">
                    <DataTable<GamePlanItem>
                      data={sorted}
                      columns={columns}
                      getRowId={(i) => i.id}
                      searchText={(i) => `${i.value} ${i.targetPage ?? ""} ${noteOf(i)}`}
                      onRowClick={(i) => setEditId(i.id)}
                      density="twoLine"
                      searchPlaceholder="Search the plan"
                      exportName="ranklens-game-plan-view"
                      highlightRowId={focusId}
                    />
                  </TableFrame>
                  <p className="text-xs text-muted-foreground">Click a row to set its target and notes.</p>
                </div>
              ) : (
                <PhoneCards<GamePlanItem>
                  rows={sorted}
                  getId={(i) => i.id}
                  title={(i) => <ItemCell item={i} note={noteOf(i)} />}
                  stats={(i) => [
                    { label: "Priority", value: <PriorityMenu item={i} /> },
                    { label: "Status", value: <StatusSwitch item={i} /> },
                    { label: "Target", value: <TargetCell item={i} /> },
                    ...(i.kind === "keyword" ? [{ label: "Difficulty", value: <DifficultyBoth keyword={i.value} bySource={difficulty.bySource} /> }] : []),
                  ]}
                  onOpen={(i) => setEditId(i.id)}
                  openLabel="Edit target and notes"
                  empty="Nothing matches."
                />
              )}
            </Section>
          )}
        </>
      )}

      <Sheet open={!!editing} onOpenChange={(o) => !o && setEditId(null)}>
        <SheetContent width="w-full sm:max-w-lg">
          {editing && (
            <div className="flex h-full min-h-0 flex-col">
              <div className="space-y-1 border-b p-4 pr-12">
                <h2 className="text-base font-semibold [overflow-wrap:anywhere]" title={editing.value}>
                  {shortValue(editing)}
                </h2>
                <p className="text-xs text-muted-foreground">
                  {editing.kind === "page" ? "Page" : "Keyword"} <ClaudeBadge row={editing} className="ml-1" />
                </p>
                <EvidenceLine evidence={editing.evidence} />
              </div>
              <div className="min-h-0 flex-1 space-y-4 overflow-auto p-4 scrollbar-thin">
                {saved && <Note tone="good">Saved</Note>}
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Priority">
                    <Select
                      className="w-full"
                      value={editing.priority}
                      onChange={(e) => {
                        void updateGamePlanItem(editing.id, { priority: e.target.value as GamePlanPriority });
                        flashSaved();
                      }}
                    >
                      {PRIORITIES.map((p) => (
                        <option key={p} value={p}>
                          {PRIORITY_TEXT[p]}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Target position">
                    <DraftInput
                      type="number"
                      min={1}
                      stored={editing.targetPosition == null ? "" : String(editing.targetPosition)}
                      onCommit={(v) => {
                        void updateGamePlanItem(editing.id, { targetPosition: v && Number.isFinite(Number(v)) ? Number(v) : undefined });
                        flashSaved();
                      }}
                    />
                  </Field>
                </div>
                <Field label="Target page">
                  <DraftInput
                    stored={editing.targetPage ?? ""}
                    placeholder={editing.kind === "page" ? editing.value : "/which-page-should-rank"}
                    onCommit={(v) => {
                      void updateGamePlanItem(editing.id, { targetPage: v || undefined });
                      flashSaved();
                    }}
                  />
                </Field>
                <Field label="Notes">
                  <DraftInput
                    stored={noteOf(editing)}
                    placeholder="Title rewrite, internal links, content gap…"
                    onCommit={(v) => {
                      // The keyword's one note: also shown in the Search Console drawer and the SERP Tracker sheet.
                      void saveItemNote(editing.projectId, editing.kind, editing.value, v || undefined);
                      flashSaved();
                    }}
                  />
                </Field>
                <div className="flex flex-wrap items-center gap-2 border-t pt-3">
                  <Button
                    variant="outline"
                    onClick={() => {
                      setEditId(null);
                      open({ kind: editing.kind, value: editing.value });
                    }}
                  >
                    Open {kindWord(editing)} details
                  </Button>
                  <Button
                    variant="ghost"
                    title="Remove from the plan (archived, not deleted)"
                    onClick={() => {
                      void removeGamePlanItem(editing.id);
                      setEditId(null);
                    }}
                  >
                    Remove
                  </Button>
                </div>
              </div>
            </div>
          )}
        </SheetContent>
      </Sheet>
    </ScrollView>
  );
}
