// ---------------------------------------------------------------------------
// Tracked keywords — the SERP Tracker's Keywords tab (docs/PROMPT-SERP-TRACKER-REDESIGN.md): three cards (tracked keywords and how
// many are ready, the latest SERP check, the automatic checks with "Set up tracking →"), a banner for keywords with no location,
// and one row per tracked keyword: where it ranks on Google (the paid check, "SERP check"), its own Google Maps position from the
// map check with the 3-pack under it ("Maps"), Search Console's 7-day average (free, Google's own data, said as such) and what needs
// attention. Searches and worth, competitors, the More businesses rank and the rest are in the Columns menu. A row opens the keyword's panel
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
import { ArrowDown, ArrowUp, ChevronRight, LineChart, MapPinOff, TriangleAlert } from "lucide-react";
import { db, type Project, type TrackedKeyword } from "@/lib/db";
import { confirmedHome, resolveCheckPoint } from "@/lib/serp/point";
import { addDays, keywordHistory, useLiveGsc } from "@/lib/gsc/live";
import { summarizeTracked, type TrackedSummary } from "@/lib/rank/trackedPositions";
import { rosterKey } from "@/lib/rank/types";
import { keywordState } from "@/lib/rank/keywordState";
import { useScheduledKeys } from "@/components/KeywordStateChip";
import { useAiBoxKeys } from "@/components/useAiBoxKeys";
import { useFocusRecord } from "@/lib/recordNav";
import { ByFilterSwitch, ClaudeBadge, EvidenceLine, matchesBy, type ByFilter } from "@/components/Provenance";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { checkFor, checkOnDevice, competitorPositions, latestChecks, latestFinderChecks, latestMapsChecks, type MarketCheck } from "@/lib/market/client";
import { finderPositionOf } from "@/lib/market/competitorsView";
import { positionOf } from "@/lib/rank/competitors";
import { keywordDevices, scheduleText, unschedulable, type CheckDevice } from "@/lib/rank/schedule";
import { normalizeMapsSchedule } from "@/lib/rank/mapsSchedule";
import { normalizeFinderSchedule } from "@/lib/rank/finderSchedule";
import { gridSchedule } from "@/lib/grid/schedule";
import { trackingMonthlyCost } from "@/lib/rank/trackingCost";
import { mapsIdentity, mapsPositionRead, type MapsRead } from "@/lib/rank/mapsPosition";
import { deeperDepth, findState } from "@/lib/rank/findState";
import { matchDomainInItems } from "@/lib/serp/serpCheck";
import type { SerpResultItem } from "@/lib/serp/types";
import { MiniSpark } from "@/views/rank/columns";
import { dateWords, posText } from "@/lib/charts/chartMath";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Chip, chipVariants } from "@/components/ui/chip";
import { MoveMark } from "@/components/ui/move";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { SearchInput } from "@/components/ui/toolbar";
import { TableFrame } from "@/components/ui/table-frame";
import { COL_W, ROW_H, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtAgo, fmtDate, fmtMoney, fmtDateTime } from "@/lib/ui/format";
import { depthNoteOf } from "@/lib/rank/depthAutoView";
import { lsaOf } from "@/lib/serp/lsa";
import { projectDomain } from "@/lib/projectDomain";
import { CheckNow } from "@/views/rank/CheckNow";
import { SetLocationPanel } from "@/views/rank/KeywordLocation";
import { clientKeywordLocation } from "@/lib/rank/keywordLocation";
import { locationLabel } from "@/lib/serp/location";
import { keywordServiceOf, serviceOrder } from "@/lib/rank/keywordService";
import { useAppState } from "@/store/appState";
import { KeywordLink } from "@/views/keyword/KeywordLink";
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
  /** The latest SERP check for this keyword (server market store), and the client's domain. */
  g?: MarketCheck | null;
  own?: string;
  /** The latest "More businesses" check (the list behind the 3-pack) for this keyword, when that switch is on. */
  f?: MarketCheck | null;
  /** Its searches a month in its own city, and what #1 is worth (phase D). */
  vol?: VolumeRow;
  /** For where the keyword is checked from (the shop's pin, its own point). */
  project?: Project;
  /** The client's positions in this keyword's stored SERP checks, oldest first (the trend line), and when each check ran. */
  trend?: number[];
  trendAt?: number[];
  /** The devices it is checked on (a computer, a phone, or both), and each device's own latest check and trend: never mixed. */
  devs: CheckDevice[];
  gBy: Record<CheckDevice, MarketCheck | null>;
  trendBy: Record<CheckDevice, { values: number[]; at: number[] } | undefined>;
  /** The latest Google Maps check for this keyword (read 100 deep) and the client's own place in it. */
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
      <MoveMark places={d} />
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
function Attention({ r, onLocation, onPages }: { r: Row; onLocation?: (id: string) => void; onPages?: (id: string) => void }) {
  const loc = locationProblem(r.k);
  const s = r.s;
  const target = r.k.pageUrl;
  const flags = hasDays(s) && (s.cannibalization || s.urlSwaps.length > 0);
  if (!loc && !flags) return <span className="text-muted-foreground">{hasDays(s) ? "none" : "—"}</span>;
  const top = hasDays(s) ? s.byUrl.slice(0, 3).map((u) => `${pathOf(u.page)} · #${fmtPos(u.position)} · ${fmtInt(u.impressions)} impr${u.isTarget ? " (target)" : ""}`).join("\n") : undefined;
  return (
    <div className="flex flex-wrap items-center gap-1 text-[11px]" title={top}>
      {loc && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onLocation?.(r.k.id);
          }}
          className={cn(chipVariants({ variant: "warning" }), "hover:underline")}
          title="Automatic checks skip a keyword without a readable location. Click to set it."
        >
          <MapPinOff className="h-3 w-3" aria-hidden />
          {loc}
        </button>
      )}
      {hasDays(s) && s.cannibalization && (
        // Still a history worth seeing, but not today's problem: muted once the target ranks again. A click shows the pages.
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onPages?.(r.k.id);
          }}
          className={cn(chipVariants({ variant: s.targetRanksNow ? "neutral" : "warning" }), "hover:underline")}
          title={`A page other than the target was the top page on ${s.daysOffTarget} of the ${s.daysWithPages} days with data. Click to see the pages.`}
        >
          <TriangleAlert className="h-3 w-3" aria-hidden />
          {target && s.targetPosition == null ? "Target not ranking" : `Wrong page · ${s.daysOffTarget}/${s.daysWithPages} days`}
        </button>
      )}
      {hasDays(s) && s.cannibalization && s.targetRanksNow && <Chip variant="good">target ranks now</Chip>}
      {hasDays(s) && s.urlSwaps.length > 0 && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onPages?.(r.k.id);
          }}
          className={cn(chipVariants({ variant: "neutral" }), "hover:underline")}
          title="Days Google's top page for this keyword changed. Click to see each one."
        >
          {s.urlSwaps.length} URL swap{s.urlSwaps.length === 1 ? "" : "s"}
        </button>
      )}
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
        <span className={cn("inline-flex items-center text-[11px]", delta > 0 ? "text-good" : "text-bad")} title="vs the 7 days before">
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
/** The client's position in one device's latest check, or null (not in the results read, or not checked on it). */
const devicePos = (r: Row, device: CheckDevice) => (r.gBy[device] && r.own ? positionOf(r.gBy[device]!.items, r.own) ?? null : null);
/** Places the phone is below the computer (negative: the phone is higher), when both found the client; null otherwise. */
const phoneGap = (r: Row): number | null => {
  const d = devicePos(r, "desktop");
  const m = devicePos(r, "mobile");
  return d != null && m != null ? m - d : null;
};
/** Where this keyword is not found (lib/rank/findState.ts): Google read N deep, Maps read 100. */
const findOf = (r: Row) =>
  findState({
    google: r.g ? { position: googlePos(r), depth: r.g.depth } : null,
    maps: r.mp ? { position: r.mp.position, depth: r.mp.depth } : null,
    notIn100: r.k.depthAuto?.kind === "gone",
  });
