// ---------------------------------------------------------------------------
// Claude activity — every record Claude created or changed, when, exactly
// what changed, and a button that opens the record on its own screen.
//
// Two sources, merged:
//   the server's activity log (GET /__vault/activity) — one entry per change
//     the MCP made through the vault's patch route, with the row before and
//     after, so a change can be read field by field;
//   the records themselves — any row whose createdBy/updatedBy is "claude"
//     that the log has no entry for (made before the log existed), shown with
//     its dates but no field-level diff.
// So the screen answers "where did it land?" for everything Claude has
// written, old or new.
// ---------------------------------------------------------------------------

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useLiveQuery } from "dexie-react-hooks";
import { Bot, RefreshCw } from "lucide-react";
import { db } from "@/lib/db";
import { TABLE_LABEL, VIEW_FOR_TABLE, useOpenRecord } from "@/lib/recordNav";
import { useAppState } from "@/store/appState";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { ScrollView } from "@/components/ViewContainer";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Select } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Segmented } from "@/components/ui/segmented";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { SearchInput, Toolbar } from "@/components/ui/toolbar";
import { TableFrame } from "@/components/ui/table-frame";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtAgo, fmtDate } from "@/lib/ui/format";
import { describeChanges, recordTitle } from "@/lib/activityFormat";

type Row = Record<string, unknown>;

interface Entry {
  at: number;
  table: string;
  key: string;
  projectId: string | null;
  status: "inserted" | "updated";
  before: Row | null;
  after: Row | null;
  /** From the record itself, not the log: no before/after. */
  derived?: boolean;
}

/** Tables Claude writes through the MCP. */
const TABLES = ["workItem", "issue", "gamePlanItem", "trackedKeyword", "linkPlanItem", "linkBudget", "annotation", "playbook", "serpCheck"] as const;

/** Created/changed-by-Claude rows from this browser's database, as log-shaped entries. */
async function derivedEntries(projectId: string | null): Promise<Entry[]> {
  const out: Entry[] = [];
  for (const t of TABLES) {
    // Playbooks belong to no one client, so they are listed on every client's page.
    const table = db.table(t);
    const rows = (projectId && t !== "playbook" ? await table.where("projectId").equals(projectId).toArray() : await table.toArray()) as Row[];
    for (const r of rows) {
      const created = r.createdBy === "claude";
      if (!created && r.updatedBy !== "claude") continue;
      // Tables name their dates differently: tracked keywords have addedAt, SERP checks checkedAt.
      const at = (["updatedAt", "createdAt", "addedAt", "checkedAt"].map((f) => r[f]).find((v) => typeof v === "number") ?? 0) as number;
      out.push({ at, table: t, key: String(r.id), projectId: (r.projectId as string) ?? null, status: created ? "inserted" : "updated", before: null, after: r, derived: true });
    }
  }
  return out;
}

async function logEntries(projectId: string | null): Promise<Entry[] | null> {
  try {
    const q = new URLSearchParams({ limit: "1000" });
    if (projectId) q.set("project", projectId);
    const res = await fetch(`/__vault/activity?${q}`, { cache: "no-store" });
    if (!res.ok) return null;
    const body = (await res.json()) as { entries?: Entry[] };
    return body.entries ?? [];
  } catch {
    return null;
  }
}

function useActivity(projectId: string | null, nonce: number) {
  const [log, setLog] = React.useState<Entry[] | null | undefined>(undefined);
  React.useEffect(() => {
    let live = true;
    setLog(undefined);
    void logEntries(projectId).then((e) => live && setLog(e));
    return () => {
      live = false;
    };
  }, [projectId, nonce]);
  const derived = useLiveQuery(() => derivedEntries(projectId), [projectId]);
  return React.useMemo(() => {
    if (derived === undefined || log === undefined) return undefined;
    const logged = new Set((log ?? []).map((e) => `${e.table}|${e.key}`));
    const merged = [...(log ?? []), ...derived.filter((d) => !logged.has(`${d.table}|${d.key}`))];
    return { entries: merged.sort((a, b) => b.at - a.at), logAvailable: log !== null };
  }, [log, derived]);
}

