// ---------------------------------------------------------------------------
// Issues — the problems found on a client's site, kept (lib/issues/model.ts).
//
// Two views of one table:
//   Issues            — one client's register, worst first, with the evidence
//                       and the work items raised to fix each one.
//   Issues · all      — every client's open issues counted by severity, so the
//                       clients with something critical are found without
//                       opening sixty registers.
//
// Most issues arrive from Claude through the MCP (create_issue after an audit),
// so each row says who recorded it and on what evidence. Status can be changed
// here; nothing is ever deleted — "won't fix" is how an issue is set aside.
// Every change is dated and kept by the server (server/historyStore.mjs): the
// opened issue shows its history and, once fixed, what Google did after.
// "Add issue" records one by hand.
// ---------------------------------------------------------------------------

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { useLiveQuery } from "dexie-react-hooks";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { AlertTriangle, ExternalLink, ShieldCheck } from "lucide-react";
import { db, type Project, type WorkItem } from "@/lib/db";
import {
  CATEGORY_LABEL,
  ISSUE_STATUSES,
  OPEN_ISSUE_STATUSES,
  SEVERITY_LABEL,
  SEVERITY_RANK,
  SOURCE_LABEL,
  STATUS_LABEL,
  summarizeIssues,
  type Issue,
  type IssueSeverity,
  type IssueStatus,
} from "@/lib/issues/model";
import { fetchIssueEvents, setIssueStatus } from "@/lib/issues/store";
import { fixedDay, type IssueEvent } from "@/lib/issues/history";
import { kindLabel } from "@/lib/work/types";
import { safeHref } from "@/lib/safeHref";
import { useAppState } from "@/store/appState";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { FillView } from "@/components/ViewContainer";
import { Badge } from "@/components/ui/badge";
import { Segmented } from "@/components/ui/segmented";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { ClaudeBadge } from "@/components/Provenance";
import { useFocusRecord, useOpenRecord } from "@/lib/recordNav";
import { AddIssueButton } from "@/views/issues/AddIssue";
import { IssueHistory } from "@/views/issues/IssueHistory";
import { FindingPages } from "@/views/issues/FindingPages";
import { AfterCell, IssueAfter, useIssueAfter } from "@/views/issues/IssueAfter";
import type { WorkResult } from "@/lib/work/results";

const SEVERITY_TONE: Record<IssueSeverity, string> = {
  critical: "bg-rose-600 text-white",
  high: "bg-orange-500 text-white",
  medium: "bg-amber-200 text-amber-950 dark:bg-amber-900/70 dark:text-amber-100",
  low: "bg-muted text-muted-foreground",
};

function SeverityBadge({ severity }: { severity: IssueSeverity }) {
  return <span className={cn("inline-flex rounded px-1.5 py-0.5 text-xs font-medium", SEVERITY_TONE[severity])}>{SEVERITY_LABEL[severity]}</span>;
}

const pathOf = (url: string) => url.replace(/^https?:\/\/[^/]+/i, "") || "/";
const byWorst = (a: Issue, b: Issue) =>
  SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || a.firstSeen.localeCompare(b.firstSeen) || a.title.localeCompare(b.title);
const fmtDate = (ms?: number) => (ms ? new Date(ms).toLocaleDateString() : "—");

type Scope = "open" | "closed" | "all";
/** Who recorded an issue: you, Claude (through the MCP) or LinkMap's crawl. */
type Source = "you" | "claude" | "linkmap";
const sourceOf = (i: Pick<Issue, "createdBy">): Source => (i.createdBy === "claude" ? "claude" : i.createdBy === "linkmap" ? "linkmap" : "you");
const SOURCE_NAME: Record<Source, string> = { you: "You", claude: "Claude", linkmap: "LinkMap" };

const SCOPES = [
  { value: "open", label: "Open" },
  { value: "closed", label: "Fixed & won't fix" },
  { value: "all", label: "All" },
] as const;