const finderPos = (r: Row) =>
  r.f && (r.own || r.project)
    ? finderPositionOf(r.f.items, r.own ?? "", r.project?.business?.gmbName ? [r.project.business.gmbName] : [r.project?.name ?? ""], r.project ? confirmedHome(r.project)?.cid : null) ?? null
    : null;

// ---- the cells, shared by the table and the phone cards ------------------------------------------------------------------------------

const DEVICE_WORD: Record<CheckDevice, string> = { desktop: "Computer", mobile: "Phone" };

/** The SERP cell: the keyword's one check, or (`device`) that device's own check, with its own trend. */
function GoogleCell({ r, inCard = false, device }: { r: Row; inCard?: boolean; device?: CheckDevice }) {
  const { own, project } = r;
  const g = device ? r.gBy[device] : r.g;
  const tr = device ? r.trendBy[device] : r.trend && { values: r.trend, at: r.trendAt ?? [] };
  if (!g) return <span className="text-[11px] text-muted-foreground" title={device && !r.devs.includes(device) ? `This keyword is not checked on a ${DEVICE_WORD[device].toLowerCase()}` : undefined}>{device && !r.devs.includes(device) ? "—" : "not checked"}</span>;
  const now = own ? positionOf(g.items, own) : null;
  const before = g.previous && own ? positionOf(g.previous.items, own) : undefined;
  const lsa = lsaOf(g.items, own, project?.business ? { phone: project.business.telephone, name: project.business.gmbName } : undefined);
  return (
    <div className="text-xs" title={`${g.location} · ${g.device === "mobile" ? "phone" : "computer"} · ${fmtDateTime(g.checkedAt)} (${g.source})`}>
      {/* A flex row ignores the column's text-right: in the table it is pushed right, to line up with the date under it. */}
      <div className={cn("flex items-center gap-2", !inCard && "justify-end")}>
        <Moved now={now} before={before} depth={g.depth} />
        {/* Two device columns side by side have no room for a mini chart each: the keyword's chart draws both lines. */}
        {tr && tr.values.length > 1 && (!device || inCard) && <MiniSpark values={tr.values} labels={tr.at.map((t) => dateWords(t, { time: true }))} name={device ? `${DEVICE_WORD[device]} SERP check` : "SERP check"} format={(v) => posText(v, 0)} />}
      </div>
      {/* Two device columns side by side: the day only (the time is in the hover), so each fits its column. */}
      <div className="text-[11px] text-muted-foreground">{device && !inCard ? fmtDate(g.checkedAt) : `checked ${fmtDateTime(g.checkedAt)}`}</div>
      {lsa.shown && (
        <div className="mt-0.5">
          <Chip variant={lsa.mineRuns ? "good" : "warning"} title={lsa.text}>
            Ads {lsa.advertisers.length || ""}
          </Chip>
        </div>
      )}
    </div>
  );
}

/** Where the client is in the map pack in the latest SERP check: its position, "not in pack", or nothing shown. */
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

/** The 3-pack on the Google results page, from the latest SERP check: "#2", "Not in pack", "No pack shown". */
function PackCell({ r }: { r: Row }) {
  const m = mapPack(r);
  if (!m) return <span className="text-[11px] text-muted-foreground">—</span>;
  if (m.pos != null) return <span className="text-sm font-medium tabular-nums text-good">#{m.pos}</span>;
  return <span className={cn("text-[11px]", m.shown ? "text-warning" : "text-muted-foreground")}>{m.shown ? "Not in pack" : "No pack shown"}</span>;
}

/**
 * The client's own place on Google Maps, from the latest Google Maps check (read 100 deep): "#14" with its move
 * since the map check before, or "Not in top 100". Under it, the 3-pack from the SERP check. Without a map check: the 3-pack alone,
 * as before.
 */
