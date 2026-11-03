// Client → Setup: is tracking ready for this client? (docs/ONBOARDING-PLAN.md §1.4.) The 14 things that must be in place BEFORE any PR, link or site
// work, each read from what RankLens stores (never ticked by hand), what each costs a month, and a "Set it up" for the screen that does it. Beside
// them: Kalraj's ten gate decisions (who, when, what) and the pipeline phase, and "Unlock anyway" (a reason is required, and it is logged in the
// Change Log) with "Lock again". Nothing here deletes anything.

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { useLiveQuery } from "dexie-react-hooks";
import { ArrowRight, ListChecks, Loader2, LockOpen, RefreshCw } from "lucide-react";
import { db, type Project } from "@/lib/db";
import { useAppState, type ViewKey } from "@/store/appState";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip, type ChipProps } from "@/components/ui/chip";
import { Field } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Section } from "@/components/ui/section";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { TableFrame } from "@/components/ui/table-frame";
import { Textarea } from "@/components/ui/textarea";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtDate, fmtMoney } from "@/lib/ui/format";
import { lockedAgainState, unlockedState, PHASE_STATUS_LABEL, type PhaseStatus } from "@/lib/onboarding/state";
import type { ItemStatus, ReadinessItem } from "@/lib/onboarding/readiness";
import { reloadOnboarding, useTrackingLock, type OnboardingStatus } from "@/lib/onboarding/useOnboarding";
import { ProfilePanel } from "./ProfilePanel";

const STATUS: Record<ItemStatus, { label: string; variant: NonNullable<ChipProps["variant"]> }> = {
  done: { label: "Done", variant: "good" },
  missing: { label: "Missing", variant: "warning" },
  waiting_first_data: { label: "Waiting for data", variant: "info" },
  not_needed: { label: "Not needed", variant: "neutral" },
};

/** The owner of this app unlocks as himself. */
const OWNER = "Kalraj";

type Gate = OnboardingStatus["gates"][number];