const BASE_COLUMNS: ColumnDef<Issue, unknown>[] = [
  {
    id: "severity",
    header: "Severity",
    size: 100,
    accessorFn: (r) => SEVERITY_RANK[r.severity],
    cell: ({ row }) => <SeverityBadge severity={row.original.severity} />,
    meta: { label: "Severity" } satisfies ColumnMetaRL,
  },
  {
    id: "title",
    header: "Issue",
    size: 360,
    accessorFn: (r) => r.title,
    cell: ({ row }) => (
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="truncate font-medium">{row.original.title}</span>
        <ClaudeBadge row={row.original} />
      </span>
    ),
    meta: { label: "Issue", filterType: "text" } satisfies ColumnMetaRL,
  },
  {
    id: "page",
    header: "Page / subject",
    size: 240,
    accessorFn: (r) => r.url ?? r.subject ?? "",
    cell: ({ row }) => <span className="text-muted-foreground">{row.original.url ? pathOf(row.original.url) : (row.original.subject ?? "—")}</span>,
    meta: { label: "Page / subject", filterType: "text" } satisfies ColumnMetaRL,
  },
  {
    id: "category",
    header: "Category",
    size: 130,
    accessorFn: (r) => CATEGORY_LABEL[r.category],
    meta: { label: "Category", filterType: "text" } satisfies ColumnMetaRL,
  },
  {
    id: "status",
    header: "Status",
    size: 110,
    accessorFn: (r) => STATUS_LABEL[r.status],
    meta: { label: "Status", filterType: "text" } satisfies ColumnMetaRL,
  },
  {
    id: "source",
    header: "Found by",
    size: 130,
    accessorFn: (r) => SOURCE_LABEL[r.sourceTool],
    meta: { label: "Found by", filterType: "text" } satisfies ColumnMetaRL,
  },
  { id: "firstSeen", header: "First seen", size: 110, accessorFn: (r) => r.firstSeen, meta: { label: "First seen" } satisfies ColumnMetaRL },
  {
    id: "verified",
    header: "Last verified",
    size: 190,
    accessorFn: (r) => r.lastVerifiedAt ?? 0,
    cell: ({ row }) =>
      row.original.lastVerifiedAt ? (
        <span className="block truncate text-xs" title={row.original.verifiedHow}>
          {fmtDate(row.original.lastVerifiedAt)}
          {row.original.verifiedHow ? <span className="text-muted-foreground"> · {row.original.verifiedHow}</span> : null}
        </span>
      ) : (
        <span className="text-muted-foreground">—</span>
      ),
    meta: { label: "Last verified" } satisfies ColumnMetaRL,
  },
  {
    id: "work",
    header: "Work",
    size: 70,
    accessorFn: (r) => r.linkedWorkItemIds?.length ?? 0,
    cell: ({ row }) => (row.original.linkedWorkItemIds?.length ? `${row.original.linkedWorkItemIds.length} item${row.original.linkedWorkItemIds.length === 1 ? "" : "s"}` : "—"),
    meta: { label: "Linked work", align: "right" } satisfies ColumnMetaRL,
  },
  {
    id: "by",
    header: "Recorded by",
    accessorFn: (r) => SOURCE_NAME[sourceOf(r)],
    meta: { label: "Recorded by" } satisfies ColumnMetaRL,
  },
];

/** The base columns with the fixed day and what Google did after it, which need the issue history and the Search Console readings. */
function columnsWith(events: readonly IssueEvent[], after: ReadonlyMap<string, WorkResult | null | undefined>): ColumnDef<Issue, unknown>[] {
  const at = BASE_COLUMNS.findIndex((c) => c.id === "firstSeen") + 1;
  const extra: ColumnDef<Issue, unknown>[] = [
    {
      id: "fixedOn",
      header: "Fixed on",
      size: 110,
      accessorFn: (r) => fixedDay(r, events) ?? "",
      cell: ({ row }) => fixedDay(row.original, events) ?? <span className="text-muted-foreground">—</span>,
      meta: { label: "Fixed on" } satisfies ColumnMetaRL,
    },
    {
      id: "after",
      header: "Google after",
      size: 120,
      accessorFn: (r) => after.get(r.id)?.verdict ?? "",
      cell: ({ row }) => <AfterCell issue={row.original} result={after.get(row.original.id)} fixed={!!fixedDay(row.original, events)} />,
      meta: { label: "What Google did after the fix" } satisfies ColumnMetaRL,
    },
  ];
  return [...BASE_COLUMNS.slice(0, at), ...extra, ...BASE_COLUMNS.slice(at)];
}

