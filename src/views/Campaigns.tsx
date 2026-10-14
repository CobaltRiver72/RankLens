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
import { Megaphone, Plus, Trash2, Check, Loader2, Archive, X } from "lucide-react";
import { db } from "@/lib/db";
import { useAppState } from "@/store/appState";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { TableFrame } from "@/components/ui/table-frame";
import { ScrollView } from "@/components/ViewContainer";
import { cn } from "@/lib/utils";
import { Segmented } from "@/components/ui/segmented";
import { ClaudeBadge, EvidenceLine } from "@/components/Provenance";
import { useFocusRecord } from "@/lib/recordNav";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtDate } from "@/lib/ui/format";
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
 *  separate "Drop" control rather than part of the cycle, so a stray extra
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

/** The word a cell shows: a state is never colour alone. */
const STATUS_WORD: Record<WorkStatus, string> = { planned: "Planned", doing: "Doing", done: "Done", dropped: "Dropped" };

const CELL: Record<WorkStatus, string> = {
  planned: "bg-muted text-muted-foreground hover:bg-accent",
  doing: "bg-warning-soft text-warning hover:brightness-95",
  done: "bg-good-soft text-good",
  dropped: "bg-card text-muted-foreground line-through hover:bg-accent",
};

/**
 * One step of one client: the state in words (click it to move it on) and a Drop control. Used by the grid and by the phone cards,
 * so the two behave the same. A finished step stays finished here (reopen it from the client's Work Plan).
 */
function StatusCell({ item, client }: { item: WorkItem; client: string }) {
  const done = item.status === "done";
  const next = NEXT[item.status];
  const advance = () => {
    if (!done) void updateWork(item.id, { status: next });
  };
  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        onClick={advance}
        onContextMenu={(e) => {
          e.preventDefault();
          // Dropping finished work would erase its date the same way.
          if (!done) void updateWork(item.id, { status: "dropped" });
        }}
        aria-label={done ? `${client}: ${item.title}, done` : `${client}: ${item.title}, ${STATUS_WORD[item.status].toLowerCase()}. Mark it ${STATUS_WORD[next].toLowerCase()}`}
        title={
          done
            ? `${item.title} — done on ${item.doneOn ? fmtDate(item.doneOn) : "an unrecorded date"}\nTo reopen it, use this client's Work Plan (Log tab)`
            : `${item.title} — ${STATUS_WORD[item.status].toLowerCase()}\nClick to mark it ${STATUS_WORD[next].toLowerCase()}`
        }
        className={cn(
          "h-8 min-w-0 flex-1 rounded-md px-2 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          CELL[item.status],
          done && "cursor-default",
        )}
      >
        {done ? "✓ Done" : STATUS_WORD[item.status]}
      </button>
      {!done && item.status !== "dropped" && (
        <Button
          type="button"
          size="xs"
          variant="ghost"
          className="h-8 w-7 shrink-0 px-0"
          aria-label={`Drop ${item.title} for ${client}`}
          title="Drop this step for this client"
          onClick={() => void updateWork(item.id, { status: "dropped" })}
        >
          <X />
        </Button>
      )}
    </div>
  );
}

