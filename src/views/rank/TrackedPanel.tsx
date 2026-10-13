// ---------------------------------------------------------------------------
// Tracked keywords — the SERP Tracker's main table: one row per tracked keyword, with where it ranks on Google (the paid check, "Google"),
// where it sits in the map pack, Search Console's 7-day average (free, Google's own data, said as such), what it is worth, who the
// competitors are and what is wrong. A row opens the keyword's panel (CompetitorsSheet: overview chart, competitors, what it takes,
// backlink gap, page changes, checks). Below the desktop width the rows are cards: no sideways page scroll.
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
import { ArrowDown, ArrowUp, ChevronRight, SlidersHorizontal, TriangleAlert } from "lucide-react";
import { db, type Project, type TrackedKeyword } from "@/lib/db";
import { confirmedHome, resolveCheckPoint } from "@/lib/serp/point";
import { addDays, keywordHistory, useLiveGsc } from "@/lib/gsc/live";
import { summarizeTracked, type TrackedSummary } from "@/lib/rank/trackedPositions";
import { rosterKey } from "@/lib/rank/types";
import { useFocusRecord } from "@/lib/recordNav";
import { ByFilterSwitch, ClaudeBadge, EvidenceLine, matchesBy, type ByFilter } from "@/components/Provenance";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { checkFor, competitorPositions, latestChecks, latestFinderChecks, type MarketCheck } from "@/lib/market/client";
import { finderPositionOf } from "@/lib/market/competitorsView";
import { positionOf } from "@/lib/rank/competitors";
import { CADENCE_LABEL, monthlyCost } from "@/lib/rank/schedule";
import { matchDomainInItems } from "@/lib/serp/serpCheck";
import type { SerpResultItem } from "@/lib/serp/types";
import { MiniSpark } from "@/views/rank/columns";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { Button } from "@/components/ui/button";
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
  /** The client's positions in this keyword's stored Google checks, oldest first (the trend line). */
  trend?: number[];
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

// ---- the cells, shared by the table and the phone cards ------------------------------------------------------------------------------

const fmtDay = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });

