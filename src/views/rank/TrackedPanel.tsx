// ---------------------------------------------------------------------------
// Tracked keywords — the roster, always visible, with where each keyword
// ranks, which URL ranks for it, and whether that is the page it should win.
//
// Built from trackedKeyword, not from rankFact: a keyword added anywhere (the
// star below, the Services tab, or Claude through the MCP) is on screen the
// moment it syncs, with "no data yet" rather than hidden. Positions come from
// the server's lifetime Search Console store — the same reads the MCP's
// rank_history makes, summarised by the same code (lib/rank/trackedPositions)
// — so the screen and Claude report the same numbers. Without the store (a
// local dev server, an older deploy), the browser's own backfilled rankFact
// is used instead.
// ---------------------------------------------------------------------------

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { useLiveQuery } from "dexie-react-hooks";
import { ArrowDown, ArrowUp, TriangleAlert } from "lucide-react";
import { db, type Project, type TrackedKeyword } from "@/lib/db";
import { confirmedHome, resolveCheckPoint } from "@/lib/serp/point";
import { addDays, keywordHistory, useLiveGsc } from "@/lib/gsc/live";
import { summarizeTracked, type TrackedSummary } from "@/lib/rank/trackedPositions";
import { rosterKey } from "@/lib/rank/types";
import { useFocusRecord } from "@/lib/recordNav";
import { ByFilterSwitch, ClaudeBadge, EvidenceLine, matchesBy, type ByFilter } from "@/components/Provenance";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { checkFor, latestChecks, latestFinderChecks, type MarketCheck } from "@/lib/market/client";
import { finderPositionOf } from "@/lib/market/competitorsView";
import { positionOf } from "@/lib/rank/competitors";
import { lsaOf } from "@/lib/serp/lsa";
import { projectDomain } from "@/lib/projectDomain";
import { ScheduleControl } from "@/views/rank/ScheduleControl";
import { VolumesControl } from "@/views/rank/VolumesControl";
import { ShotsControl } from "@/views/rank/ShotsControl";
import { keywordVolumes, type VolumeRow, type VolumesResponse } from "@/lib/volumes/client";
import { volumeFor as volumeForKeyword } from "@/lib/volumes/volumes";
import { CompetitorsSheet } from "@/views/rank/CompetitorsSheet";
import { cn, fmtInt, fmtPos } from "@/lib/utils";

const volumeFor = (list: readonly VolumeRow[] | undefined, k: { query: string; location?: string }) => volumeForKeyword(list, k, rosterKey);

const pathOf = (url: string | null | undefined) => (url ? url.replace(/^https?:\/\/[^/]+/i, "") || "/" : "—");

interface Row {
  k: TrackedKeyword;
  s: TrackedSummary | null;
  source: "store" | "local" | "none";
  error?: string;
  /** The latest Google check for this keyword (server market store), and the client's domain. */
  g?: MarketCheck | null;
  own?: string;
  /** The latest Local Finder ("More places") check for this keyword, when that switch is on. */
  f?: MarketCheck | null;
  /** Its searches a month in its own city, and what #1 is worth (phase D). */
  vol?: VolumeRow;
  /** For where the keyword is checked from (the shop's pin, its own point). */
  project?: Project;
}

/** A position and its move since the check before (a lower number is higher on Google). */
function Moved({ now, before, depth }: { now: number | null; before: number | null | undefined; depth: number }) {
  const d = now != null && before != null ? before - now : null;
  return (
    <span className="tabular-nums">
      {now == null ? `>${depth}` : `#${now}`}
      {d ? <span className={cn("ml-0.5 text-[10px]", d > 0 ? "text-emerald-600" : "text-rose-600")}>{d > 0 ? `▲${d}` : `▼${-d}`}</span> : null}
    </span>
  );
}