export function Campaigns() {
  const { setView, setProjectId } = useAppState();
  const wide = useMediaQuery(TABLE_MEDIA);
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
      <ScrollView>
        <PageHeader title="Campaigns" subtitle="One playbook, applied across every client" />
        <EmptyState
          icon={Megaphone}
          title="No playbook yet"
          description="A playbook is the set of things you do for every client this month. Define it once, apply it to all of them, then watch one grid instead of 34 lists."
          action={<Button onClick={() => void seed()}>Start from this month's plan</Button>}
        />
      </ScrollView>
    );
  }

  // The clients the grid lists, and how many steps are still open under each step.
  const shownProjects = grid ? projects.filter((proj) => grid.has(proj.id) || whoShown === "all") : [];
  const stillToDo = steps.map((s) => {
    let outstanding = 0;
    let present = 0;
    for (const row of grid?.values() ?? []) {
      const it = row.get(s.key);
      if (it) present += 1;
      if (it && it.status !== "done" && it.status !== "dropped") outstanding += 1;
    }
    return { step: s, outstanding, present };
  });
  const stepName = (s: (typeof steps)[number]) => s.title || kindLabel(s.kind);
  const openWorkPlan = (id: string) => {
    setProjectId(id);
    setView("workplan");
  };

  return (
    <ScrollView>
      <PageHeader
        title="Campaigns"
        subtitle={selected ? `${steps.length} steps · ${projects.length} clients` : undefined}
        actions={
          <>
            <Button variant="outline" onClick={() => setEditing((v) => !v)}>
              {editing ? "Done editing" : "Edit steps"}
            </Button>
            <Button onClick={() => void doApply()} disabled={busy || !selected}>
              {busy ? <Loader2 className="animate-spin" /> : <Check />}
              Apply to all {projects.length}
            </Button>
          </>
        }
      />

      <div className="flex flex-wrap items-end gap-3">
        <Field label="Playbook" className="max-w-full">
          <Select value={selected?.id ?? ""} onChange={(e) => setSelectedId(e.target.value)} className="min-w-[min(18rem,100%)]">
            {playbooks.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </Field>
        {selected && (selected.createdBy === "claude" || selected.updatedBy === "claude") && (
          <div className="flex h-9 flex-col justify-center">
            <ClaudeBadge row={selected} />
            <EvidenceLine evidence={selected.evidence} />
          </div>
        )}
        <Field label="Month" className="max-w-full">
          <Select
            value={month}
            onChange={(e) => {
              setMonth(e.target.value);
              setApplied(null);
            }}
          >
            {months.map((m) => (
              <option key={m} value={m}>
                {monthLabel(m)}
              </option>
            ))}
          </Select>
        </Field>
        <Button variant="outline" onClick={() => void seed()} disabled={seeding}>
          <Plus /> New playbook
        </Button>
      </div>

      {applied && <Note tone="good">{applied}</Note>}
      <p className="text-xs text-muted-foreground">
        Applying only adds what is missing. It never resets a step you have already finished, so it is safe to press again any time.
      </p>

      {editing && selected && <StepEditor playbook={selected} />}

      {grid && grid.size > 0 && (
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
      )}

      {grid === undefined || grid.size === 0 ? (
        <TableFrame
          rows={0}
          loading={grid === undefined}
          empty={{
            icon: Megaphone,
            title: `Nothing applied for ${monthLabel(month)}`,
            description: `Press "Apply to all ${projects.length}" to create this playbook's steps for every client.`,
          }}
        >
          {null}
        </TableFrame>
      ) : wide ? (
        // A matrix (docs §3, case 2): it may scroll sideways inside its own box, the first column stays, only the header sticks.
        <TableFrame rows={shownProjects.length + 1} density="compact">
          <div className="h-full overflow-auto rounded-xl border bg-card shadow-soft scrollbar-thin">
            <table className="w-full border-collapse text-sm">
              <thead className="sticky top-0 z-10 bg-muted">
                <tr>
                  <th className="sticky left-0 z-20 min-w-[12rem] border-b border-r bg-muted px-3 py-2 text-left text-xs font-medium text-muted-foreground">Client</th>
                  {steps.map((s) => (
                    <th
                      key={s.key}
                      className="min-w-[7.5rem] border-b border-r px-2 py-2 text-left text-xs font-medium text-muted-foreground"
                      title={`${AREA_LABEL[WORK_KIND_BY_KEY.get(s.kind)?.area ?? "onpage"]} · ${kindLabel(s.kind)}`}
                    >
                      <span className="block max-w-[9rem] leading-tight">{stepName(s)}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shownProjects.map((proj) => {
                  const row = grid.get(proj.id);
                  return (
                    <tr key={proj.id} className="h-11 hover:bg-accent/30">
                      <td className="sticky left-0 z-10 border-b border-r bg-card px-3">
                        <button onClick={() => openWorkPlan(proj.id)} className="max-w-[14rem] truncate text-left text-sm hover:underline" title={`Open ${proj.name}'s Work Plan`}>
                          {proj.name}
                        </button>
                      </td>
                      {steps.map((s) => {
                        const item = row?.get(s.key);
                        return (
                          <td key={s.key} className="border-b border-r px-2">
                            {item ? (
                              <StatusCell item={item} client={proj.name} />
                            ) : (
                              <span
                                className="block text-center text-[11px] text-muted-foreground"
                                title={`Not applied: ${proj.name} has no "${stepName(s)}" item for ${monthLabel(month)}. Press "Apply" to create it.`}
                              >
                                Not applied
                              </span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
                <tr className="h-11 bg-muted/50">
                  <td className="sticky left-0 z-10 border-r bg-muted px-3 text-xs font-medium text-muted-foreground">Still to do</td>
                  {stillToDo.map(({ step, outstanding, present }) =>
                    // A step no client has (added after Apply) isn't "all done": nothing was made for it yet.
                    present === 0 ? (
                      <td key={step.key} className="border-r px-2 text-center text-xs text-muted-foreground" title={`No client has this step for ${monthLabel(month)} yet: press "Apply" to create it.`}>
                        Not applied
                      </td>
                    ) : (
                      <td key={step.key} className={cn("border-r px-2 text-center text-xs font-semibold tabular-nums", outstanding === 0 ? "text-good" : "text-warning")}>
                        {outstanding === 0 ? "All done" : outstanding}
                      </td>
                    ),
                  )}
                </tr>
              </tbody>
            </table>
          </div>
        </TableFrame>
      ) : (
        <div className="space-y-3">
          <PhoneCards
            rows={shownProjects}
            getId={(proj) => proj.id}
            title={(proj) => (
              <span className="block truncate text-sm font-medium" title={proj.name}>
                {proj.name}
              </span>
            )}
            stats={(proj) => {
              const row = grid.get(proj.id);
              return steps.map((s) => {
                const item = row?.get(s.key);
                return { label: stepName(s), value: item ? <StatusCell item={item} client={proj.name} /> : <span className="text-xs text-muted-foreground">Not applied</span> };
              });
            }}
            onOpen={(proj) => openWorkPlan(proj.id)}
            openLabel="Open Work Plan"
          />
          <p className="text-xs text-muted-foreground">
            Still to do:{" "}
            {stillToDo.map(({ step, outstanding, present }) => `${stepName(step)} ${present === 0 ? "not applied" : outstanding === 0 ? "all done" : outstanding}`).join(" · ")}
          </p>
        </div>
      )}
    </ScrollView>
  );
}

function StepEditor({ playbook }: { playbook: Playbook }) {
  const [name, setName] = React.useState(playbook.name);
  const [addKind, setAddKind] = React.useState(WORK_KINDS[0].key);
  const [saved, setSaved] = React.useState(false);

  React.useEffect(() => setName(playbook.name), [playbook.id, playbook.name]);
  // "Saved" clears itself, so it only ever says what the last save did.
  React.useEffect(() => {
    if (!saved) return;
    const t = setTimeout(() => setSaved(false), 2500);
    return () => clearTimeout(t);
  }, [saved]);

  return (
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Playbook name" className="w-full sm:w-80">
          <Input
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setSaved(false);
            }}
            onBlur={() => {
              void savePlaybook({ ...playbook, name: name.trim() || playbook.name }).then(() => setSaved(true));
            }}
          />
        </Field>
        {/* max-w-full: a select is as wide as its longest option (357px here),
            and uncapped it ran out of the card and slid the page sideways on a phone. */}
        <Field label="Add a step" className="max-w-full">
          <Select value={addKind} onChange={(e) => setAddKind(e.target.value)} className="min-w-[min(16rem,100%)]">
            {WORK_KINDS.map((k) => (
              <option key={k.key} value={k.key}>
                {AREA_LABEL[k.area]} · {k.label}
              </option>
            ))}
          </Select>
        </Field>
        <Button variant="outline" onClick={() => void savePlaybook({ ...playbook, steps: withStepAdded(playbook, addKind) })}>
          <Plus /> Add
        </Button>
        {/* One click used to take the playbook and every month of its grid with it. The work items survive either way; the grid does not. */}
        <ConfirmCost label="Archive playbook" variant="destructive" icon={<Archive />} onConfirm={() => void deletePlaybook(playbook.id)} />
      </div>
      {saved && <Note tone="good">Saved</Note>}

      <ul className="flex flex-wrap gap-2 border-t pt-3">
        {activeSteps(playbook).map((s, i) => (
          <li key={s.key}>
            <Chip variant="tag" className="gap-1.5">
              <span className="tabular-nums">{i + 1}</span>
              <span>{s.title || kindLabel(s.kind)}</span>
              <button
                onClick={() => void savePlaybook({ ...playbook, steps: withStepRemoved(playbook, s.key) })}
                aria-label={`Remove ${kindLabel(s.kind)}`}
                title={`Remove ${kindLabel(s.kind)}`}
                className="text-muted-foreground hover:text-bad"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </Chip>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">
        Archiving or removing a step does not delete work already created from it: those items stay in each client's Work Plan. Steps keep their identity when renamed,
        so a column does not reset, and adding a removed kind back brings its old column back rather than creating the work again.
      </p>
    </Card>
  );
}
