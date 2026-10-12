// ---------------------------------------------------------------------------
// Campaigns — one playbook, every client, one grid.
//
// GLOBAL, not project-scoped, and that is the entire point. The operator's
// stated failure is "we do some tasks over and over and I miss them often"
// across 34 clients. A per-client list cannot show that: the missed one is
// invisible until you open the 34th list. Here a missed step is an empty cell
// in a row, and the column footer counts how many clients are still short.
//
// The grid is deliberately dense and clickable rather than pretty. Advancing a
// step is one click in the cell, because anything slower will not be kept up to
// date across 34 rows, and a half-maintained grid is worse than none — gaps
// would read as work not done rather than work not logged.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Megaphone, Plus, Trash2, Check, Loader2, Archive } from "lucide-react";
import { db } from "@/lib/db";
import { useAppState } from "@/store/appState";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { FillView } from "@/components/ViewContainer";
import { cn } from "@/lib/utils";
import { Segmented } from "@/components/ui/segmented";
import { ClaudeBadge, EvidenceLine } from "@/components/Provenance";
import { useFocusRecord } from "@/lib/recordNav";
import { AREA_LABEL, WORK_KINDS, WORK_KIND_BY_KEY, kindLabel, type WorkItem, type WorkStatus } from "@/lib/work/types";
import { horizonMonths, monthKey, monthLabel, updateWork } from "@/lib/work/store";
import {
  activeSteps,
  applyPlaybook,
  campaignGrid,
  createPlaybook,
  deletePlaybook,
  listPlaybooks,
  newStep,
  savePlaybook,
  STARTER_STEPS,
  withStepAdded,
  withStepRemoved,
  type Playbook,
} from "@/lib/work/playbook";

/** Click order: planned -> doing -> done, and there it stops. Dropped is a
 *  right-click alternative rather than part of the cycle, so a stray extra
 *  click on a finished cell cannot silently mark work abandoned.
 *
 *  Done does not cycle back either. It used to go to planned, which erased the
 *  completion date; two more clicks then stamped TODAY in its place — a false
 *  intervention date, the one number the rank pivot relies on. Reopening is
 *  deliberate, from the client's Work Plan. */
const NEXT: Record<WorkStatus, WorkStatus> = {
  planned: "doing",
  doing: "done",
  done: "done",
  dropped: "planned",
};

const CELL: Record<WorkStatus, string> = {
  planned: "bg-muted/50 text-muted-foreground hover:bg-accent",
  doing: "bg-amber-200 text-amber-950 hover:bg-amber-300 dark:bg-amber-900/70 dark:text-amber-100",
  done: "bg-emerald-500 text-white hover:bg-emerald-600 dark:bg-emerald-700",
  dropped: "bg-card text-muted-foreground/50 line-through hover:bg-accent",
};