/** One line of a row: the entry with what the table and the cards print worked out once. */
interface ActRow {
  id: string;
  e: Entry;
  title: string;
  typeLabel: string;
  client: string | null;
  changes: ReturnType<typeof describeChanges>;
  /** The first change in a line ("Status: open → done"), and how many more there are. */
  summary: string;
  canOpen: boolean;
}

export function Activity() {
  const { projectId } = useAppState();
  return <ActivityView projectId={projectId} />;
}

export function FleetActivity() {
  // The current client is passed only for the "this client / all clients" switch; the list is every client's.
  const { projectId } = useAppState();
  return <ActivityView projectId={projectId} fleet />;
}

function ActivityView({ projectId, fleet }: { projectId: string | null; fleet?: boolean }) {
  const openRecord = useOpenRecord();
  const { setView } = useAppState();
  const wide = useMediaQuery(TABLE_MEDIA);
  const [nonce, setNonce] = React.useState(0);
  const [table, setTable] = React.useState<string>("all");
  const [search, setSearch] = React.useState("");
  const [detail, setDetail] = React.useState<ActRow | null>(null);
  const data = useActivity(fleet ? null : projectId, nonce);
  const projects = useLiveQuery(() => db.project.toArray(), []);
  const names = React.useMemo(() => new Map((projects ?? []).map((p) => [p.id, p.name])), [projects]);

  const rows = React.useMemo<ActRow[]>(
    () =>
      (data?.entries ?? [])
        .filter((e) => table === "all" || e.table === table)
        .map((e, i) => {
          const changes = describeChanges(e.before, e.after);
          const first = changes[0];
          return {
            id: `${e.table}|${e.key}|${e.at}|${i}`,
            e,
            title: recordTitle(e.after ?? e.before, e.key),
            typeLabel: TABLE_LABEL[e.table] ?? e.table,
            client: !e.projectId ? "All clients" : fleet ? (names.get(e.projectId) ?? e.projectId) : null,
            changes,
            summary: first ? `${first.label}: ${first.from} → ${first.to}${changes.length > 1 ? ` (+${changes.length - 1} more)` : ""}` : "",
            canOpen: !!VIEW_FOR_TABLE[e.table],
          };
        }),
    [data, table, fleet, names],
  );
  const tablesPresent = [...new Set((data?.entries ?? []).map((e) => e.table))];
  // The record type is said on every row only while the list mixes types: filtered to one, the filter says it.
  const showType = table === "all";

  const columns = React.useMemo<ColumnDef<ActRow, unknown>[]>(
    () => [
      {
        id: "record",
        header: "Record",
        size: COL_W.primary,
        accessorFn: (r) => r.title,
        meta: { label: "Record" } satisfies ColumnMetaRL,
        cell: ({ row }) => {
          const r = row.original;
          const line2 = [showType ? r.typeLabel : null, r.client].filter(Boolean).join(" · ");
          return (
            <div className="min-w-0" title={r.title}>
              <div className="truncate font-medium">{r.title}</div>
              {line2 && <div className="truncate text-[11px] text-muted-foreground">{line2}</div>}
            </div>
          );
        },
      },
      {
        id: "what",
        header: "What",
        size: COL_W.status,
        accessorFn: (r) => r.e.status,
        meta: { label: "What" } satisfies ColumnMetaRL,
        cell: ({ row }) => <Chip variant={row.original.e.status === "inserted" ? "good" : "info"}>{row.original.e.status === "inserted" ? "Created" : "Changed"}</Chip>,
      },
      {
        id: "changes",
        header: "What changed",
        size: COL_W.primary,
        accessorFn: (r) => r.summary,
        meta: { label: "What changed" } satisfies ColumnMetaRL,
        cell: ({ row }) => {
          const r = row.original;
          if (!r.summary) return <span className="text-muted-foreground">{r.e.derived ? "Current state only" : "—"}</span>;
          return (
            <span className="block truncate" title={r.summary}>
              {r.summary}
            </span>
          );
        },
      },
      {
        id: "when",
        header: "When",
        size: COL_W.number,
        accessorFn: (r) => r.e.at,
        meta: { label: "When", align: "right" } satisfies ColumnMetaRL,
        cell: ({ row }) => <span title={row.original.e.at ? fmtDate(row.original.e.at) : undefined}>{row.original.e.at ? fmtAgo(row.original.e.at) : "—"}</span>,
      },
      {
        id: "open",
        header: "",
        size: COL_W.narrow,
        enableSorting: false,
        meta: { exportSkip: true } satisfies ColumnMetaRL,
        cell: ({ row }) => {
          const r = row.original;
          if (!r.canOpen) return null;
          return (
            <Button
              size="xs"
              variant="outline"
              onClick={(ev) => {
                ev.stopPropagation();
                openRecord({ table: r.e.table, key: r.e.key, projectId: r.e.projectId });
              }}
            >
              Open →
            </Button>
          );
        },
      },
    ],
    [showType, openRecord],
  );

  if (!fleet && !projectId) {
    return (
      <ScrollView>
        <EmptyState icon={Bot} title="No project selected" description="Pick a client from the sidebar." />
      </ScrollView>
    );
  }

  const typeFilter =
    tablesPresent.length > 1 ? (
      <Select aria-label="Record type" value={table} onChange={(ev) => setTable(ev.target.value)}>
        <option value="all">All types ({data?.entries.length ?? 0})</option>
        {tablesPresent.map((t) => (
          <option key={t} value={t}>
            {TABLE_LABEL[t] ?? t}
          </option>
        ))}
      </Select>
    ) : null;

  const needle = search.trim().toLowerCase();
  const cardRows = needle ? rows.filter((r) => `${r.title} ${r.typeLabel} ${r.client ?? ""} ${r.summary}`.toLowerCase().includes(needle)) : rows;

  return (
    <ScrollView>
      <PageHeader
        title={fleet ? "Claude activity · all clients" : "Claude activity"}
        subtitle="Every record Claude created or changed through the RankLens MCP: when, what changed, and where it is."
        actions={
          <>
            {projectId && (
              <Segmented
                size="default"
                label="Whose activity"
                value={fleet ? "all" : "client"}
                onChange={(v) => setView(v === "all" ? "fleetactivity" : "activity")}
                options={[
                  { value: "client", label: names.get(projectId) ?? "This client" },
                  { value: "all", label: "All clients" },
                ]}
              />
            )}
            <Button variant="outline" onClick={() => setNonce((n) => n + 1)}>
              <RefreshCw /> Refresh
            </Button>
          </>
        }
      />
      {data && !data.logAvailable && (
        <Note tone="warning">The server's change log is not reachable here, so only records marked as Claude's are listed, without field-level changes.</Note>
      )}
      {data === undefined || rows.length === 0 ? (
        <TableFrame
          rows={0}
          loading={data === undefined}
          empty={{ icon: Bot, title: "Nothing from Claude yet", description: "Records Claude creates or changes through the RankLens MCP appear here, newest first." }}
        >
          {null}
        </TableFrame>
      ) : wide ? (
        <TableFrame rows={rows.length} density="twoLine">
          <DataTable
            data={rows}
            columns={columns}
            density="twoLine"
            getRowId={(r) => r.id}
            searchText={(r) => `${r.title} ${r.typeLabel} ${r.client ?? ""} ${r.summary}`}
            searchPlaceholder="Search activity…"
            toolbarLeft={typeFilter}
            exportName="claude-activity"
            onRowClick={setDetail}
          />
        </TableFrame>
      ) : (
        <div className="space-y-3">
          <Toolbar left={typeFilter} right={<SearchInput value={search} onChange={setSearch} placeholder="Search activity…" />} />
          <PhoneCards
            rows={cardRows}
            getId={(r) => r.id}
            title={(r) => (
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Chip variant={r.e.status === "inserted" ? "good" : "info"}>{r.e.status === "inserted" ? "Created" : "Changed"}</Chip>
                  <span className="min-w-0 truncate text-sm font-medium" title={r.title}>
                    {r.title}
                  </span>
                </div>
                {(showType || r.client) && <div className="mt-0.5 truncate text-[11px] text-muted-foreground">{[showType ? r.typeLabel : null, r.client].filter(Boolean).join(" · ")}</div>}
              </div>
            )}
            stats={(r) => [
              { label: "When", value: r.e.at ? fmtAgo(r.e.at) : "—" },
              { label: "What changed", value: r.summary ? <span className="line-clamp-2 [overflow-wrap:anywhere]">{r.summary}</span> : r.e.derived ? "Current state only" : null },
            ]}
            onOpen={setDetail}
            openLabel="See what changed"
            empty="Nothing matches."
          />
        </div>
      )}
      {rows.length > 0 && <p className="text-xs text-muted-foreground">Click a row to see every change on it.</p>}
      <DetailSheet row={detail} onClose={() => setDetail(null)} onOpenRecord={(r) => openRecord({ table: r.e.table, key: r.e.key, projectId: r.e.projectId })} />
    </ScrollView>
  );
}

