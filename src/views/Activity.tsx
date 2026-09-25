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
import { useLiveQuery } from "dexie-react-hooks";
import { Bot, ExternalLink, RefreshCw } from "lucide-react";
import { db } from "@/lib/db";
import { TABLE_LABEL, VIEW_FOR_TABLE, useOpenRecord } from "@/lib/recordNav";
import { useAppState } from "@/store/appState";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { ScrollView } from "@/components/ViewContainer";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { cn } from "@/lib/utils";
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
  const [nonce, setNonce] = React.useState(0);
  const [table, setTable] = React.useState<string>("all");
  const data = useActivity(fleet ? null : projectId, nonce);
  const projects = useLiveQuery(() => db.project.toArray(), []);
  const names = React.useMemo(() => new Map((projects ?? []).map((p) => [p.id, p.name])), [projects]);

  if (!fleet && !projectId) {
    return (
      <ScrollView>
        <EmptyState icon={Bot} title="No project selected" description="Pick a client from the sidebar." />
      </ScrollView>
    );
  }

  const entries = (data?.entries ?? []).filter((e) => table === "all" || e.table === table);
  const tablesPresent = [...new Set((data?.entries ?? []).map((e) => e.table))];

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
              <RefreshCw className="h-4 w-4" /> Refresh
            </Button>
          </>
        }
      />
      {tablesPresent.length > 1 && (
        <Segmented
          size="sm"
          label="Record type"
          value={table}
          onChange={setTable}
          options={[{ value: "all", label: `All (${data?.entries.length ?? 0})` }, ...tablesPresent.map((t) => ({ value: t, label: TABLE_LABEL[t] ?? t }))]}
        />
      )}
      {data && !data.logAvailable && (
        <p className="text-xs text-amber-700">
          The server's change log is not reachable here, so only records marked as Claude's are listed, without field-level changes.
        </p>
      )}
      {data === undefined ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : entries.length === 0 ? (
        <EmptyState icon={Bot} title="Nothing from Claude yet" description="Records Claude creates or changes through the RankLens MCP appear here, newest first." />
      ) : (
        <ul className="space-y-2">
          {entries.map((e, i) => {
            const changes = describeChanges(e.before, e.after);
            const canOpen = !!VIEW_FOR_TABLE[e.table];
            return (
              <li key={`${e.table}|${e.key}|${e.at}|${i}`} className="rounded-lg border bg-card p-3 shadow-soft">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <span
                        className={cn(
                          "rounded px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide",
                          e.status === "inserted" ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200" : "bg-sky-100 text-sky-900 dark:bg-sky-950/60 dark:text-sky-200",
                        )}
                      >
                        {e.status === "inserted" ? "Created" : "Changed"}
                      </span>
                      <span className="text-xs text-muted-foreground">{TABLE_LABEL[e.table] ?? e.table}</span>
                      <span className="min-w-0 truncate font-medium" title={recordTitle(e.after ?? e.before, e.key)}>
                        {recordTitle(e.after ?? e.before, e.key)}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-muted-foreground">
                      {e.at ? new Date(e.at).toLocaleString() : "date unknown"}
                      {fleet && e.projectId ? ` · ${names.get(e.projectId) ?? e.projectId}` : ""}
                      {!e.projectId ? " · all clients" : ""}
                      {typeof e.after?.evidence === "string" ? ` · evidence: ${e.after.evidence}` : ""}
                    </div>
                  </div>
                  {canOpen && (
                    <Button size="sm" variant="outline" onClick={() => openRecord({ table: e.table, key: e.key, projectId: e.projectId })}>
                      <ExternalLink className="h-3.5 w-3.5" /> Open
                    </Button>
                  )}
                </div>
                {changes.length > 0 && (
                  <dl className="mt-2 grid grid-cols-[minmax(7rem,max-content)_1fr] gap-x-3 gap-y-1 border-t pt-2 text-xs">
                    {changes.slice(0, 12).map((c) => (
                      <React.Fragment key={c.field}>
                        <dt className="font-medium text-muted-foreground">{c.label}</dt>
                        {/* break-words: a value can be one long URL, and on a phone it ran out of the card. */}
                        <dd className="min-w-0 break-words">
                          <span className="text-rose-700 line-through decoration-rose-300 dark:text-rose-300">{c.from}</span>
                          <span className="px-1.5 text-muted-foreground">→</span>
                          <span className="text-emerald-700 dark:text-emerald-300">{c.to}</span>
                        </dd>
                      </React.Fragment>
                    ))}
                  </dl>
                )}
                {e.derived && (
                  <p className="mt-1 text-[11px] text-muted-foreground">Recorded before the change log existed: its current state is shown, not what changed.</p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </ScrollView>
  );
}