export function Setup({ project }: { project: Project }) {
  const { setView } = useAppState();
  const wide = useMediaQuery(TABLE_MEDIA);
  const lock = useTrackingLock(project.id);
  const status = lock.status;
  const [refreshing, setRefreshing] = React.useState(false);
  // The record is read live so a click on Unlock / Lock again shows at once.
  const live = useLiveQuery(() => db.project.get(project.id), [project.id]) ?? project;

  const refresh = React.useCallback(async () => {
    setRefreshing(true);
    await reloadOnboarding(project.id, true);
    setRefreshing(false);
  }, [project.id]);
  // Opening the tab reads it again, skipping the server's one-minute memory.
  React.useEffect(() => void reloadOnboarding(project.id, true), [project.id]);

  const open = (it: ReadinessItem) => void setView(it.setup.view as ViewKey, it.setup.tab ? { tab: it.setup.tab } : undefined);

  if (!status) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Reading what is stored for this client…
      </p>
    );
  }

  const costTotal = status.items.reduce((n, i) => n + (i.monthlyCost ?? 0), 0);
  const phase = status.phase;

  const columns: ColumnDef<ReadinessItem, unknown>[] = [
    {
      id: "item",
      header: "Item",
      size: COL_W.primary,
      accessorFn: (i) => i.n,
      cell: ({ row }) => (
        <div className="min-w-0 leading-tight">
          <div className="truncate font-medium" title={row.original.label}>
            {row.original.n}. {row.original.label}
            {!row.original.required && <span className="font-normal text-muted-foreground"> · recommended</span>}
          </div>
          {/* Two lines, not one cut at 55 characters: the detail says what is missing (the row is 74 px tall, a name and two lines fit). */}
          <div className="line-clamp-2 whitespace-normal text-xs text-muted-foreground" title={row.original.detail}>
            {row.original.detail}
          </div>
        </div>
      ),
      meta: { label: "Item" } satisfies ColumnMetaRL,
    },
    {
      id: "status",
      header: "Status",
      size: COL_W.status,
      accessorFn: (i) => i.status,
      cell: ({ row }) => <Chip variant={STATUS[row.original.status].variant}>{STATUS[row.original.status].label}</Chip>,
      meta: { label: "Status" } satisfies ColumnMetaRL,
    },
    {
      id: "cost",
      header: "A month",
      size: COL_W.number,
      accessorFn: (i) => i.monthlyCost ?? -1,
      cell: ({ row }) => (row.original.monthlyCost != null ? <span className="tabular-nums">{fmtMoney(row.original.monthlyCost, { cents: true })}</span> : <span className="text-muted-foreground">—</span>),
      meta: { label: "Costs a month", align: "right" } satisfies ColumnMetaRL,
    },
    {
      id: "open",
      header: "",
      size: COL_W.status,
      enableSorting: false,
      cell: ({ row }) =>
        row.original.status === "not_needed" ? null : (
          <Button size="xs" variant={row.original.status === "done" ? "ghost" : "outline"} onClick={() => open(row.original)}>
            {row.original.status === "done" ? "Open" : "Set it up"} <ArrowRight aria-hidden />
          </Button>
        ),
      meta: { label: "Set it up" } satisfies ColumnMetaRL,
    },
  ];

  const gateColumns: ColumnDef<Gate, unknown>[] = [
    {
      id: "gate",
      header: "Decision",
      size: COL_W.primary,
      accessorFn: (g) => g.n,
      cell: ({ row }) => (
        <div className="min-w-0 leading-tight">
          <div className="truncate font-medium" title={row.original.label}>
            {row.original.n}. {row.original.label}
          </div>
          <div className="line-clamp-2 whitespace-normal text-xs text-muted-foreground" title={row.original.decision ?? ""}>
            {row.original.decided ? row.original.decision : "Not decided yet"}
          </div>
        </div>
      ),
      meta: { label: "Decision" } satisfies ColumnMetaRL,
    },
    { id: "by", header: "Who", size: COL_W.number, accessorFn: (g) => g.by ?? "", cell: ({ row }) => (row.original.by ? <span className="block truncate">{row.original.by}</span> : <span className="text-muted-foreground">—</span>), meta: { label: "Decided by" } satisfies ColumnMetaRL },
    { id: "at", header: "When", size: COL_W.number, accessorFn: (g) => g.at ?? 0, cell: ({ row }) => (row.original.at ? <span className="tabular-nums">{fmtDate(row.original.at)}</span> : <span className="text-muted-foreground">—</span>), meta: { label: "Decided on" } satisfies ColumnMetaRL },
    { id: "cost", header: "Approved", size: COL_W.number, accessorFn: (g) => g.costUsd ?? -1, cell: ({ row }) => (row.original.costUsd != null ? <span className="tabular-nums">{fmtMoney(row.original.costUsd, { cents: true })}</span> : <span className="text-muted-foreground">—</span>), meta: { label: "Approved a month", align: "right" } satisfies ColumnMetaRL },
  ];

  return (
    <div className="space-y-6">
      <StatGrid cols={3}>
        <StatCard
          label="Tracking"
          value={status.ready ? (status.readySince ? `Ready since ${fmtDate(status.readySince)}` : "Ready") : `${status.doneCount} of ${status.total} set up`}
          tone={status.ready ? "good" : "warning"}
          meta={status.ready ? (status.items.find((i) => i.key === "ga4")?.status === "done" ? "Everything is set up." : "Google Analytics is recommended, not required.") : `Still to do: ${status.items.filter((i) => i.required && i.status !== "done" && i.status !== "not_needed").map((i) => i.label).join(", ")}`}
        />
        <StatCard label="Costs a month" value={fmtMoney(costTotal, { cents: true })} meta="Every switch that is on, as set now" />
        <StatCard label="Onboarding" value={phase == null ? "Not recorded" : `Phase ${phase} of 12`} meta={phase == null ? "Claude hasn't logged an onboarding phase for this client" : `${status.phaseLabel ?? ""} · ${PHASE_STATUS_LABEL[(status.phases.find((p) => p.n === phase)?.status ?? "not_started") as PhaseStatus]}`} />
      </StatGrid>

      <Override project={live} status={status} ready={status.ready} unlocked={lock.unlocked} />

      <ProfilePanel project={live} />

      <Section
        title="The 14 things"
        description="Each is read from what RankLens has stored. A switch alone is not enough: the first result has to be stored, because that is the “before” every report measures against."
        actions={
          <Button size="sm" variant="outline" onClick={() => void refresh()} disabled={refreshing}>
            {refreshing ? <Loader2 className="animate-spin" aria-hidden /> : <RefreshCw aria-hidden />} Read again
          </Button>
        }
      >
        {wide ? (
          <TableFrame rows={status.items.length} density="twoLine" empty={{ icon: ListChecks, title: "Nothing to show", description: "The setup list could not be read." }}>
            <DataTable<ReadinessItem> data={status.items} columns={columns} density="twoLine" getRowId={(i) => i.key} searchText={(i) => `${i.label} ${i.detail}`} searchPlaceholder="Search the 14 things…" onRowClick={open} exportName={`ranklens-setup-${project.id}`} />
          </TableFrame>
        ) : (
          <PhoneCards
            rows={status.items}
            getId={(i) => i.key}
            title={(i) => (
              <div className="min-w-0">
                <div className="truncate text-sm font-medium" title={i.label}>
                  {i.n}. {i.label}
                </div>
                <div className="mt-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">{i.detail}</div>
              </div>
            )}
            stats={(i) => [
              { label: "Status", value: <Chip variant={STATUS[i.status].variant}>{STATUS[i.status].label}</Chip> },
              { label: "Costs a month", value: i.monthlyCost != null ? <span className="tabular-nums">{fmtMoney(i.monthlyCost, { cents: true })}</span> : <span className="text-muted-foreground">—</span> },
            ]}
            onOpen={open}
            openLabel="Set it up"
          />
        )}
        {wide && <p className="text-xs text-muted-foreground">Click a row to open the screen that sets it up.</p>}
      </Section>

      <Section title="Kalraj's decisions" description="The ten places the onboarding stops for him: who decided, when and what. Claude records them as he decides.">
        {wide ? (
          <TableFrame rows={status.gates.length} density="twoLine" empty={{ icon: ListChecks, title: "No decisions yet", description: "They appear here as the onboarding reaches each gate." }}>
            <DataTable<Gate> data={status.gates} columns={gateColumns} density="twoLine" getRowId={(g) => String(g.n)} searchText={(g) => `${g.label} ${g.decision ?? ""} ${g.by ?? ""}`} searchPlaceholder="Search decisions…" exportName={`ranklens-gates-${project.id}`} />
          </TableFrame>
        ) : (
          <PhoneCards
            rows={status.gates}
            getId={(g) => String(g.n)}
            title={(g) => (
              <div className="min-w-0">
                <div className="truncate text-sm font-medium" title={g.label}>
                  {g.n}. {g.label}
                </div>
                <div className="mt-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">{g.decided ? g.decision : "Not decided yet"}</div>
              </div>
            )}
            stats={(g) => [
              { label: "Who", value: g.by ?? "—" },
              { label: "When", value: g.at ? <span className="tabular-nums">{fmtDate(g.at)}</span> : "—" },
            ]}
          />
        )}
      </Section>
    </div>
  );
}