function GoogleCell({ r }: { r: Row }) {
  const { g, own, project } = r;
  if (!g) return <span className="text-[11px] text-muted-foreground">not checked</span>;
  const now = own ? positionOf(g.items, own) : null;
  const before = g.previous && own ? positionOf(g.previous.items, own) : undefined;
  const lsa = lsaOf(g.items, own, project?.business ? { phone: project.business.telephone, name: project.business.gmbName } : undefined);
  return (
    <div className="text-xs" title={`${g.location} · ${g.device === "mobile" ? "phone" : "computer"} · ${new Date(g.checkedAt).toLocaleString()} (${g.source})`}>
      <div className="flex items-center gap-2">
        <Moved now={now} before={before} depth={g.depth} />
        {r.trend && r.trend.length > 1 && <MiniSpark values={r.trend} />}
      </div>
      <div className="text-[11px] text-muted-foreground">checked {fmtDay(g.checkedAt)}</div>
      {lsa.shown && (
        <div className="mt-0.5">
          <span className={cn("rounded px-1 py-px text-[10px] font-medium", lsa.mineRuns ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200" : "bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200")} title={lsa.text}>
            Ads {lsa.advertisers.length || ""}
          </span>
        </div>
      )}
    </div>
  );
}

/** Where the client is in the map pack in the latest Google check: its position, "not in pack", or nothing shown. */
function mapPack(r: Row): { pos: number | null; shown: boolean } | null {
  if (!r.g) return null;
  const items = r.g.items as unknown as SerpResultItem[];
  const identity = r.project?.business ? { phone: r.project.business.telephone, name: r.project.business.gmbName } : undefined;
  const m = matchDomainInItems(items, r.own, identity);
  return { pos: m.localPackPosition ?? null, shown: items.some((it) => it.type === "local_pack") };
}
const mapPos = (r: Row) => mapPack(r)?.pos ?? null;

function MapCell({ r }: { r: Row }) {
  const m = mapPack(r);
  if (!m) return <span className="text-[11px] text-muted-foreground">—</span>;
  if (m.pos != null) return <span className="text-sm font-medium tabular-nums text-emerald-700 dark:text-emerald-300">#{m.pos}</span>;
  return <span className={cn("text-[11px]", m.shown ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground")}>{m.shown ? "Not in pack" : "No pack shown"}</span>;
}

function SearchConsoleCell({ r }: { r: Row }) {
  return (
    <div className="text-xs" title="Search Console's average position over the last 7 days with data (free, Google's own data). It averages every search that showed the page, so it is not one search's rank.">
      <Position s={r.s} />
      {r.s && r.s.latestPosition != null && <div className="text-[11px] text-muted-foreground">{fmtInt(r.s.clicks)} clicks · 28 d</div>}
    </div>
  );
}

function SearchesCell({ r }: { r: Row }) {
  const v = r.vol;
  if (!v) return <span className="text-[11px] text-muted-foreground" title="Keyword volumes is off, or has not been answered yet">—</span>;
  if (v.volume == null) return <span className="text-[11px] text-muted-foreground" title={`Google Ads has no number for this keyword, not even for ${v.area}`}>no data</span>;
  return (
    <div className="text-xs" title={`Google Ads searches a month for ${v.areaName}, ${new Date(v.fetchedAt).toLocaleDateString()}${v.level !== "city" ? `. The city had no number, so this is the ${v.level}'s: far more than the city alone.` : ""}${v.worth != null ? ` Worth: an estimate: ${fmtInt(v.volume)} searches × 28% of clicks at #1 × the Google Ads CPC of $${v.cpc?.toFixed(2)}. For ordering keywords by value, not a forecast.` : ""}`}>
      <span className="tabular-nums">{fmtInt(v.volume)} a month</span>
      <div className={cn("text-[11px]", v.level === "city" ? "text-muted-foreground" : "font-medium text-amber-700 dark:text-amber-400")}>
        {v.worth != null ? `worth $${fmtInt(v.worth)} at #1` : v.level === "city" ? v.area : `${v.area} (${v.level})`}
      </div>
    </div>
  );
}

function CompetitorsCell({ r }: { r: Row }) {
  const list = r.k.competitors ?? [];
  if (!list.length) return <span className="text-xs text-primary">Choose…</span>;
  // The best-placed of them in the latest check, so the count says something.
  const best = r.g
    ? list
        .map((c) => ({ domain: c.domain, pos: positionOf(r.g!.items, c.domain) }))
        .filter((c): c is { domain: string; pos: number } => c.pos != null)
        .sort((a, b) => a.pos - b.pos)[0]
    : undefined;
  return (
    <div className="min-w-0 text-xs" title={list.map((c) => c.domain).join("\n")}>
      <div>{list.length} chosen</div>
      {best && <div className="truncate text-[11px] text-muted-foreground">best: {best.domain} #{best.pos}</div>}
    </div>
  );
}

const COUNT_FIRST = ["keyword", "target", "google", "maps", "position", "searches", "competitors", "flags", "open", "worth", "finder", "avg", "clicks", "ranking", "source"];

function makeColumns(): ColumnDef<Row, unknown>[] {
  const extra: ColumnDef<Row, unknown>[] = [
    {
      id: "google",
      header: "Google (latest check)",
      size: 135,
      accessorFn: (r) => (r.g && r.own ? googlePos(r) ?? 999 : 1000),
      cell: ({ row }) => <GoogleCell r={row.original} />,
      meta: { label: "Google position (latest check, paid)", align: "right", exportValue: (r: Row) => googlePos(r) ?? undefined } satisfies ColumnMetaRL,
    },
    {
      id: "maps",
      header: "Map pack",
      size: 100,
      accessorFn: (r) => (r.g ? mapPos(r) ?? 99 : 1000),
      cell: ({ row }) => <MapCell r={row.original} />,
      meta: { label: "Map pack position (latest Google check)", align: "right", exportValue: (r: Row) => mapPos(r) ?? undefined } satisfies ColumnMetaRL,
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
            <div className="text-[11px] text-muted-foreground">{fmtDay(f.checkedAt)}</div>
          </div>
        );
      },
      meta: { label: "Local Finder rank (\"More places\")", align: "right", defaultHidden: true, exportValue: (r: Row) => finderPos(r) ?? undefined } satisfies ColumnMetaRL,
    },
    {
      id: "competitors",
      header: "Competitors",
      size: 140,
      accessorFn: (r) => (r.k.competitors ?? []).map((c) => c.domain).join(" "),
      cell: ({ row }) => <CompetitorsCell r={row.original} />,
      meta: { label: "Competitors (chosen, and the best placed)", filterType: "text" } satisfies ColumnMetaRL,
    },
    {
      id: "searches",
      header: "Searches / worth",
      size: 140,
      accessorFn: (r) => r.vol?.volume ?? -1,
      cell: ({ row }) => <SearchesCell r={row.original} />,
      meta: { label: "Searches a month (in the keyword's own city) and what #1 is worth", align: "right", exportValue: (r: Row) => r.vol?.volume ?? undefined } satisfies ColumnMetaRL,
    },
    {
      id: "worth",
      header: "Worth / mo",
      size: 100,
      accessorFn: (r) => r.vol?.worth ?? -1,
      cell: ({ row }) => {
        const v = row.original.vol;
        if (!v || v.worth == null) return <span className="text-[11px] text-muted-foreground">—</span>;
        return <span className="tabular-nums">${fmtInt(v.worth)}</span>;
      },
      meta: { label: "Worth a month at #1 (estimate)", align: "right", defaultHidden: true, exportValue: (r: Row) => r.vol?.worth ?? undefined } satisfies ColumnMetaRL,
    },
    {
      id: "open",
      header: "",
      size: 70,
      accessorFn: () => 0,
      enableSorting: false,
      cell: () => (
        <span className="inline-flex items-center gap-0.5 text-xs font-medium text-primary">
          Open <ChevronRight className="h-3.5 w-3.5" aria-hidden />
        </span>
      ),
      meta: { label: "Open the keyword" } satisfies ColumnMetaRL,
    },
  ];
  const all = [...extra, ...COLUMNS];
  return COUNT_FIRST.map((id) => all.find((c) => c.id === id)).filter((c): c is ColumnDef<Row, unknown> => !!c);
}

const COLUMNS: ColumnDef<Row, unknown>[] = [
  {
    id: "keyword",
    header: "Keyword",
    size: 270,
    accessorFn: (r) => r.k.query,
    cell: ({ row }) => <KeywordCell r={row.original} />,
    meta: { label: "Keyword", filterType: "text" } satisfies ColumnMetaRL,
  },
  {
    id: "target",
    header: "Target page",
    size: 150,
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
    header: "Search Console avg (7 d)",
    size: 150,
    accessorFn: (r) => r.s?.latestPosition ?? 999,
    cell: ({ row }) => <SearchConsoleCell r={row.original} />,
    meta: { label: "Search Console average position (last 7 days, free)", align: "right", exportValue: (r: Row) => r.s?.latestPosition ?? undefined } satisfies ColumnMetaRL,
  },
  {
    id: "avg",
    header: "28-day avg",
    size: 100,
    accessorFn: (r) => r.s?.avgPosition ?? 999,
    cell: ({ row }) => (row.original.s?.avgPosition != null ? fmtPos(row.original.s.avgPosition) : "—"),
    meta: { label: "Search Console 28-day average", align: "right", defaultHidden: true, exportValue: (r: Row) => r.s?.avgPosition ?? undefined } satisfies ColumnMetaRL,
  },
  {
    id: "clicks",
    header: "Clicks",
    size: 80,
    accessorFn: (r) => r.s?.clicks ?? 0,
    cell: ({ row }) => (row.original.s ? fmtInt(row.original.s.clicks) : "—"),
    meta: { label: "Clicks (28 days)", align: "right", defaultHidden: true } satisfies ColumnMetaRL,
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
    meta: { label: "Page ranking now (last 7 days)", filterType: "text", defaultHidden: true } satisfies ColumnMetaRL,
  },
  {
    id: "flags",
    header: "Flags",
    size: 190,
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

function KeywordCell({ r }: { r: Row }) {
  const { k, project } = r;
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
        {[k.location && `${k.location}${from ? ` · from ${from.label.toLowerCase()}` : ""}`, k.device === "mobile" ? "phone" : k.device === "desktop" ? "computer" : undefined, k.priority && `${k.priority} priority`, ...(k.tags ?? [])].filter(Boolean).join(" · ") || "no location / device set"}
      </div>
      <EvidenceLine evidence={k.evidence} />
    </div>
  );
}

// ---- phone cards ---------------------------------------------------------------------------------------------------------------------

function CardStat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <div>{children}</div>
    </div>
  );
}

function KeywordCard({ r, onOpen }: { r: Row; onOpen: () => void }) {
  const Stat = CardStat;
  return (
    <li className="rounded-xl border bg-card p-3 shadow-soft">
      <KeywordCell r={r} />
      {r.k.pageUrl && (
        <div className="mt-1 truncate text-xs text-muted-foreground" title={r.k.pageUrl}>
          Target page: {pathOf(r.k.pageUrl)}
          {r.s?.targetPosition != null ? ` · ranks #${r.s.targetPosition.toFixed(1)}` : ""}
        </div>
      )}
      <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2">
        <Stat label="Google (latest check)">
          <GoogleCell r={r} />
        </Stat>
        <Stat label="Map pack">
          <MapCell r={r} />
        </Stat>
        <Stat label="Search Console avg (7 d)">
          <SearchConsoleCell r={r} />
        </Stat>
        <Stat label="Searches · worth">
          <SearchesCell r={r} />
        </Stat>
        <Stat label="Competitors">
          <CompetitorsCell r={r} />
        </Stat>
        <Stat label="Flags">
          <Flags s={r.s} target={r.k.pageUrl} />
        </Stat>
      </div>
      <Button variant="outline" size="sm" className="mt-3 w-full" onClick={onOpen} aria-label={`Open ${r.k.query}`}>
        Open <ChevronRight className="h-4 w-4" aria-hidden />
      </Button>
    </li>
  );
}

const ago = (ms: number) => {
  const m = Math.round((Date.now() - ms) / 60_000);
  return m < 60 ? `${Math.max(m, 1)} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};
const money = (n: number) => (n > 0 && n < 0.01 ? `$${n.toFixed(4)}` : `$${n < 10 ? n.toFixed(2) : n.toFixed(0)}`);

export function TrackedPanel({ projectId }: { projectId: string }) {
  const [by, setBy] = React.useState<ByFilter>("all");
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [cardSearch, setCardSearch] = React.useState("");
  const wide = useMediaQuery("(min-width: 1100px)");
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
  const columns = React.useMemo(() => makeColumns(), []);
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

  // The trend lines: the client's position in each keyword's stored Google checks (one small read per keyword, from the server's market store).
  const own = project ? projectDomain(project) : undefined;
  const [trends, setTrends] = React.useState<Map<string, number[]>>(new Map());
  React.useEffect(() => {
    if (!tracked || !own || checks === null) return;
    let live = true;
    void (async () => {
      const next = new Map<string, number[]>();
      await Promise.all(
        tracked.map(async (k) => {
          try {
            const pts = await competitorPositions(projectId, k.query, [own], 60);
            next.set(
              k.id,
              pts
                .map((pt) => pt.positions[own])
                .filter((p): p is number => typeof p === "number")
                .slice(-14),
            );
          } catch {
            // No trend for this keyword: the row simply shows none.
          }
        }),
      );
      if (live) setTrends(next);
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys, own, projectId, checks]);

  const rows: Row[] = React.useMemo(
    () =>
      (tracked ?? [])
        .filter((k) => matchesBy(k, by))
        .map((k) => ({ k, ...(summaries.get(k.id) ?? { s: null, source: "none" as const }), g: checks ? checkFor(checks, k, project?.rankSchedule?.device) : null, own: project ? projectDomain(project) : undefined, project, f: finder.length ? checkFor(finder, k, project?.rankSchedule?.device) : null, vol: volumeFor(volumes?.volumes, k), trend: trends.get(k.id) }))
        .sort((a, b) => (a.k.tier === "money" ? 0 : 1) - (b.k.tier === "money" ? 0 : 1) || a.k.query.localeCompare(b.k.query)),
    [tracked, summaries, by, checks, project, volumes, finder, trends],
  );

  if (!tracked) return null;
  const claude = tracked.filter((k) => k.createdBy === "claude").length;
  const lastCheck = (checks ?? []).reduce((m, c) => Math.max(m, c.checkedAt), 0);
  const cadence = project?.rankSchedule?.cadence ?? "off";
  const cost = project ? monthlyCost(project, tracked) : null;
  const q = cardSearch.trim().toLowerCase();
  const cardRows = q ? rows.filter((r) => `${r.k.query} ${r.k.pageUrl ?? ""} ${(r.k.tags ?? []).join(" ")}`.toLowerCase().includes(q)) : rows;

  return (
    <section className="min-w-0 space-y-3">
      {/* ---- Header: the client, how many are tracked, when Google was last checked, and the schedule with its cost ---- */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <HeaderStat label="Client">{project?.name ?? "—"}</HeaderStat>
        <HeaderStat label="Tracked keywords">
          {tracked.length}
          <span className="block text-xs font-normal text-muted-foreground">{tracked.length ? `${mode === "live" ? "Search Console store" : "this browser's history"} · ${start} → ${end}` : "star one, or ask Claude to track one"}</span>
        </HeaderStat>
        <HeaderStat label="Last Google check">
          {lastCheck ? ago(lastCheck) : "none yet"}
          {lastCheck > 0 && <span className="block text-xs font-normal text-muted-foreground">{new Date(lastCheck).toLocaleString()}</span>}
        </HeaderStat>
        <HeaderStat label="Schedule">
          {CADENCE_LABEL[cadence]}
          <span className="block text-xs font-normal text-muted-foreground">
            {cadence === "off" ? "nothing is checked or spent on a schedule" : cost ? `about ${money(cost.usd)} over 30 days` : ""}
            {tracked.length > 0 && (
              <>
                {" · "}
                <button type="button" className="underline" onClick={() => setSettingsOpen((v) => !v)} aria-expanded={settingsOpen}>
                  {settingsOpen ? "Hide settings" : "Change"}
                </button>
              </>
            )}
          </span>
        </HeaderStat>
      </div>

      {settingsOpen && project && tracked.length > 0 && (
        <div className="space-y-2 rounded-xl border bg-card p-3 shadow-soft">
          <div className="flex items-center gap-1.5 text-sm font-medium">
            <SlidersHorizontal className="h-4 w-4" aria-hidden /> Schedule, searches a month and report screenshots
          </div>
          <ScheduleControl project={project} keywords={tracked} onChecked={() => setReload((n) => n + 1)} />
          <VolumesControl project={project} data={volumes} onChanged={() => setReload((n) => n + 1)} />
          <ShotsControl project={project} keywords={tracked.length} onChanged={() => setReload((n) => n + 1)} />
        </div>
      )}
      {checksError && <p className="text-[11px] text-muted-foreground">Google checks couldn't be read: {checksError}</p>}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          “Google” is the real check (paid): where the client stood in one search. “Search Console” is Google's own average (free). Click a row to open the keyword.
        </p>
        {tracked.length > 0 && <ByFilterSwitch size="sm" value={by} onChange={setBy} counts={{ claude, total: tracked.length }} />}
      </div>

      {tracked.length > 0 &&
        (wide ? (
          // Sized to the rows (up to a cap), so two keywords do not sit in a tall empty box.
          <div style={{ height: `min(${120 + rows.length * 58}px, 34rem, 70vh)` }}>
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
              onRowClick={(r) => setSheetFor(r.k.id)}
            />
          </div>
        ) : (
          <div className="space-y-2">
            <input
              value={cardSearch}
              onChange={(e) => setCardSearch(e.target.value)}
              placeholder="Filter tracked keywords…"
              aria-label="Filter tracked keywords"
              className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            <ul className="space-y-2">
              {cardRows.map((r) => (
                <KeywordCard key={r.k.id} r={r} onOpen={() => setSheetFor(r.k.id)} />
              ))}
            </ul>
            {cardRows.length === 0 && <p className="text-sm text-muted-foreground">No tracked keyword matches “{cardSearch}”.</p>}
          </div>
        ))}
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

function HeaderStat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 rounded-xl border bg-card p-3 shadow-soft">
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className="mt-0.5 text-base font-semibold [overflow-wrap:anywhere]">{children}</div>
    </div>
  );
}