/** Every field one entry changed, old value and new, in a drawer (a row never expands in place). */
function DetailSheet({ row, onClose, onOpenRecord }: { row: ActRow | null; onClose: () => void; onOpenRecord: (r: ActRow) => void }) {
  return (
    <Sheet open={!!row} onOpenChange={(o) => !o && onClose()}>
      <SheetContent width="max-w-xl">
        {row && (
          <div className="flex h-full min-h-0 flex-col">
            <div className="space-y-1 border-b p-4 pr-12">
              <DialogPrimitive.Title className="break-words text-base font-semibold">{row.title}</DialogPrimitive.Title>
              <DialogPrimitive.Description className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                <Chip variant={row.e.status === "inserted" ? "good" : "info"}>{row.e.status === "inserted" ? "Created" : "Changed"}</Chip>
                <span>{row.typeLabel}</span>
                {row.client && <span>{row.client}</span>}
                <span>{row.e.at ? `${fmtDate(row.e.at)} (${fmtAgo(row.e.at)})` : "date unknown"}</span>
              </DialogPrimitive.Description>
            </div>
            <div className="min-h-0 flex-1 space-y-3 overflow-auto p-4 text-sm scrollbar-thin">
              {typeof row.e.after?.evidence === "string" && (
                <div>
                  <h3 className="text-sm font-semibold">Evidence</h3>
                  <p className="mt-1 whitespace-pre-wrap text-muted-foreground">{row.e.after.evidence}</p>
                </div>
              )}
              {row.changes.length > 0 ? (
                <dl className="grid grid-cols-[minmax(7rem,max-content)_1fr] gap-x-3 gap-y-2 text-sm">
                  {row.changes.map((c) => (
                    <React.Fragment key={c.field}>
                      <dt className="font-medium text-muted-foreground">{c.label}</dt>
                      {/* break-words: a value can be one long URL, and on a phone it ran out of the box. */}
                      <dd className="min-w-0 break-words">
                        <span className="text-bad line-through">{c.from}</span>
                        <span className="px-1.5 text-muted-foreground">→</span>
                        <span className="text-good">{c.to}</span>
                      </dd>
                    </React.Fragment>
                  ))}
                </dl>
              ) : (
                <p className="text-muted-foreground">
                  {row.e.derived ? "Recorded before the change log existed: its current state is shown, not what changed." : "No field changes were recorded for this entry."}
                </p>
              )}
            </div>
            {row.canOpen && (
              <div className="border-t p-3">
                <Button variant="outline" className="w-full" onClick={() => onOpenRecord(row)}>
                  Open the record →
                </Button>
              </div>
            )}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
