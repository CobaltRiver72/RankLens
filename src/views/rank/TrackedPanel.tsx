// ---------------------------------------------------------------------------
// Tracked keywords — the SERP Tracker's Keywords tab (docs/PROMPT-SERP-TRACKER-REDESIGN.md): three cards (tracked keywords and how
// many are ready, the latest Google check, the automatic checks with "Set up tracking →"), a banner for keywords with no location,
// and one row per tracked keyword: where it ranks on Google (the paid check, "Google check"), its own Google Maps position from the
// map check with the 3-pack under it ("Maps"), Search Console's 7-day average (free, Google's own data, said as such) and what needs
// attention. Searches and worth, competitors, the Local Finder and the rest are in the Columns menu. A row opens the keyword's panel
// (CompetitorsSheet: overview chart, location, competitors, what it takes, backlink gap, page changes, checks). Below the desktop
// width the rows are cards: no sideways page scroll.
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
import { ArrowDown, ArrowUp, ChevronRight, MapPinOff, TriangleAlert } from "lucide-react";
import { db, type Project, type TrackedKeyword } from "@/lib/db";
import { confirmedHome, resolveCheckPoint } from "@/lib/serp/point";
import { addDays, keywordHistory, useLiveGsc } from "@/lib/gsc/live";
import { summarizeTracked, type TrackedSummary } from "@/lib/rank/trackedPositions";
import { rosterKey } from "@/lib/rank/types";
import { useFocusRecord } from "@/lib/recordNav";
import { ByFilterSwitch, ClaudeBadge, EvidenceLine, matchesBy, type ByFilter } from "@/components/Provenance";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { checkFor, competitorPositions, latestChecks, latestFinderChecks, latestMapsChecks, type MarketCheck } from "@/lib/market/client";
import { finderPositionOf } from "@/lib/market/competitorsView";
import { positionOf } from "@/lib/rank/competitors";
import { scheduleText, unschedulable } from "@/lib/rank/schedule";
import { normalizeMapsSchedule } from "@/lib/rank/mapsSchedule";
import { normalizeFinderSchedule } from "@/lib/rank/finderSchedule";
import { gridSchedule } from "@/lib/grid/schedule";
import { trackingMonthlyCost } from "@/lib/rank/trackingCost";
import { mapsIdentity, mapsPositionRead, type MapsRead } from "@/lib/rank/mapsPosition";
import { matchDomainInItems } from "@/lib/serp/serpCheck";
import type { SerpResultItem } from "@/lib/serp/types";
import { MiniSpark } from "@/views/rank/columns";
import { dateWords, posText } from "@/lib/charts/chartMath";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { Button } from "@/components/ui/button";
import { lsaOf } from "@/lib/serp/lsa";
import { projectDomain } from "@/lib/projectDomain";
import { CheckNow } from "@/views/rank/CheckNow";
import { SetLocationPanel } from "@/views/rank/KeywordLocation";
import { clientKeywordLocation } from "@/lib/rank/keywordLocation";
import { locationLabel } from "@/lib/serp/location";
import { keywordServiceOf, serviceOrder } from "@/lib/rank/keywordService";
import { useAppState } from "@/store/appState";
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
  /** The client's positions in this keyword's stored Google checks, oldest first (the trend line), and when each check ran. */
  trend?: number[];
  trendAt?: number[];
  /** The latest map check for this keyword (Map pack top 10, Google Maps read 100 deep) and the client's own place in it. */
  mc?: MarketCheck | null;
  mp?: MapsRead | null;
  /** The client's service it belongs to (the table's heading), and whether it is that service's main keyword. */
  service: string;
  main: boolean;
  /** Where it is checked ("Wilmington, NC · from the shop"), and the same only when it differs from most rows (else null). */
  place: string;
  placeShown: string | null;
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