export function Issues() {
  const { projectId } = useAppState();
  const [scope, setScope] = React.useState<Scope>("open");
  const [selected, setSelected] = React.useState<Issue | null>(null);
  const [by, setBy] = React.useState<"all" | Source>("all");
  const all = useLiveQuery<Issue[]>(() => (projectId ? db.issue.where("projectId").equals(projectId).toArray() : []), [projectId]);
  // The history of the client's issues (each fixed day, read again when an issue changes), and what Google did after each fix.
  const [events, setEvents] = React.useState<IssueEvent[]>([]);
  const changedAt = (all ?? []).reduce((m, i) => Math.max(m, i.updatedAt || 0), 0);
  React.useEffect(() => {
    let live = true;
    if (!projectId) return;
    void fetchIssueEvents(projectId).then((e) => live && setEvents(e));
    return () => {
      live = false;
    };
  }, [projectId, changedAt]);
  const afterIssues = React.useMemo(() => (scope === "open" ? [] : (all ?? [])), [scope, all]);
  const after = useIssueAfter(afterIssues, events);
  const columns = React.useMemo(() => columnsWith(events, after), [events, after]);
  const rows = React.useMemo(
    () =>
      (all ?? [])
        .filter((i) => (scope === "all" ? true : scope === "open" ? OPEN_ISSUE_STATUSES.includes(i.status) : !OPEN_ISSUE_STATUSES.includes(i.status)))
        .filter((i) => by === "all" || sourceOf(i) === by)
        .sort(byWorst),
    [all, scope, by],
  );
  // A deep link opens the issue itself, whatever its status.
  const { focusId } = useFocusRecord();
  React.useEffect(() => {
    if (!focusId || !all) return;
    const hit = all.find((i) => i.id === focusId);
    if (!hit) return;
    if (!OPEN_ISSUE_STATUSES.includes(hit.status)) setScope("all");
    setSelected(hit);
  }, [focusId, all]);
  const summary = React.useMemo(() => summarizeIssues(all ?? []), [all]);
  // Keep the open sheet on the live row, so a status change shows at once.
  const current = selected ? ((all ?? []).find((i) => i.id === selected.id) ?? selected) : null;

  const sourceOptions: { value: "all" | Source; label: string }[] = [
    { value: "all", label: "Everyone" },
    ...(["you", "claude", "linkmap"] as const).map((s) => ({ value: s, label: `${SOURCE_NAME[s]} ${(all ?? []).filter((i) => sourceOf(i) === s).length}` })),
  ];

  if (!projectId) return null;
  return (
    <FillView>
      <PageHeader
        title="Issues"
        subtitle="Problems found on this site, kept with their evidence until they are fixed and verified."
        actions={
          <>
            <Segmented size="default" label="Recorded by" options={sourceOptions} value={by} onChange={setBy} />
            <Segmented size="default" label="Which issues" options={SCOPES} value={scope} onChange={setScope} />
            <AddIssueButton projectId={projectId} onAdded={() => setScope("open")} />
          </>
        }
      />
      <SeverityStrip summary={summary} />
      <div className="min-h-[18rem] flex-1">
        {(all ?? []).length === 0 ? (
          <EmptyState
            icon={ShieldCheck}
            title="No issues recorded"
            description="Audits run through Claude land here (create_issue / bulk_create_issues in the RankLens MCP), each with its evidence and severity."
          />
        ) : (
          <DataTable<Issue>
            data={rows}
            columns={columns}
            getRowId={(r) => r.id}
            searchText={(r) => `${r.title} ${r.url ?? ""} ${r.subject ?? ""} ${r.category} ${r.evidence ?? ""}`}
            onRowClick={setSelected}
            searchPlaceholder="Search issues…"
            exportName="ranklens-issues"
            totalCount={(all ?? []).length}
            highlightRowId={focusId}
          />
        )}
      </div>
      <IssueSheet issue={current} events={events} onClose={() => setSelected(null)} />
    </FillView>
  );
}

function SeverityStrip({ summary }: { summary: ReturnType<typeof summarizeIssues> }) {
  const cells: [IssueSeverity, number][] = (["critical", "high", "medium", "low"] as IssueSeverity[]).map((s) => [s, summary.bySeverity[s]]);
  return (
    <div className="flex flex-wrap gap-2">
      {cells.map(([s, n]) => (
        <div key={s} className="flex items-center gap-2 rounded-lg border bg-card px-3 py-2 shadow-soft">
          <SeverityBadge severity={s} />
          <span className="text-lg font-semibold tabular-nums">{n}</span>
          <span className="text-xs text-muted-foreground">open</span>
        </div>
      ))}
      <div className="flex items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm text-muted-foreground shadow-soft">
        {summary.byStatus.fixed} fixed · {summary.byStatus.wontfix} won't fix · {summary.total} recorded
      </div>
    </div>
  );
}

