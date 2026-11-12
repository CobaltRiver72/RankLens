import {usePackageFleet} from '@/lib/packages/client';
import {Select} from '@/components/ui/field';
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
import { ga4, type Ga4Alert } from "@/lib/ga4/client";
import { useAppState } from "@/store/appState";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { PageHeader } from "@/components/PageHeader";
import { ScrollView } from "@/components/ViewContainer";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { SearchInput } from "@/components/ui/toolbar";
import { TableFrame } from "@/components/ui/table-frame";
import { GscConnectionCheck } from "@/components/GscConnectionCheck";
import { OrphanGscData } from "@/components/OrphanGscData";
import { Progress } from "@/components/ui/progress";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtRange } from "@/lib/ui/format";
import { FleetHealthNote, HealthChip, healthSortValue, useFleetHealth } from "@/views/market/TrackingHealth";
import type { ClientHealth } from "@/lib/health/trackingHealth";
import { cn, fmtInt, fmtPos } from "@/lib/utils";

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
interface TrackingLine {
  ready: boolean;
  unlocked: boolean;
  doneCount: number;
  total: number;
  missing: string[];
  override?: { by: string; at: number; reason: string };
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
  /** Tracking first (docs/ONBOARDING-PLAN.md): how many of the 14 tracking items are set up, and whether Kalraj unlocked the client; null while it is being read. */
  tracking: TrackingLine | null;
  /** Leads from Google (Google Analytics, the same 28 days) and the 28 before; null for a client with no Analytics, or nothing stored yet. */
  leads: number | null;
  prevLeads: number | null;
  /** What quietly stopped measuring (the server's daily tracking health check); null while it is read or when the server cannot say. */
  health: ClientHealth | null;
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
  return <span className={cn("tabular-nums", pct > 0 && "text-good", pct < 0 && "text-bad")}>{pct > 0 ? `+${pct}` : pct}%</span>;
}

/** Tracking first: "Ready", "11 of 14" or "Unlocked" (Kalraj unlocked a client whose tracking is not ready). */
function TrackingCell({ line }: { line: TrackingLine | null }) {
  if (!line) return <span className="text-muted-foreground">—</span>;
  if (line.ready) return <Chip variant="good">Ready</Chip>;
  const title = `${line.missing.length ? `Missing: ${line.missing.join(", ")}.` : ""}${line.unlocked && line.override ? ` ${line.override.by} unlocked it: ${line.override.reason}` : ""}`.trim();
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5" title={title}>
      <span className="tabular-nums">
        {line.doneCount} of {line.total}
      </span>
      {line.unlocked && <Chip variant="info">Unlocked</Chip>}
    </span>
  );
}

/** The history column says only what is not the normal case: a client with its full history has nothing to report. */
const HISTORY_LABEL: Record<HistoryState, string> = {
  complete: "Complete",
  syncing: "Syncing",
  queued: "Queued",
  error: "Google didn't answer",
  untracked: "Starting sync",
  "no-property": "Not connected",
  unregistered: "Not on server yet",
};

function HistoryCell({ row }: { row: Row }) {
  if (row.history === "complete") {
    return (
      <span className="text-muted-foreground" title="The full history is stored">
        —
      </span>
    );
  }
  const variant = row.history === "error" ? "bad" : row.history === "syncing" ? "info" : "neutral";
  const togo = (row.history === "syncing" || row.history === "queued") && row.daysMissing ? ` · ${row.daysMissing} d` : "";
  // The raw reason stays in the tooltip; the cell says it in words.
  const title = row.error ?? (row.daysMissing ? `${row.daysMissing} days to go` : undefined);
  return (
    <Chip variant={variant} title={title}>
      {row.history === "syncing" && <Loader2 className="h-3 w-3 animate-spin" aria-hidden />}
      {HISTORY_LABEL[row.history]}
      {togo}
    </Chip>
  );
}