function MapsCell({ r }: { r: Row }) {
  const mp = r.mp;
  if (!mp) return <PackCell r={r} />;
  const m = mapPack(r);
  const pack = m ? (m.pos != null ? `3-pack #${m.pos}` : m.shown ? "Not in 3-pack" : "No 3-pack shown") : null;
  return (
    <div className="text-xs" title={`Your place on Google Maps (read ${mp.depth} deep${r.mc ? `, ${r.mc.location}` : ""}), ${fmtDateTime(mp.checkedAt)}. The 3-pack line is from the SERP check.`}>
      {mp.position != null ? (
        <span className="text-sm font-medium">
          <Moved now={mp.position} before={mp.previous} depth={mp.depth} />
        </span>
      ) : (
        <span className="text-warning">
          Not in top {mp.depth}
          {mp.previous != null && <span className="ml-0.5 text-[11px] text-bad">(was #{mp.previous})</span>}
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
      {r.s && r.s.latestPosition != null && <div className="text-[11px] text-muted-foreground">{fmtInt(r.s.clicks)} clicks</div>}
    </div>
  );
}

function SearchesCell({ r }: { r: Row }) {
  const v = r.vol;
  if (!v) return <span className="text-[11px] text-muted-foreground" title="Keyword volumes is off, or has not been answered yet">—</span>;
  if (v.volume == null) return <span className="text-[11px] text-muted-foreground" title={`Google Ads has no number for this keyword, not even for ${v.area}`}>no data</span>;
  return (
    <div className="text-xs" title={`Google Ads searches a month for ${v.areaName}, ${fmtDateTime(v.fetchedAt)}${v.level !== "city" ? `. The city had no number, so this is the ${v.level}'s: far more than the city alone.` : ""}${v.worth != null ? ` Worth: an estimate: ${fmtInt(v.volume)} searches × 28% of clicks at #1 × the Google Ads CPC of ${fmtMoney(v.cpc)}. For ordering keywords by value, not a forecast.` : ""}`}>
      <span className="tabular-nums">{fmtInt(v.volume)}</span>
      {/* The city is the keyword's own place, said above the table; a row names the area only when Google had no number for the city. */}
      {(v.worth != null || v.level !== "city") && (
        <div className={cn("text-[11px]", v.level === "city" ? "text-muted-foreground" : "font-medium text-warning")}>
          {v.worth != null ? `worth ${fmtMoney(v.worth)} at #1` : `${v.area} (${v.level})`}
        </div>
      )}
    </div>
  );
}

function CompetitorsCell({ r, onOpen }: { r: Row; onOpen?: (id: string) => void }) {
  const list = r.k.competitors ?? [];
  if (!list.length)
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onOpen?.(r.k.id);
        }}
        className="text-xs font-medium text-primary hover:underline"
        title="Open the keyword to choose its competitors"
      >
        Choose…
      </button>
    );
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

function makeColumns(onLocation: (id: string) => void, onOpen: (id: string) => void, sel: Selection, onPages: (id: string) => void, split: boolean): ColumnDef<Row, unknown>[] {
  const extra: ColumnDef<Row, unknown>[] = [
    {
      id: "select",
      size: COL_W.narrow,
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
    ...(["desktop", "mobile"] as const).map(
      (device): ColumnDef<Row, unknown> => ({
        id: `google-${device}`,
        header: DEVICE_WORD[device],
        size: COL_W.number,
        accessorFn: (r) => (r.gBy[device] && r.own ? devicePos(r, device) ?? 999 : 1000),
        cell: ({ row }) => <GoogleCell r={row.original} device={device} />,
        meta: { label: `${DEVICE_WORD[device]} SERP (Google results on a ${DEVICE_WORD[device].toLowerCase()}: a position at one moment, paid)`, align: "right", exportValue: (r: Row) => devicePos(r, device) ?? undefined } satisfies ColumnMetaRL,
      }),
    ),
    {
      id: "gap",
      header: "Phone gap",
      size: COL_W.narrow,
      // Sorted by how far apart the two are (either way); keywords without both readings last.
      accessorFn: (r) => {
        const g = phoneGap(r);
        return g == null ? -1 : Math.abs(g);
      },
      cell: ({ row }) => {
        const g = phoneGap(row.original);
        if (g == null) return <span className="text-[11px] text-muted-foreground" title="Needs a computer check and a phone check that both found the client">—</span>;
        return g === 0 ? (
          <span className="text-xs text-muted-foreground">same</span>
        ) : (
          <span className={cn("text-xs tabular-nums", g > 0 ? "text-warning" : "text-good")} title={g > 0 ? `${g} place${g === 1 ? "" : "s"} lower on a phone` : `${-g} place${g === -1 ? "" : "s"} higher on a phone`}>
            {g > 0 ? `−${g}` : `+${-g}`}
          </span>
        );
      },
      meta: { label: "Phone vs computer (the gap between the two positions: sort to find the biggest)", align: "right", exportValue: (r: Row) => phoneGap(r) ?? undefined } satisfies ColumnMetaRL,
    },
    {
      id: "google",
      header: "SERP",
      size: COL_W.status,
      accessorFn: (r) => (r.g && r.own ? googlePos(r) ?? 999 : 1000),
      cell: ({ row }) => <GoogleCell r={row.original} />,
      meta: { label: "SERP (Google results: a position at one moment, paid)", align: "right", exportValue: (r: Row) => googlePos(r) ?? undefined } satisfies ColumnMetaRL,
    },
    {
      id: "maps",
      header: "Google Maps",
      size: COL_W.status,
      accessorFn: mapsSort,
      cell: ({ row }) => <MapsCell r={row.original} />,
      meta: { label: "Maps (your Google Maps place, with the 3-pack under it)", align: "right", exportValue: (r: Row) => r.mp?.position ?? undefined } satisfies ColumnMetaRL,
    },
    {
      id: "pack",
      header: "3-pack",
      size: COL_W.number,
      accessorFn: (r) => (r.g ? mapPos(r) ?? 99 : 1000),
      cell: ({ row }) => <PackCell r={row.original} />,
      meta: { label: "3-pack (latest SERP check)", align: "right", defaultHidden: true, exportValue: (r: Row) => mapPos(r) ?? undefined } satisfies ColumnMetaRL,
    },
    {
      id: "attention",
      header: "Attention",
      size: COL_W.text,
      accessorFn: attentionScore,
      cell: ({ row }) => <Attention r={row.original} onLocation={onLocation} onPages={onPages} />,
      meta: { label: "Attention (wrong page, URL swaps, missing location)", exportValue: (r: Row) => attentionText(r) || undefined } satisfies ColumnMetaRL,
    },
    {
      id: "finder",
      header: "More businesses",
      size: COL_W.number,
      accessorFn: (r) => (r.f && (r.own || r.project) ? finderPos(r) ?? 999 : 1000),
      cell: ({ row }) => {
        const { f, own, project } = row.original;
        if (!f) return <span className="text-[11px] text-muted-foreground" title="More businesses checks are off, or have not run yet">—</span>;
        const names = [project?.business?.gmbName, project?.name].filter((n): n is string => !!n);
        const cid = project ? confirmedHome(project)?.cid : null;
        const now = own || cid ? finderPositionOf(f.items, own ?? "", names, cid) : null;
        const before = f.previous && (own || cid) ? finderPositionOf(f.previous.items, own ?? "", names, cid) : undefined;
        return (
          <div className="text-xs" title={`The "More businesses" list behind Google's 3-pack · ${f.location} · ${fmtDateTime(f.checkedAt)}`}>
            <Moved now={now} before={before} depth={f.depth} />
            {/* The date is under the SERP check already: a row says its own only when it is another day. */}
            {(!row.original.g || fmtDateTime(row.original.g.checkedAt) !== fmtDateTime(f.checkedAt)) && <div className="text-[11px] text-muted-foreground">{fmtDateTime(f.checkedAt)}</div>}
          </div>
        );
      },
      meta: { label: "More businesses rank (the list behind Google's 3-pack)", align: "right", defaultHidden: true, exportValue: (r: Row) => finderPos(r) ?? undefined } satisfies ColumnMetaRL,
    },
    {
      id: "competitors",
      header: "Competitors",
      size: COL_W.status,
      accessorFn: (r) => (r.k.competitors ?? []).map((c) => c.domain).join(" "),
      cell: ({ row }) => <CompetitorsCell r={row.original} onOpen={onOpen} />,
      meta: { label: "Competitors (chosen, and the best placed)", filterType: "text", defaultHidden: true } satisfies ColumnMetaRL,
    },
    {
      id: "searches",
      header: "Searches a month",
      size: COL_W.status,
      accessorFn: (r) => r.vol?.volume ?? -1,
      cell: ({ row }) => <SearchesCell r={row.original} />,
      meta: { label: "Searches a month (in the keyword's own city) and what #1 is worth", align: "right", defaultHidden: true, exportValue: (r: Row) => r.vol?.volume ?? undefined } satisfies ColumnMetaRL,
    },
    {
      id: "worth",
      header: "Worth / mo",
      size: COL_W.number,
      accessorFn: (r) => r.vol?.worth ?? -1,
      cell: ({ row }) => {
        const v = row.original.vol;
        if (!v || v.worth == null) return <span className="text-[11px] text-muted-foreground">—</span>;
        return <span className="tabular-nums">{fmtMoney(v.worth)}</span>;
      },
      meta: { label: "Worth a month at #1 (estimate)", align: "right", defaultHidden: true, exportValue: (r: Row) => r.vol?.worth ?? undefined } satisfies ColumnMetaRL,
    },
    {
      id: "open",
      header: "",
      size: COL_W.narrow,
      accessorFn: () => 0,
      enableSorting: false,
      // The full Keyword page (a real link: Cmd/Ctrl+click opens it in a new tab); a click on the rest of the row opens the quick view (the sheet).
      cell: ({ row }) => (
        <KeywordLink query={row.original.k.query} className="inline-flex items-center text-primary hover:underline" title="Open the keyword page: everything about it on one screen">
          <ChevronRight className="h-4 w-4" aria-hidden />
          <span className="sr-only">Open the keyword page</span>
        </KeywordLink>
      ),
      meta: { label: "Open the keyword page", exportSkip: true } satisfies ColumnMetaRL,
    },
  ];
  const all = [...extra, ...COLUMNS];
  // When any keyword is checked on both devices the one SERP column becomes Computer and Phone side by side, with the gap between them.
  const order = split ? COUNT_FIRST.flatMap((id) => (id === "google" ? ["google-desktop", "google-mobile", "gap"] : [id])) : COUNT_FIRST;
  // Two device columns and the gap make the table wider: the keyword column gives up the room (its text truncates, the hover has it all).
  return order
    .map((id) => all.find((c) => c.id === id))
    .filter((c): c is ColumnDef<Row, unknown> => !!c)
    .map((c) => (split && c.id === "keyword" ? { ...c, size: COL_W.text } : c));
}

const COLUMNS: ColumnDef<Row, unknown>[] = [
  {
    id: "keyword",
    header: "Keyword / target page",
    size: COL_W.primary,
    accessorFn: (r) => r.k.query,
    cell: ({ row }) => <KeywordCell r={row.original} />,
    meta: { label: "Keyword / target page", filterType: "text" } satisfies ColumnMetaRL,
  },
  {
    id: "target",
    header: "Target page",
    size: COL_W.text,
    accessorFn: (r) => r.k.pageUrl ?? "",
    cell: ({ row }) => (
      <div className="min-w-0 text-xs">
        <div className="truncate" title={row.original.k.pageUrl}>
          {pathOf(row.original.k.pageUrl)}
        </div>
        {row.original.s?.targetPosition != null && <div className="text-muted-foreground">ranks #{fmtPos(row.original.s.targetPosition)}</div>}
      </div>
    ),
    meta: { label: "Target page", filterType: "text", defaultHidden: true } satisfies ColumnMetaRL,
  },
  {
    id: "position",
    header: "GSC avg · 7d",
    size: COL_W.number,
    accessorFn: (r) => r.s?.latestPosition ?? 999,
    cell: ({ row }) => <SearchConsoleCell r={row.original} />,
    meta: { label: "GSC avg · 7d (Search Console's average position, free)", align: "right", exportValue: (r: Row) => r.s?.latestPosition ?? undefined } satisfies ColumnMetaRL,
  },
  {
    id: "avg",
    header: "28-day avg",
    size: COL_W.number,
    accessorFn: (r) => r.s?.avgPosition ?? 999,
    cell: ({ row }) => (row.original.s?.avgPosition != null ? fmtPos(row.original.s.avgPosition) : "—"),
    meta: { label: "Search Console 28-day average", align: "right", defaultHidden: true, exportValue: (r: Row) => r.s?.avgPosition ?? undefined } satisfies ColumnMetaRL,
  },
  {
    id: "clicks",
    header: "Clicks",
    size: COL_W.number,
    accessorFn: (r) => r.s?.clicks ?? 0,
    cell: ({ row }) => (row.original.s ? fmtInt(row.original.s.clicks) : "—"),
    meta: { label: "Clicks (28 days)", align: "right", defaultHidden: true } satisfies ColumnMetaRL,
  },
  {
    id: "ranking",
    header: "Ranking now (7 d)",
    size: COL_W.text,
    accessorFn: (r) => r.s?.recentRankingUrl ?? "",
    cell: ({ row }) => {
      const s = row.original.s;
      const now = s?.recentRankingUrl ?? null;
      const share = now ? s?.byUrl.find((u) => u.page === now) : undefined;
      const offTarget = !!now && !!row.original.k.pageUrl && !s?.targetRanksNow;
      return (
        <div className="min-w-0 text-xs" title={s?.rankingUrl && s.rankingUrl !== now ? `Over all 28 days: ${s.rankingUrl}` : now ?? ""}>
          <div className={cn("truncate", offTarget && "text-warning")}>{pathOf(now)}</div>
          {share && <div className="text-muted-foreground">#{fmtPos(share.position)} over 28 d</div>}
        </div>
      );
    },
    meta: { label: "Page ranking now (last 7 days)", filterType: "text", defaultHidden: true } satisfies ColumnMetaRL,
  },
  {
    id: "source",
    header: "Source",
    size: COL_W.number,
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

/** Tags the row already says another way: "main" is the ★, "win" is nearly every keyword. */
const QUIET_TAGS = new Set(["main", "win"]);

/**
 * The keyword cell: exactly two lines, so it always fits a `twoLine` row (74 px) and never draws over the next one.
 *   Line 1: ★ the keyword (the whole width; truncates with the full text on hover) and ✦ when Claude added it.
 *   Line 2: a "not found" chip when it applies, then one quiet line (tier, depth note, place, phone, tags, target page); what does not
 *   fit is cut at the end and sits whole in the hover. Nothing sits beside the keyword to squeeze it (2026-11-03).
 */
function KeywordCell({ r }: { r: Row }) {
  const { k } = r;
  const f = findOf(r);
  const tags = (k.tags ?? []).filter((t) => !QUIET_TAGS.has(t.toLowerCase()));
  const depthNote = k.depthAuto ? depthNoteOf(k.depthAuto) : null;
  const target = k.pageUrl ? `→ ${pathOf(k.pageUrl)}${r.s?.targetPosition != null ? ` · ranks #${fmtPos(r.s.targetPosition)}` : ""}` : null;
  const parts = [k.tier === "supporting" ? "supporting" : null, depthNote, r.placeShown, k.device === "mobile" ? "phone" : null, ...tags, target].filter((x): x is string => !!x);
  const line2 = parts.length ? parts.join(" · ") : "no target page";
  const full = [k.query, f.label, ...parts, k.priority && `${k.priority} priority`, k.evidence && `Evidence: ${k.evidence}`].filter(Boolean).join("\n");
  return (
    <div className="min-w-0 space-y-0.5 py-1" title={full}>
      <div className="flex min-w-0 items-center gap-1.5">
        {r.main && (
          <span className="shrink-0 text-main" title={`Main keyword for ${r.service}`} aria-label="Main keyword">
            ★
          </span>
        )}
        <span className="min-w-0 truncate font-medium">{k.query}</span>
        <ClaudeBadge row={k} className="shrink-0" />
      </div>
      <div className="flex min-w-0 items-center gap-1.5 overflow-hidden text-[11px] leading-5 text-muted-foreground">
        {f.label && (
          <Chip variant={f.notRanking ? "bad" : "warning"} className="shrink-0" title={f.googleDeeper ? "Google read only this deep: re-check it deeper (above the table)." : f.notRanking ? "Not in Google's top 100 or Google Maps' top 100." : f.label}>
            {f.notRanking ? "not ranking" : shortFind(f.label)}
          </Chip>
        )}
        <span className="min-w-0 truncate">{line2}</span>
      </div>
    </div>
  );
}

/** The finding as a chip: "not in Google's top 20", "not in Google's top 20 or Maps" (the full words are in the hover). */
const shortFind = (label: string) => label.replace(/^Not in /, "not in ").replace(/ or Maps' top \d+$/, " or Maps");

// ---- phone cards ---------------------------------------------------------------------------------------------------------------------

export function TrackedPanel({ projectId, onOpenSetup, onOpenCompare }: { projectId: string; onOpenSetup: () => void; onOpenCompare?: () => void }) {
  const [by, setBy] = React.useState<ByFilter>("all");
  const [attentionOnly, setAttentionOnly] = React.useState(false);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [setLocationOpen, setSetLocationOpen] = React.useState(false);
  const [note, setNote] = React.useState<string | null>(null);
  const { setView, setScreenTab } = useAppState();
  const [cardSearch, setCardSearch] = React.useState("");
  const wide = useMediaQuery(TABLE_MEDIA);
  const { focusId } = useFocusRecord();
  const tracked = useLiveQuery(() => db.trackedKeyword.where("projectId").equals(projectId).filter((k) => k.status === "active").toArray(), [projectId]);
  const { mode, client } = useLiveGsc(projectId);
  // The other two states of the client's list (lib/rank/keywordState.ts): filed (never tracked) and retired (tracking stopped).
  const roster = useLiveQuery(() => db.trackedKeyword.where("projectId").equals(projectId).toArray(), [projectId]);
  const scheduledKeys = useScheduledKeys(projectId);
  const aiBox = useAiBoxKeys(projectId, tracked);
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
  // The Google Maps checks (100 deep): the client's own Maps position. Read whether the switch is on or not, so the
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
  const [sheetFocus, setSheetFocus] = React.useState<"location" | "pages" | null>(null);
  const openSheet = React.useCallback((id: string, focus: "location" | "pages" | null = null) => {
    setSheetFocus(focus);
    setSheetFor(id);
  }, []);
  const openLocation = React.useCallback((id: string) => openSheet(id, "location"), [openSheet]);
  const openPages = React.useCallback((id: string) => openSheet(id, "pages"), [openSheet]);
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

  // The trend lines: the client's position in each keyword's stored SERP checks (one small read per keyword, from the server's market store).
  const own = project ? projectDomain(project) : undefined;
  // Keyed `${keyword id}|${device}`: a computer's line and a phone's line are never mixed.
  const [trends, setTrends] = React.useState<Map<string, { values: number[]; at: number[] }>>(new Map());
  React.useEffect(() => {
    if (!tracked || !own || checks === null) return;
    let live = true;
    void (async () => {
      const next = new Map<string, { values: number[]; at: number[] }>();
      await Promise.all(
        tracked.flatMap((k) => {
          const devs = keywordDevices(project, k);
          return devs.map(async (device) => {
            try {
              let pts = (await competitorPositions(projectId, k.query, [own], 60, device)).filter((pt) => typeof pt.positions[own] === "number").slice(-14);
              // One device and none of its checks stored (a keyword checked by hand on the other): the line it always had.
              if (!pts.length && devs.length === 1) pts = (await competitorPositions(projectId, k.query, [own], 60)).filter((pt) => typeof pt.positions[own] === "number").slice(-14);
              next.set(`${k.id}|${device}`, { values: pts.map((pt) => pt.positions[own] as number), at: pts.map((pt) => pt.checkedAt) });
            } catch {
              // No trend for this keyword: the row simply shows none.
            }
          });
        }),
      );
      if (live) setTrends(next);
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys, own, projectId, checks, project?.rankSchedule?.device]);

  const rows: Row[] = React.useMemo(() => {
    const id = project ? mapsIdentity(project, projectDomain(project)) : null;
    const list = (tracked ?? [])
      .filter((k) => matchesBy(k, by))
      .map((k) => {
        const mc = maps.length ? checkFor(maps, k, project?.rankSchedule?.device) : null;
        const devs = keywordDevices(project, k);
        return {
          k,
          devs,
          gBy: { desktop: checks ? checkOnDevice(checks, k, "desktop") : null, mobile: checks ? checkOnDevice(checks, k, "mobile") : null },
          trendBy: { desktop: trends.get(`${k.id}|desktop`), mobile: trends.get(`${k.id}|mobile`) },
          ...(summaries.get(k.id) ?? { s: null, source: "none" as const }),
          g: checks ? checkFor(checks, k, project?.rankSchedule?.device) : null,
          own: project ? projectDomain(project) : undefined,
          project,
          f: finder.length ? checkFor(finder, k, project?.rankSchedule?.device) : null,
          vol: volumeFor(volumes?.volumes, k),
          trend: trends.get(`${k.id}|${devs[0]}`)?.values,
          trendAt: trends.get(`${k.id}|${devs[0]}`)?.at,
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

  // Where keywords are not found: counts for the bar above the table, and "Show them" to list only those.
  const finds = React.useMemo(() => new Map(rows.map((r) => [r.k.id, findOf(r)])), [rows]);
  const deeperRows = rows.filter((r) => finds.get(r.k.id)?.googleDeeper);
  const mapsMissingRows = rows.filter((r) => finds.get(r.k.id)?.mapsMissing && !finds.get(r.k.id)?.notRanking);
  const notRankingRows = rows.filter((r) => finds.get(r.k.id)?.notRanking);
  const [findOnly, setFindOnly] = React.useState<null | "deeper" | "maps" | "none">(null);
  const byFind = findOnly === "deeper" ? deeperRows : findOnly === "maps" ? mapsMissingRows : findOnly === "none" ? notRankingRows : rows;
  const shownRows = attentionOnly ? byFind.filter((r) => attentionScore(r) > 0) : byFind;
  shownIdsRef.current = shownRows.map((r) => r.k.id);
  const split = rows.some((r) => r.devs.length > 1);
  const columns = React.useMemo(
    () => makeColumns(openLocation, openSheet, { ids: selected, toggle }, openPages, split),
    [openLocation, openSheet, selected, toggle, openPages, split],
  );

  if (!tracked)
    return (
      <TableFrame rows={0} density="twoLine" loading>
        <span />
      </TableFrame>
    );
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
    project?.mapsSchedule?.on && (googleOn || mapsOwn) ? `Google Maps rank ${mapsOwn ? scheduleText({ cadence: mapsOwn }).toLowerCase() : "with Google"}` : null,
    project?.finderSchedule?.on && (googleOn || finderOwn) ? `More businesses rank ${finderOwn ? scheduleText({ cadence: finderOwn }).toLowerCase() : "with Google"}` : null,
    gridOn ? `map grid ${gridOn} keyword${gridOn === 1 ? "" : "s"}` : null,
  ].filter((x): x is string => !!x);
  const total = project ? trackingMonthlyCost(project, tracked, { aiBox }).usd : 0;
  const anyAuto = googleOn || others.length > 0 || !!project?.keywordVolumes?.on || !!project?.reportShots?.on;
  const canCheck = googleOn || (!!project?.mapsSchedule?.on && !!mapsOwn) || (!!project?.finderSchedule?.on && !!finderOwn);

  const attentionButton = tracked.length > 0 && (
    <Button size="sm" variant={attentionOnly ? "secondary" : "outline"} onClick={() => setAttentionOnly((v) => !v)} aria-pressed={attentionOnly} title="Only the keywords with something in the Attention column">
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
        <Button size="sm" variant={setLocationOpen ? "secondary" : "outline"} disabled={!picked.length} onClick={() => setSetLocationOpen((v) => !v)} title={picked.length ? undefined : "Tick keywords in the table first"}>
          Set location…{picked.length ? ` (${picked.length})` : ""}
        </Button>
      )}
      {canCheck && tracked.length > 0 && <CheckNow projectId={projectId} onChecked={() => setReload((n) => n + 1)} />}
    </div>
  );

  const states = (roster ?? []).map((k) => keywordState(k, scheduledKeys.has(rosterKey(k.query))));
  const filedN = states.filter((x) => x === "filed").length;
  const retiredN = states.filter((x) => x === "retired").length;
  const notTrackedText = `${filedN ? ` · ${filedN} filed` : ""}${retiredN ? ` · ${retiredN} retired` : ""}`;

  return (
    <section className="min-w-0 space-y-3">
      {/* ---- Three cards: how many are tracked and ready, the latest SERP check, the automatic checks ---- */}
      <StatGrid cols={3}>
        <StatCard
          label="Tracked keywords"
          value={tracked.length}
          meta={`${tracked.length ? `${ready} ready${noPlace.length ? ` · ${noPlace.length} need${noPlace.length === 1 ? "s" : ""} a location` : ""}` : "star one on Compare dates, or ask Claude to track one"}${notTrackedText}`}
        />
        <StatCard
          label="Latest SERP check"
          value={lastCheck ? fmtAgo(lastCheck) : "none yet"}
          meta={lastCheck > 0 ? fmtDate(lastCheck) : "nothing has been checked on Google"}
          title={lastCheck > 0 ? fmtDate(lastCheck) : undefined}
        />
        <StatCard
          label="Automatic checks"
          value={scheduleText(project?.rankSchedule)}
          meta={anyAuto ? `${others.length ? `${others.join(" · ")} · ` : ""}about ${fmtMoney(total)} a month` : "nothing is checked or spent on a schedule"}
          title={anyAuto ? `${others.length ? `${others.join(" · ")} · ` : ""}about ${fmtMoney(total)} a month` : undefined}
          link="Set up tracking"
          onLink={onOpenSetup}
        />
      </StatGrid>

      {/* ---- Keywords without a location: every automatic check skips them ---- */}
      {noPlace.length > 0 && (
        <Note
          tone="warning"
          actions={
            <>
              {def && noLocation.length > 0 ? (
                <Button size="sm" onClick={() => void applyDefault()} title={def.fromAddress ? "From the business address (Client → Location)" : "The client's keyword location (Client → Location)"}>
                  Use {locationLabel(def.location)} for {noLocation.length} keyword{noLocation.length === 1 ? "" : "s"}
                </Button>
              ) : (
                !def && (
                  <Button size="sm" variant="outline" onClick={() => setView("client") && setScreenTab("location")}>
                    Set the client's keyword location
                  </Button>
                )
              )}
              <Button size="sm" variant="outline" onClick={() => openSheet(noPlace[0].id, "location")}>
                Review keyword{noPlace.length > 1 ? ` (${noPlace[0].query})` : ""}
              </Button>
              {noPlace.length > 1 && !attentionOnly && (
                <Button size="sm" variant="ghost" onClick={() => setAttentionOnly(true)}>
                  Show them
                </Button>
              )}
            </>
          }
        >
          <span className="inline-flex items-center gap-2">
            <MapPinOff className="h-4 w-4 shrink-0" aria-hidden />
            <span>
              {noPlace.length === 1 ? "1 keyword needs a location. It will be skipped by automatic checks." : `${noPlace.length} keywords need a location. They will be skipped by automatic checks.`}
              {noPlace.length === 1 && <span className="text-xs opacity-80"> ({noPlace[0].query})</span>}
            </span>
          </span>
        </Note>
      )}
      {note && <Note tone="good">{note}</Note>}
      {(deeperRows.length > 0 || mapsMissingRows.length > 0 || notRankingRows.length > 0) && (
        <NotFoundBar
          deeper={deeperRows}
          mapsMissing={mapsMissingRows.length}
          notRanking={notRankingRows.length}
          only={findOnly}
          onOnly={setFindOnly}
          onRecheck={(ids, depth) => setView("serp", { checkKeywordIds: ids, checkDepth: depth, tab: "check" })}
        />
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
      {checksError && <Note tone="warning">SERP checks couldn't be read, so the SERP check and Maps columns may be empty. Reload to try again. ({checksError})</Note>}
      {commonPlace && rows.length > 1 && (
        <p className="text-xs text-muted-foreground">
          {rows.every((r) => r.placeShown == null) ? "All" : "Most"} checked in <span className="font-medium text-foreground">{commonPlace.replace(" · from ", ", from ")}</span>
          {rows.some((r) => r.placeShown != null) ? "; a row says so when it differs." : "."} <span className="text-main">★</span> main keyword ·{" "}
          <span className="text-claude/70">✦</span> from Claude
        </p>
      )}

      {tracked.length > 0 &&
        (wide ? (
          // Sized to the rows (up to 12), so two keywords do not sit in a tall empty box.
          <TableFrame rows={shown.length} density="twoLine" groups={new Set(shown.map((r) => r.service)).size}>
            <DataTable<Row>
              data={shown}
              columns={columns}
              getRowId={(r) => r.k.id}
              searchText={(r) => `${r.k.query} ${r.k.pageUrl ?? ""} ${(r.k.tags ?? []).join(" ")}`}
              searchPlaceholder="Filter tracked keywords…"
              exportName="ranklens-tracked-keywords"
              totalCount={tracked.length}
              rowHeight={ROW_H.twoLine}
              groupBy={{ key: (r) => r.service, heading: (name, rs) => `${name} · ${rs.length}` }}
              highlightRowId={focusId}
              onRowClick={(r) => openSheet(r.k.id)}
              toolbarLeft={toolbar}
            />
          </TableFrame>
        ) : (
          <div className="space-y-2">
            {toolbar}
            <SearchInput value={cardSearch} onChange={setCardSearch} placeholder="Filter tracked keywords…" label="Filter tracked keywords" className="sm:max-w-none" />
            <PhoneCards
              rows={cardRows}
              getId={(r) => r.k.id}
              groupOf={(r) => r.service}
              title={(r) => (
                <>
                  <KeywordCell r={r} />
                  <EvidenceLine evidence={r.k.evidence} />
                </>
              )}
              stats={(r) => [
                ...(split
                  ? [
                      { label: "Computer", value: <GoogleCell r={r} inCard device="desktop" /> },
                      { label: "Phone", value: <GoogleCell r={r} inCard device="mobile" /> },
                      { label: "Phone vs computer", value: phoneGap(r) == null ? <span className="text-[11px] text-muted-foreground">—</span> : <span className="text-xs">{phoneGap(r) === 0 ? "same" : phoneGap(r)! > 0 ? `phone −${phoneGap(r)}` : `phone +${-phoneGap(r)!}`}</span> },
                    ]
                  : [{ label: "SERP", value: <GoogleCell r={r} inCard /> }]),
                { label: "Google Maps", value: <MapsCell r={r} /> },
                { label: "GSC avg · 7d", value: <SearchConsoleCell r={r} /> },
                { label: "Attention", value: <Attention r={r} onLocation={openLocation} onPages={openPages} /> },
                { label: "Searches a month", value: <SearchesCell r={r} /> },
                { label: "Competitors", value: <CompetitorsCell r={r} onOpen={openSheet} /> },
                { label: "Keyword page", value: <KeywordLink query={r.k.query} className="text-xs text-primary hover:underline">Open the full page</KeywordLink> },
              ]}
              onOpen={(r) => openSheet(r.k.id)}
            />
            {cardRows.length === 0 && <p className="text-sm text-muted-foreground">{q ? `No tracked keyword matches “${cardSearch}”.` : "Nothing needs attention."}</p>}
          </div>
        ))}
      {tracked.length === 0 && (
        <EmptyState
          icon={LineChart}
          title="No tracked keywords yet"
          description="Star a keyword on Compare dates, or ask Claude to track one. Each one is checked on Google, and on Google Maps if you switch that on."
          action={
            onOpenCompare && (
              <Button variant="outline" onClick={onOpenCompare}>
                Open Compare dates
              </Button>
            )
          }
        />
      )}
      {attentionOnly && shown.length === 0 && wide && <p className="text-sm text-muted-foreground">Nothing needs attention.</p>}
      {tracked.length > 0 && <p className="text-xs text-muted-foreground">SERP = where the client stood in one Google search, at one moment (a paid SERP check). GSC avg = Search Console's average over 7 days; its clicks are the last 28 days. Click a row to open the keyword.</p>}
      {project && (
        <CompetitorsSheet
          open={!!sheetFor}
          onOpenChange={(v) => !v && (setSheetFor(null), setSheetFocus(null))}
          project={project}
          keyword={tracked.find((k) => k.id === sheetFor) ?? null}
          focus={sheetFocus}
          pages={sheetFor ? (summaries.get(sheetFor)?.s ?? null) : null}
          pagesRange={{ start, end }}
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

/**
 * Where the tracked keywords are not found, in one line above the table: not in Google's top N (a deeper Google re-check can still
 * find them: "Re-check Google deeper" opens SERP Explorer → Check now with exactly those ticked, price first), not in Maps' top 100
 * (Maps checks always read 100: nothing deeper), and not ranking at all (Google and Maps top 100). "Show" lists only those.
 */
function NotFoundBar({ deeper, mapsMissing, notRanking, only, onOnly, onRecheck }: { deeper: readonly Row[]; mapsMissing: number; notRanking: number; only: null | "deeper" | "maps" | "none"; onOnly: (v: null | "deeper" | "maps" | "none") => void; onRecheck: (ids: string[], depth: number) => void }) {
  const read = deeper.length ? Math.min(...deeper.map((r) => r.g?.depth ?? 20)) : 0;
  const depth = deeperDepth(read);
  const show = (v: "deeper" | "maps" | "none", n: number, label: string) =>
    n > 0 ? (
      <Button type="button" size="sm" variant={only === v ? "secondary" : "outline"} aria-pressed={only === v} onClick={() => onOnly(only === v ? null : v)}>
        {label} ({n})
      </Button>
    ) : null;
  return (
    <Note
      tone="warning"
      actions={
        <>
          {show("deeper", deeper.length, `Not in Google's top ${read}`)}
          {show("maps", mapsMissing, "Not in Maps' top 100")}
          {show("none", notRanking, "Not ranking")}
          {deeper.length > 0 && (
            <Button type="button" size="sm" onClick={() => onRecheck(deeper.map((r) => r.k.id), depth)}>
              Re-check Google deeper ({deeper.length}) · top {depth}
            </Button>
          )}
        </>
      }
    >
      Some keywords aren't found. Google can be read deeper; Maps checks already read the top 100. "Not ranking" means neither Google's nor Maps' top 100.
    </Note>
  );
}