function IssueSheet({ issue, events, onClose }: { issue: Issue | null; events: readonly IssueEvent[]; onClose: () => void }) {
  const openRecord = useOpenRecord();
  const work = useLiveQuery(
    async () => (issue?.linkedWorkItemIds.length ? ((await db.workItem.bulkGet(issue.linkedWorkItemIds)).filter(Boolean) as WorkItem[]) : []),
    [issue?.id, issue?.linkedWorkItemIds.join(",")],
  );
  const href = issue?.url ? safeHref(issue.url) : undefined;
  // A vault path ("SEO-Main/clients/…") is shown as text; only a real URL is a link.
  const evidenceHref = issue?.evidencePath && /^https?:\/\//i.test(issue.evidencePath) ? safeHref(issue.evidencePath) : undefined;
  return (
    <Sheet open={!!issue} onOpenChange={(o) => !o && onClose()}>
      <SheetContent width="max-w-xl">
        {issue && (
          <div className="flex h-full min-h-0 flex-col">
            <div className="border-b p-5 pr-12">
              <DialogPrimitive.Title className="break-words text-base font-semibold">{issue.title}</DialogPrimitive.Title>
              <DialogPrimitive.Description className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <SeverityBadge severity={issue.severity} />
                <span>{CATEGORY_LABEL[issue.category]}</span>
                <span>found by {SOURCE_LABEL[issue.sourceTool]}</span>
                <span>first seen {issue.firstSeen}</span>
                {fixedDay(issue, events) ? <span>fixed {fixedDay(issue, events)}</span> : null}
                {issue.statusChangedOn ? <span>status changed {issue.statusChangedOn}</span> : null}
                <span>recorded by {SOURCE_NAME[sourceOf(issue)].toLowerCase()}</span>
              </DialogPrimitive.Description>
            </div>
            <div className="min-h-0 flex-1 space-y-5 overflow-auto p-5 text-sm scrollbar-thin">
              {(issue.url || issue.subject) && (
                <section className="space-y-1">
                  <h3 className="text-sm font-semibold">Where</h3>
                  {issue.url ? (
                    href ? (
                      <a className="inline-flex items-center gap-1 break-all text-primary hover:underline" href={href} target="_blank" rel="noreferrer">
                        {issue.url} <ExternalLink className="h-3 w-3 shrink-0" />
                      </a>
                    ) : (
                      <p className="break-all">{issue.url}</p>
                    )
                  ) : null}
                  {issue.subject && <p className="text-muted-foreground">{issue.subject}</p>}
                </section>
              )}
              <section className="space-y-1">
                <h3 className="text-sm font-semibold">Evidence</h3>
                {issue.evidence ? <p className="whitespace-pre-wrap">{issue.evidence}</p> : <p className="text-muted-foreground">None recorded.</p>}
                {issue.evidencePath &&
                  (evidenceHref ? (
                    <a className="inline-flex items-center gap-1 break-all text-xs text-primary hover:underline" href={evidenceHref} target="_blank" rel="noreferrer">
                      {issue.evidencePath} <ExternalLink className="h-3 w-3 shrink-0" />
                    </a>
                  ) : (
                    <p className="break-all font-mono text-xs text-muted-foreground">{issue.evidencePath}</p>
                  ))}
              </section>
              <section className="space-y-1">
                <h3 className="text-sm font-semibold">Verified</h3>
                <p className={issue.lastVerifiedAt ? "" : "text-muted-foreground"}>
                  {issue.lastVerifiedAt ? `${fmtDate(issue.lastVerifiedAt)} — ${issue.verifiedHow ?? "no method recorded"}` : "Not yet checked against the live site."}
                </p>
              </section>
              <section className="space-y-2">
                <h3 className="text-sm font-semibold">Work to fix it</h3>
                {work && work.length ? (
                  <ul className="space-y-1">
                    {work.map((w) => (
                      <li key={w.id}>
                        <button
                          onClick={() => openRecord({ table: "workItem", key: w.id, projectId: w.projectId })}
                          className="flex w-full items-center justify-between gap-2 rounded border px-2 py-1.5 text-left hover:bg-accent"
                          title="Open in the Work Plan"
                        >
                          <span className="min-w-0 truncate text-primary">{w.title || kindLabel(w.kind)}</span>
                          <Badge variant="outline">{w.status}{w.plannedFor ? ` · ${w.plannedFor}` : ""}</Badge>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-muted-foreground">No work item linked yet.</p>
                )}
              </section>
              {issue.notes && (
                <section className="space-y-1">
                  <h3 className="text-sm font-semibold">Notes</h3>
                  <p className="whitespace-pre-wrap">{issue.notes}</p>
                </section>
              )}
              <FindingPages issue={issue} />
              {issue.clientLine && (
                <section className="space-y-1">
                  <h3 className="text-sm font-semibold">Line for the client's report</h3>
                  <p className="whitespace-pre-wrap">{issue.clientLine}</p>
                </section>
              )}
              <section className="space-y-2">
                <h3 className="text-sm font-semibold">Status</h3>
                <Segmented
                  label="Issue status"
                  options={ISSUE_STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] }))}
                  value={issue.status}
                  onChange={(s: IssueStatus) => void setIssueStatus(issue.id, s)}
                />
              </section>
              {fixedDay(issue, events) ? <IssueAfter issue={issue} events={events} /> : null}
              <IssueHistory issue={issue} />
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

// --- every client --------------------------------------------------------------

interface FleetRow {
  project: Project;
  open: number;
  critical: number;
  high: number;
  medium: number;
  low: number;
  fixed: number;
  newest: string | null;
}

const FLEET_COLUMNS: ColumnDef<FleetRow, unknown>[] = [
  { id: "client", header: "Client", size: 320, accessorFn: (r) => r.project.name, cell: ({ row }) => <span className="font-medium">{row.original.project.name}</span>, meta: { label: "Client", filterType: "text", sticky: true } satisfies ColumnMetaRL },
  { id: "critical", header: "Critical", accessorFn: (r) => r.critical, cell: ({ row }) => (row.original.critical ? <SeverityBadge severity="critical" /> : "—"), meta: { label: "Critical", align: "right" } satisfies ColumnMetaRL },
  { id: "high", header: "High", accessorFn: (r) => r.high, meta: { label: "High", align: "right" } satisfies ColumnMetaRL },
  { id: "medium", header: "Medium", accessorFn: (r) => r.medium, meta: { label: "Medium", align: "right" } satisfies ColumnMetaRL },
  { id: "low", header: "Low", accessorFn: (r) => r.low, meta: { label: "Low", align: "right" } satisfies ColumnMetaRL },
  { id: "open", header: "Open", accessorFn: (r) => r.open, meta: { label: "Open", align: "right" } satisfies ColumnMetaRL },
  { id: "fixed", header: "Fixed", accessorFn: (r) => r.fixed, meta: { label: "Fixed", align: "right" } satisfies ColumnMetaRL },
  { id: "newest", header: "Newest issue", accessorFn: (r) => r.newest ?? "", meta: { label: "Newest issue" } satisfies ColumnMetaRL },
];

export function FleetIssues() {
  const { setProjectId, setView } = useAppState();
  // Clients in the trash are left out, as everywhere else: their issues aren't counted either.
  const projects = useLiveQuery(() => db.project.filter((p) => !p.trashedAt).toArray(), []);
  const allIssues = useLiveQuery(() => db.issue.toArray(), []);
  const issues = React.useMemo(() => {
    if (!projects || !allIssues) return undefined;
    const live = new Set(projects.map((p) => p.id));
    return allIssues.filter((i) => live.has(i.projectId));
  }, [projects, allIssues]);
  const rows = React.useMemo<FleetRow[]>(() => {
    const byProject = new Map<string, Issue[]>();
    for (const i of issues ?? []) {
      const list = byProject.get(i.projectId) ?? [];
      list.push(i);
      byProject.set(i.projectId, list);
    }
    return (projects ?? [])
      .map((project) => {
        const list = byProject.get(project.id) ?? [];
        const s = summarizeIssues(list);
        return {
          project,
          open: s.open,
          ...s.bySeverity,
          fixed: s.byStatus.fixed,
          newest: list.reduce<string | null>((m, i) => (!m || i.firstSeen > m ? i.firstSeen : m), null),
        };
      })
      .sort((a, b) => b.critical - a.critical || b.high - a.high || b.open - a.open || a.project.name.localeCompare(b.project.name));
  }, [projects, issues]);
  const fleet = React.useMemo(() => summarizeIssues(issues ?? []), [issues]);

  return (
    <FillView>
      <PageHeader title="Issues · all clients" subtitle="Open issues per client, worst first. Open a client to see its register." />
      <SeverityStrip summary={fleet} />
      <div className="min-h-[18rem] flex-1">
        {(issues ?? []).length === 0 ? (
          <EmptyState icon={AlertTriangle} title="No issues recorded for any client" description="Issues recorded through the RankLens MCP or the app appear here, counted per client." />
        ) : (
          <DataTable<FleetRow>
            data={rows}
            columns={FLEET_COLUMNS}
            getRowId={(r) => r.project.id}
            searchText={(r) => r.project.name}
            onRowClick={(r) => {
              setProjectId(r.project.id);
              setView("issues");
            }}
            searchPlaceholder="Search clients…"
            exportName="ranklens-issues-all-clients"
          />
        )}
      </div>
    </FillView>
  );
}
