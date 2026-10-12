// ---------------------------------------------------------------------------
// Portfolio — every client on one screen: Search Console clicks and
// impressions for the last 28 days against the 28 before, and how far each
// client's lifetime history is (/api/gsc/status).
//
// READ-ONLY for Search Console by rule: this screen never connects a client.
// Connecting is the user's own step (Imports, or the MCP after their yes); a
// connected client then syncs in the background by itself (gscAutoSync.mjs),
// and nothing at all syncs while Google is not connected. Status polls every 5 s while
// the fetcher runs, every minute otherwise, never while the tab is hidden.
// ---------------------------------------------------------------------------

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { useLiveQuery } from "dexie-react-hooks";
import { Briefcase, Loader2 } from "lucide-react";
import { db, type Project } from "@/lib/db";
import { aiPortfolio, type AiPortfolioLine } from "@/lib/ai/client";
import { useAppState } from "@/store/appState";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { FillView } from "@/components/ViewContainer";
import { Button } from "@/components/ui/button";
import { GscConnectionCheck } from "@/components/GscConnectionCheck";
import { OrphanGscData } from "@/components/OrphanGscData";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";

interface Totals {
  clicks: number;
  impressions: number;
  position: number;
  days: number;
}
interface FleetClient {
  clientId: string;
  projectId: string | null;
  name: string;
  gscProperty: string | null;
  tracked: boolean;
  summary: Totals | null;
}
interface PropertyStatus {
  clients: string[];
  tracked: boolean;
  stored: { daysFetched: number; firstDay: string | null; lastDay: string | null; lastFetchAt: number | null } | null;
  backfill?: { daysMissing: number; complete: boolean };
}
interface GscStatus {
  available: boolean;
  reason?: string;
  fetcher: { running: boolean; blocked?: string | null; sites: Record<string, { running?: boolean; lastError?: string | null; lastRunAt?: number }> } | null;
  properties: Record<string, PropertyStatus>;
  backfill?: { tracked: number; complete: number; daysMissing: number; daysExpected: number };
  google?: { connected: boolean; reason: string | null };
}

type HistoryState = "complete" | "syncing" | "queued" | "error" | "untracked" | "no-property" | "unregistered";

interface Row {
  project: Project;
  property: string | null;
  history: HistoryState;
  daysMissing: number | null;
  error: string | null;
  clicks: number | null;
  prevClicks: number | null;
  impressions: number | null;
  prevImpressions: number | null;
  position: number | null;
  /** The AI tracker's line for the client (named in how many of the newest cycle's answers), or null when the tracker isn't there. */
  ai: AiPortfolioLine | null;
}

const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The last 28 days Google has settled (it lags about two days), and the 28 before. */
function ranges() {
  const today = Math.floor(Date.now() / DAY) * DAY;
  const end = today - 3 * DAY;
  const start = end - 27 * DAY;
  return { cur: { start: iso(start), end: iso(end) }, prev: { start: iso(start - 28 * DAY), end: iso(start - DAY) } };
}

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.message || body?.error || `HTTP ${res.status}`);
  return body as T;
}

function delta(cur: number | null, prev: number | null): number | null {
  if (cur === null || prev === null || prev === 0) return null;
  return (cur - prev) / prev;
}

function Delta({ value }: { value: number | null }) {
  if (value === null) return <span className="text-muted-foreground">—</span>;
  const pct = Math.round(value * 100);
  return <span className={cn("tabular-nums", pct > 0 && "text-emerald-600 dark:text-emerald-400", pct < 0 && "text-rose-600 dark:text-rose-400")}>{pct > 0 ? `+${pct}` : pct}%</span>;
}

const HISTORY_LABEL: Record<HistoryState, string> = {
  complete: "Complete",
  syncing: "Syncing now",
  queued: "Queued",
  error: "Error",
  untracked: "Starting sync…",
  "no-property": "Not connected",
  unregistered: "Not on the server yet",
};