function Flags({ s, target }: { s: TrackedSummary | null; target?: string }) {
  if (!s || s.days === 0) return <span className="text-muted-foreground">—</span>;
  const top = s.byUrl.slice(0, 3).map((u) => `${pathOf(u.page)} · #${u.position.toFixed(1)} · ${fmtInt(u.impressions)} impr${u.isTarget ? " (target)" : ""}`).join("\n");
  return (
    <div className="flex flex-wrap items-center gap-1 text-[11px]" title={top}>
      {s.cannibalization && (
        <span
          className={cn(
            "inline-flex items-center gap-1 rounded px-1.5 py-px font-medium",
            // Still a history worth seeing, but not today's problem: muted once the target ranks again.
            s.targetRanksNow ? "bg-muted text-foreground" : "bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200",
          )}
          title={`A page other than the target was the top page on ${s.daysOffTarget} of the ${s.daysWithPages} days with data.`}
        >
          <TriangleAlert className="h-3 w-3" />
          {target && s.targetPosition == null
            ? "Target not ranking"
            : `Wrong page ${s.daysOffTarget} of ${s.daysWithPages} days`}
        </span>
      )}
      {s.cannibalization && s.targetRanksNow && <span className="rounded bg-emerald-100 px-1.5 py-px text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200">target ranks now</span>}
      {s.urlSwaps.length > 0 && <span className="rounded bg-muted px-1.5 py-px">{s.urlSwaps.length} URL swap{s.urlSwaps.length === 1 ? "" : "s"}</span>}
      {!s.cannibalization && !s.urlSwaps.length && <span className="text-muted-foreground">none</span>}
    </div>
  );
}

function Position({ s }: { s: TrackedSummary | null }) {
  if (!s || s.latestPosition == null) return <span className="text-muted-foreground">no data yet</span>;
  const delta = s.previousPosition != null ? s.previousPosition - s.latestPosition : 0;
  return (
    <span className="inline-flex items-center gap-1 tabular-nums">
      {fmtPos(s.latestPosition)}
      {Math.abs(delta) >= 0.5 && (
        <span className={cn("inline-flex items-center text-[11px]", delta > 0 ? "text-emerald-600" : "text-rose-600")} title="vs the 7 days before">
          {delta > 0 ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />}
          {Math.abs(delta).toFixed(1)}
        </span>
      )}
    </span>
  );
}

// The positions as found (null: not in the results read, or not checked). The sort keys below put those last with 999 / 1000, and
// the CSV used to export those stand-ins as if they were positions; it now gets the real value, or a blank.
const googlePos = (r: Row) => (r.g && r.own ? positionOf(r.g.items, r.own) ?? null : null);
const finderPos = (r: Row) =>
  r.f && (r.own || r.project)
    ? finderPositionOf(r.f.items, r.own ?? "", r.project?.business?.gmbName ? [r.project.business.gmbName] : [r.project?.name ?? ""], r.project ? confirmedHome(r.project)?.cid : null) ?? null
    : null;