/** A number with its change under it, right-aligned with it, so one column carries both. */
function ValueWithDelta({ value, prev }: { value: number | null; prev: number | null }) {
  return (
    <div className="leading-tight">
      <div className="tabular-nums">{fmtInt(value)}</div>
      <div className="text-[11px]">
        <Delta value={delta(value, prev)} />
      </div>
    </div>
  );
}

/** AI Visibility: "named in 7 of 9 answers" with the change since the cycle before, or why there is no number. */
function AiCell({ line }: { line: AiPortfolioLine | null }) {
  if (!line) return <span className="text-muted-foreground">—</span>;
  if (!line.named.of) return <span className="text-muted-foreground">{line.on ? "No answers yet" : "Off"}</span>;
  const change = line.change != null && line.change !== 0 ? line.change : null;
  return (
    <div
      className="leading-tight"
      title={`${line.named.hits} of ${line.named.of} answers in the newest cycle named the client${line.lost ? `; ${line.lost} prompt${line.lost === 1 ? "" : "s"} lost since the cycle before` : ""}`}
    >
      <div className="tabular-nums">
        {line.named.hits} of {line.named.of}
      </div>
      {(change !== null || line.lost > 0) && (
        <div className="text-[11px] tabular-nums">
          {change !== null && <span className={change > 0 ? "text-good" : "text-bad"}>{change > 0 ? `+${change}` : `−${Math.abs(change)}`}</span>}
          {change !== null && line.lost > 0 && <span className="text-muted-foreground"> · </span>}
          {line.lost > 0 && <span className="text-bad">{line.lost} lost</span>}
        </div>
      )}
    </div>
  );
}

/** Present only when some client has Analytics (docs/GA4-PLAN.md F9): a portfolio with none reads exactly as before. */
const LEADS_COLUMN: ColumnDef<Row, unknown> = {
  id: "leads",
  header: () => <span title="Calls, forms and bookings from Google search visits (Google Analytics key events chosen as leads), last 28 days">Leads</span>,
  size: COL_W.number,
  accessorFn: (r) => r.leads ?? -1,
  cell: ({ row }) => (row.original.leads === null ? <span className="text-muted-foreground">—</span> : <ValueWithDelta value={row.original.leads} prev={row.original.prevLeads} />),
  meta: { label: "Leads from Google, 28 days", align: "right", exportValue: ((r: Row) => r.leads ?? undefined) as never } satisfies ColumnMetaRL,
};