function HistoryCell({ row }: { row: Row }) {
  const tone =
    row.history === "complete"
      ? "text-emerald-700 dark:text-emerald-400"
      : row.history === "error"
        ? "text-rose-600 dark:text-rose-400"
        : row.history === "syncing"
          ? "text-sky-700 dark:text-sky-400"
          : "text-muted-foreground";
  return (
    <span className={cn("block truncate text-xs", tone)} title={row.error ?? (row.daysMissing ? `${row.daysMissing} days to go` : undefined)}>
      {row.history === "syncing" && <Loader2 className="mr-1 inline h-3 w-3 animate-spin" />}
      {HISTORY_LABEL[row.history]}
      {(row.history === "syncing" || row.history === "queued") && row.daysMissing ? ` · ${row.daysMissing}d to go` : ""}
      {row.history === "error" && row.error ? ` · ${row.error.slice(0, 60)}` : ""}
    </span>
  );
}

const num = (v: number | null) => (v === null ? "—" : v.toLocaleString());

/** A number with its change beside it, so one column carries both (the table used to need seven). */
function ValueWithDelta({ value, prev }: { value: number | null; prev: number | null }) {
  return (
    <span className="inline-flex items-baseline justify-end gap-2">
      <span className="tabular-nums">{num(value)}</span>
      <span className="w-11 text-right text-xs">
        <Delta value={delta(value, prev)} />
      </span>
    </span>
  );
}