/** Why a keyword can't be checked on a schedule, in a few words, or null. */
const locationProblem = (k: TrackedKeyword) => (unschedulable(k) ? (k.location ? "Location can't be read" : "Missing location") : null);
const hasDays = (s: TrackedSummary | null): s is TrackedSummary => !!s && s.days > 0;
/** The row's attention flags as one sortable number: a location problem first, then the wrong page ranking, then URL swaps. */
const attentionScore = (r: Row) => (locationProblem(r.k) ? 4 : 0) + (hasDays(r.s) && r.s.cannibalization ? 2 : 0) + (hasDays(r.s) && r.s.urlSwaps.length ? 1 : 0);
/** The same in words, for the CSV. */
const attentionText = (r: Row) =>
  [
    locationProblem(r.k),
    hasDays(r.s) && r.s.cannibalization ? (r.k.pageUrl && r.s.targetPosition == null ? "Target not ranking" : `Wrong page · ${r.s.daysOffTarget}/${r.s.daysWithPages} days${r.s.targetRanksNow ? " (target ranks now)" : ""}`) : null,
    hasDays(r.s) && r.s.urlSwaps.length ? `${r.s.urlSwaps.length} URL swap${r.s.urlSwaps.length === 1 ? "" : "s"}` : null,
  ]
    .filter(Boolean)
    .join("; ");

/** Today's Flags (the wrong page ranking, URL swaps) and a keyword with no readable location, which every automatic check skips. */
function Attention({ r, onLocation }: { r: Row; onLocation?: (id: string) => void }) {
  const loc = locationProblem(r.k);
  const s = r.s;
  const target = r.k.pageUrl;
  const flags = hasDays(s) && (s.cannibalization || s.urlSwaps.length > 0);
  if (!loc && !flags) return <span className="text-muted-foreground">{hasDays(s) ? "none" : "—"}</span>;
  const top = hasDays(s) ? s.byUrl.slice(0, 3).map((u) => `${pathOf(u.page)} · #${u.position.toFixed(1)} · ${fmtInt(u.impressions)} impr${u.isTarget ? " (target)" : ""}`).join("\n") : undefined;
  return (
    <div className="flex flex-wrap items-center gap-1 text-[11px]" title={top}>
      {loc && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onLocation?.(r.k.id);
          }}
          className="inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-px font-medium text-amber-900 hover:underline dark:bg-amber-950/60 dark:text-amber-200"
          title="Automatic checks skip a keyword without a readable location. Click to set it."
        >
          <MapPinOff className="h-3 w-3" aria-hidden />
          {loc}
        </button>
      )}
      {hasDays(s) && s.cannibalization && (
        <span
          className={cn(
            "inline-flex items-center gap-1 rounded px-1.5 py-px font-medium",
            // Still a history worth seeing, but not today's problem: muted once the target ranks again.
            s.targetRanksNow ? "bg-muted text-foreground" : "bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200",
          )}
          title={`A page other than the target was the top page on ${s.daysOffTarget} of the ${s.daysWithPages} days with data.`}
        >
          <TriangleAlert className="h-3 w-3" />
          {target && s.targetPosition == null ? "Target not ranking" : `Wrong page · ${s.daysOffTarget}/${s.daysWithPages} days`}
        </span>
      )}
      {hasDays(s) && s.cannibalization && s.targetRanksNow && <span className="rounded bg-emerald-100 px-1.5 py-px text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200">target ranks now</span>}
      {hasDays(s) && s.urlSwaps.length > 0 && <span className="rounded bg-muted px-1.5 py-px">{s.urlSwaps.length} URL swap{s.urlSwaps.length === 1 ? "" : "s"}</span>}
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