const COLUMNS: ColumnDef<Row, unknown>[] = [
  {
    id: "client",
    header: "Client",
    // A shop's name fits in 240; the 360 it had would push the table past the 1280 px page now that Tracking sits beside it.
    size: COL_W.text,
    accessorFn: (r) => r.project.name,
    cell: ({ row }) => (
      <span className="block truncate font-medium" title={row.original.project.name}>
        {row.original.project.name}
      </span>
    ),
    meta: { label: "Client", filterType: "text" } satisfies ColumnMetaRL,
  },
  {
    id: "tracking",
    header: "Tracking",
    size: COL_W.number,
    accessorFn: (r) => (r.tracking ? (r.tracking.ready ? 100 : r.tracking.doneCount) : -1),
    cell: ({ row }) => <TrackingCell line={row.original.tracking} />,
    meta: { label: "Tracking ready (n of 14 set up)", exportValue: ((r: Row) => (r.tracking ? (r.tracking.ready ? "Ready" : `${r.tracking.doneCount} of ${r.tracking.total}${r.tracking.unlocked ? " (unlocked)" : ""}`) : undefined)) as never } satisfies ColumnMetaRL,
  },
  {
    id: "clicks",
    header: "Clicks",
    size: COL_W.number,
    accessorFn: (r) => r.clicks ?? -1,
    cell: ({ row }) => <ValueWithDelta value={row.original.clicks} prev={row.original.prevClicks} />,
    meta: { label: "Clicks, 28 days", align: "right" } satisfies ColumnMetaRL,
  },
  {
    id: "impressions",
    header: "Impressions",
    size: COL_W.number,
    accessorFn: (r) => r.impressions ?? -1,
    cell: ({ row }) => <ValueWithDelta value={row.original.impressions} prev={row.original.prevImpressions} />,
    meta: { label: "Impressions, 28 days", align: "right" } satisfies ColumnMetaRL,
  },
  {
    id: "position",
    header: "Position",
    size: COL_W.number,
    accessorFn: (r) => r.position ?? 999,
    cell: ({ row }) => <span className="tabular-nums">{fmtPos(row.original.position)}</span>,
    meta: { label: "Avg position", align: "right" } satisfies ColumnMetaRL,
  },
  {
    id: "ai",
    header: "AI Visibility",
    size: COL_W.status,
    accessorFn: (r) => (r.ai?.named.of ? r.ai.named.hits / r.ai.named.of : -1),
    cell: ({ row }) => <AiCell line={row.original.ai} />,
    meta: { label: "AI Visibility (named in the newest AI answers)", align: "right" } satisfies ColumnMetaRL,
  },
  {
    id: "health",
    header: () => <span title="Keywords that quietly stopped being measured: no recent result, checks failing, a silent scheduler, a map grid that gave up">Measuring</span>,
    size: COL_W.number,
    accessorFn: (r) => healthSortValue(r.health),
    cell: ({ row }) => <HealthChip health={row.original.health} />,
    meta: { label: "Tracking health (problems found)", exportValue: ((r: Row) => (r.health ? (r.health.ok ? "OK" : `${r.health.items.length} problems`) : undefined)) as never } satisfies ColumnMetaRL,
  },
  { id: "history", header: "GSC history", size: COL_W.status, accessorFn: (r) => r.history, cell: ({ row }) => <HistoryCell row={row.original} />, meta: { label: "GSC history" } satisfies ColumnMetaRL },
  // Off by default (the change shows under each number); on, they sort by change, and they are always in the CSV.
  { id: "clicksDelta", header: "Clicks change", size: COL_W.status, accessorFn: (r) => delta(r.clicks, r.prevClicks) ?? -Infinity, cell: ({ row }) => <Delta value={delta(row.original.clicks, row.original.prevClicks)} />, meta: { label: "Clicks change (sortable)", align: "right", defaultHidden: true, exportAlways: true } satisfies ColumnMetaRL },
  { id: "imprDelta", header: "Impressions change", size: COL_W.status, accessorFn: (r) => delta(r.impressions, r.prevImpressions) ?? -Infinity, cell: ({ row }) => <Delta value={delta(row.original.impressions, row.original.prevImpressions)} />, meta: { label: "Impressions change (sortable)", align: "right", defaultHidden: true, exportAlways: true } satisfies ColumnMetaRL },
  { id: "property", header: "Property", size: COL_W.text, accessorFn: (r) => r.property ?? "", cell: ({ row }) => <span className="text-muted-foreground">{row.original.property ?? "—"}</span>, meta: { label: "Property", defaultHidden: true } satisfies ColumnMetaRL },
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
    <Card className="space-y-3 p-4">
      <div className="min-w-[14rem]">
        <div className="text-sm font-semibold">Search Console history</div>
        <div className="mt-0.5 text-xs text-muted-foreground">
          {b ? `${b.complete} of ${b.tracked} synced client${b.tracked === 1 ? "" : "s"} have their full 16 months` : "—"}. Every client you connect on Imports is kept synced in the background.
        </div>
      </div>
      {blocked && (
        <Note
          tone="bad"
          actions={
            <Button size="sm" variant="outline" onClick={onImports}>
              Open Imports
            </Button>
          }
        >
          {blocked}: nothing is syncing. Connect it on the Imports page.
        </Note>
      )}
      {b && b.tracked > 0 && (
        <div>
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
    </Card>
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

const SEVERITY: Record<Exclude<Alert["severity"], "good">, { variant: "bad" | "warning" | "neutral"; word: string }> = {
  high: { variant: "bad", word: "High" },
  medium: { variant: "warning", word: "Medium" },
  low: { variant: "neutral", word: "Low" },
};

/** One alert: the severity in words (a win sits under its own heading, so it needs only a dot), then the client and what happened. */
function AlertItem({ a, onOpen }: { a: Alert; onOpen: (projectId: string) => void }) {
  return (
    <button
      type="button"
      disabled={!a.projectId}
      onClick={() => a.projectId && onOpen(a.projectId)}
      className="flex w-full min-w-0 items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-accent disabled:hover:bg-transparent"
    >
      {a.severity === "good" ? (
        <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-good" aria-hidden />
      ) : (
        <Chip variant={SEVERITY[a.severity].variant} className="mt-0.5">
          {SEVERITY[a.severity].word}
        </Chip>
      )}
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
}

/** What needs attention, from /api/gsc/alerts (server/gscAlerts.mjs): worst first, wins apart. */
function AlertsPanel({ alerts, windows, onOpen }: { alerts: Alert[]; windows: { recent: { start: string; end: string } } | null; onOpen: (projectId: string) => void }) {
  const [showAll, setShowAll] = React.useState(false);
  const problems = alerts.filter((a) => a.severity !== "good");
  const wins = alerts.filter((a) => a.severity === "good");
  const shown = showAll ? problems : problems.slice(0, 8);
  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="text-sm font-semibold">Needs attention</div>
        {windows && <div className="text-xs text-muted-foreground">Last week, {fmtRange(windows.recent.start, windows.recent.end)}, against the four weeks before</div>}
      </div>
      {problems.length === 0 ? (
        <div className="mt-2 text-xs text-muted-foreground">Nothing worrying across the tracked clients.</div>
      ) : (
        <div className="mt-2 grid gap-0.5 lg:grid-cols-2">
          {shown.map((a, i) => (
            <AlertItem key={`${a.clientId}:${a.kind}:${i}`} a={a} onOpen={onOpen} />
          ))}
        </div>
      )}
      {problems.length > 8 && (
        <Button size="sm" variant="ghost" className="mt-1" onClick={() => setShowAll((v) => !v)}>
          {showAll ? "Show fewer" : `Show all ${problems.length}`}
        </Button>
      )}
      {wins.length > 0 && (
        <div className="mt-3 border-t pt-3">
          <div className="text-xs font-semibold text-good">Wins to tell the client</div>
          <div className="mt-1 grid gap-0.5 lg:grid-cols-2">
            {wins.map((a, i) => (
              <AlertItem key={`${a.clientId}:${a.kind}:w${i}`} a={a} onOpen={onOpen} />
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}

export function Portfolio() {
  const { setProjectId, setView } = useAppState();
  const wide = useMediaQuery(TABLE_MEDIA);
  const [cardSearch, setCardSearch] = React.useState("");
  const projects = useLiveQuery(() => db.project.toArray(), []);
  const packageFleet=usePackageFleet(),[packageFilter,setPackageFilter]=React.useState("all");
  const packageOf=(id:string)=>packageFleet.clients.find(c=>c.client===id);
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

  // Google Analytics, one read for the whole portfolio (leads from Google, the same 28 days against the 28 before) and its alerts. Nothing at all when
  // no client has Analytics, or the server cannot answer: the screen then reads as before.
  const [analytics, setAnalytics] = React.useState<{ leads: Map<string, { leads: number; prev: number | null }>; alerts: Ga4Alert[] } | null>(null);
  React.useEffect(() => {
    let live = true;
    const { cur } = ranges();
    Promise.all([ga4.fleet({ start: cur.start, end: cur.end, channel: "google", compare: true }), ga4.alerts()]).then(
      ([f, al]) => {
        if (!live) return;
        const leads = new Map<string, { leads: number; prev: number | null }>();
        for (const r of f.rows) if (r.totals) leads.set(r.client, { leads: r.totals.leads, prev: r.previous && !r.previous.startsLater ? r.previous.totals.leads : null });
        setAnalytics(f.rows.length ? { leads, alerts: al.alerts } : null);
      },
      () => live && setAnalytics(null),
    );
    return () => {
      live = false;
    };
  }, []);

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

  // Tracking first: one read for every client.
  const [trackingLines, setTrackingLines] = React.useState<Map<string, TrackingLine> | null>(null);
  React.useEffect(() => {
    let live = true;
    getJson<{ clients: (TrackingLine & { client: string })[] }>("/api/onboarding/summary").then(
      (r) => live && setTrackingLines(new Map(r.clients.map((c) => [c.client, c]))),
      () => live && setTrackingLines(null),
    );
    return () => {
      live = false;
    };
  }, []);

  // Tracking health: one read for every client (the server works it out daily and keeps the last result).
  const fleetHealth = useFleetHealth();

  const rows = React.useMemo<Row[]>(() => {
    const cur = new Map((fleet?.cur ?? []).filter((c) => c.projectId).map((c) => [c.projectId as string, c]));
    const prev = new Map((fleet?.prev ?? []).filter((c) => c.projectId).map((c) => [c.projectId as string, c]));
    return (projects ?? [])
      .filter((p) => !p.trashedAt && (packageFilter==="all" || (packageOf(p.id)?.packageId??"unset")===packageFilter))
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
          // Kalraj's unlock is read from the local record (it is there the moment he clicks); the rest from the server.
          tracking: trackingLines?.get(project.id) ? { ...(trackingLines.get(project.id) as TrackingLine), unlocked: !!project.onboarding?.override, ...(project.onboarding?.override ? { override: project.onboarding.override } : {}) } : null,
          leads: analytics?.leads.get(project.id)?.leads ?? null,
          prevLeads: analytics?.leads.get(project.id)?.prev ?? null,
          health: fleetHealth?.clients.find((c) => c.client === project.id) ?? null,
        };
      })
      .sort((a, b) => (b.clicks ?? -1) - (a.clicks ?? -1) || a.project.name.localeCompare(b.project.name));
  }, [projects, fleet, status, aiLines, analytics, trackingLines, fleetHealth,packageFilter,packageFleet.clients]);
  const hasLeads = rows.some((r) => r.leads !== null);
  const columns = React.useMemo<ColumnDef<Row,unknown>[]>(()=>{
    const base=hasLeads?[...COLUMNS.slice(0,5),LEADS_COLUMN,...COLUMNS.slice(5)]:[...COLUMNS];
    base.splice(1,0,{id:'package',header:'Package',accessorFn:r=>packageFleet.clients.find(p=>p.client===r.project.id)?.packageName??'Package not set',meta:{label:'Package',filterType:'text'} satisfies ColumnMetaRL});return base;
  },[hasLeads,packageFleet.clients]);
  // The Search Console alerts and the Analytics ones in one list, worst first (the sort is stable: each source keeps its own order).
  const allAlerts = React.useMemo<Alert[]>(() => {
    const ga: Alert[] = (analytics?.alerts ?? []).map((a) => ({ clientId: a.client, projectId: a.client, name: a.clientName, kind: `ga4-${a.kind}`, severity: a.severity, title: a.title, detail: a.detail }));
    const rank = { high: 0, medium: 1, low: 2, good: 3 } as const;
    return [...(alerts?.alerts ?? []), ...ga].sort((x, y) => rank[x.severity] - rank[y.severity]);
  }, [alerts, analytics]);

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
  const openClient = (r: Row) => {
    setProjectId(r.project.id);
    setView("today");
  };
  const needle = cardSearch.trim().toLowerCase();
  const cardRows = needle ? rows.filter((r) => `${r.project.name} ${r.property ?? ""}`.toLowerCase().includes(needle)) : rows;

  return (
    <ScrollView>
      <PageHeader title="Portfolio" subtitle={`Search Console, ${fmtRange(cur.start, cur.end)} against the 28 days before.`} />
      {status && !status.available && <Note tone="warning">The Search Console store isn't available on this server: {status.reason}</Note>}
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
      <FleetHealthNote fleet={fleetHealth} />
      {(alerts || allAlerts.length > 0) && (
        <AlertsPanel
          alerts={allAlerts}
          windows={alerts?.windows ?? null}
          onOpen={(id) => {
            setProjectId(id);
            setView("today");
          }}
        />
      )}
      {(statusError || fleetError) && <Note tone="bad">Search Console didn't answer. Try again in a minute.</Note>}
      {fleet && (
        <StatGrid cols={4}>
          <StatCard label="Clicks, 28 days" value={fmtInt(totals.clicks)} meta={<><Delta value={delta(totals.clicks, totals.prevClicks)} /> on the 28 before</>} />
          <StatCard label="Impressions, 28 days" value={fmtInt(totals.impressions)} meta={<><Delta value={delta(totals.impressions, totals.prevImpressions)} /> on the 28 before</>} />
          <StatCard label="Clients up 10% or more" value={String(up)} tone={up > 0 ? "good" : "neutral"} meta="Clicks against the 28 days before" />
          <StatCard label="Clients down 10% or more" value={String(down)} tone={down > 0 ? "bad" : "neutral"} meta="Clicks against the 28 days before" />
        </StatGrid>
      )}
      {packageFleet.error&&<Note tone="warning">Packages could not be read. {packageFleet.error}</Note>}
      <label className="flex items-center gap-3 text-sm">Package filter <Select value={packageFilter} onChange={e=>setPackageFilter(e.target.value)} className="w-64"><option value="all">All packages</option><option value="unset">Package not set</option>{packageFleet.packages.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</Select></label>
      {!wide && rows.length > 0 ? (
        <div className="space-y-3">
          <SearchInput value={cardSearch} onChange={setCardSearch} placeholder="Search clients…" className="sm:max-w-none" />
          <PhoneCards
            rows={cardRows}
            getId={(r) => r.project.id}
            title={(r) => (
              <span className="block truncate text-sm font-medium" title={r.project.name}>
                {r.project.name}
              </span>
            )}
            stats={(r) => [
              {label:"Package",value:packageOf(r.project.id)?.packageName??"Package not set"},
              { label: "Tracking", value: <TrackingCell line={r.tracking} /> },
              { label: "Clicks, 28 days", value: <ValueWithDelta value={r.clicks} prev={r.prevClicks} /> },
              { label: "Impressions, 28 days", value: <ValueWithDelta value={r.impressions} prev={r.prevImpressions} /> },
              { label: "Position", value: <span className="tabular-nums">{fmtPos(r.position)}</span> },
              { label: "AI Visibility", value: <AiCell line={r.ai} /> },
              ...(r.leads !== null ? [{ label: "Leads from Google, 28 days", value: <ValueWithDelta value={r.leads} prev={r.prevLeads} /> }] : []),
              { label: "Measuring", value: <HealthChip health={r.health} /> },
              { label: "GSC history", value: <HistoryCell row={r} /> },
            ]}
            onOpen={openClient}
            openLabel="Open client"
            empty="No client matches."
          />
        </div>
      ) : (
        <TableFrame
          rows={rows.length}
          density="twoLine"
          loading={!projects}
          empty={{ icon: Briefcase, title: "No clients yet", description: "Clients appear here once they are added." }}
        >
          <DataTable<Row>
            data={rows}
            columns={columns}
            density="twoLine"
            getRowId={(r) => r.project.id}
            searchText={(r) => `${r.project.name} ${r.property ?? ""}`}
            onRowClick={openClient}
            searchPlaceholder="Search clients…"
            exportName="ranklens-portfolio"
          />
        </TableFrame>
      )}
      {wide && rows.length > 0 && <p className="text-xs text-muted-foreground">Click a row to open the client.</p>}
    </ScrollView>
  );
}