/** AI visibility: "named in 7 of 9 answers" with the change since the cycle before, or why there is no number. */
function AiCell({ line }: { line: AiPortfolioLine | null }) {
  if (!line) return <span className="text-xs text-muted-foreground">—</span>;
  if (!line.named.of) return <span className="text-xs text-muted-foreground">{line.on ? "no answers yet" : "off"}</span>;
  return (
    <span className="inline-flex items-baseline gap-2 text-xs" title={`${line.named.hits} of ${line.named.of} answers in the newest cycle named the client${line.lost ? `; ${line.lost} prompt${line.lost === 1 ? "" : "s"} lost since the cycle before` : ""}`}>
      <span className="tabular-nums">
        {line.named.hits} of {line.named.of}
      </span>
      {line.change != null && line.change !== 0 && <span className={cn("tabular-nums", line.change > 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400")}>{line.change > 0 ? `▲${line.change}` : `▼${Math.abs(line.change)}`}</span>}
      {line.lost > 0 && <span className="text-rose-600 dark:text-rose-400">{line.lost} lost</span>}
    </span>
  );
}

const COLUMNS: ColumnDef<Row, unknown>[] = [
  {
    id: "client",
    header: "Client",
    size: 190,
    accessorFn: (r) => r.project.name,
    cell: ({ row }) => (
      <span className="block truncate font-medium" title={row.original.project.name}>
        {row.original.project.name}
      </span>
    ),
    meta: { label: "Client", filterType: "text" } satisfies ColumnMetaRL,
  },
  {
    id: "clicks",
    header: "Clicks · 28d",
    size: 135,
    accessorFn: (r) => r.clicks ?? -1,
    cell: ({ row }) => <ValueWithDelta value={row.original.clicks} prev={row.original.prevClicks} />,
    meta: { label: "Clicks", align: "right" } satisfies ColumnMetaRL,
  },
  {
    id: "impressions",
    header: "Impressions · 28d",
    size: 150,
    accessorFn: (r) => r.impressions ?? -1,
    cell: ({ row }) => <ValueWithDelta value={row.original.impressions} prev={row.original.prevImpressions} />,
    meta: { label: "Impressions", align: "right" } satisfies ColumnMetaRL,
  },
  { id: "position", header: "Position", size: 85, accessorFn: (r) => r.position ?? 999, cell: ({ row }) => <span className="tabular-nums">{row.original.position ? row.original.position.toFixed(1) : "—"}</span>, meta: { label: "Avg position", align: "right" } satisfies ColumnMetaRL },
  {
    id: "ai",
    header: "AI visibility",
    size: 150,
    accessorFn: (r) => (r.ai?.named.of ? r.ai.named.hits / r.ai.named.of : -1),
    cell: ({ row }) => <AiCell line={row.original.ai} />,
    meta: { label: "AI visibility (named in the newest AI answers)", align: "right" } satisfies ColumnMetaRL,
  },
  { id: "history", header: "GSC history", size: 150, accessorFn: (r) => r.history, cell: ({ row }) => <HistoryCell row={row.original} />, meta: { label: "GSC history" } satisfies ColumnMetaRL },
  // Off by default (the change shows beside each number); on, they sort by change, and they are always in the CSV.
  { id: "clicksDelta", header: "Clicks change", size: 120, accessorFn: (r) => delta(r.clicks, r.prevClicks) ?? -Infinity, cell: ({ row }) => <Delta value={delta(row.original.clicks, row.original.prevClicks)} />, meta: { label: "Clicks change (sortable)", align: "right", defaultHidden: true, exportAlways: true } satisfies ColumnMetaRL },
  { id: "imprDelta", header: "Impressions change", size: 140, accessorFn: (r) => delta(r.impressions, r.prevImpressions) ?? -Infinity, cell: ({ row }) => <Delta value={delta(row.original.impressions, row.original.prevImpressions)} />, meta: { label: "Impressions change (sortable)", align: "right", defaultHidden: true, exportAlways: true } satisfies ColumnMetaRL },
  { id: "property", header: "Property", size: 260, accessorFn: (r) => r.property ?? "", cell: ({ row }) => <span className="text-xs text-muted-foreground">{row.original.property ?? "—"}</span>, meta: { label: "Property", defaultHidden: true } satisfies ColumnMetaRL },
];

/** /api/gsc/status, re-read every 5 s while the fetcher runs, every minute otherwise; paused while hidden. */
function useGscStatus(): [GscStatus | null, string | null, () => void] {
  const [status, setStatus] = React.useState<GscStatus | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [tick, setTick] = React.useState(0);
  // Fast only while the fetcher is actually working: a property that keeps
  // failing is incomplete for hours, and needs no 5-second poll.
  const busy = !!status?.fetcher?.running;
  React.useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // The first read always happens (a view opened in a background tab still
    // needs something to show); the polls after it skip while hidden, and
    // coming back into view reads at once.
    const load = async (first = false) => {
      clearTimeout(timer);
      if (first || document.visibilityState === "visible") {
        try {
          const s = await getJson<GscStatus>("/api/gsc/status");
          if (!cancelled) {
            setStatus(s);
            setError(null);
          }
        } catch (e) {
          if (!cancelled) setError(e instanceof Error ? e.message : String(e));
        }
      }
      if (!cancelled) timer = setTimeout(() => void load(), busy ? 5000 : 60_000);
    };
    const onVisible = () => document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", onVisible);
    void load(true);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [busy, tick]);
  return [status, error, () => setTick((n) => n + 1)];
}

/** How far the synced clients' history is — and, above all, whether anything can sync. Read-only. */
function HistoryCard({ status, onImports }: { status: GscStatus; onImports: () => void }) {
  const b = status.backfill;
  const pct = b && b.tracked ? ((b.tracked * b.daysExpected - b.daysMissing) / (b.tracked * b.daysExpected)) * 100 : 0;
  const syncing = Object.entries(status.fetcher?.sites ?? {}).find(([, s]) => s.running)?.[0] ?? null;
  const failing = Object.entries(status.fetcher?.sites ?? {}).filter(([u, s]) => s.lastError && status.properties[u]?.tracked && !status.properties[u]?.backfill?.complete).length;
  const blocked = status.google && !status.google.connected ? status.google.reason : (status.fetcher?.blocked ?? null);

  return (
    <div className="rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-[14rem] flex-1">
          <div className="text-sm font-semibold">Search Console history</div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            {b ? `${b.complete} of ${b.tracked} synced client${b.tracked === 1 ? "" : "s"} have their full 16 months` : "—"}. Every client you connect on Imports is kept synced in the background.
          </div>
        </div>
      </div>
      {blocked && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
          <span>{blocked}: nothing is syncing. Connect it on the Imports page.</span>
          <Button size="sm" variant="outline" onClick={onImports}>
            Open Imports
          </Button>
        </div>
      )}
      {b && b.tracked > 0 && (
        <div className="mt-3">
          <Progress value={pct} />
          <div className="mt-1 flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
            <span>{Math.round(pct)}% of tracked history stored</span>
            <span>
              {syncing
                ? `Fetching ${syncing}`
                : failing
                  ? `${failing} couldn't be fetched (see GSC history below); tried again at the next fetch`
                  : b.complete < b.tracked
                    ? "Waiting for the next fetch"
                    : "Up to date"}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

interface Alert {
  clientId: string;
  projectId: string | null;
  name: string;
  kind: string;
  severity: "high" | "medium" | "low" | "good";
  title: string;
  detail: string;
}

const SEVERITY_DOT: Record<Alert["severity"], string> = {
  high: "bg-rose-600",
  medium: "bg-amber-500",
  low: "bg-muted-foreground",
  good: "bg-emerald-600",
};

/** What needs attention, from /api/gsc/alerts (server/gscAlerts.mjs): worst first, wins apart. */
function AlertsPanel({ alerts, windows, onOpen }: { alerts: Alert[]; windows: { recent: { start: string; end: string } } | null; onOpen: (projectId: string) => void }) {
  const [showAll, setShowAll] = React.useState(false);
  const problems = alerts.filter((a) => a.severity !== "good");
  const wins = alerts.filter((a) => a.severity === "good");
  const shown = showAll ? problems : problems.slice(0, 8);
  const Item = ({ a }: { a: Alert }) => (
    <button
      type="button"
      disabled={!a.projectId}
      onClick={() => a.projectId && onOpen(a.projectId)}
      className="flex w-full min-w-0 items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-accent disabled:hover:bg-transparent"
    >
      <span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", SEVERITY_DOT[a.severity])} />
      <span className="min-w-0 flex-1">
        <span className="text-sm">
          <span className="font-medium">{a.name}</span> · {a.title}
        </span>
        <span className="block truncate text-xs text-muted-foreground" title={a.detail}>
          {a.detail}
        </span>
      </span>
    </button>
  );
  return (
    <div className="rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="text-sm font-semibold">Needs attention</div>
        {windows && <div className="text-xs text-muted-foreground">Last week ({windows.recent.start} to {windows.recent.end}) against the four weeks before</div>}
      </div>
      {problems.length === 0 ? (
        <div className="mt-2 text-xs text-muted-foreground">Nothing worrying across the tracked clients.</div>
      ) : (
        <div className="mt-2 grid gap-0.5 lg:grid-cols-2">
          {shown.map((a, i) => (
            <Item key={`${a.clientId}:${a.kind}:${i}`} a={a} />
          ))}
        </div>
      )}
      {problems.length > 8 && (
        <Button size="sm" variant="ghost" className="mt-1" onClick={() => setShowAll((v) => !v)}>
          {showAll ? "Show fewer" : `Show all ${problems.length}`}
        </Button>
      )}
      {wins.length > 0 && (
        <>
          <div className="mt-3 text-xs font-semibold text-emerald-700 dark:text-emerald-400">Wins to tell the client</div>
          <div className="mt-1 grid gap-0.5 lg:grid-cols-2">
            {wins.map((a, i) => (
              <Item key={`${a.clientId}:${a.kind}:w${i}`} a={a} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

export function Portfolio() {
  const { setProjectId, setView } = useAppState();
  const projects = useLiveQuery(() => db.project.toArray(), []);
  const [status, statusError] = useGscStatus();
  const [fleet, setFleet] = React.useState<{ cur: FleetClient[]; prev: FleetClient[] } | null>(null);
  const [fleetError, setFleetError] = React.useState<string | null>(null);
  const complete = status?.backfill?.complete ?? 0;
  const [alerts, setAlerts] = React.useState<{ alerts: Alert[]; windows: { recent: { start: string; end: string } } } | null>(null);

  // Alerts: once, and again when another client's history completes (the server caches them 30 minutes).
  React.useEffect(() => {
    if (!status?.available) return;
    let cancelled = false;
    getJson<{ alerts: Alert[]; windows: { recent: { start: string; end: string } } }>("/api/gsc/alerts")
      .then((r) => !cancelled && setAlerts(r))
      .catch(() => !cancelled && setAlerts(null));
    return () => {
      cancelled = true;
    };
  }, [status?.available, complete]);

  // The two ranges' totals: once, and again whenever another client's history completes.
  React.useEffect(() => {
    if (!status?.available) return;
    let cancelled = false;
    const { cur, prev } = ranges();
    Promise.all([
      getJson<{ clients: FleetClient[] }>(`/api/gsc/fleet?start=${cur.start}&end=${cur.end}`),
      getJson<{ clients: FleetClient[] }>(`/api/gsc/fleet?start=${prev.start}&end=${prev.end}`),
    ])
      .then(([a, b]) => !cancelled && setFleet({ cur: a.clients, prev: b.clients }))
      .catch((e) => !cancelled && setFleetError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [status?.available, complete]);

  // The AI tracker's line per client; nothing (the column shows a dash) when the tracker isn't on this server.
  const [aiLines, setAiLines] = React.useState<Record<string, AiPortfolioLine> | null>(null);
  React.useEffect(() => {
    let live = true;
    aiPortfolio().then(
      (r) => live && setAiLines(r.clients),
      () => live && setAiLines(null),
    );
    return () => {
      live = false;
    };
  }, []);

  const rows = React.useMemo<Row[]>(() => {
    const cur = new Map((fleet?.cur ?? []).filter((c) => c.projectId).map((c) => [c.projectId as string, c]));
    const prev = new Map((fleet?.prev ?? []).filter((c) => c.projectId).map((c) => [c.projectId as string, c]));
    return (projects ?? [])
      .filter((p) => !p.trashedAt)
      .map((project) => {
        const c = cur.get(project.id);
        const property = c?.gscProperty ?? null;
        const ps = property ? status?.properties?.[property] : undefined;
        const f = property ? status?.fetcher?.sites?.[property] : undefined;
        let history: HistoryState;
        if (!c) history = "unregistered";
        else if (!property) history = "no-property";
        else if (!ps?.tracked) history = "untracked";
        else if (f?.running) history = "syncing";
        else if (f?.lastError && !ps.backfill?.complete) history = "error";
        else if (ps.backfill?.complete) history = "complete";
        else history = "queued";
        // Numbers only for a client that is being synced: a stopped one's
        // stored days end where it stopped, and its "last 28 days" would read
        // as a fall that never happened. Its data is kept, just not shown as current.
        const current = !!ps?.tracked;
        // While the history is still downloading, a period counts only when every one of its 28 days is stored (`days`): a half-stored
        // previous 28 days would read as "+300%" and count in "Clients up 10%+".
        const whole = (t: Totals | null | undefined) => (t && (history === "complete" || t.days >= 28) ? t : null);
        const s = current ? whole(c?.summary) : null;
        const p = current ? whole(prev.get(project.id)?.summary) : null;
        return {
          project,
          property,
          history,
          daysMissing: ps?.backfill?.daysMissing ?? null,
          error: f?.lastError ?? null,
          // No rows in the range is a real 0 only once the history is all there;
          // before that it is "not known yet", not "no clicks".
          clicks: s ? s.clicks : history === "complete" ? 0 : null,
          prevClicks: p ? p.clicks : null,
          impressions: s ? s.impressions : history === "complete" ? 0 : null,
          prevImpressions: p ? p.impressions : null,
          position: s?.position || null,
          ai: aiLines?.[project.id] ?? null,
        };
      })
      .sort((a, b) => (b.clicks ?? -1) - (a.clicks ?? -1) || a.project.name.localeCompare(b.project.name));
  }, [projects, fleet, status, aiLines]);

  const totals = React.useMemo(() => {
    const t = { clicks: 0, prevClicks: 0, impressions: 0, prevImpressions: 0 };
    for (const r of rows) {
      if (r.clicks === null || r.prevClicks === null) continue;
      t.clicks += r.clicks;
      t.prevClicks += r.prevClicks;
      t.impressions += r.impressions ?? 0;
      t.prevImpressions += r.prevImpressions ?? 0;
    }
    return t;
  }, [rows]);
  const up = rows.filter((r) => (delta(r.clicks, r.prevClicks) ?? 0) >= 0.1).length;
  const down = rows.filter((r) => (delta(r.clicks, r.prevClicks) ?? 0) <= -0.1).length;
  const { cur } = ranges();

  return (
    <FillView>
      <PageHeader title="Portfolio" subtitle={`Every client's Search Console, ${cur.start} to ${cur.end} against the 28 days before. Open a client to see its details.`} />
      {status && !status.available && <div className="rounded-lg border bg-card p-4 text-sm text-muted-foreground">The Search Console store isn't available on this server: {status.reason}</div>}
      {status?.available && (
        <HistoryCard
          status={status}
          onImports={() => setView("imports")}
        />
      )}
      {status?.available && projects && (
        <GscConnectionCheck
          projects={projects}
          onOpen={(id) => {
            setProjectId(id);
            setView("imports");
          }}
        />
      )}
      {status?.available && <OrphanGscData />}
      {alerts && (
        <AlertsPanel
          alerts={alerts.alerts}
          windows={alerts.windows}
          onOpen={(id) => {
            setProjectId(id);
            setView("today");
          }}
        />
      )}
      {(statusError || fleetError) && <div className="text-xs text-rose-600">{statusError ?? fleetError}</div>}
      {fleet && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            { label: "Clicks · 28d", value: totals.clicks.toLocaleString(), d: delta(totals.clicks, totals.prevClicks) },
            { label: "Impressions · 28d", value: totals.impressions.toLocaleString(), d: delta(totals.impressions, totals.prevImpressions) },
            { label: "Clients up 10%+", value: String(up), d: null },
            { label: "Clients down 10%+", value: String(down), d: null },
          ].map((t) => (
            <div key={t.label} className="rounded-lg border bg-card px-3 py-2">
              <div className="text-xs text-muted-foreground">{t.label}</div>
              <div className="flex items-baseline gap-2">
                <span className="text-lg font-semibold tabular-nums">{t.value}</span>
                {t.d !== null && <Delta value={t.d} />}
              </div>
            </div>
          ))}
        </div>
      )}
      {/* Its own height, most of a screen: squeezed into what the cards above
          left over, it showed four rows. The page scrolls down to it. */}
      <div className="h-[calc(100dvh-7rem)] min-h-[26rem] shrink-0">
        {(projects ?? []).length === 0 ? (
          <EmptyState icon={Briefcase} title="No clients yet" description="Clients appear here once they are added." />
        ) : (
          <DataTable<Row>
            data={rows}
            columns={COLUMNS}
            getRowId={(r) => r.project.id}
            searchText={(r) => `${r.project.name} ${r.property ?? ""}`}
            onRowClick={(r) => {
              setProjectId(r.project.id);
              setView("today");
            }}
            searchPlaceholder="Search clients…"
            exportName="ranklens-portfolio"
          />
        )}
      </div>
    </FillView>
  );
}
