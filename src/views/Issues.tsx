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
import { kindLabel, STATUS_LABEL as WORK_STATUS_LABEL } from "@/lib/work/types";
import { safeHref } from "@/lib/safeHref";
import { useAppState } from "@/store/appState";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { FillView } from "@/components/ViewContainer";
import { Chip } from "@/components/ui/chip";
import { cn } from "@/lib/utils";
import { Segmented } from "@/components/ui/segmented";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { TableFrame } from "@/components/ui/table-frame";
import { PhoneCards } from "@/components/ui/phone-cards";
import { SearchInput } from "@/components/ui/toolbar";
import { COL_W, ICON, ROW_H, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtDate } from "@/lib/ui/format";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { ClaudeBadge } from "@/components/Provenance";
import { useFocusRecord, useOpenRecord } from "@/lib/recordNav";
import { AddIssueButton } from "@/views/issues/AddIssue";
import { IssueHistory } from "@/views/issues/IssueHistory";
import { FindingPages } from "@/views/issues/FindingPages";
import { AfterCell, IssueAfter, useIssueAfter } from "@/views/issues/IssueAfter";
import type { WorkResult } from "@/lib/work/results";

// A quiet chip that says the level in words: red only for critical, amber for high, the rest plain.
const SEVERITY_VARIANT: Record<IssueSeverity, "bad" | "warning" | "neutral" | "tag"> = {
  critical: "bad",
  high: "warning",
  medium: "neutral",
  low: "tag",
};

function SeverityBadge({ severity }: { severity: IssueSeverity }) {
  return <Chip variant={SEVERITY_VARIANT[severity]}>{SEVERITY_LABEL[severity]}</Chip>;
}

const pathOf = (url: string) => url.replace(/^https?:\/\/[^/]+/i, "") || "/";
const byWorst = (a: Issue, b: Issue) =>
  SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || a.firstSeen.localeCompare(b.firstSeen) || a.title.localeCompare(b.title);
/** An issue's day: a stored time in ms, or "—" when there is none. */
const dayOf = (ms?: number) => (ms ? fmtDate(ms) : "—");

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
    size: COL_W.number,
    accessorFn: (r) => SEVERITY_RANK[r.severity],
    cell: ({ row }) => <SeverityBadge severity={row.original.severity} />,
    meta: { label: "Severity" } satisfies ColumnMetaRL,
  },
  {
    id: "title",
    header: "Issue",
    size: COL_W.primary,
    accessorFn: (r) => r.title,
    cell: ({ row }) => (
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="truncate font-medium" title={row.original.title}>
          {row.original.title}
        </span>
        <ClaudeBadge row={row.original} />
      </span>
    ),
    meta: { label: "Issue", filterType: "text" } satisfies ColumnMetaRL,
  },
  {
    id: "page",
    header: "Page / subject",
    size: COL_W.text,
    accessorFn: (r) => r.url ?? r.subject ?? "",
    cell: ({ row }) => {
      const text = row.original.url ? pathOf(row.original.url) : (row.original.subject ?? "—");
      return (
        <span className="block truncate text-muted-foreground" title={text}>
          {text}
        </span>
      );
    },
    meta: { label: "Page / subject", filterType: "text" } satisfies ColumnMetaRL,
  },
  {
    id: "category",
    header: "Category",
    size: COL_W.status,
    accessorFn: (r) => CATEGORY_LABEL[r.category],
    meta: { label: "Category", filterType: "text" } satisfies ColumnMetaRL,
  },
  {
    id: "status",
    header: "Status",
    size: COL_W.status,
    accessorFn: (r) => STATUS_LABEL[r.status],
    meta: { label: "Status", filterType: "text" } satisfies ColumnMetaRL,
  },
  {
    id: "source",
    header: "Found by",
    size: COL_W.status,
    accessorFn: (r) => SOURCE_LABEL[r.sourceTool],
    meta: { label: "Found by", filterType: "text" } satisfies ColumnMetaRL,
  },
  {
    id: "firstSeen",
    header: "First seen",
    size: COL_W.number,
    accessorFn: (r) => r.firstSeen,
    cell: ({ row }) => fmtDate(row.original.firstSeen),
    meta: { label: "First seen", align: "right" } satisfies ColumnMetaRL,
  },
  {
    id: "verified",
    header: "Last verified",
    size: COL_W.text,
    accessorFn: (r) => r.lastVerifiedAt ?? 0,
    cell: ({ row }) =>
      row.original.lastVerifiedAt ? (
        <span className="block truncate text-xs" title={row.original.verifiedHow}>
          {dayOf(row.original.lastVerifiedAt)}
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
    size: COL_W.number,
    accessorFn: (r) => r.linkedWorkItemIds?.length ?? 0,
    cell: ({ row }) => (row.original.linkedWorkItemIds?.length ? `${row.original.linkedWorkItemIds.length} item${row.original.linkedWorkItemIds.length === 1 ? "" : "s"}` : "—"),
    meta: { label: "Linked work", align: "right" } satisfies ColumnMetaRL,
  },
];