function GoogleCell({ r, inCard = false }: { r: Row; inCard?: boolean }) {
  const { g, own, project } = r;
  if (!g) return <span className="text-[11px] text-muted-foreground">not checked</span>;
  const now = own ? positionOf(g.items, own) : null;
  const before = g.previous && own ? positionOf(g.previous.items, own) : undefined;
  const lsa = lsaOf(g.items, own, project?.business ? { phone: project.business.telephone, name: project.business.gmbName } : undefined);
  return (
    <div className="text-xs" title={`${g.location} · ${g.device === "mobile" ? "phone" : "computer"} · ${new Date(g.checkedAt).toLocaleString()} (${g.source})`}>
      {/* A flex row ignores the column's text-right: in the table it is pushed right, to line up with the date under it. */}
      <div className={cn("flex items-center gap-2", !inCard && "justify-end")}>
        <Moved now={now} before={before} depth={g.depth} />
        {r.trend && r.trend.length > 1 && <MiniSpark values={r.trend} labels={r.trendAt?.map((t) => dateWords(t, { time: true }))} name="Google check" format={(v) => posText(v, 0)} />}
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
/** The Maps column's sort key: the own Maps position when there is a map check, else the 3-pack; nothing known last. */
const mapsSort = (r: Row) => (r.mp ? r.mp.position ?? 500 : r.g ? mapPos(r) ?? 900 : 1000);

/** The 3-pack on the Google results page, from the latest Google check: "#2", "Not in pack", "No pack shown". */
function PackCell({ r }: { r: Row }) {
  const m = mapPack(r);
  if (!m) return <span className="text-[11px] text-muted-foreground">—</span>;
  if (m.pos != null) return <span className="text-sm font-medium tabular-nums text-emerald-700 dark:text-emerald-300">#{m.pos}</span>;
  return <span className={cn("text-[11px]", m.shown ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground")}>{m.shown ? "Not in pack" : "No pack shown"}</span>;
}

/**
 * The client's own place on Google Maps, from the latest map check (Map pack top 10 reads Google Maps 100 deep): "#14" with its move
 * since the map check before, or "Not in top 100". Under it, the 3-pack from the Google check. Without a map check: the 3-pack alone,
 * as before.
 */
function MapsCell({ r }: { r: Row }) {
  const mp = r.mp;
  if (!mp) return <PackCell r={r} />;
  const m = mapPack(r);
  const pack = m ? (m.pos != null ? `3-pack #${m.pos}` : m.shown ? "Not in 3-pack" : "No 3-pack shown") : null;
  return (
    <div className="text-xs" title={`Your place on Google Maps (read ${mp.depth} deep${r.mc ? `, ${r.mc.location}` : ""}), ${new Date(mp.checkedAt).toLocaleString()}. The 3-pack line is from the Google check.`}>
      {mp.position != null ? (
        <span className="text-sm font-medium">
          <Moved now={mp.position} before={mp.previous} depth={mp.depth} />
        </span>
      ) : (
        <span className="text-amber-700 dark:text-amber-400">
          Not in top {mp.depth}
          {mp.previous != null && <span className="ml-0.5 text-[10px] text-rose-600">(was #{mp.previous})</span>}
        </span>
      )}
      {pack && <div className="text-[11px] text-muted-foreground">{pack}</div>}
    </div>
  );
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

const COUNT_FIRST = ["select", "keyword", "google", "maps", "position", "attention", "searches", "competitors", "finder", "worth", "avg", "clicks", "ranking", "target", "pack", "source", "open"];

/** The ticked rows, for "Set location…" (the table's own selection: the DataTable has none). */
interface Selection {
  ids: ReadonlySet<string>;
  toggle: (id: string) => void;
}

function makeColumns(onLocation: (id: string) => void, sel: Selection): ColumnDef<Row, unknown>[] {
  const extra: ColumnDef<Row, unknown>[] = [
    {
      id: "select",
      size: 48,
      enableSorting: false,
      accessorFn: (r) => (sel.ids.has(r.k.id) ? 1 : 0),
      // The header is drawn inside the table's sort button, where a checkbox can't be clicked: "Tick all" is in the toolbar.
      header: "",
      cell: ({ row }) => (
        <input
          type="checkbox"
          className="h-4 w-4"
          checked={sel.ids.has(row.original.k.id)}
          onChange={() => sel.toggle(row.original.k.id)}
          onClick={(e) => e.stopPropagation()}
          aria-label={`Tick ${row.original.k.query}`}
        />
      ),
      meta: { exportSkip: true } satisfies ColumnMetaRL,
    },
    {
      id: "google",
      header: "Google check",
      size: 135,
      accessorFn: (r) => (r.g && r.own ? googlePos(r) ?? 999 : 1000),
      cell: ({ row }) => <GoogleCell r={row.original} />,
      meta: { label: "Google check (a position at one moment, paid)", align: "right", exportValue: (r: Row) => googlePos(r) ?? undefined } satisfies ColumnMetaRL,
    },
    {
      id: "maps",
      header: "Maps",
      size: 120,
      accessorFn: mapsSort,
      cell: ({ row }) => <MapsCell r={row.original} />,
      meta: { label: "Maps (your Google Maps place, with the 3-pack under it)", align: "right", exportValue: (r: Row) => r.mp?.position ?? undefined } satisfies ColumnMetaRL,
    },
    {
      id: "pack",
      header: "3-pack",
      size: 100,
      accessorFn: (r) => (r.g ? mapPos(r) ?? 99 : 1000),
      cell: ({ row }) => <PackCell r={row.original} />,
      meta: { label: "3-pack (latest Google check)", align: "right", defaultHidden: true, exportValue: (r: Row) => mapPos(r) ?? undefined } satisfies ColumnMetaRL,
    },
    {
      id: "attention",
      header: "Attention",
      size: 210,
      accessorFn: attentionScore,
      cell: ({ row }) => <Attention r={row.original} onLocation={onLocation} />,
      meta: { label: "Attention (wrong page, URL swaps, missing location)", exportValue: (r: Row) => attentionText(r) || undefined } satisfies ColumnMetaRL,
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
      meta: { label: "Competitors (chosen, and the best placed)", filterType: "text", defaultHidden: true } satisfies ColumnMetaRL,
    },
    {
      id: "searches",
      header: "Searches / worth",
      size: 140,
      accessorFn: (r) => r.vol?.volume ?? -1,
      cell: ({ row }) => <SearchesCell r={row.original} />,
      meta: { label: "Searches a month (in the keyword's own city) and what #1 is worth", align: "right", defaultHidden: true, exportValue: (r: Row) => r.vol?.volume ?? undefined } satisfies ColumnMetaRL,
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
      size: 44,
      accessorFn: () => 0,
      enableSorting: false,
      cell: () => (
        <span className="inline-flex items-center text-primary" title="Open the keyword">
          <ChevronRight className="h-4 w-4" aria-hidden />
          <span className="sr-only">Open</span>
        </span>
      ),
      meta: { label: "Open the keyword", exportSkip: true } satisfies ColumnMetaRL,
    },
  ];
  const all = [...extra, ...COLUMNS];
  return COUNT_FIRST.map((id) => all.find((c) => c.id === id)).filter((c): c is ColumnDef<Row, unknown> => !!c);
}

const COLUMNS: ColumnDef<Row, unknown>[] = [
  {
    id: "keyword",
    header: "Keyword / target page",
    size: 380,
    accessorFn: (r) => r.k.query,
    cell: ({ row }) => <KeywordCell r={row.original} />,
    meta: { label: "Keyword / target page", filterType: "text" } satisfies ColumnMetaRL,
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
    meta: { label: "Target page", filterType: "text", defaultHidden: true } satisfies ColumnMetaRL,
  },
  {
    id: "position",
    header: "GSC avg · 7d",
    size: 130,
    accessorFn: (r) => r.s?.latestPosition ?? 999,
    cell: ({ row }) => <SearchConsoleCell r={row.original} />,
    meta: { label: "GSC avg · 7d (Search Console's average position, free)", align: "right", exportValue: (r: Row) => r.s?.latestPosition ?? undefined } satisfies ColumnMetaRL,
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

/** "Wilmington, NC · from the shop": where a keyword is checked, in the words its row uses. */
function placeOf(project: Project | undefined, k: TrackedKeyword): string {
  const from = project ? resolveCheckPoint(project, k) : null;
  const where = k.location ? locationLabel(k.location) ?? k.location : "no location";
  return `${where}${from ? ` · from ${from.label.toLowerCase()}` : ""}`;
}

/** The value most rows share (null for none). */
function mostCommon(xs: readonly string[]): string | null {
  const n = new Map<string, number>();
  for (const x of xs) n.set(x, (n.get(x) ?? 0) + 1);
  let best: string | null = null;
  for (const [x, c] of n) if (best == null || c > (n.get(best) ?? 0)) best = x;
  return best;
}

/** A table row: the keyword's two lines with room around them, so rows don't run together. */
const ROW_H = 74;

/** Tags the row already says another way: "main" is the ★, "win" is nearly every keyword. */
const QUIET_TAGS = new Set(["main", "win"]);

function KeywordCell({ r }: { r: Row }) {
  const { k } = r;
  const tags = (k.tags ?? []).filter((t) => !QUIET_TAGS.has(t.toLowerCase()));
  const second = [r.placeShown, k.device === "mobile" ? "phone" : undefined, ...tags].filter(Boolean).join(" · ");
  return (
    <div className="min-w-0 space-y-1.5 py-1">
      <div className="flex items-center gap-1.5">
        {r.main && (
          <span className="shrink-0 text-amber-500" title={`Main keyword for ${r.service}`} aria-label="Main keyword">
            ★
          </span>
        )}
        <span className="min-w-0 truncate font-medium" title={[k.query, k.priority && `${k.priority} priority`, k.evidence && `Evidence: ${k.evidence}`].filter(Boolean).join("\n")}>
          {k.query}
        </span>
        <ClaudeBadge row={k} />
        {k.tier === "supporting" && <span className="shrink-0 rounded bg-muted px-1 text-[10px] font-medium text-muted-foreground">supporting</span>}
      </div>
      <div className="truncate text-xs text-muted-foreground" title={k.pageUrl}>
        {second && <span className="text-foreground/70">{second}</span>}
        {second && k.pageUrl ? " · " : ""}
        {k.pageUrl ? (
          <>
            → {pathOf(k.pageUrl)}
            {r.s?.targetPosition != null ? ` · ranks #${r.s.targetPosition.toFixed(1)}` : ""}
          </>
        ) : !second ? (
          "no target page"
        ) : null}
      </div>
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

function KeywordCard({ r, onOpen, onLocation }: { r: Row; onOpen: () => void; onLocation: (id: string) => void }) {
  const Stat = CardStat;
  return (
    <li className="rounded-xl border bg-card p-3 shadow-soft">
      <KeywordCell r={r} />
      <EvidenceLine evidence={r.k.evidence} />
      <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2">
        <Stat label="Google check">
          <GoogleCell r={r} inCard />
        </Stat>
        <Stat label="Maps">
          <MapsCell r={r} />
        </Stat>
        <Stat label="GSC avg · 7d">
          <SearchConsoleCell r={r} />
        </Stat>
        <Stat label="Attention">
          <Attention r={r} onLocation={onLocation} />
        </Stat>
        <Stat label="Searches · worth">
          <SearchesCell r={r} />
        </Stat>
        <Stat label="Competitors">
          <CompetitorsCell r={r} />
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

export function TrackedPanel({ projectId, onOpenSetup }: { projectId: string; onOpenSetup: () => void }) {
  const [by, setBy] = React.useState<ByFilter>("all");
  const [attentionOnly, setAttentionOnly] = React.useState(false);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [setLocationOpen, setSetLocationOpen] = React.useState(false);
  const [note, setNote] = React.useState<string | null>(null);
  const { setView, setScreenTab } = useAppState();
  const [cardSearch, setCardSearch] = React.useState("");
  const wide = useMediaQuery("(min-width: 1100px)");
  const { focusId } = useFocusRecord();
  const tracked = useLiveQuery(() => db.trackedKeyword.where("projectId").equals(projectId).filter((k) => k.status === "active").toArray(), [projectId]);
  const { mode, client } = useLiveGsc(projectId);
  const project = useLiveQuery(() => db.project.get(projectId), [projectId]);
  const services = useLiveQuery(() => db.servicePage.where("projectId").equals(projectId).toArray(), [projectId]);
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
  // The map checks (Map pack top 10, Google Maps 100 deep): the client's own Maps position. Read whether the switch is on or not, so the
  // last reading stays on screen after it is switched off.
  const [maps, setMaps] = React.useState<MarketCheck[]>([]);
  React.useEffect(() => {
    let live = true;
    latestMapsChecks(projectId, 100).then(
      (c) => live && setMaps(c),
      () => live && setMaps([]),
    );
    return () => {
      live = false;
    };
  }, [projectId, reload, project?.mapsSchedule?.on]);
  const [sheetFor, setSheetFor] = React.useState<string | null>(null);
  // "location": the panel opens on the keyword's Location box (from the banner's "Review keyword" or a "Missing location" flag).
  const [sheetFocus, setSheetFocus] = React.useState<"location" | null>(null);
  const openSheet = React.useCallback((id: string, focus: "location" | null = null) => {
    setSheetFocus(focus);
    setSheetFor(id);
  }, []);
  const openLocation = React.useCallback((id: string) => openSheet(id, "location"), [openSheet]);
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
  // Rows ticked on another client, or no longer tracked, never count.
  React.useEffect(() => {
    setSelected(new Set());
    setSetLocationOpen(false);
    setNote(null);
  }, [projectId]);
  const shownIdsRef = React.useRef<string[]>([]);
  const toggle = React.useCallback((id: string) => setSelected((s) => (s.has(id) ? new Set([...s].filter((x) => x !== id)) : new Set([...s, id]))), []);
  const setAll = React.useCallback((on: boolean) => setSelected(on ? new Set(shownIdsRef.current) : new Set()), []);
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
  const [trends, setTrends] = React.useState<Map<string, { values: number[]; at: number[] }>>(new Map());
  React.useEffect(() => {
    if (!tracked || !own || checks === null) return;
    let live = true;
    void (async () => {
      const next = new Map<string, { values: number[]; at: number[] }>();
      await Promise.all(
        tracked.map(async (k) => {
          try {
            const pts = (await competitorPositions(projectId, k.query, [own], 60)).filter((pt) => typeof pt.positions[own] === "number").slice(-14);
            next.set(k.id, { values: pts.map((pt) => pt.positions[own] as number), at: pts.map((pt) => pt.checkedAt) });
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

  const rows: Row[] = React.useMemo(() => {
    const id = project ? mapsIdentity(project, projectDomain(project)) : null;
    const list = (tracked ?? [])
      .filter((k) => matchesBy(k, by))
      .map((k) => {
        const mc = maps.length ? checkFor(maps, k, project?.rankSchedule?.device) : null;
        return {
          k,
          ...(summaries.get(k.id) ?? { s: null, source: "none" as const }),
          g: checks ? checkFor(checks, k, project?.rankSchedule?.device) : null,
          own: project ? projectDomain(project) : undefined,
          project,
          f: finder.length ? checkFor(finder, k, project?.rankSchedule?.device) : null,
          vol: volumeFor(volumes?.volumes, k),
          trend: trends.get(k.id)?.values,
          trendAt: trends.get(k.id)?.at,
          mc,
          mp: id ? mapsPositionRead(mc, id) : null,
          ...keywordServiceOf(k, services ?? []),
          place: placeOf(project, k),
          placeShown: null as string | null,
        };
      });
    // Where most keywords are checked is said once above the table; a row names its place only when it differs.
    const common = mostCommon(list.map((r) => r.place));
    const order = serviceOrder(services ?? []);
    return list
      .map((r) => ({ ...r, placeShown: r.place === common ? null : r.place }))
      .sort(
        (a, b) =>
          order(a.service) - order(b.service) ||
          a.service.localeCompare(b.service) ||
          Number(b.main) - Number(a.main) ||
          (a.k.tier === "money" ? 0 : 1) - (b.k.tier === "money" ? 0 : 1) ||
          a.k.query.localeCompare(b.k.query),
      );
  }, [tracked, summaries, by, checks, project, volumes, finder, trends, maps, services]);
  const commonPlace = React.useMemo(() => mostCommon(rows.map((r) => r.place)), [rows]);

  const shownRows = attentionOnly ? rows.filter((r) => attentionScore(r) > 0) : rows;
  shownIdsRef.current = shownRows.map((r) => r.k.id);
  const columns = React.useMemo(
    () => makeColumns(openLocation, { ids: selected, toggle }),
    [openLocation, selected, toggle],
  );

  if (!tracked) return null;
  const claude = tracked.filter((k) => k.createdBy === "claude").length;
  const lastCheck = (checks ?? []).reduce((m, c) => Math.max(m, c.checkedAt), 0);
  const noPlace = tracked.filter((k) => !!unschedulable(k)).sort((a, b) => (a.tier === "money" ? 0 : 1) - (b.tier === "money" ? 0 : 1) || a.query.localeCompare(b.query));
  const ready = tracked.length - noPlace.length;
  const shown = shownRows;
  const def = project ? clientKeywordLocation(project) : null;
  const noLocation = tracked.filter((k) => !k.location);
  const picked = tracked.filter((k) => selected.has(k.id));
  async function applyDefault() {
    if (!def || !noLocation.length) return;
    const now = Date.now();
    await db.transaction("rw", db.trackedKeyword, async () => {
      for (const k of noLocation) await db.trackedKeyword.update(k.id, { location: def.location, updatedAt: now });
    });
    setNote(`${noLocation.length} keyword${noLocation.length === 1 ? " is" : "s are"} now checked in ${locationLabel(def.location)}.`);
  }
  const needAttention = rows.filter((r) => attentionScore(r) > 0).length;
  const q = cardSearch.trim().toLowerCase();
  const cardRows = q ? shown.filter((r) => `${r.k.query} ${r.k.pageUrl ?? ""} ${(r.k.tags ?? []).join(" ")}`.toLowerCase().includes(q)) : shown;
  // What runs on its own, and its monthly total (the Tracking setup tab's numbers).
  const googleOn = !!project?.rankSchedule && project.rankSchedule.cadence !== "off";
  const mapsOwn = normalizeMapsSchedule(project?.mapsSchedule).cadence;
  const finderOwn = normalizeFinderSchedule(project?.finderSchedule).cadence;
  const gridOn = project ? gridSchedule(project.mapGrid).length : 0;
  const others = [
    project?.mapsSchedule?.on && (googleOn || mapsOwn) ? `map pack ${mapsOwn ? scheduleText({ cadence: mapsOwn }).toLowerCase() : "with Google"}` : null,
    project?.finderSchedule?.on && (googleOn || finderOwn) ? `Local Finder ${finderOwn ? scheduleText({ cadence: finderOwn }).toLowerCase() : "with Google"}` : null,
    gridOn ? `map grid ${gridOn} keyword${gridOn === 1 ? "" : "s"}` : null,
  ].filter((x): x is string => !!x);
  const total = project ? trackingMonthlyCost(project, tracked).usd : 0;
  const anyAuto = googleOn || others.length > 0 || !!project?.keywordVolumes?.on || !!project?.reportShots?.on;
  const canCheck = googleOn || (!!project?.mapsSchedule?.on && !!mapsOwn) || (!!project?.finderSchedule?.on && !!finderOwn);

  const attentionButton = tracked.length > 0 && (
    <Button size="sm" variant={attentionOnly ? "default" : "outline"} onClick={() => setAttentionOnly((v) => !v)} aria-pressed={attentionOnly} title="Only the keywords with something in the Attention column">
      <TriangleAlert className="h-3.5 w-3.5" aria-hidden />
      Needs attention{needAttention ? ` (${needAttention})` : ""}
    </Button>
  );
  const toolbar = (
    <div className="flex flex-wrap items-center gap-2">
      {tracked.length > 0 && <ByFilterSwitch size="sm" value={by} onChange={setBy} counts={{ claude, total: tracked.length }} />}
      {attentionButton}
      {wide && tracked.length > 0 && (
        <Button size="sm" variant="ghost" onClick={() => setAll(!(shown.length > 0 && shown.every((r) => selected.has(r.k.id))))}>
          {shown.length > 0 && shown.every((r) => selected.has(r.k.id)) ? "Untick all" : "Tick all"}
        </Button>
      )}
      {wide && tracked.length > 0 && (
        <Button size="sm" variant={setLocationOpen ? "default" : "outline"} disabled={!picked.length} onClick={() => setSetLocationOpen((v) => !v)} title={picked.length ? undefined : "Tick keywords in the table first"}>
          Set location…{picked.length ? ` (${picked.length})` : ""}
        </Button>
      )}
      {canCheck && tracked.length > 0 && <CheckNow projectId={projectId} onChecked={() => setReload((n) => n + 1)} />}
    </div>
  );

  return (
    <section className="min-w-0 space-y-3">
      {/* ---- Three cards: how many are tracked and ready, the latest Google check, the automatic checks ---- */}
      <div className="grid gap-3 sm:grid-cols-3">
        <HeaderStat label="Tracked keywords">
          {tracked.length}
          <span className={cn("block text-xs font-normal", noPlace.length ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground")}>
            {tracked.length ? `${ready} ready${noPlace.length ? ` · ${noPlace.length} need${noPlace.length === 1 ? "s" : ""} a location` : ""}` : "star one on Compare around a date, or ask Claude to track one"}
          </span>
        </HeaderStat>
        <HeaderStat label="Latest Google check">
          {lastCheck ? ago(lastCheck) : "none yet"}
          <span className="block text-xs font-normal text-muted-foreground">{lastCheck > 0 ? new Date(lastCheck).toLocaleString() : "nothing has been checked on Google"}</span>
        </HeaderStat>
        <HeaderStat label="Automatic checks">
          {scheduleText(project?.rankSchedule)}
          <span className="block text-xs font-normal text-muted-foreground">
            {anyAuto ? `${others.length ? `${others.join(" · ")} · ` : ""}about ${money(total)} a month` : "nothing is checked or spent on a schedule"}
            {" · "}
            <button type="button" className="font-medium text-primary underline-offset-2 hover:underline" onClick={onOpenSetup}>
              Set up tracking →
            </button>
          </span>
        </HeaderStat>
      </div>

      {/* ---- Keywords without a location: every automatic check skips them ---- */}
      {noPlace.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200" role="status">
          <MapPinOff className="h-4 w-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">
            {noPlace.length === 1 ? "1 keyword needs a location. It will be skipped by automatic checks." : `${noPlace.length} keywords need a location. They will be skipped by automatic checks.`}
            {noPlace.length === 1 && <span className="text-xs opacity-80"> ({noPlace[0].query})</span>}
          </span>
          {def && noLocation.length > 0 ? (
            <Button size="sm" onClick={() => void applyDefault()} title={def.fromAddress ? "From the business address (Client → Location)" : "The client's keyword location (Client → Location)"}>
              Use {locationLabel(def.location)} for {noLocation.length} keyword{noLocation.length === 1 ? "" : "s"}
            </Button>
          ) : (
            !def && (
              <Button size="sm" variant="outline" className="bg-background" onClick={() => setView("client") && setScreenTab("location")}>
                Set the client's keyword location
              </Button>
            )
          )}
          <Button size="sm" variant="outline" className="bg-background" onClick={() => openSheet(noPlace[0].id, "location")}>
            Review keyword{noPlace.length > 1 ? ` (${noPlace[0].query})` : ""}
          </Button>
          {noPlace.length > 1 && !attentionOnly && (
            <Button size="sm" variant="ghost" onClick={() => setAttentionOnly(true)}>
              Show them
            </Button>
          )}
        </div>
      )}
      {note && (
        <p className="text-xs text-emerald-700 dark:text-emerald-300" role="status">
          {note}
        </p>
      )}
      {setLocationOpen && project && picked.length > 0 && (
        <SetLocationPanel
          project={project}
          keywords={picked}
          onCancel={() => setSetLocationOpen(false)}
          onDone={(msg) => {
            setNote(msg);
            setSetLocationOpen(false);
            setSelected(new Set());
          }}
        />
      )}
      {checksError && <p className="text-[11px] text-muted-foreground">Google checks couldn't be read: {checksError}</p>}
      {commonPlace && rows.length > 1 && (
        <p className="text-xs text-muted-foreground">
          {rows.every((r) => r.placeShown == null) ? "All" : "Most"} checked in <span className="font-medium text-foreground">{commonPlace.replace(" · from ", ", from ")}</span>
          {rows.some((r) => r.placeShown != null) ? "; a row says so when it differs." : "."} <span className="text-amber-500">★</span> main keyword ·{" "}
          <span className="text-violet-500/70">✦</span> added by Claude
        </p>
      )}

      {tracked.length > 0 &&
        (wide ? (
          // Sized to the rows (up to a cap), so two keywords do not sit in a tall empty box.
          <div style={{ height: `min(${130 + Math.max(shown.length, 1) * ROW_H + new Set(shown.map((r) => r.service)).size * 34}px, 56rem, 82vh)` }}>
            <DataTable<Row>
              data={shown}
              columns={columns}
              getRowId={(r) => r.k.id}
              searchText={(r) => `${r.k.query} ${r.k.pageUrl ?? ""} ${(r.k.tags ?? []).join(" ")}`}
              searchPlaceholder="Filter tracked keywords…"
              exportName="ranklens-tracked-keywords"
              totalCount={tracked.length}
              rowHeight={ROW_H}
              groupBy={{ key: (r) => r.service, heading: (name, rs) => `${name} · ${rs.length}` }}
              highlightRowId={focusId}
              onRowClick={(r) => openSheet(r.k.id)}
              toolbarLeft={toolbar}
            />
          </div>
        ) : (
          <div className="space-y-2">
            {toolbar}
            <input
              value={cardSearch}
              onChange={(e) => setCardSearch(e.target.value)}
              placeholder="Filter tracked keywords…"
              aria-label="Filter tracked keywords"
              className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            <ul className="space-y-2">
              {cardRows.map((r, i) => (
                <React.Fragment key={r.k.id}>
                  {r.service !== cardRows[i - 1]?.service && <li className="px-1 pt-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{r.service}</li>}
                  <KeywordCard r={r} onOpen={() => openSheet(r.k.id)} onLocation={openLocation} />
                </React.Fragment>
              ))}
            </ul>
            {cardRows.length === 0 && <p className="text-sm text-muted-foreground">{q ? `No tracked keyword matches “${cardSearch}”.` : "Nothing needs attention."}</p>}
          </div>
        ))}
      {attentionOnly && shown.length === 0 && wide && <p className="text-sm text-muted-foreground">Nothing needs attention.</p>}
      <p className="text-xs text-muted-foreground">Google check = a position at one moment. GSC avg = Search Console's average over 7 days. Click a row to open the keyword.</p>
      {project && (
        <CompetitorsSheet
          open={!!sheetFor}
          onOpenChange={(v) => !v && (setSheetFor(null), setSheetFocus(null))}
          project={project}
          keyword={tracked.find((k) => k.id === sheetFor) ?? null}
          focus={sheetFocus}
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