/**
 * "Unlock anyway" and "Lock again". Kalraj's alone, in the app: a reason is required, it is saved on the client's record (so it syncs and is backed up)
 * and the Change Log shows who, when, the reason and what was missing. The MCP cannot do this: the server refuses it.
 */
function Override({ project, status, ready, unlocked }: { project: Project; status: OnboardingStatus; ready: boolean; unlocked: boolean }) {
  const [asking, setAsking] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const ov = project.onboarding?.override ?? null;

  async function unlock() {
    const why = reason.trim();
    if (!why) {
      setError("Say why: a reason is required to unlock a client.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await db.project.update(project.id, { onboarding: unlockedState(project.onboarding, { by: OWNER, reason: why, missing: status.missing.map((m) => m.label), now: Date.now() }), updatedAt: Date.now() });
      setAsking(false);
      setReason("");
      void reloadOnboarding(project.id, true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't unlock. Try again.");
    } finally {
      setBusy(false);
    }
  }
  async function relock() {
    setBusy(true);
    try {
      await db.project.update(project.id, { onboarding: lockedAgainState(project.onboarding, { by: OWNER, now: Date.now() }), updatedAt: Date.now() });
      void reloadOnboarding(project.id, true);
    } finally {
      setBusy(false);
    }
  }

  if (ready && !ov) return null;

  if (ov) {
    return (
      <Note
        tone="info"
        actions={
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void relock()}>
            Lock again
          </Button>
        }
      >
        {ready ? "Tracking is ready now, so the lock is off. " : ""}
        {ov.by} unlocked this client on {fmtDate(ov.at)}: “{ov.reason}”{ov.missingAtUnlock.length ? ` (missing then: ${ov.missingAtUnlock.join(", ")})` : ""}. PR, links and site work are open until it is locked again.
      </Note>
    );
  }

  return (
    <Card className="space-y-3 p-4">
      <div>
        <div className="text-sm font-semibold">Work on {status.name} is locked until tracking is ready</div>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Monthly PR, Link Plan, buying links, placement kits and website or Business Profile work in the Work Plan stay off, so the result of that work can be measured. Setup, research, reports, imports and urgent fixes stay open.
        </p>
      </div>
      {!asking ? (
        <div>
          <Button variant="outline" onClick={() => setAsking(true)} disabled={unlocked}>
            <LockOpen aria-hidden /> Unlock anyway
          </Button>
        </div>
      ) : (
        <div className="space-y-3 border-t pt-3">
          <Field label="Why unlock it now?" help="For a client whose PR or links are already under way. It is logged in the Change Log with what was missing." error={error} required>
            <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} placeholder="e.g. The June release is mid-flight; the rest of setup finishes this week" />
          </Field>
          <div className="flex flex-wrap items-center gap-2">
            <Button disabled={busy || !reason.trim()} onClick={() => void unlock()}>
              {busy ? <Loader2 className="animate-spin" aria-hidden /> : <LockOpen aria-hidden />} Unlock {status.name}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => (setAsking(false), setError(null))}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}