/** The base columns with the fixed day and what Google did after it, which need the issue history and the Search Console readings. */
function columnsWith(events: readonly IssueEvent[], after: ReadonlyMap<string, WorkResult | null | undefined>): ColumnDef<Issue, unknown>[] {
  const at = BASE_COLUMNS.findIndex((c) => c.id === "firstSeen") + 1;
  const extra: ColumnDef<Issue, unknown>[] = [
    {
      id: "fixedOn",
      header: "Fixed on",
      size: COL_W.number,
      accessorFn: (r) => fixedDay(r, events) ?? "",
      cell: ({ row }) => {
        const d = fixedDay(row.original, events);
        return d ? fmtDate(d) : <span className="text-muted-foreground">—</span>;
      },
      meta: { label: "Fixed on", align: "right" } satisfies ColumnMetaRL,
    },
    {
      id: "after",
      header: "Google after",
      size: COL_W.status,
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
  const wide = useMediaQuery(TABLE_MEDIA);
  const [cardSearch, setCardSearch] = React.useState("");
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
  // The filters sit above the table, on the left (docs/DESIGN-SYSTEM.md §3.4).
  const filters = (
    <>
      <Segmented size="default" label="Recorded by" options={sourceOptions} value={by} onChange={setBy} />
      <Segmented size="default" label="Which issues" options={SCOPES} value={scope} onChange={setScope} />
    </>
  );
  const cardRows = React.useMemo(() => {
    const q = cardSearch.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => `${r.title} ${r.url ?? ""} ${r.subject ?? ""} ${r.category} ${r.evidence ?? ""}`.toLowerCase().includes(q));
  }, [rows, cardSearch]);

  if (!projectId) return null;
  return (
    <FillView>
      <PageHeader
        title="Issues"
        subtitle="Problems found on this site, kept with their evidence until they are fixed and verified."
        actions={<AddIssueButton projectId={projectId} onAdded={() => setScope("open")} />}
      />
      <SeverityStrip summary={summary} />
      {wide ? (
        <TableFrame
          rows={rows.length}
          density="standard"
          loading={all === undefined}
          empty={
            all && all.length === 0
              ? {
                  icon: ShieldCheck,
                  title: "No issues recorded",
                  description: "Audits run through Claude land here, each with its evidence and severity. You can also add one by hand.",
                }
              : undefined
          }
        >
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
            rowHeight={ROW_H.standard}
            toolbarLeft={filters}
          />
        </TableFrame>
      ) : all === undefined ? (
        <TableFrame rows={0} density="standard" loading>
          <span />
        </TableFrame>
      ) : all.length === 0 ? (
        <EmptyState
          icon={ShieldCheck}
          title="No issues recorded"
          description="Audits run through Claude land here, each with its evidence and severity. You can also add one by hand."
        />
      ) : (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">{filters}</div>
          <SearchInput value={cardSearch} onChange={setCardSearch} placeholder="Search issues…" label="Search issues" className="sm:max-w-none" />
          <PhoneCards
            rows={cardRows}
            getId={(r) => r.id}
            title={(r) => (
              <>
                <span className="flex min-w-0 items-center gap-1.5">
                  <SeverityBadge severity={r.severity} />
                  <span className="min-w-0 truncate font-medium">{r.title}</span>
                  <ClaudeBadge row={r} />
                </span>
                <span className="mt-0.5 block truncate text-xs text-muted-foreground">{r.url ? pathOf(r.url) : (r.subject ?? "")}</span>
              </>
            )}
            stats={(r) => [
              { label: "Category", value: CATEGORY_LABEL[r.category] },
              { label: "Status", value: STATUS_LABEL[r.status] },
              { label: "Found by", value: SOURCE_LABEL[r.sourceTool] },
              { label: "First seen", value: fmtDate(r.firstSeen) },
              { label: "Fixed on", value: fixedDay(r, events) ? fmtDate(fixedDay(r, events)) : null },
              { label: "Google after", value: fixedDay(r, events) ? <AfterCell issue={r} result={after.get(r.id)} fixed /> : null },
              { label: "Work", value: r.linkedWorkItemIds?.length ? `${r.linkedWorkItemIds.length} item${r.linkedWorkItemIds.length === 1 ? "" : "s"}` : null },
            ]}
            onOpen={setSelected}
            openLabel="Open issue"
            empty={cardSearch.trim() ? `No issue matches “${cardSearch}”.` : "No issue matches these filters."}
          />
        </div>
      )}
      <p className="text-xs text-muted-foreground">Open an issue to see its evidence, its history and what Google did after the fix.</p>
      <IssueSheet issue={current} events={events} onClose={() => setSelected(null)} />
    </FillView>
  );
}

/** One card per level, worst first: how many are open. The number is coloured only when it is bad news. */
function SeverityStrip({ summary }: { summary: ReturnType<typeof summarizeIssues> }) {
  const levels = ["critical", "high", "medium", "low"] as const;
  return (
    <div className="space-y-2">
      <StatGrid cols={4}>
        {levels.map((s) => (
          <StatCard
            key={s}
            label={SEVERITY_LABEL[s]}
            value={summary.bySeverity[s]}
            meta="open"
            tone={summary.bySeverity[s] > 0 ? (s === "critical" ? "bad" : s === "high" ? "warning" : "neutral") : "neutral"}
          />
        ))}
      </StatGrid>
      <p className="text-xs text-muted-foreground">
        {summary.byStatus.fixed} fixed · {summary.byStatus.wontfix} won't fix · {summary.total} recorded
      </p>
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
            <div className="border-b p-4 pr-12">
              <DialogPrimitive.Title className="break-words text-base font-semibold">{issue.title}</DialogPrimitive.Title>
              <DialogPrimitive.Description className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <SeverityBadge severity={issue.severity} />
                <span>{CATEGORY_LABEL[issue.category]}</span>
                <span>found by {SOURCE_LABEL[issue.sourceTool]}</span>
                <span>first seen {fmtDate(issue.firstSeen)}</span>
                {fixedDay(issue, events) ? <span>fixed {fmtDate(fixedDay(issue, events))}</span> : null}
                {issue.statusChangedOn ? <span>status changed {fmtDate(issue.statusChangedOn)}</span> : null}
                <span>recorded by {SOURCE_NAME[sourceOf(issue)].toLowerCase()}</span>
              </DialogPrimitive.Description>
            </div>
            <div className="min-h-0 flex-1 space-y-5 overflow-auto p-4 text-sm scrollbar-thin">
              {(issue.url || issue.subject) && (
                <section className="space-y-1">
                  <h3 className="text-sm font-semibold">Where</h3>
                  {issue.url ? (
                    href ? (
                      <a className="inline-flex items-center gap-1 break-all text-primary hover:underline" href={href} target="_blank" rel="noreferrer">
                        {issue.url} <ExternalLink className={cn(ICON.inline, "shrink-0")} aria-hidden />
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
                      {issue.evidencePath} <ExternalLink className={cn(ICON.inline, "shrink-0")} aria-hidden />
                    </a>
                  ) : (
                    <p className="break-all font-mono text-xs text-muted-foreground">{issue.evidencePath}</p>
                  ))}
              </section>
              <section className="space-y-1">
                <h3 className="text-sm font-semibold">Verified</h3>
                <p className={issue.lastVerifiedAt ? "" : "text-muted-foreground"}>
                  {issue.lastVerifiedAt ? `${dayOf(issue.lastVerifiedAt)} — ${issue.verifiedHow ?? "no method recorded"}` : "Not yet checked against the live site."}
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
                          className="flex w-full items-center justify-between gap-2 rounded-md border px-3 py-2 text-left hover:bg-accent"
                          title="Open in the Work Plan"
                        >
                          <span className="min-w-0 truncate text-primary">{w.title || kindLabel(w.kind)}</span>
                          <Chip variant="neutral">
                            {WORK_STATUS_LABEL[w.status] ?? w.status}
                            {w.plannedFor ? ` · ${w.plannedFor}` : ""}
                          </Chip>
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

const countCell = (n: number, bad = false) => <span className={cn(bad && n > 0 && "font-medium text-bad")}>{n}</span>;

const FLEET_COLUMNS: ColumnDef<FleetRow, unknown>[] = [
  {
    id: "client",
    header: "Client",
    size: COL_W.primary,
    accessorFn: (r) => r.project.name,
    cell: ({ row }) => (
      <span className="block truncate font-medium" title={row.original.project.name}>
        {row.original.project.name}
      </span>
    ),
    meta: { label: "Client", filterType: "text", sticky: true } satisfies ColumnMetaRL,
  },
  { id: "critical", header: "Critical", size: COL_W.number, accessorFn: (r) => r.critical, cell: ({ row }) => countCell(row.original.critical, true), meta: { label: "Critical", align: "right" } satisfies ColumnMetaRL },
  { id: "high", header: "High", size: COL_W.number, accessorFn: (r) => r.high, meta: { label: "High", align: "right" } satisfies ColumnMetaRL },
  { id: "medium", header: "Medium", size: COL_W.number, accessorFn: (r) => r.medium, meta: { label: "Medium", align: "right" } satisfies ColumnMetaRL },
  { id: "low", header: "Low", size: COL_W.number, accessorFn: (r) => r.low, meta: { label: "Low", align: "right" } satisfies ColumnMetaRL },
  { id: "open", header: "Open", size: COL_W.number, accessorFn: (r) => r.open, meta: { label: "Open", align: "right" } satisfies ColumnMetaRL },
  { id: "fixed", header: "Fixed", size: COL_W.number, accessorFn: (r) => r.fixed, meta: { label: "Fixed", align: "right" } satisfies ColumnMetaRL },
  {
    id: "newest",
    header: "Newest issue",
    size: COL_W.number,
    accessorFn: (r) => r.newest ?? "",
    cell: ({ row }) => fmtDate(row.original.newest),
    meta: { label: "Newest issue", align: "right" } satisfies ColumnMetaRL,
  },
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
  const wide = useMediaQuery(TABLE_MEDIA);
  const [cardSearch, setCardSearch] = React.useState("");
  const cardRows = React.useMemo(() => {
    const q = cardSearch.trim().toLowerCase();
    return q ? rows.filter((r) => r.project.name.toLowerCase().includes(q)) : rows;
  }, [rows, cardSearch]);
  const openClient = (r: FleetRow) => {
    setProjectId(r.project.id);
    setView("issues");
  };
  const empty = {
    icon: AlertTriangle,
    title: "No issues recorded for any client",
    description: "Issues recorded through Claude or in the app appear here, counted per client.",
  };

  return (
    <FillView>
      <PageHeader title="Issues · all clients" subtitle="Open issues per client, worst first. Open a client to see its register." />
      <SeverityStrip summary={fleet} />
      {wide ? (
        <TableFrame rows={rows.length} density="compact" loading={issues === undefined} empty={issues && issues.length === 0 ? empty : undefined}>
          <DataTable<FleetRow>
            data={rows}
            columns={FLEET_COLUMNS}
            getRowId={(r) => r.project.id}
            searchText={(r) => r.project.name}
            onRowClick={openClient}
            searchPlaceholder="Search clients…"
            exportName="ranklens-issues-all-clients"
            rowHeight={ROW_H.compact}
          />
        </TableFrame>
      ) : issues === undefined ? (
        <TableFrame rows={0} loading>
          <span />
        </TableFrame>
      ) : issues.length === 0 ? (
        <EmptyState {...empty} />
      ) : (
        <div className="space-y-2">
          <SearchInput value={cardSearch} onChange={setCardSearch} placeholder="Search clients…" label="Search clients" className="sm:max-w-none" />
          <PhoneCards
            rows={cardRows}
            getId={(r) => r.project.id}
            title={(r) => <span className="block truncate font-medium">{r.project.name}</span>}
            stats={(r) => [
              { label: "Critical", value: countCell(r.critical, true) },
              { label: "High", value: r.high },
              { label: "Medium", value: r.medium },
              { label: "Low", value: r.low },
              { label: "Open", value: r.open },
              { label: "Fixed", value: r.fixed },
              { label: "Newest issue", value: fmtDate(r.newest) },
            ]}
            onOpen={openClient}
            openLabel="Open issues"
            empty={`No client matches “${cardSearch}”.`}
          />
        </div>
      )}
      <p className="text-xs text-muted-foreground">Open a client to see its register.</p>
    </FillView>
  );
}