export function Campaigns() {
  const { setView, setProjectId } = useAppState();
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [month, setMonth] = React.useState(monthKey(new Date()));
  const [busy, setBusy] = React.useState(false);
  const [applied, setApplied] = React.useState<string | null>(null);
  const [editing, setEditing] = React.useState(false);
  // Which clients the grid lists: only those this playbook was applied to for
  // the month (the default), or every client, with the rest shown as not applied.
  const [whoShown, setWhoShown] = React.useState<"applied" | "all">("applied");
  // A deep link from a work item ("From the playbook: …") selects that playbook.
  const { focusId, month: focusMonth } = useFocusRecord();
  React.useEffect(() => {
    if (focusId) setSelectedId(focusId);
    if (focusMonth) setMonth(focusMonth);
  }, [focusId, focusMonth]);

  const playbooks = useLiveQuery(() => listPlaybooks(), []) ?? [];
  const projects = useLiveQuery(() => db.project.orderBy("name").toArray(), []) ?? [];
  const selected = playbooks.find((p) => p.id === selectedId) ?? playbooks[0] ?? null;
  // Removed steps stay in the playbook (see PlaybookStep.retired) but are not columns.
  const steps = selected ? activeSteps(selected) : [];

  const grid = useLiveQuery(
    () => (selected ? campaignGrid(selected.id, month) : Promise.resolve(new Map())),
    [selected?.id, month],
  ) as Map<string, Map<string, WorkItem>> | undefined;

  const months = React.useMemo(() => {
    // Past months stay reachable so last month's grid can still be corrected.
    const prev = monthKey(new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1));
    return [...new Set([prev, ...horizonMonths(3), month])].sort();
  }, [month]);

  // One playbook per click: a double click used to make two.
  const [seeding, setSeeding] = React.useState(false);
  const seed = async () => {
    if (seeding) return;
    setSeeding(true);
    try {
      const p = await createPlaybook(
        `Monthly SEO push — ${monthLabel(monthKey(new Date()))}`,
        STARTER_STEPS.map((s) => newStep(s.kind, s.priority)),
      );
      setSelectedId(p.id);
    } finally {
      setSeeding(false);
    }
  };

  const doApply = async () => {
    if (!selected || projects.length === 0) return;
    setBusy(true);
    try {
      const res = await applyPlaybook(
        selected,
        projects.map((p) => p.id),
        month,
      );
      setApplied(
        res.created === 0
          ? `Already applied — all ${res.existed} items exist for ${monthLabel(month)}`
          : `Added ${res.created} items across ${projects.length} clients${res.existed ? `, left ${res.existed} existing untouched` : ""}`,
      );
    } finally {
      setBusy(false);
    }
  };

  if (playbooks.length === 0) {
    return (
      <FillView>
        <PageHeader title="Campaigns" subtitle="One playbook, applied across every client" />
        <EmptyState
          icon={Megaphone}
          title="No playbook yet"
          description="A playbook is the set of things you do for every client this month. Define it once, apply it to all of them, then watch one grid instead of 34 lists."
          action={<Button onClick={() => void seed()}>Start from this month's plan</Button>}
        />
      </FillView>
    );
  }

  return (
    <FillView>
      <PageHeader
        title="Campaigns"
        subtitle={selected ? `${steps.length} steps · ${projects.length} clients` : undefined}
        actions={
          <>
            <Button variant="outline" onClick={() => setEditing((v) => !v)}>
              {editing ? "Done editing" : "Edit steps"}
            </Button>
            <Button onClick={() => void doApply()} disabled={busy || !selected}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
              Apply to all {projects.length}
            </Button>
          </>
        }
      />

      <div className="flex flex-wrap items-end gap-3">
        <div className="flex min-w-0 max-w-full flex-col gap-1">
          <label htmlFor="cp-pb" className="text-xs font-medium text-muted-foreground">
            Playbook
          </label>
          <select
            id="cp-pb"
            value={selected?.id ?? ""}
            onChange={(e) => setSelectedId(e.target.value)}
            className="h-9 min-w-[min(18rem,100%)] rounded-md border bg-background px-2 text-sm"
          >
            {playbooks.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.createdBy === "claude" ? " · by Claude" : ""}
              </option>
            ))}
          </select>
        </div>
        {selected && (selected.createdBy === "claude" || selected.updatedBy === "claude") && (
          <div className="flex h-9 flex-col justify-center">
            <ClaudeBadge row={selected} />
            <EvidenceLine evidence={selected.evidence} />
          </div>
        )}
        <div className="flex min-w-0 max-w-full flex-col gap-1">
          <label htmlFor="cp-month" className="text-xs font-medium text-muted-foreground">
            Month
          </label>
          <select
            id="cp-month"
            value={month}
            onChange={(e) => {
              setMonth(e.target.value);
              setApplied(null);
            }}
            className="h-9 rounded-md border bg-background px-2 text-sm"
          >
            {months.map((m) => (
              <option key={m} value={m}>
                {monthLabel(m)}
              </option>
            ))}
          </select>
        </div>
        <Button variant="outline" onClick={() => void seed()} disabled={seeding}>
          <Plus className="h-4 w-4" /> New playbook
        </Button>
      </div>

      {grid && grid.size > 0 && (
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <Segmented
            size="sm"
            label="Clients shown"
            value={whoShown}
            onChange={setWhoShown}
            options={[
              { value: "applied", label: `Applied to (${grid.size})` },
              { value: "all", label: `All clients (${projects.length})` },
            ]}
          />
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-3 w-5 rounded border border-dashed border-muted-foreground/50 bg-[repeating-linear-gradient(135deg,transparent,transparent_3px,hsl(var(--muted))_3px,hsl(var(--muted))_5px)]" /> not applied
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-3 w-5 rounded border bg-muted/50" /> planned
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-3 w-5 rounded bg-amber-200 dark:bg-amber-900/70" /> doing
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-3 w-5 rounded bg-emerald-500" /> done
          </span>
        </div>
      )}
      {applied && <p className="text-xs text-muted-foreground">{applied}</p>}
      <p className="text-xs text-muted-foreground">
        Applying only creates what is missing — it never resets a step you have already finished, so it is safe to
        press again any time. That is the recurrence mechanism: no timer to trust.
      </p>

      {editing && selected && <StepEditor playbook={selected} />}

      {!grid || grid.size === 0 ? (
        <EmptyState
          icon={Megaphone}
          title={`Nothing applied for ${monthLabel(month)}`}
          description={`Press "Apply to all ${projects.length}" to create this playbook's steps for every client.`}
        />
      ) : (
        <div className="min-h-0 flex-1 overflow-auto rounded-lg border scrollbar-thin">
          <table className="w-full border-collapse text-sm">
            <thead className="sticky top-0 z-10 bg-muted">
              <tr>
                <th className="sticky left-0 z-20 border-b border-r bg-muted px-3 py-2 text-left text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  Client
                </th>
                {steps.map((s) => (
                  <th
                    key={s.key}
                    className="border-b border-r px-2 py-2 text-left text-[11px] font-medium text-muted-foreground"
                    title={`${AREA_LABEL[WORK_KIND_BY_KEY.get(s.kind)?.area ?? "onpage"]} · ${kindLabel(s.kind)}`}
                  >
                    <span className="block max-w-[7.5rem] leading-tight">{s.title || kindLabel(s.kind)}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {projects.map((proj) => {
                const row = grid.get(proj.id);
                if (!row && whoShown === "applied") return null;
                return (
                  <tr key={proj.id} className="hover:bg-accent/30">
                    <td className="sticky left-0 z-10 border-b border-r bg-card px-3 py-1.5">
                      <button
                        onClick={() => {
                          setProjectId(proj.id);
                          setView("workplan");
                        }}
                        className="max-w-[13rem] truncate text-left text-sm hover:underline"
                        title={`Open ${proj.name}'s work plan`}
                      >
                        {proj.name}
                      </button>
                    </td>
                    {steps.map((s) => {
                      const item = row?.get(s.key);
                      if (!item)
                        return (
                          <td key={s.key} className="border-b border-r p-1">
                            <span
                              className="flex h-6 items-center justify-center rounded border border-dashed border-muted-foreground/40 bg-[repeating-linear-gradient(135deg,transparent,transparent_3px,hsl(var(--muted))_3px,hsl(var(--muted))_5px)] text-[10px] text-muted-foreground"
                              title={`Not applied: ${proj.name} has no "${s.title || kindLabel(s.kind)}" item for ${monthLabel(month)}. Press "Apply" to create it.`}
                            >
                              –
                            </span>
                          </td>
                        );
                      const done = item.status === "done";
                      return (
                        <td key={s.key} className="border-b border-r p-1">
                          <button
                            onClick={() => {
                              if (!done) void updateWork(item.id, { status: NEXT[item.status] });
                            }}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              // Dropping finished work would erase its date the same way.
                              if (!done) void updateWork(item.id, { status: "dropped" });
                            }}
                            title={
                              done
                                ? `${item.title} — done on ${item.doneOn ?? "an unrecorded date"}\nTo reopen it, use this client's Work Plan (Log tab)`
                                : `${item.title} — ${item.status}\nClick to advance, right-click to drop`
                            }
                            className={cn(
                              "block h-6 w-full rounded text-[10px] font-medium transition-colors",
                              CELL[item.status],
                            )}
                          >
                            {item.status === "done" ? "✓" : item.status === "doing" ? "···" : ""}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="sticky bottom-0 bg-muted">
              <tr>
                <td className="sticky left-0 z-20 border-t border-r bg-muted px-3 py-1.5 text-[11px] font-medium text-muted-foreground">
                  Still to do
                </td>
                {steps.map((s) => {
                  let outstanding = 0;
                  let present = 0;
                  for (const row of grid.values()) {
                    const it = row.get(s.key);
                    if (it) present += 1;
                    if (it && it.status !== "done" && it.status !== "dropped") outstanding += 1;
                  }
                  // A step no client has (added after Apply) isn't "all done": nothing was made for it yet.
                  if (present === 0)
                    return (
                      <td key={s.key} className="border-t border-r px-2 py-1.5 text-center text-xs text-muted-foreground" title={`No client has this step for ${monthLabel(month)} yet: press "Apply" to create it.`}>
                        not applied
                      </td>
                    );
                  return (
                    <td
                      key={s.key}
                      className={cn(
                        "border-t border-r px-2 py-1.5 text-center text-xs font-semibold tabular-nums",
                        outstanding === 0 ? "text-emerald-600" : "text-amber-600",
                      )}
                    >
                      {outstanding === 0 ? "all done" : outstanding}
                    </td>
                  );
                })}
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </FillView>
  );
}

function StepEditor({ playbook }: { playbook: Playbook }) {
  const [name, setName] = React.useState(playbook.name);
  const [addKind, setAddKind] = React.useState(WORK_KINDS[0].key);

  React.useEffect(() => setName(playbook.name), [playbook.id, playbook.name]);

  return (
    <div className="rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <label htmlFor="pb-name" className="text-xs font-medium text-muted-foreground">
            Playbook name
          </label>
          <input
            id="pb-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => void savePlaybook({ ...playbook, name: name.trim() || playbook.name })}
            className="h-9 w-80 rounded-md border bg-background px-2 text-sm"
          />
        </div>
        {/* max-w-full: a select is as wide as its longest option (357px here),
            and uncapped it ran out of the card and slid the page sideways on a phone. */}
        <div className="flex min-w-0 max-w-full flex-col gap-1">
          <label htmlFor="pb-add" className="text-xs font-medium text-muted-foreground">
            Add a step
          </label>
          <select
            id="pb-add"
            value={addKind}
            onChange={(e) => setAddKind(e.target.value)}
            className="h-9 w-full min-w-[min(16rem,100%)] max-w-full rounded-md border bg-background px-2 text-sm"
          >
            {WORK_KINDS.map((k) => (
              <option key={k.key} value={k.key}>
                {AREA_LABEL[k.area]} · {k.label}
              </option>
            ))}
          </select>
        </div>
        <Button
          variant="outline"
          onClick={() => void savePlaybook({ ...playbook, steps: withStepAdded(playbook, addKind) })}
        >
          <Plus className="h-4 w-4" /> Add
        </Button>
        <Button
          variant="outline"
          onClick={() => {
            // One click used to take the playbook and every month of its grid
            // with it. The work items survive either way; the grid does not.
            if (
              window.confirm(
                `Archive the playbook "${playbook.name}"?\n\nIt leaves the list and its grid is hidden. Nothing is deleted: the work already created from it stays in each client's Work Plan.`,
              )
            ) {
              void deletePlaybook(playbook.id);
            }
          }}
          className="text-destructive hover:bg-destructive/10"
        >
          <Archive className="h-4 w-4" /> Archive playbook
        </Button>
      </div>

      <ul className="mt-3 flex flex-wrap gap-2">
        {activeSteps(playbook).map((s, i) => (
          <li key={s.key} className="flex items-center gap-2 rounded-md border bg-background px-2 py-1 text-xs">
            <span className="tabular-nums text-muted-foreground">{i + 1}</span>
            <span>{s.title || kindLabel(s.kind)}</span>
            <button
              onClick={() => void savePlaybook({ ...playbook, steps: withStepRemoved(playbook, s.key) })}
              aria-label={`Remove ${kindLabel(s.kind)}`}
              className="text-muted-foreground hover:text-destructive"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[11px] text-muted-foreground">
        Removing a step here does not delete work already created from it — those items stay in each client's Work
        Plan. Steps keep their identity when renamed, so a column does not reset, and adding a removed kind back brings
        its old column back rather than creating the work again.
      </p>
    </div>
  );
}