function makeColumns(onCompetitors: (k: TrackedKeyword) => void): ColumnDef<Row, unknown>[] {
  return [
  ...COLUMNS.slice(0, 2),
  {
    id: "google",
    header: "Google",
    size: 110,
    accessorFn: (r) => (r.g && r.own ? googlePos(r) ?? 999 : 1000),
    cell: ({ row }) => {
      const { g, own } = row.original;
      if (!g) return <span className="text-[11px] text-muted-foreground">not checked</span>;
      const now = own ? positionOf(g.items, own) : null;
      const before = g.previous && own ? positionOf(g.previous.items, own) : undefined;
      const project = row.original.project;
      const lsa = lsaOf(g.items, own, project?.business ? { phone: project.business.telephone, name: project.business.gmbName } : undefined);
      return (
        <div className="text-xs" title={`${g.location} · ${g.device} · ${new Date(g.checkedAt).toLocaleString()} (${g.source})`}>
          <Moved now={now} before={before} depth={g.depth} />
          <div className="text-[11px] text-muted-foreground">{new Date(g.checkedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</div>
          {lsa.shown && (
            <div className="mt-0.5">
              <span className={cn("rounded px-1 py-px text-[10px] font-medium", lsa.mineRuns ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200" : "bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200")} title={lsa.text}>
                Ads {lsa.advertisers.length || ""}
              </span>
            </div>
          )}
        </div>
      );
    },
    meta: { label: "Google position (latest check)", align: "right", exportValue: (r: Row) => googlePos(r) ?? undefined } satisfies ColumnMetaRL,
  },
  {
    id: "finder",
    header: "Local Finder",
    size: 110,
    accessorFn: (r) => (r.f && (r.own || r.project) ? finderPos(r) ?? 999 : 1000),
    cell: ({ row }) => {
      const { f, own, project } = row.original;
      if (!f) return <span className="text-[11px] text-muted-foreground" title="Local Finder checks are off, or have not run yet">—</span>;
      const names = [project?.business?.gmbName, project?.name].filter((n): n is string => !!n);
      const cid = project ? confirmedHome(project)?.cid : null;
      const now = own || cid ? finderPositionOf(f.items, own ?? "", names, cid) : null;
      const before = f.previous && (own || cid) ? finderPositionOf(f.previous.items, own ?? "", names, cid) : undefined;
      return (
        <div className="text-xs" title={`Google's "More places" list behind the 3-pack · ${f.location} · ${new Date(f.checkedAt).toLocaleString()}`}>
          <Moved now={now} before={before} depth={f.depth} />
          <div className="text-[11px] text-muted-foreground">{new Date(f.checkedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</div>
        </div>
      );
    },
    meta: { label: "Local Finder rank (\"More places\")", align: "right", exportValue: (r: Row) => finderPos(r) ?? undefined } satisfies ColumnMetaRL,
  },
  {
    id: "competitors",
    header: "Competitors",
    size: 220,
    accessorFn: (r) => (r.k.competitors ?? []).map((c) => c.domain).join(" "),
    cell: ({ row }) => {
      const { k, g } = row.original;
      const list = k.competitors ?? [];
      return (
        <button type="button" onClick={() => onCompetitors(k)} className="block w-full min-w-0 rounded text-left text-xs hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`Competitors for ${k.query}`}>
          {list.length ? (
            list.slice(0, 3).map((c) => (
              <div key={c.domain} className="flex min-w-0 items-baseline justify-between gap-2">
                <span className="min-w-0 truncate">{c.domain}</span>
                {g ? <Moved now={positionOf(g.items, c.domain)} before={g.previous ? positionOf(g.previous.items, c.domain) : undefined} depth={g.depth} /> : null}
              </div>
            ))
          ) : (
            <span className="text-primary underline-offset-4 hover:underline">Choose…</span>
          )}
          {list.length > 3 && <div className="text-[11px] text-muted-foreground">+{list.length - 3} more</div>}
        </button>
      );
    },
    meta: { label: "Competitors (latest check)", filterType: "text" } satisfies ColumnMetaRL,
  },
  {
    id: "searches",
    header: "Searches / mo",
    size: 110,
    accessorFn: (r) => r.vol?.volume ?? -1,
    cell: ({ row }) => {
      const v = row.original.vol;
      if (!v) return <span className="text-[11px] text-muted-foreground" title="Keyword volumes is off, or has not been answered yet">—</span>;
      if (v.volume == null) return <span className="text-[11px] text-muted-foreground" title={`Google Ads has no number for this keyword, not even for ${v.area}`}>no data</span>;
      return (
        <div className="text-xs" title={`Google Ads searches a month for ${v.areaName}, ${new Date(v.fetchedAt).toLocaleDateString()}${v.level !== "city" ? `. The city had no number, so this is the ${v.level}'s: far more than the city alone.` : ""}`}>
          <span className="tabular-nums">{fmtInt(v.volume)}</span>
          <div className={cn("text-[11px]", v.level === "city" ? "text-muted-foreground" : "font-medium text-amber-700 dark:text-amber-400")}>{v.level === "city" ? v.area : `${v.area} (${v.level})`}</div>
        </div>
      );
    },
    meta: { label: "Searches a month (in the keyword's own city)", align: "right", exportValue: (r: Row) => r.vol?.volume ?? undefined } satisfies ColumnMetaRL,
  },
  {
    id: "worth",
    header: "Worth / mo",
    size: 100,
    accessorFn: (r) => r.vol?.worth ?? -1,
    cell: ({ row }) => {
      const v = row.original.vol;
      if (!v || v.worth == null) return <span className="text-[11px] text-muted-foreground">—</span>;
      return (
        <div className="text-xs" title={`An estimate: ${fmtInt(v.volume ?? 0)} searches × 28% of clicks at #1 × the Google Ads CPC of $${v.cpc?.toFixed(2)}. For ordering keywords by value, not a forecast.`}>
          <span className="tabular-nums">${fmtInt(v.worth)}</span>
          <div className="text-[11px] text-muted-foreground">at #1 · est.</div>
        </div>
      );
    },
    meta: { label: "Worth a month at #1 (estimate)", align: "right", exportValue: (r: Row) => r.vol?.worth ?? undefined } satisfies ColumnMetaRL,
  },
  ...COLUMNS.slice(2),
  ];
}

const COLUMNS: ColumnDef<Row, unknown>[] = [
  {
    id: "keyword",
    header: "Keyword",
    size: 330,
    accessorFn: (r) => r.k.query,
    cell: ({ row }) => {
      const { k, project } = row.original;
      const from = project ? resolveCheckPoint(project, k) : null;
      return (
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="min-w-0 truncate font-medium" title={k.query}>
              {k.query}
            </span>
            {k.tier === "money" && <span className="shrink-0 rounded bg-emerald-100 px-1 text-[10px] font-medium text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200">money</span>}
            <ClaudeBadge row={k} />
          </div>
          <div className="truncate text-[11px] text-muted-foreground">
            {[k.location && `${k.location}${from ? ` · from ${from.label.toLowerCase()}` : ""}`, k.device, k.priority && `${k.priority} priority`, ...(k.tags ?? [])].filter(Boolean).join(" · ") || "no location / device set"}
          </div>
          <EvidenceLine evidence={k.evidence} />
        </div>
      );
    },
    meta: { label: "Keyword", filterType: "text" } satisfies ColumnMetaRL,
  },
  {
    id: "target",
    header: "Target page",
    size: 170,
    accessorFn: (r) => r.k.pageUrl ?? "",
    cell: ({ row }) => (
      <div className="min-w-0 text-xs">
        <div className="truncate" title={row.original.k.pageUrl}>
          {pathOf(row.original.k.pageUrl)}
        </div>
        {row.original.s?.targetPosition != null && <div className="text-muted-foreground">ranks #{row.original.s.targetPosition.toFixed(1)}</div>}
      </div>
    ),
    meta: { label: "Target page", filterType: "text" } satisfies ColumnMetaRL,
  },
  {
    id: "position",
    header: "Position (7 d)",
    size: 120,
    accessorFn: (r) => r.s?.latestPosition ?? 999,
    cell: ({ row }) => <Position s={row.original.s} />,
    meta: { label: "Position (last 7 days)", align: "right", exportValue: (r: Row) => r.s?.latestPosition ?? undefined } satisfies ColumnMetaRL,
  },
  {
    id: "avg",
    header: "28-day avg",
    size: 100,
    accessorFn: (r) => r.s?.avgPosition ?? 999,
    cell: ({ row }) => (row.original.s?.avgPosition != null ? fmtPos(row.original.s.avgPosition) : "—"),
    meta: { label: "28-day average", align: "right", exportValue: (r: Row) => r.s?.avgPosition ?? undefined } satisfies ColumnMetaRL,
  },
  {
    id: "clicks",
    header: "Clicks",
    size: 80,
    accessorFn: (r) => r.s?.clicks ?? 0,
    cell: ({ row }) => (row.original.s ? fmtInt(row.original.s.clicks) : "—"),
    meta: { label: "Clicks (28 days)", align: "right" } satisfies ColumnMetaRL,
  },
  {
    id: "ranking",
    header: "Ranking now (7 d)",
    size: 190,
    accessorFn: (r) => r.s?.recentRankingUrl ?? "",
    cell: ({ row }) => {
      const s = row.original.s;
      const now = s?.recentRankingUrl ?? null;
      const share = now ? s?.byUrl.find((u) => u.page === now) : undefined;
      const offTarget = !!now && !!row.original.k.pageUrl && !s?.targetRanksNow;
      return (
        <div className="min-w-0 text-xs" title={s?.rankingUrl && s.rankingUrl !== now ? `Over all 28 days: ${s.rankingUrl}` : now ?? ""}>
          <div className={cn("truncate", offTarget && "text-amber-700")}>{pathOf(now)}</div>
          {share && <div className="text-muted-foreground">#{share.position.toFixed(1)} over 28 d</div>}
        </div>
      );
    },
    meta: { label: "Ranking now (last 7 days)", filterType: "text" } satisfies ColumnMetaRL,
  },
  {
    id: "flags",
    header: "Flags",
    size: 230,
    accessorFn: (r) => (r.s?.cannibalization ? 2 : 0) + (r.s?.urlSwaps.length ? 1 : 0),
    cell: ({ row }) => <Flags s={row.original.s} target={row.original.k.pageUrl} />,
    meta: { label: "Flags" } satisfies ColumnMetaRL,
  },
  {
    id: "source",
    header: "Source",
    size: 110,
    accessorFn: (r) => r.source,
    cell: ({ row }) => (
      <span className="text-[11px] text-muted-foreground" title={row.original.error}>
        {row.original.error ? "error" : row.original.source === "store" ? "Search Console" : row.original.source === "local" ? "local history" : "—"}
      </span>
    ),
    meta: { label: "Source", defaultHidden: true } satisfies ColumnMetaRL,
  },
];

export function TrackedPanel({ projectId }: { projectId: string }) {
  const [by, setBy] = React.useState<ByFilter>("all");
  const { focusId } = useFocusRecord();
  const tracked = useLiveQuery(() => db.trackedKeyword.where("projectId").equals(projectId).filter((k) => k.status === "active").toArray(), [projectId]);
  const { mode, client } = useLiveGsc(projectId);
  const project = useLiveQuery(() => db.project.get(projectId), [projectId]);
  const [checks, setChecks] = React.useState<MarketCheck[] | null>(null);
  const [checksError, setChecksError] = React.useState<string | null>(null);
  const [reload, setReload] = React.useState(0);
  const [volumes, setVolumes] = React.useState<VolumesResponse | null>(null);
  React.useEffect(() => {
    let live = true;
    keywordVolumes(projectId).then(
      (v) => live && setVolumes(v),
      () => live && setVolumes(null),
    );
    return () => {
      live = false;
    };
  }, [projectId, reload, project?.keywordVolumes?.on]);
  const [finder, setFinder] = React.useState<MarketCheck[]>([]);
  React.useEffect(() => {
    let live = true;
    if (project?.finderSchedule?.on) latestFinderChecks(projectId).then((c) => live && setFinder(c), () => live && setFinder([]));
    else setFinder([]);
    return () => {
      live = false;
    };
  }, [projectId, reload, project?.finderSchedule?.on]);
  const [sheetFor, setSheetFor] = React.useState<string | null>(null);
  React.useEffect(() => {
    let live = true;
    latestChecks(projectId).then(
      (c) => live && (setChecks(c), setChecksError(null)),
      (e) => live && (setChecks([]), setChecksError(e instanceof Error ? e.message : String(e))),
    );
    return () => {
      live = false;
    };
  }, [projectId, reload]);
  const columns = React.useMemo(() => makeColumns((k) => setSheetFor(k.id)), []);
  const [summaries, setSummaries] = React.useState<Map<string, { s: TrackedSummary | null; source: Row["source"]; error?: string }>>(new Map());

  const end = client?.stored?.lastDay ?? addDays(new Date().toISOString().slice(0, 10), -3);
  const start = addDays(end, -27);
  const keys = (tracked ?? []).map((k) => `${k.id}|${k.pageUrl ?? ""}`).join(",");

  React.useEffect(() => {
    if (!tracked || mode === "loading") return;
    let live = true;
    void (async () => {
      const next = new Map<string, { s: TrackedSummary | null; source: Row["source"]; error?: string }>();
      await Promise.all(
        tracked.map(async (k) => {
          const q = rosterKey(k.query);
          try {
            if (mode === "live" && client?.gscProperty) {
              const h = await keywordHistory(client, q, start, end);
              next.set(k.id, { s: summarizeTracked(h.series, h.days, k.pageUrl), source: "store" });
            } else {
              const facts = await db.rankFact.where("[projectId+query]").equals([projectId, q]).filter((f) => f.date >= start && f.date <= end).toArray();
              next.set(k.id, facts.length ? { s: summarizeTracked(facts, [], k.pageUrl), source: "local" } : { s: null, source: "none" });
            }
          } catch (e) {
            next.set(k.id, { s: null, source: "none", error: e instanceof Error ? e.message : String(e) });
          }
        }),
      );
      if (live) setSummaries(next);
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys, mode, client?.clientId, start, end, projectId]);

  const rows: Row[] = React.useMemo(
    () =>
      (tracked ?? [])
        .filter((k) => matchesBy(k, by))
        .map((k) => ({ k, ...(summaries.get(k.id) ?? { s: null, source: "none" as const }), g: checks ? checkFor(checks, k, project?.rankSchedule?.device) : null, own: project ? projectDomain(project) : undefined, project, f: finder.length ? checkFor(finder, k, project?.rankSchedule?.device) : null, vol: volumeFor(volumes?.volumes, k) }))
        .sort((a, b) => (a.k.tier === "money" ? 0 : 1) - (b.k.tier === "money" ? 0 : 1) || a.k.query.localeCompare(b.k.query)),
    [tracked, summaries, by, checks, project, volumes, finder],
  );

  if (!tracked) return null;
  const claude = tracked.filter((k) => k.createdBy === "claude").length;

  return (
    <section className="space-y-2 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">Tracked keywords</h2>
          <p className="text-xs text-muted-foreground">
            {tracked.length
              ? `${tracked.length} tracked · ${start} → ${end} · ${mode === "live" ? "from the Search Console store" : "from this browser's history"}`
              : "Star a keyword below, or ask Claude to track one (add_tracked_keyword)."}
          </p>
        </div>
        {tracked.length > 0 && <ByFilterSwitch size="sm" value={by} onChange={setBy} counts={{ claude, total: tracked.length }} />}
      </div>
      {project && tracked.length > 0 && <ScheduleControl project={project} keywords={tracked} onChecked={() => setReload((n) => n + 1)} />}
      {project && tracked.length > 0 && <VolumesControl project={project} data={volumes} onChanged={() => setReload((n) => n + 1)} />}
      {project && tracked.length > 0 && <ShotsControl project={project} keywords={tracked.length} onChanged={() => setReload((n) => n + 1)} />}
      {checksError && <p className="text-[11px] text-muted-foreground">Google checks couldn't be read: {checksError}</p>}
      {tracked.length > 0 && (
        // Sized to the rows (up to a cap), so two keywords do not sit in a tall empty box.
        <div style={{ height: `min(${120 + rows.length * 58}px, 22rem, 60vh)` }}>
          <DataTable<Row>
            data={rows}
            columns={columns}
            getRowId={(r) => r.k.id}
            searchText={(r) => `${r.k.query} ${r.k.pageUrl ?? ""} ${(r.k.tags ?? []).join(" ")}`}
            searchPlaceholder="Filter tracked keywords…"
            exportName="ranklens-tracked-keywords"
            totalCount={tracked.length}
            rowHeight={58}
            highlightRowId={focusId}
          />
        </div>
      )}
      {project && (
        <CompetitorsSheet
          open={!!sheetFor}
          onOpenChange={(v) => !v && setSheetFor(null)}
          project={project}
          keyword={tracked.find((k) => k.id === sheetFor) ?? null}
          volume={(() => {
            const k = tracked.find((x) => x.id === sheetFor);
            return k ? volumeFor(volumes?.volumes, k) ?? null : null;
          })()}
          check={(() => {
            const k = tracked.find((x) => x.id === sheetFor);
            return k && checks ? checkFor(checks, k, project.rankSchedule?.device) : null;
          })()}
        />
      )}
    </section>
  );
}
